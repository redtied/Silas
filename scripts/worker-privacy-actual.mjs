import {spawn} from "node:child_process";
import {mkdtempSync,writeFileSync,rmSync,realpathSync,readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve,relative,isAbsolute,sep} from "node:path";
import net from "node:net";
import http from "node:http";
import assert from "node:assert/strict";
const profile=mkdtempSync(join(tmpdir(),"silas-worker-privacy-actual-"));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let firstPartyHttp=false, thirdPartyHttp=false, foreignHits=0, sharedHits=0, destinationReferrer;
const sockets=new Set();
let localPort;
const local=()=> 'http://127.0.0.1:'+localPort;
const foreign=()=> 'http://localhost:'+localPort;
const strictBody=()=>'<html><title>Strict checks</title><script>window.qa={own:false,foreign:false,redirect:false,ownFrame:false,foreignFrame:false,done:false};addEventListener("message",e=>{if(e.data==="own-frame")qa.ownFrame=true;if(e.data?.qa||e.data==="foreign-cache")qa.foreignFrame=true});(async()=>{qa.own=await fetch("/own").then(r=>r.ok).catch(()=>false);qa.foreign=await fetch("'+foreign()+'/foreign-check").then(r=>r.ok).catch(()=>false);qa.redirect=await fetch("/redirect-cross").then(r=>r.ok).catch(()=>false);qa.done=true})()</script><iframe src="/own-frame"></iframe><iframe src="'+foreign()+'/foreign-frame"></iframe><iframe src="'+foreign()+'/cached-frame"></iframe><img src="'+foreign()+'/foreign-image"></html>';
const server=http.createServer((q,r)=>{
 r.setHeader('content-type','text/html');r.setHeader('Cache-Control','no-store');
 if(q.url?.startsWith('/shared-probe.js')){sharedHits++;r.setHeader('content-type','application/javascript');r.end('onconnect=e=>e.ports[0].postMessage("worker-ok")');return}
 if(q.url==='/dedicated-probe.js'){r.setHeader('content-type','application/javascript');r.end('postMessage("dedicated-ok")');return}
 if(q.url==='/probe-child'){r.end('<title>Child</title><script>window.firstShared=typeof SharedWorker</script>');return}
 if(q.url==='/worker-probe'){r.end('<title>Worker probe</title><script>window.firstShared=typeof SharedWorker</script><iframe src="/probe-child"></iframe>');return}
 if(q.url?.startsWith('/ref-source')){r.end('<title>Source</title><a id="cross" href="'+foreign()+'/ref-dest" referrerpolicy="unsafe-url">Cross</a><a id="same" href="/ref-dest" referrerpolicy="unsafe-url">Same</a><a id="none" href="'+foreign()+'/ref-dest" rel="noreferrer">None</a>');return}
 if(q.url==='/ref-dest'){destinationReferrer=q.headers.referer??'';r.end('<title>Referrer destination</title><script>window.firstReferrer=document.referrer</script>');return}
 if(q.url==='/seed'){
  r.setHeader('Set-Cookie',['qa_visible_third=synthetic-cookie; Path=/; Secure; SameSite=None; Max-Age=3600','qa_http_only_third=synthetic-http-only; Path=/; Secure; HttpOnly; SameSite=None; Max-Age=3600']);
  r.end('<!doctype html><title>First party seed</title><script>localStorage.setItem("qa-storage","synthetic")</script>');return;
 }
 if(q.url==='/first'){firstPartyHttp=(q.headers.cookie||'').includes('qa_http_only_third=synthetic-http-only');r.end('<!doctype html><title>First party check</title>');return}
 if(q.url==='/frame'||q.url==='/foreign-frame'){thirdPartyHttp=(q.headers.cookie||'').includes('qa_http_only_third=synthetic-http-only');if(q.url==='/foreign-frame')foreignHits++;r.end('<!doctype html><script>parent.postMessage({qa:true,cookie:document.cookie.includes("qa_visible_third=synthetic-cookie"),storage:localStorage.getItem("qa-storage")==="synthetic"},"*")</script>');return}
 if(q.url==='/embed'){r.end('<!doctype html><title>Embed check</title><script>addEventListener("message",e=>{if(e.origin==="'+foreign()+'"&&e.data.qa)window.qa=e.data})</script><iframe src="'+foreign()+'/frame"></iframe>');return}
 if(q.url==='/own'){r.end('same origin');return}
 if(q.url==='/own-frame'){r.end('<script>parent.postMessage("own-frame","*")</script>');return}
 if(q.url==='/redirect-cross'){r.writeHead(302,{Location:foreign()+'/foreign-check'}).end();return}
 if(q.url==='/foreign-check'||q.url==='/foreign-image'||q.url==='/cached-frame'){foreignHits++;r.setHeader('Access-Control-Allow-Origin','*');r.end('foreign');return}
 if(q.url==='/strict-check'){r.end(strictBody());return}
 if(q.url==='/worker-a.js'){r.setHeader('content-type','application/javascript');r.end("self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',e=>{if(new URL(e.request.url).pathname==='/offline-strict')e.respondWith(new Response("+JSON.stringify(strictBody())+",{headers:{'content-type':'text/html'}}))})");return}
 if(q.url==='/worker-b.js'){r.setHeader('content-type','application/javascript');r.end("self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',e=>{if(new URL(e.request.url).pathname==='/cached-frame')e.respondWith(new Response("+JSON.stringify('<script>parent.postMessage("foreign-cache","*")</script>')+",{headers:{'content-type':'text/html'}}))})");return}
 r.end('fixture');
});
server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));});
await new Promise(r=>server.listen(0,'127.0.0.1',r));localPort=server.address().port;
const url=local()+'/';
const first=foreign()+'/';
const reserve=net.createServer();await new Promise(r=>reserve.listen(0,"127.0.0.1",r));const port=reserve.address().port;await new Promise(r=>reserve.close(r));
let proc,exited=false;const endpoint="http://127.0.0.1:"+port;
function launch(){exited=false;proc=spawn(process.execPath,[resolve("scripts/start-encrypted.mjs"),"--user-data-dir="+profile,"--remote-debugging-address=127.0.0.1","--remote-debugging-port="+port],{stdio:["ignore","pipe","pipe"],windowsHide:true,env:{...process.env}});proc.stdout.on("data",b=>{for(const l of String(b).split("\n"))if(l.startsWith("[blocker] engine")||l.startsWith("[blocker] filters"))console.log(l.slice(0,200))});proc.stderr.resume();proc.on("exit",()=>exited=true)}
launch();
const results={local:{},publicSites:[]};
async function list(){try{return await(await fetch(endpoint+"/json/list",{signal:AbortSignal.timeout(2000)})).json()}catch{return[]}}
async function command(t,method,params={}){const ws=new WebSocket(t.webSocketDebuggerUrl);try{return await new Promise((ok,no)=>{const timeout=setTimeout(()=>no(Error("CDP timeout")),30000);ws.onerror=()=>{clearTimeout(timeout);no(Error("CDP error"))};ws.onopen=()=>ws.send(JSON.stringify({id:1,method,params}));ws.onmessage=m=>{const x=JSON.parse(m.data);if(x.id===1){clearTimeout(timeout);if(x.error||x.result?.exceptionDetails)no(Error("CDP expression failed: "+String(x.error?.message??x.result?.exceptionDetails?.exception?.description??"unknown").split("\n")[0].replace(/\b\d{7,}\b/g,"[redacted]")));else ok(x.result)}}})}finally{ws.close()}}
async function ev(t,expression){const r=await command(t,"Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});return r?.result?.value}
async function target(pred,ready,seconds=50){const end=Date.now()+seconds*1000;while(Date.now()<end){if(exited)throw Error("Browser exited");for(const t of await list())if(pred(t)){try{if(!ready||await ev(t,ready))return t}catch{}}await sleep(600)}throw Error("Target unavailable; "+JSON.stringify((await list()).map(t=>({type:t.type,url:t.url===url?"fixture":t.url.includes("startpage")?"internal-start":t.url.includes("renderer")?"header":t.url.startsWith("http")?"http-other":"other"}))))}
try{
let h=await target(t=>/renderer\/index\.html/.test(t.url),"typeof window.silas==='object'",60);
const w=await target(t=>/startpage\/welcome\.html/.test(t.url),"typeof bridge !== 'undefined' && typeof S !== 'undefined' && !!S.number");
await ev(w,'bridge.silasConfirmCall(S.number.replace(/\\D/g,"").slice(-4)).then(x=>Boolean(x))');await sleep(3500);
await ev(h,"window.silas.createProfile('Third party cookies QA','privacy')");
await target(t=>t.url.includes('/startpage/index.html'),"document.visibilityState==='visible' && document.readyState==='complete'",45);
const initialStart=await target(t=>t.url.includes('/startpage/index.html'),"document.visibilityState==='visible' && typeof window.silasStart?.profiles==='function'",35);const profileId=await ev(initialStart,"window.silasStart.profiles().then(x=>x.activeId)");assert.ok(profileId>0);
async function restart(){
 const info=await(await fetch(endpoint+"/json/version",{signal:AbortSignal.timeout(2000)})).json();try{await command(info,'Browser.close')}catch{}
 for(let k=0;k<60&&!exited;k++)await sleep(250);if(!exited)throw Error('Synthetic app did not stop gracefully');
 launch();h=await target(t=>/renderer\/index\.html/.test(t.url),"typeof window.silas==='object'",60);
 await ev(h,`window.silas.selectProfile(${profileId})`);await sleep(1100);await ev(h,'window.silas.newTab()');await target(t=>t.url.includes('/startpage/index.html'),"document.visibilityState==='visible' && document.readyState==='complete'",45);
 assert.equal(await ev(h,"!!document.querySelector('.workerRestart')"),false);console.log('PASS synthetic app restarted, saved worker setting active');
}

await ev(h,'window.silas.navigate('+JSON.stringify(first+'seed')+')');
await target(t=>t.url===first+'seed',"document.title==='First party seed'",30);
await ev(h,'window.silas.navigate('+JSON.stringify(first+'first')+')');
const top=await target(t=>t.url===first+'first',"document.title==='First party check'",30);
results.firstParty={http:firstPartyHttp,cookie:await ev(top,"document.cookie.includes('qa_visible_third=synthetic-cookie')"),storage:await ev(top,"localStorage.getItem('qa-storage')==='synthetic'")};
assert.deepEqual(results.firstParty,{http:true,cookie:true,storage:true});
// Establish a same-origin service worker on the foreign site's normal top document.
assert.equal(await ev(top,"(async()=>{await navigator.serviceWorker.register('/worker-b.js');await navigator.serviceWorker.ready;return true})()"),true)
await ev(h,'window.silas.navigate('+JSON.stringify(url+'embed')+')');
const embedded=await target(t=>t.url===url+'embed',"document.title==='Embed check' && window.qa?.qa===true",30);
results.baseline={http:thirdPartyHttp,...await ev(embedded,"window.qa")};
assert.equal(results.baseline.http,true);assert.equal(results.baseline.cookie,true);assert.equal(results.baseline.storage,false);
console.log('PASS ordinary Privacy baseline retains functionality; cross-site cookie observed');
async function toggleOption(key,enable){
  const strict=key==='strictIsolation';
  assert(strict||key==='blockSharedWorker','unknown QA option');
  const matchesToggle=strict
    ? "[...document.querySelectorAll('.row')].some(r=>r.innerText.includes(tr('sprof.strictIsolationToggle'))&&r.querySelector('button.toggle'))"
    : "[...document.querySelectorAll('.row')].some(r=>r.innerText.includes(tr('sprof.sharedWorkerToggle'))&&r.querySelector('button.toggle'))";
  const readToggle=strict
    ? "[...document.querySelectorAll('.row')].find(r=>r.innerText.includes(tr('sprof.strictIsolationToggle'))&&r.querySelector('button.toggle')).querySelector('button.toggle').getAttribute('aria-pressed')==='true'"
    : "[...document.querySelectorAll('.row')].find(r=>r.innerText.includes(tr('sprof.sharedWorkerToggle'))&&r.querySelector('button.toggle')).querySelector('button.toggle').getAttribute('aria-pressed')==='true'";
  const clickToggle=strict
    ? "[...document.querySelectorAll('.row')].find(r=>r.innerText.includes(tr('sprof.strictIsolationToggle'))&&r.querySelector('button.toggle')).querySelector('button.toggle').click()"
    : "[...document.querySelectorAll('.row')].find(r=>r.innerText.includes(tr('sprof.sharedWorkerToggle'))&&r.querySelector('button.toggle')).querySelector('button.toggle').click()";
  const readSetting=strict
    ? "(async()=>{const v=await window.silasStart.profiles();const data=await window.silasStart.profile(v.activeId);return data?.profile?.strictIsolation===true})()"
    : "(async()=>{const v=await window.silasStart.profiles();const data=await window.silasStart.profile(v.activeId);return data?.profile?.blockSharedWorker===true})()";
  await ev(h,"window.silas.newTab()");
  const old=await target(t=>t.url.includes('/startpage/index.html'),"document.visibilityState==='visible' && document.readyState==='complete' && typeof window.silasStart?.profileSettings==='function'",35);
  await ev(old,"(async()=>{const v=await window.silasStart.profiles();window.silasStart.profileSettings(v.activeId)})()");
  const editor=await target(t=>t.url.includes('/startpage/profile.html'),"document.readyState==='complete' && typeof S!=='undefined' && !!S.draft",30);
  await ev(editor,"document.querySelector('[data-r=fingerprint]').click()");
  const ready=await target(t=>t.id===editor.id,matchesToggle,30);
  const oldToggle=await ev(ready,readToggle);
  assert.equal(oldToggle,!enable);
  await ev(ready,clickToggle);
  await ev(ready,"document.querySelector('#right button.main').click()");
  const fresh=await target(t=>t.id!==old.id&&t.url.includes('/startpage/index.html'),"document.visibilityState==='visible' && document.readyState==='complete'",50);
  const actual=await ev(fresh,readSetting);
  assert.equal(actual,enable);
  await sleep(350);
  try{const open=(await list()).find(t=>t.id===ready.id);if(open)await ev(open,"O.closeSmoothly()")}catch{}
  console.log('PASS actual profile editor '+(enable?'enabled':'disabled')+' '+key);
}
async function workerProbe(expected){
 await ev(h,'window.silas.navigate('+JSON.stringify(url+'worker-probe')+')');
 const p=await target(t=>t.url===url+'worker-probe',"document.readyState==='complete' && document.querySelector('iframe').contentWindow.firstShared!==undefined",35);
 const before=sharedHits;
 const result=await ev(p,`(async()=>{const r={top:typeof SharedWorker,first:window.firstShared,frame:document.querySelector('iframe').contentWindow.firstShared};if(typeof SharedWorker==='function')r.shared=await new Promise((ok,no)=>{const w=new SharedWorker('/shared-probe.js?'+Math.random());w.port.onmessage=e=>{w.port.close();ok(e.data)};w.onerror=no;setTimeout(()=>no(Error('shared timeout')),3000)});r.dedicated=await new Promise((ok,no)=>{const w=new Worker('/dedicated-probe.js');w.onmessage=e=>{w.terminate();ok(e.data)};w.onerror=no});return r})()`);
 for(const field of ['top','first','frame'])assert.equal(result[field],expected?'function':'undefined');assert.equal(result.dedicated,'dedicated-ok');if(expected)assert.equal(result.shared,'worker-ok');else assert.equal(sharedHits,before);console.log('PASS SharedWorker '+(expected?'enabled':'blocked')+' in actual top and iframe; dedicated OK');
}
async function referrerProbe(strict){
 const source=url+'ref-source?synthetic=private';
 for(const [id,dest,expectedHttp,expectedDom] of [['cross',first+'ref-dest',strict?'':url,strict?'':url],['same',url+'ref-dest',source,source],['none',first+'ref-dest','','']]){
  await ev(h,'window.silas.navigate('+JSON.stringify(source)+')');const p=await target(t=>t.url===source,"!!document.querySelector('#'+"+JSON.stringify(id)+")",25);
  await ev(p,`document.getElementById(${JSON.stringify(id)}).click()`);const d=await target(t=>t.url===dest,"document.title==='Referrer destination'",25);
  const readFirst=await ev(d,'window.firstReferrer'),readNow=await ev(d,'document.referrer'); console.log('referrer control',JSON.stringify({strict,id,http:destinationReferrer,dom:readFirst}));
  assert.equal(destinationReferrer,expectedHttp,`HTTP ${strict} ${id}`);assert.equal(readFirst,expectedDom,`first inline DOM ${strict} ${id}`);assert.equal(readNow,expectedDom,`DOM ${strict} ${id}`);
 }
 console.log('PASS referrer top-level explicit link: cross-site path removed, same-origin and no-referrer retained');
}
await workerProbe(true);await referrerProbe(false);
await toggleOption('blockSharedWorker',true);assert.equal(await ev(h,"!!document.querySelector('.workerRestart')"),true);await workerProbe(true);await restart();await workerProbe(false);
await toggleOption('strictIsolation',true);assert.equal(await ev(h,"!!document.querySelector('.workerRestart')"),false);await workerProbe(false);await referrerProbe(true);
await toggleOption('blockSharedWorker',false);await workerProbe(false);
await ev(h,'window.silas.navigate('+JSON.stringify(first+'first')+')');
await target(t=>t.url===first+'first',"document.title==='First party check'",30);
assert.equal(firstPartyHttp,true);
let before=foreignHits;
await ev(h,'window.silas.navigate('+JSON.stringify(url+'strict-check')+')');
const strict=await target(t=>t.url===url+'strict-check',"window.qa?.done===true && window.qa.ownFrame===true",35);
await sleep(1800);
results.strict={...await ev(strict,"window.qa"),foreignHits:foreignHits-before};
assert.deepEqual(results.strict,{own:true,foreign:false,redirect:false,ownFrame:true,foreignFrame:false,done:true,foreignHits:0});
console.log('PASS strict: same-origin resources/frame work, foreign requests, redirects, frames and cookies blocked');
assert.equal(await ev(strict,"(async()=>{await navigator.serviceWorker.register('/worker-a.js');await navigator.serviceWorker.ready;return true})()"),true);
await sleep(600);before=foreignHits;
await ev(h,'window.silas.navigate('+JSON.stringify(url+'offline-strict')+')');
const offline=await target(t=>t.url===url+'offline-strict',"window.qa?.done===true && window.qa.ownFrame===true",40);
await sleep(1800);
results.offline={...await ev(offline,"window.qa"),controlled:await ev(offline,"!!navigator.serviceWorker.controller"),foreignHits:foreignHits-before};
assert.deepEqual(results.offline,{own:true,foreign:false,redirect:false,ownFrame:true,foreignFrame:false,done:true,controlled:true,foreignHits:0});
console.log('PASS offline SW-generated parent: same-origin works; foreign cached frame and network denied');
await toggleOption('strictIsolation',false);assert.equal(await ev(h,"!!document.querySelector('.workerRestart')"),true);await workerProbe(false);await restart();await workerProbe(true);
await ev(h,'window.silas.navigate('+JSON.stringify(url+'embed')+')');
const ordinary=await target(t=>t.url===url+'embed',"window.qa?.qa===true",30);
results.restored=await ev(ordinary,"window.qa");assert.equal(results.restored.cookie,true);
console.log('PASS switch off restores ordinary Privacy compatibility');
}catch(e){results.error=e.message;console.log("FAIL",e.message);process.exitCode=1}
finally{console.log(JSON.stringify(results));for(const socket of sockets)socket.destroy();server.close();try{const info=await(await fetch(endpoint+"/json/version",{signal:AbortSignal.timeout(2000)})).json();await command(info,"Browser.close")}catch{};await sleep(1000);if(!exited&&proc.pid){spawn("taskkill",["/PID",String(proc.pid),"/T","/F"],{windowsHide:true,stdio:"ignore"});for(let i=0;i<20&&!exited;i++)await sleep(100)};if(exited){const base=realpathSync(tmpdir());const targetPath=realpathSync(profile);const rel=relative(base,targetPath);if(!isAbsolute(rel)&&!rel.includes(sep)&&rel.startsWith('silas-worker-privacy-actual-')){try{rmSync(targetPath,{recursive:true,force:true,maxRetries:3,retryDelay:100})}catch{console.log('Synthetic profile cleanup pending')}}}}
