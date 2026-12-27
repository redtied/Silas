
import {spawn} from 'node:child_process'
import {freemem,tmpdir} from 'node:os'
import {join,resolve,relative,isAbsolute,sep} from 'node:path'
import {mkdtempSync,mkdirSync,existsSync,readdirSync,readFileSync,realpathSync,rmSync} from 'node:fs'
import net from 'node:net'
import http from 'node:http'
import assert from 'node:assert/strict'
const free=()=>Math.round(freemem()/1048576),sleep=ms=>new Promise(r=>setTimeout(r,ms))
let streak=0;for(let i=0;i<30;i++){const f=free();streak=f>=900?streak+1:0;if(streak>=3)break;await sleep(1000)}
if(streak<3){console.log('SKIP native installed startup: RAM',free());process.exit(3)}
const version=JSON.parse(readFileSync('package.json','utf8')).version
const base=realpathSync(tmpdir()), source=resolve(process.env.SILAS_RELEASE_DIR||'release','Silas-'+version+'-win-x64-setup.exe')
assert.equal(process.platform,'win32')
assert.equal(process.env.GITHUB_ACTIONS,'true','Installed fixture QA is restricted to the disposable CI runner')
assert.ok(existsSync(source),'Missing built branded setup')
const scratch=mkdtempSync(join(base,'silas-installed-qa-')), rel=relative(base,realpathSync(scratch))
assert(rel&&!isAbsolute(rel)&&!rel.includes(sep)&&rel.startsWith('silas-installed-qa-'))
const roaming=join(scratch,'roaming'), local=join(scratch,'local'), tmp=join(scratch,'tmp'), data=join(scratch,'profile')
for(const x of [roaming,local,tmp])mkdirSync(x,{recursive:true})
const env={...process.env,APPDATA:roaming,LOCALAPPDATA:local,TEMP:tmp,TMP:tmp,SILAS_NO_BLOCKER:'1'}
// Unpack through the actual branded installer, not the electron-builder staging folder.
// The default installer self-test separately covers update and uninstall.
const setup=spawn(source,['--qa-self-test','--keep-installed-fixture'],{cwd:scratch,env,stdio:'ignore',windowsHide:true})
await new Promise((ok,no)=>{
 const timeout=setTimeout(()=>{setup.kill();no(Error('Installed fixture extraction timed out'))},180000)
 setup.once('error',e=>{clearTimeout(timeout);no(e)})
 setup.once('exit',code=>{clearTimeout(timeout);code===0?ok():no(Error('Installer fixture extraction failed'))})
})
const report=JSON.parse(readFileSync(join(tmp,'silas-installer-qa-'+setup.pid+'.json'),'utf8'))
assert.equal(report.success,true);assert.equal(report.version,version);assert.equal(typeof report.fixture,'string')
const fixtureRoot=realpathSync(report.fixture), fixtureRelative=relative(realpathSync(tmp),fixtureRoot)
assert(fixtureRelative&&!isAbsolute(fixtureRelative)&&!fixtureRelative.includes(sep)&&fixtureRelative.startsWith('.silas-stage-'),'Unexpected fixture location')
const work=join(fixtureRoot,'app'), exe=join(work,'Silas.exe')
assert.ok(existsSync(exe)&&existsSync(join(work,'resources','app.asar')),'Installed payload incomplete')
assert.ok(!existsSync(data),'Expected a fresh synthetic browser profile')
const server=http.createServer((q,r)=>{if(q.url==='/favicon.ico'){r.writeHead(204).end();return}r.setHeader('content-type','text/html');r.end('<!doctype html><title>Installed QA fixture</title><p>Installed QA</p>')})
await new Promise((ok,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',ok)});const address='http://127.0.0.1:'+server.address().port+'/qa'
let proc=null,exited=false,blocked=false,guard,endpoint
function stopOwn(){if(proc?.pid&&!exited)spawn('taskkill',['/PID',String(proc.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'})}
async function reservePort(){const s=net.createServer();await new Promise(r=>s.listen(0,'127.0.0.1',r));const port=s.address().port;await new Promise(r=>s.close(r));return port}
async function launch(){
 if(free()<750)throw Error('Insufficient memory for installed restart')
 const port=await reservePort();endpoint='http://127.0.0.1:'+port;exited=false;blocked=false
 proc=spawn(exe,['--user-data-dir='+data,'--remote-debugging-address=127.0.0.1','--remote-debugging-port='+port,'--disable-gpu','--disable-background-networking'],{cwd:work,stdio:'ignore',windowsHide:true,env})
 proc.once('exit',()=>exited=true)
 proc.once('error',()=>exited=true)
 guard=setInterval(()=>{if(!blocked&&free()<480){blocked=true;console.log('RAM guard: stopping synthetic installed copy');stopOwn()}},500)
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
async function target(pred,ready,seconds=50){const end=Date.now()+seconds*1000;while(Date.now()<end){if(blocked||exited)throw Error('Installed app exited or RAM guard stopped it');for(const t of await list())if(pred(t)){try{if(!ready||await ev(t,ready))return t}catch{}}await sleep(400)}const observed=await list(); const summary=[];
for(const t of observed){
 const page=t.url===address?'fixture':t.url.match(/(renderer|startpage)\/([a-z0-9_-]+\.html)(?:[?#]|$)/i)?.[0]??t.type;
 let state='CDP evaluation unavailable';
 try{state=await ev(t,"({ready:document.readyState,header:typeof window.silas,start:typeof window.silasStart})")}catch{}
 summary.push({page,state});
}
console.error('Installed startup diagnostics: protection marker='+existsSync(join(data,'.silas-cookie-encryption-v1'))+', targets='+JSON.stringify(summary));
console.error('Synthetic account file present: '+existsSync(join(data,'account.bin')));
if(existsSync(join(data,'diag.log'))){const fixed=readFileSync(join(data,'diag.log'),'utf8').split(/\r?\n/).filter(line=>/^(?:welcome startup: (?:readiness-timeout|load-failure|renderer-exited|unresponsive|page-reported-error)|welcome view: documentLoaded=(?:true|false), receiverReady=(?:true|false)|welcome diagnostic: (?:subscription-trusted|subscription-rejected|load-trusted|load-untrusted|load-expected|load-other|preload-error|reference-error|syntax-error|type-error|file-missing|csp-error|other-console-error|probe-failed|flags=[01]{6}))$/.test(line));console.error('Welcome watchdog: '+(fixed.join('; ')||'none'))}
throw Error('Requested QA target unavailable: '+ready)}
async function close(){
 if(!proc)return
 try{const t=await(await fetch(endpoint+'/json/version',{signal:AbortSignal.timeout(2000)})).json();await command(t,'Browser.close')}catch{}
 for(let i=0;i<30&&!exited;i++)await sleep(300)
 const graceful=exited
 if(!exited){stopOwn();for(let i=0;i<10&&!exited;i++)await sleep(300)}
 clearInterval(guard)
 if(!graceful||!exited||blocked||proc.exitCode!==0)throw Error('Installed app did not exit normally')
 proc=null
}
try{
 await launch()
 const h=await target(t=>/renderer\/index\.html/.test(t.url),"typeof window.silas==='object'",65)
 const welcome=await target(t=>/startpage\/welcome\.html/.test(t.url),"typeof bridge!=='undefined'&&typeof S!=='undefined'&&!!S.number",45)
 assert.ok(existsSync(join(data,'.silas-cookie-encryption-v1')),'Synthetic encrypted browser profile missing')
 // Exercise the real next/confirm buttons, leaving validation and close behavior in the app.
 assert.equal(await ev(welcome,"(function(){const next=document.querySelector('.w-bottom .btn.main');if(!next)return false;next.click();return true})()"),true)
 assert.equal(await ev(welcome,"(function(){const input=document.querySelector('.w-4'),next=document.querySelector('.w-bottom .btn.main');if(!input||!next)return false;input.value=S.number.slice(-4);input.dispatchEvent(new Event('input',{bubbles:true}));if(next.disabled)return false;next.click();return true})()"),true)
 let signedIn=false
 for(let i=0;i<80;i++){if(existsSync(join(data,'account.bin'))&&!(await list()).some(t=>/startpage\/welcome\.html/.test(t.url))){signedIn=true;break}await sleep(250)}
 assert.equal(signedIn,true,'Synthetic account was not persisted or welcome did not close')
 // Wait for the actual profile change, not merely a still-visible neutral start page.
 await ev(h,'window.silas.onState(s=>window.qaActiveProfile=s.activeProfileId)')
 await ev(h,"window.silas.createProfile('Installed QA','privacy')")
 let profileCreated=false
 for(let i=0;i<80;i++){
   const active=await ev(h,'window.qaActiveProfile')
   if(Number.isInteger(active)&&active>0&&existsSync(join(data,'profiles.json'))){
     try{const rows=JSON.parse(readFileSync(join(data,'profiles.json'),'utf8'));if(rows.some(p=>p.name==='Installed QA'&&p.id===active)){profileCreated=true;break}}catch{}
   }
   await sleep(250)
 }
 assert.equal(profileCreated,true,'Profile creation or selection did not reach the active synthetic profile')
 console.log('PASS synthetic profile created and selected')
 await target(t=>t.url.includes('/startpage/index.html'),"document.visibilityState==='visible'&&document.readyState==='complete'",45)
 await ev(h,'window.silas.navigate('+JSON.stringify(address)+')')
 const fixture=await target(t=>t.url===address,"document.title==='Installed QA fixture'",35)
 assert.equal(await ev(fixture,"(function(){localStorage.setItem('installedqa','installed-fixture-v102');document.cookie='installedqa=installed-fixture-v102; Max-Age=86400; Path=/';return localStorage.getItem('installedqa')==='installed-fixture-v102'&&document.cookie.includes('installedqa=installed-fixture-v102')})()"),true)
 console.log('PASS actual installed launch; account confirmation, cookie and local storage in synthetic profile')
 await sleep(1500);await close()
 if(!readdirSync(data).length)throw Error('Empty installed test profile after shutdown')
 console.log('Installed test profile preserved after exit; entries',readdirSync(data).length)
 const profiles=JSON.parse(readFileSync(join(data,'profiles.json'),'utf8'));const qa=profiles.find(p=>p.name==='Installed QA');assert(qa?.id,'Missing persisted synthetic profile')
 await launch();const h2=await target(t=>/renderer\/index\.html/.test(t.url),"typeof window.silas==='object'",65)
 await ev(h2,'window.silas.selectProfile('+Number(qa.id)+')')
 await target(t=>t.url===address||t.url.includes('/startpage/index.html'),"document.readyState==='complete'",35)
 await ev(h2,'window.silas.navigate('+JSON.stringify(address)+')')
 const f2=await target(t=>t.url===address,"document.title==='Installed QA fixture'",35)
 const preserved=await ev(f2,"localStorage.getItem('installedqa')==='installed-fixture-v102'&&document.cookie.includes('installedqa=installed-fixture-v102')")
 assert.equal(preserved,true,'Installed cookie or local storage lost')
 console.log('PASS installed restart; same test profile cookie and localStorage persisted')
 await close()
 assert.ok(!existsSync(join(work,'SilasData')),'Unexpected portable mode')
 assert.ok(!existsSync(join(roaming,'silas','profiles.json')),'Unexpected profile outside explicit QA directory')
 console.log('NATIVE_INSTALLED_PASS: actual installed app, synthetic account, cookie and localStorage survived restart')
 rmSync(scratch,{recursive:true,force:true})
}catch(e){console.error('Installed QA incomplete:',e.message);process.exitCode=1;try{await close()}catch{}}
finally{clearInterval(guard);stopOwn();server.closeAllConnections();server.close()}
