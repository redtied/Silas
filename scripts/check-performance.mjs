// Native Windows/Linux actual Silas benchmark. Uses synthetic profile and loopback pages.
// Memory guard deliberately stops rather than paging the owner's machine.
import { spawn, execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, realpathSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir, freemem, totalmem, availableParallelism } from 'node:os'
import { join, resolve, relative, isAbsolute, sep } from 'node:path'
import net from 'node:net'
import http from 'node:http'
import assert from 'node:assert/strict'

if (process.argv.includes('--help')) { console.log('SILAS_QA_MAX_TABS=1..50, SILAS_QA_EXE=optional executable, SILAS_QA_APP=optional dev app, SILAS_QA_CYCLES=1..20, SILAS_QA_HOLD_SECONDS=0..600, SILAS_QA_PROFILE_SLEEP=1; npm run check:performance (synthetic profiles, loopback pages, RAM safety guard)'); process.exit(0) }
const windows = process.platform === 'win32', linux = process.platform === 'linux'
if (!windows && !linux) throw Error('Native Windows/Linux benchmark only')
const limit = Number(process.env.SILAS_QA_MAX_TABS || 50)
assert(Number.isInteger(limit) && limit >= 1 && limit <= 50)
const cycles=Number(process.env.SILAS_QA_CYCLES||3),holdSeconds=Number(process.env.SILAS_QA_HOLD_SECONDS||0)
assert(Number.isInteger(cycles)&&cycles>=1&&cycles<=20&&Number.isInteger(holdSeconds)&&holdSeconds>=0&&holdSeconds<=600)
const MiB = 1048576, cores=availableParallelism()
const readNumber = file => { try { const n=Number(readFileSync(file,'utf8').trim());return Number.isFinite(n)?n:Infinity } catch { return Infinity } }
const cgMax = linux ? readNumber('/sys/fs/cgroup/memory.max') : Infinity
const totalMiB = Math.round(Math.min(totalmem(),cgMax)/MiB)
const free = () => {
 let available=freemem()
 if(linux){try { const m=readFileSync('/proc/meminfo','utf8').match(/^MemAvailable:\s+(\d+)/m);if(m)available=Number(m[1])*1024 }catch{}
  if(Number.isFinite(cgMax))available=Math.min(available,Math.max(0,cgMax-readNumber('/sys/fs/cgroup/memory.current')))
 }
 return Math.round(available/MiB)
}
const startupFloor=900, addFloor=750, emergencyFloor=480
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
const result={system:{platform:process.platform,totalMiB,cores,initialFreeMiB:free(),privateMetric:windows?'private committed (Windows)':'private resident anonymous (Linux)'}, stages:[], limits:[], checks:{}, workload:'loopback light pages; 4 MiB touched buffer + 200 DOM rows + small 250ms timer per page; same origin, not real website stress'}
if(free()<startupFloor){result.limits.push('insufficient available RAM before start');console.log(JSON.stringify(result));process.exit(0)}
const profile=mkdtempSync(join(tmpdir(),'silas-perf-actual-'))
const sockets=new Set(), visits=new Map();let blocked=false, exited=false, proc, endpoint, guard
const server=http.createServer((q,r)=>{
 if(q.url.startsWith('/favicon')){r.writeHead(204).end();return}
 const n=q.url.match(/^\/page\/(\d{1,3})$/)?.[1];if(!n){r.writeHead(404).end();return}
 visits.set(n,(visits.get(n)||0)+1)
 r.setHeader('content-type','text/html');r.setHeader('Cache-Control','no-store')
 r.end(`<!doctype html><meta charset=utf-8><title>Silas performance fixture ${n}</title><style>body{font:16px sans-serif}p{height:20px}</style><main></main><script>window.qaBuffer=new Uint8Array(4*1024*1024);for(let i=0;i<qaBuffer.length;i+=4096)qaBuffer[i]=i%255;const frag=document.createDocumentFragment();for(let i=0;i<200;i++){const p=document.createElement('p');p.textContent='Synthetic test row '+i;frag.append(p)}document.querySelector('main').append(frag);window.qaReady=true;window.qaTicks=0;setInterval(()=>{let a=0;for(let i=0;i<2500;i++)a+=i;window.qaTicks++;window.qaLast=a},250);</script>`)
})
server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s))})
await new Promise(r=>server.listen(0,'127.0.0.1',r));const lp=server.address().port
const url=n=>`http://127.0.0.1:${lp}/page/${n}`
const reserve=net.createServer();await new Promise(r=>reserve.listen(0,'127.0.0.1',r));const port=reserve.address().port;await new Promise(r=>reserve.close(r))
endpoint=`http://127.0.0.1:${port}`
const executable=process.env.SILAS_QA_EXE ? resolve(process.env.SILAS_QA_EXE) : process.execPath
const launchArgs=process.env.SILAS_QA_EXE ? (process.env.SILAS_QA_APP ? [resolve(process.env.SILAS_QA_APP)] : []) : [resolve('scripts/start-encrypted.mjs')]
proc=spawn(executable,[...launchArgs,'--user-data-dir='+profile,'--remote-debugging-address=127.0.0.1','--remote-debugging-port='+port],{stdio:['ignore','pipe','pipe'],windowsHide:true,detached:linux,env:{...process.env}})
proc.stdout.on('data',b=>{for(const l of String(b).split('\n'))if(l.startsWith('[blocker] engine'))console.log(l.slice(0,200))});proc.stderr.resume();proc.on('exit',()=>exited=true)
const stopOwn=()=>{if(proc?.pid&&!exited){if(windows)spawn('taskkill',['/PID',String(proc.pid),'/T','/F'],{windowsHide:true,stdio:'ignore'});else try{process.kill(-proc.pid,'SIGTERM')}catch{}}}
guard=setInterval(()=>{if(free()<emergencyFloor&&!blocked){blocked=true;result.limits.push('emergency available-memory floor reached');console.log('RAM guard: stopping synthetic workload');stopOwn()}},1000)
async function list(){try{return await(await fetch(endpoint+'/json/list',{signal:AbortSignal.timeout(2000)})).json()}catch{return[]}}
async function command(t,method,params={}){const ws=new WebSocket(t.webSocketDebuggerUrl);try{return await new Promise((ok,no)=>{const timeout=setTimeout(()=>no(Error('CDP timeout')),15000);ws.onerror=()=>{clearTimeout(timeout);no(Error('CDP error'))};ws.onopen=()=>ws.send(JSON.stringify({id:1,method,params}));ws.onmessage=m=>{const x=JSON.parse(m.data);if(x.id===1){clearTimeout(timeout);if(x.error||x.result?.exceptionDetails)no(Error('CDP operation failed: '+String(x.error?.message??x.result?.exceptionDetails?.text??'unknown')));else ok(x.result)}}})}finally{ws.close()}}
async function ev(t,expression){const r=await command(t,'Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});return r?.result?.value}
async function waitFor(f,ms=20000){const end=Date.now()+ms;while(Date.now()<end){if(blocked||exited)throw Error('Synthetic process stopped by guard or exited');try{const x=await f();if(x)return x}catch{}await sleep(250)}throw Error('QA condition unavailable')}
const target=(pred,ready,ms)=>waitFor(async()=>{for(const t of await list())if(pred(t)){if(!ready||await ev(t,ready))return t}},ms)
const ticks=linux?Number(execFileSync('getconf',['CLK_TCK'],{encoding:'utf8'}).trim()):0
function snap(){
 if(linux){
  const all=[]
  for(const name of readdirSync('/proc'))if(/^\d+$/.test(name))try{const stat=readFileSync('/proc/'+name+'/stat','utf8'),f=stat.slice(stat.lastIndexOf(')')+2).split(' ');all.push({pid:Number(name),ppid:Number(f[1]),cpu:(Number(f[11])+Number(f[12]))/ticks})}catch{}
  const ids=new Set([proc.pid]);let changed=true;while(changed){changed=false;for(const p of all)if(ids.has(p.ppid)&&!ids.has(p.pid)){ids.add(p.pid);changed=true}}
  const rows=[];for(const p of all.filter(p=>ids.has(p.pid)))try{const t=readFileSync('/proc/'+p.pid+'/status','utf8'),v=name=>Number(t.match(new RegExp('^'+name+':\\s+(\\d+)','m'))?.[1]||0)*1024;rows.push({pid:p.pid,cpu:p.cpu,ws:v('VmRSS'),private:v('RssAnon')})}catch{}
  assert(rows.length>1,'browser process not present');return {now:Date.now(),rows,free:free()}
 }
 const query=`$ErrorActionPreference='Stop'; $p=Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId; $ids=[Collections.Generic.HashSet[int]]::new(); [void]$ids.Add(${Number(proc.pid)}); do { $before=$ids.Count; foreach($x in $p){if($ids.Contains([int]$x.ParentProcessId)){[void]$ids.Add([int]$x.ProcessId)}} }while($ids.Count -gt $before); $rows=@(Get-Process -Id @($ids) -ErrorAction SilentlyContinue | ForEach-Object {[pscustomobject]@{pid=$_.Id;cpu=[double]$_.CPU;ws=[long]$_.WorkingSet64;private=[long]$_.PrivateMemorySize64}}); ConvertTo-Json -Compress -InputObject $rows`
 const now=Date.now();const rows=JSON.parse(execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',query],{encoding:'utf8',windowsHide:true,timeout:12000}));assert(Array.isArray(rows)&&rows.length>1,'browser process not present');return {now,rows,free:free()}
}
async function measure(label,count,settle=1800){await sleep(settle);if(blocked)throw Error('RAM guard');const a=snap();await sleep(3000);const b=snap();const old=new Map(a.rows.map(x=>[x.pid,x.cpu]));let cpu=0;for(const x of b.rows)if(old.has(x.pid))cpu+=Math.max(0,x.cpu-old.get(x.pid));const seconds=(b.now-a.now)/1000;const stat={label,tabs:count,processes:b.rows.length,privateMiB:Math.round(b.rows.reduce((n,x)=>n+x.private,0)/MiB),workingSetMiB:Math.round(b.rows.reduce((n,x)=>n+x.ws,0)/MiB),systemCpuPct:Math.round(1000*cpu/seconds/cores)/10,systemAvailableMiB:b.free};result.stages.push(stat);console.log('PERF '+JSON.stringify(stat));return stat}
const tabs=async h=>ev(h,"Array.from(document.querySelectorAll('.tab[data-id]')).map(x=>({id:Number(x.dataset.id),active:x.classList.contains('active'),sleeping:x.classList.contains('sleeping')}))")
async function chooseSleep(h,id){await ev(h,`window.silas.tabsMenu(${id},80,35)`);const c=await target(t=>/renderer\/ctx\.html/.test(t.url),"!!window.silasCtx && !!document.querySelector('.menu')",15000);await ev(c,"window.silasCtx.action('tab-sleep')");await waitFor(async()=> (await tabs(h)).some(x=>x.id===id&&x.sleeping),15000)}
let h, firstId
try{
 h=await target(t=>/renderer\/index\.html/.test(t.url),"typeof window.silas==='object'",60000)
 await measure('welcome after start (no signed-in profile)',0); await measure('welcome settled idle',0,23000); await ev(h,'window.silas.onState(x=>window.qaPerfState=x)')
 const w=await target(t=>/startpage\/welcome\.html/.test(t.url),"typeof bridge!=='undefined'&&typeof S!=='undefined'&&!!S.number",60000)
 await ev(w,'bridge.silasConfirmCall(S.number.replace(/\\D/g,"").slice(-4)).then(x=>Boolean(x))');await sleep(2500)
 await ev(h,"window.silas.createProfile('Performance QA','privacy')")
 await target(t=>t.url.includes('/startpage/index.html'),"document.visibilityState==='visible'&&document.readyState==='complete'",45000)
 await measure('active profile start page after start',0); await measure('active profile start page settled idle',0,23000); await ev(h,'window.silas.navigate('+JSON.stringify(url(1))+')');const first=await target(t=>t.url===url(1),'window.qaReady===true',40000)
 firstId=(await tabs(h)).find(x=>x.active).id;await ev(first,'scrollTo(0,600)');await sleep(250);await measure('1 live tab',1)
 const milestones=new Set([5,10,30,50,limit]);let n=1
 for(let i=2;i<=limit;i++){
  if(free()<addFloor){result.limits.push(`available RAM below ${addFloor} MiB at ${n} tabs; refused further load`);break}
  await ev(h,'window.silas.newTab('+JSON.stringify(url(i))+')');await target(t=>t.url===url(i),'window.qaReady===true',30000);n=i
  if(milestones.has(n))await measure(`${n} live tabs`,n)
 }
 if(n>1&&!result.stages.some(x=>x.tabs===n))await measure(`${n} live tabs (RAM limited)`,n)
 result.checks.opened=n
 if(n>1){
  const all=await tabs(h);const active=all.find(x=>x.active).id
  for(const t of all.filter(x=>x.id!==active))await chooseSleep(h,t.id)
  const s=await tabs(h);assert.equal(s.filter(x=>x.sleeping).length,n-1);assert.equal(s.find(x=>x.active).id,active)
  const sites=(await list()).filter(t=>t.url.startsWith(`http://127.0.0.1:${lp}/page/`));assert.equal(sites.length,1)
  await measure(`${n-1} asleep, 1 live`,n)
  await ev(h,`window.silas.select(${firstId})`);const t=await target(x=>x.url===url(1),'window.qaReady===true',35000);await waitFor(async()=>await ev(t,'Math.abs(scrollY-600)<30'),10000);assert((visits.get('1')||0)>=2);result.checks.sleepWake=true
  await measure('one tab woke',n)
  for(const z of (await tabs(h)).filter(x=>x.id!==firstId))await ev(h,`window.silas.close(${z.id})`)
  await waitFor(async()=> (await tabs(h)).length===1);await measure('after closing back to 1',1,4000)
 }
 if(n>1 && free()>=addFloor+100){
  const firstProfile=await ev(h,'window.qaPerfState?.activeProfileId')
  if(Number.isInteger(firstProfile)){
   await ev(h,"window.silas.createProfile('Performance QA second','privacy')")
   await waitFor(async()=>{const id=await ev(h,'window.qaPerfState?.activeProfileId');return Number.isInteger(id)&&id!==firstProfile})
   const second=await ev(h,'window.qaPerfState.activeProfileId');await target(t=>t.url.includes('/startpage/index.html'),"document.visibilityState==='visible'&&document.readyState==='complete'",40000)
   await ev(h,'window.silas.navigate('+JSON.stringify(url(101))+')');await target(t=>t.url===url(101),'window.qaReady===true',35000)
   let opened=1
   for(let i=102;i<=105&&free()>=addFloor;i++){await ev(h,'window.silas.newTab('+JSON.stringify(url(i))+')');await target(t=>t.url===url(i),'window.qaReady===true',30000);opened++}
   await measure('two profiles, '+(opened+1)+' live fixture tabs',opened+1)
   const secondActive=await ev(h,'window.qaPerfState.activeId');assert(Number.isInteger(secondActive),'second active tab missing')
   await ev(h,`window.silas.selectProfile(${firstProfile})`);await waitFor(async()=>await ev(h,`window.qaPerfState?.activeProfileId===${firstProfile}`),30000);await target(t=>t.url===url(1),"window.qaReady===true && document.visibilityState===\"visible\"",30000)
   result.checks.twoProfiles=true
   await ev(h,`window.silas.selectProfile(${second})`);await waitFor(async()=>await ev(h,`window.qaPerfState?.activeProfileId===${second}`),30000);assert.equal(await ev(h,'window.qaPerfState.activeId'),secondActive,'profile switch must preserve the selected tab');result.checks.secondActivePreserved=true;
   if(process.env.SILAS_QA_PROFILE_SLEEP==='1'){
    const activePage=await target(t=>t.url===url(100+opened),'window.qaReady===true',30000);await ev(activePage,'scrollTo(0,420)');await waitFor(async()=>Math.abs(await ev(activePage,'scrollY')-420)<30);
    await ev(h,`window.silas.selectProfile(${firstProfile})`);await waitFor(async()=>await ev(h,`window.qaPerfState.activeProfileId===${firstProfile}`));await ev(h,'window.silas.newTab()');
    const mgr=await target(t=>t.url.includes('/startpage/index.html'),"document.visibilityState==='visible' && typeof window.silasStart?.managerSleepCall==='function'",35000);
    const mgrId=await ev(h,'window.qaPerfState.activeId');assert.equal(await ev(mgr,`window.silasStart.managerSleepCall(${firstProfile})`),false,'active profile must refuse sleep');
    assert.equal(await ev(mgr,`window.silasStart.managerSleepCall(${second})`),true,'inactive profile should sleep');
    assert.equal(await ev(mgr,`window.silasStart.managerDataCall().then(x=>x.lines.find(p=>p.id===${second})?.state)`),'sleeping');
    await waitFor(async()=>!(await list()).some(t=>t.url.startsWith(`http://127.0.0.1:${lp}/page/10`)&&t.url!==url(1)),20000);
    await measure('second profile asleep (first active)',2);
    await ev(h,`window.silas.close(${mgrId})`);await waitFor(async()=>await ev(h,'window.qaPerfState.tabs.length===1'));await ev(h,`window.silas.selectProfile(${second})`);await waitFor(async()=>await ev(h,`window.qaPerfState.activeProfileId===${second} && window.qaPerfState.tabs.length===${opened}`),35000);
    const restored=await target(t=>t.url===url(100+opened),'window.qaReady===true',35000);await waitFor(async()=>Math.abs(await ev(restored,'scrollY')-420)<30,10000);assert.equal(await ev(h,`window.qaPerfState.tabs.find(x=>x.id===window.qaPerfState.activeId)?.url===${JSON.stringify(url(100+opened))}`),true,'profile wake must restore last active address');result.checks.profileSleepWake=true;await measure('second profile restored',opened+1);
   }
   // Close SECOND synthetic profile's background tabs, keeping one; first profile stays independent.
   const current=await ev(h,'window.qaPerfState.tabs.map(x=>({id:x.id}))'),keep=await ev(h,'window.qaPerfState.activeId');for(const z of current.filter(t=>t.id!==keep))await ev(h,`window.silas.close(${z.id})`)
   await waitFor(async()=>await ev(h,'window.qaPerfState.tabs.length===1'));await ev(h,`window.silas.selectProfile(${firstProfile})`);await waitFor(async()=>await ev(h,`window.qaPerfState.activeProfileId===${firstProfile}`))
  }
 }
 if(n>1 && free()>=addFloor+100){
  const cycleBaseline=await ev(h,'window.qaPerfState.tabs.length');assert.equal(cycleBaseline,1,'return to first profile with one tab before cycles');assert.equal(await ev(h,'window.qaPerfState.activeId'),firstId);result.checks.cycleBaseline=cycleBaseline
  for(let round=1;round<=cycles&&free()>=addFloor+100;round++){
   let k=0;for(let i=1;i<=5&&free()>=addFloor;i++){const u=url(110+round*10+i);await ev(h,'window.silas.newTab('+JSON.stringify(u)+')');await target(t=>t.url===u,'window.qaReady===true',30000);k++}
   for(const z of (await ev(h,'window.qaPerfState.tabs.map(x=>({id:x.id}))')).filter(z=>z.id!==firstId))await ev(h,`window.silas.close(${z.id})`)
   await waitFor(async()=>await ev(h,'window.qaPerfState.tabs.length')===cycleBaseline);await measure('open-close cycle '+round+' ('+k+' tabs)',cycleBaseline,4000);result.checks.cyclesCompleted=round
  }
 }
 if(holdSeconds>0){await measure('before sustained idle',await ev(h,'window.qaPerfState.tabs.length'));await sleep(holdSeconds*1000);await measure('after '+holdSeconds+'s sustained idle',await ev(h,'window.qaPerfState.tabs.length'));result.checks.sustainedIdleSeconds=holdSeconds}
 if((result.checks.cyclesCompleted||0)<cycles)result.limits.push('requested open-close cycles not completed: RAM/fixture limits');
 if(process.env.SILAS_QA_PROFILE_SLEEP==='1'&&!result.checks.profileSleepWake)result.limits.push('requested whole-profile sleep check not completed');
 result.checks.completed=true
}catch(e){result.error=String(e.message);if(!blocked)process.exitCode=1;console.log('BENCHMARK '+result.error)}
finally{clearInterval(guard);for(const socket of sockets)socket.destroy();server.close();try{const info=await(await fetch(endpoint+'/json/version',{signal:AbortSignal.timeout(2000)})).json();await command(info,'Browser.close')}catch{};await sleep(1000);if(!exited&&proc?.pid){stopOwn();for(let i=0;i<30&&!exited;i++)await sleep(100);if(linux&&!exited)try{process.kill(-proc.pid,'SIGKILL')}catch{}};if(exited){const base=realpathSync(tmpdir()),targetPath=realpathSync(profile),rel=relative(base,targetPath);if(!isAbsolute(rel)&&!rel.includes(sep)&&rel.startsWith('silas-perf-actual-'))try{rmSync(targetPath,{recursive:true,force:true,maxRetries:3,retryDelay:100})}catch{result.limits.push('synthetic profile cleanup pending')}};result.system.finalFreeMiB=free();console.log(JSON.stringify(result))}
