
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, existsSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { join, resolve, relative, isAbsolute, sep } from 'node:path'
import { tmpdir } from 'node:os'
import net from 'node:net'
import assert from 'node:assert/strict'

if (!['linux','darwin'].includes(process.platform)) throw Error('Run this smoke test on native Linux or macOS')
if (process.platform === 'linux' && !process.env.DISPLAY) throw Error('Run under xvfb-run on Linux')
const {version}=JSON.parse(readFileSync('package.json','utf8')), release=resolve(process.env.SILAS_RELEASE_DIR||'release')
const base=realpathSync(tmpdir()), scratch=mkdtempSync(join(base,'silas-release-smoke-'))
const safe=relative(base,realpathSync(scratch))
if(!safe||isAbsolute(safe)||safe.includes(sep)||!safe.startsWith('silas-release-smoke-'))throw Error('Invalid smoke directory')
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function run(label,exe,args=[]){
 const data=mkdtempSync(join(scratch,'profile-'))
 const reserve=net.createServer()
 await new Promise(r=>reserve.listen(0,'127.0.0.1',r));const port=reserve.address().port
 await new Promise(r=>reserve.close(r))
 const app=spawn(exe,[...args,'--user-data-dir='+data,'--remote-debugging-address=127.0.0.1','--remote-debugging-port='+port,'--disable-gpu'],{env:{...process.env,SILAS_NO_BLOCKER:'1'},stdio:'ignore',detached:true})
 let exited=false, childError
 app.once('exit',()=>exited=true)
 app.once('error',e=>{exited=true;childError=e})
 const endpoint='http://127.0.0.1:'+port
 async function targets(){try{return await(await fetch(endpoint+'/json/list',{signal:AbortSignal.timeout(2000)})).json()}catch{return[]}}
 async function cdp(target,method,params={}){
  const ws=new WebSocket(target.webSocketDebuggerUrl)
  try{return await new Promise((ok,no)=>{
   const timer=setTimeout(()=>no(Error('CDP timeout')),7000)
   ws.onerror=()=>{clearTimeout(timer);no(Error('CDP connection failed'))}
   ws.onopen=()=>ws.send(JSON.stringify({id:1,method,params}))
   ws.onmessage=e=>{const r=JSON.parse(e.data);if(r.id!==1)return;clearTimeout(timer);if(r.error||r.result?.exceptionDetails)no(Error('CDP evaluation failed'));else ok(r.result)}
  })}finally{ws.close()}
 }
 const evaluate=async(t,expression)=>(await cdp(t,'Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true})).result?.value
 async function awaitPage(pattern,condition){
  for(let i=0;i<75;i++){
   if(exited)throw childError??Error(label+' exited before renderer loaded')
   for(const t of await targets())if(pattern.test(t.url))try{if(await evaluate(t,condition))return t}catch{}
   await sleep(800)
  }
  const observed=await targets(); console.error(label+' startup diagnostics: protection marker='+existsSync(join(data,'.silas-cookie-encryption-v1'))+', devtools targets='+observed.length+', child exited='+exited)
  throw Error('Browser UI did not load: '+label+' '+pattern)
 }
 try{
  const header=await awaitPage(/renderer\/index\.html/,"typeof window.silas === 'object'")
  const welcome=await awaitPage(/startpage\/welcome\.html/,"typeof window.silasStart === 'object'")
  const dark=await evaluate(header,"matchMedia('(prefers-color-scheme: dark)').matches")
  assert.equal(typeof dark,'boolean')
  const cfg=await evaluate(welcome,"window.silasStart.settings()")
  assert.equal(cfg.pageTheme,'light','Fresh website preference must be light')
  assert.equal(dark,false,'Fresh site color preference must not follow dark system mode')
  // An explicit native desktop/theme fixture may supply the expected state.
  // Xvfb alone is not a real desktop theme; do not make a false theme claim.
  if(process.env.SILAS_EXPECT_DARK!==undefined){
   assert.match(process.env.SILAS_EXPECT_DARK,/^[01]$/)
   assert.equal(cfg.theme,process.env.SILAS_EXPECT_DARK==='1'?'Steel':'Light','Interface theme must still follow system appearance')
  }
  console.log('PASS '+label+' native renderer and welcome preload; first-run pageTheme=light, observed prefers-dark='+dark)
 }finally{
  try{const t=await(await fetch(endpoint+'/json/version',{signal:AbortSignal.timeout(1500)})).json();await cdp(t,'Browser.close')}catch{}
  for(let i=0;i<10&&!exited;i++)await sleep(250)
  if(!exited&&app.pid){try{process.kill(-app.pid,'SIGTERM')}catch{};for(let i=0;i<10&&!exited;i++)await sleep(250)}
  if(!exited&&app.pid){try{process.kill(-app.pid,'SIGKILL')}catch{}}
 }
}
try{
 if(process.platform==='darwin'){
  const exe=resolve(process.argv[2]||'')
  if(!process.argv[2]||!existsSync(exe)||!exe.endsWith('/Contents/MacOS/Silas'))throw Error('Supply mounted Silas.app executable')
  await run('macOS '+process.arch,exe)
 }else{
  const image=join(release,'Silas-'+version+'-x86_64.AppImage'),deb=join(release,'Silas-'+version+'-linux-amd64.deb')
  assert.ok(existsSync(image)&&existsSync(deb),'Missing built Linux packages')
  await run('AppImage',image,['--appimage-extract-and-run'])
  let exe
  if(process.env.SILAS_DEB_INSTALLED==='1'){
   const pkg=execFileSync('dpkg-deb',['-f',deb,'Package'],{encoding:'utf8'}).trim()
   const actualVersion=execFileSync('dpkg-query',['-W','-f=\x24{Version}',pkg],{encoding:'utf8'}).trim()
   assert.equal(actualVersion,execFileSync('dpkg-deb',['-f',deb,'Version'],{encoding:'utf8'}).trim())
   const installed=execFileSync('dpkg-query',['-L',pkg],{encoding:'utf8'}).split('\n')
   exe=installed.find(f=>f==='/opt/Silas/silas')
   assert.ok(exe,'Installed DEB executable missing')
  }else{
   const extracted=join(scratch,'deb')
   execFileSync('dpkg-deb',['-x',deb,extracted],{stdio:'inherit'})
   exe=join(extracted,'opt','Silas','silas')
  }
  assert.ok(existsSync(exe),'Missing DEB executable')
  await run(process.env.SILAS_DEB_INSTALLED==='1'?'installed DEB':'extracted DEB',exe)
 }
}finally{rmSync(scratch,{recursive:true,force:true})}
