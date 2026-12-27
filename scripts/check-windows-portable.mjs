
import {spawn} from 'node:child_process'
import {freemem,tmpdir} from 'node:os'
import {join,resolve,relative,isAbsolute,sep} from 'node:path'
import {mkdtempSync,mkdirSync,copyFileSync,existsSync,readdirSync,readFileSync,realpathSync,rmSync} from 'node:fs'
import net from 'node:net'
import http from 'node:http'
import assert from 'node:assert/strict'
const free=()=>Math.round(freemem()/1048576),sleep=ms=>new Promise(r=>setTimeout(r,ms))
let streak=0;for(let i=0;i<30;i++){const f=free();streak=f>=900?streak+1:0;if(streak>=3)break;await sleep(1000)}
if(streak<3){console.log('SKIP native portable startup: RAM',free());process.exit(3)}
const version=JSON.parse(readFileSync('package.json','utf8')).version
const base=realpathSync(tmpdir()), source=resolve(process.env.SILAS_PORTABLE_QA_EXE||join(process.env.SILAS_RELEASE_DIR||'release','Silas-'+version+'-win-x64-portable.exe'))
assert.equal(process.platform,'win32')
assert.ok(existsSync(source),'Missing built portable executable')
const resumed=!!process.env.SILAS_PORTABLE_QA_RESUME
const scratch=resumed?realpathSync(process.env.SILAS_PORTABLE_QA_RESUME):mkdtempSync(join(base,'silas-portable-qa-')), rel=relative(base,realpathSync(scratch))
assert(rel&&!isAbsolute(rel)&&!rel.includes(sep)&&rel.startsWith('silas-portable-qa-'))
const work=join(scratch,'portable'), roaming=join(scratch,'roaming'), local=join(scratch,'local'), tmp=join(scratch,'tmp')
for(const x of [work,roaming,local,tmp])mkdirSync(x,{recursive:true})
const exe=join(work,'Silas-'+version+'-win-x64-portable.exe');if(!resumed)copyFileSync(source,exe)
const data=join(work,'SilasData'),mark='portable-fixture-v102'
const server=http.createServer((q,r)=>{if(q.url==='/favicon.ico'){r.writeHead(204).end();return}r.setHeader('content-type','text/html');r.end('<!doctype html><title>Portable QA fixture</title><p>Portable QA</p>')})
let resumePort=0
if(resumed){const session=JSON.parse(readFileSync(join(data,'session.json'),'utf8')),profiles=JSON.parse(readFileSync(join(data,'profiles.json'),'utf8')),profile=profiles.find(p=>p.name==='Portable QA');assert(profile?.id,'Missing synthetic QA profile');const saved=new URL(session.profiles[profile.id].urls[0]);assert.equal(saved.hostname,'127.0.0.1');assert.equal(saved.protocol,'http:');assert.equal(saved.pathname,'/qa');resumePort=Number(saved.port);assert(resumePort>0)}
await new Promise((ok,no)=>{server.once('error',no);server.listen(resumePort,'127.0.0.1',ok)});const address='http://127.0.0.1:'+server.address().port+'/qa'
let proc=null,exited=false,blocked=false,guard,endpoint
function stopOwn(){if(proc?.pid&&!exited)spawn('taskkill',['/PID',String(proc.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})}
async function reservePort(){const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const port=s.address().port;await new Promise(r=>s.close(r));return port}
async function launch(){
 if(free()<750)throw Error('Insufficient memory for portable restart')
 const port=await reservePort();endpoint='http://127.0.0.1:'+port;exited=false;blocked=false
 proc=spawn(exe,['--remote-debugging-address=127.0.0.1','--remote-debugging-port='+port,'--disable-gpu','--disable-background-networking'],{cwd:work,stdio:'ignore',windowsHide:true,env:{...process.env,APPDATA:roaming,LOCALAPPDATA:local,TEMP:tmp,TMP:tmp,SILAS_NO_BLOCKER:'1'}})
 proc.once('exit',()=>exited=true)
 proc.once('error',()=>exited=true)
 guard=setInterval(()=>{if(!blocked&&free()<480){blocked=true;console.log('RAM guard: stopping synthetic portable');stopOwn()}},500)
}
async function list(){try{return await(await fetch(endpoint+'/json/list',{signal:AbortSignal.timeout(1500)})).json()}catch{return[]}}
async function command(t,method,params={}){
 const ws=new WebSocket(t.webSocketDebuggerUrl)
 try{return await new Promise((ok,no)=>{
 const timer=setTimeout(()=>no(Error('CDP timeout')),15000)
 ws.onerror=()=>{clearTimeout(timer);no(Error('CDP socket failed'))}
 ws.onopen=()=>ws.send(JSON.stringify({id:1,method,params}))
 ws.onmessage=m=>{const x=JSON.parse(m.data);if(x.id===1){clearTimeout(timer);if(x.error||x.result?.exceptionDetails)no(Error('CDP operation failed'));else ok(x.result)}}
 })}finally{ws.close()}
}
async function ev(t,expression){const r=await command(t,'Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});return r?.result?.value}
async function target(pred,ready,seconds=50){const end=Date.now()+seconds*1000;while(Date.now()<end){if(blocked||exited)throw Error('Portable exited or RAM guard stopped it');for(const t of await list())if(pred(t)){try{if(!ready||await ev(t,ready))return t}catch{}}await sleep(400)}const observed=await list(); const summary=[];
for(const t of observed){
 const page=t.url===address?'fixture':t.url.match(/(renderer|startpage)\/([a-z0-9_-]+\.html)(?:[?#]|$)/i)?.[0]??t.type;
 let state='CDP evaluation unavailable';
 try{state=await ev(t,"({ready:document.readyState,header:typeof window.silas,start:typeof window.silasStart})")}catch{}
 summary.push({page,state});
}
console.error('Portable startup diagnostics: protection marker='+existsSync(join(data,'.silas-cookie-encryption-v1'))+', targets='+JSON.stringify(summary));
console.error('Synthetic account file present: '+existsSync(join(data,'account.bin')));
if(existsSync(join(data,'diag.log'))){const fixed=readFileSync(join(data,'diag.log'),'utf8').split(/\r?\n/).filter(line=>/^(?:welcome startup: (?:readiness-timeout|load-failure|renderer-exited|unresponsive|page-reported-error)|welcome view: documentLoaded=(?:true|false), receiverReady=(?:true|false)|welcome diagnostic: (?:subscription-trusted|subscription-rejected|load-trusted|load-untrusted|load-expected|load-other|preload-error|reference-error|syntax-error|type-error|file-missing|csp-error|other-console-error|probe-failed|flags=[01]{6}))$/.test(line));console.error('Welcome watchdog: '+(fixed.join('; ')||'none'))}
throw Error('Requested QA target unavailable: '+ready)}
async function close(){
 if(!proc)return
 try{const t=await(await fetch(endpoint+'/json/version',{signal:AbortSignal.timeout(2000)})).json();await command(t,'Browser.close')}catch{}
 for(let i=0;i<30&&!exited;i++)await sleep(300)
 if(!exited){stopOwn();for(let i=0;i<10&&!exited;i++)await sleep(300)}
 clearInterval(guard)
 if(!exited)throw Error('Portable wrapper did not exit')
 proc=null
}
try{
 if(!resumed){
 await launch()
 const h=await target(t=>/renderer\/index\.html/.test(t.url),"typeof window.silas==='object'",65)
 const welcome=await target(t=>/startpage\/welcome\.html/.test(t.url),"typeof bridge!=='undefined'&&typeof S!=='undefined'&&!!S.number",45)
 assert.ok(existsSync(data),'Portable folder not created beside outer executable')
 assert.equal(await ev(welcome,'bridge.silasConfirmCall(S.number.replace(/\\D/g,"").slice(-4)).then(x=>!!x&&!(typeof x==="object"&&"error" in x))'),true)
 await sleep(2500);await ev(h,"window.silas.createProfile('Portable QA','privacy')")
 await target(t=>t.url.includes('/startpage/index.html'),"document.visibilityState==='visible'&&document.readyState==='complete'",45)
 await ev(h,'window.silas.navigate('+JSON.stringify(address)+')')
 const fixture=await target(t=>t.url===address,"document.title==='Portable QA fixture'",35)
 assert.equal(await ev(fixture,"(function(){localStorage.setItem('portableqa','portable-fixture-v102');document.cookie='portableqa=portable-fixture-v102; Max-Age=86400; Path=/';return localStorage.getItem('portableqa')==='portable-fixture-v102'&&document.cookie.includes('portableqa=portable-fixture-v102')})()"),true)
 console.log('PASS actual portable initial launch; cookie and local storage written to synthetic profile; SilasData beside outer executable')
 await sleep(1500);await close()
 if(!readdirSync(data).length)throw Error('Empty portable data after shutdown')
 console.log('Portable data remains beside executable after exit; entries',readdirSync(data).length)
 }
 const profiles=JSON.parse(readFileSync(join(data,'profiles.json'),'utf8'));const qa=profiles.find(p=>p.name==='Portable QA');assert(qa?.id,'Missing persisted synthetic profile')
 await launch();const h2=await target(t=>/renderer\/index\.html/.test(t.url),"typeof window.silas==='object'",65)
 await ev(h2,'window.silas.selectProfile('+Number(qa.id)+')')
 await target(t=>t.url===address||t.url.includes('/startpage/index.html'),"document.readyState==='complete'",35)
 await ev(h2,'window.silas.navigate('+JSON.stringify(address)+')')
 const f2=await target(t=>t.url===address,"document.title==='Portable QA fixture'",35)
 const preserved=await ev(f2,"localStorage.getItem('portableqa')==='portable-fixture-v102'&&document.cookie.includes('portableqa=portable-fixture-v102')")
 assert.equal(preserved,true,'Portable cookie or local storage lost')
 console.log('PASS portable restart; same test profile cookie and localStorage persisted')
 await close()
 assert.ok(!existsSync(join(roaming,'silas','profiles.json')),'Unexpected nonportable profile data')
 console.log('NATIVE_PORTABLE_PASS: same-directory data, cookie and localStorage survived restart')
 rmSync(scratch,{recursive:true,force:true})
}catch(e){console.error('Portable QA incomplete:',e.message);process.exitCode=1;try{await close()}catch{}}
finally{clearInterval(guard);stopOwn();server.closeAllConnections();server.close()}
