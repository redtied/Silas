import {spawn} from "node:child_process";
import {mkdtempSync,rmSync,realpathSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve,relative,isAbsolute,sep} from "node:path";
import net from "node:net";
import http from "node:http";
import assert from "node:assert/strict";
const profile=mkdtempSync(join(tmpdir(),"silas-theme-actual-"));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const sockets=new Set();let visits=0;
const server=http.createServer((q,r)=>{
 if(q.url.startsWith('/favicon')){r.writeHead(204).end();return}
 visits++;
 r.setHeader('content-type','text/html');r.setHeader('Cache-Control','no-store');
 if(!q.headers.cookie?.includes('qa_theme_pref='))r.setHeader('Set-Cookie','qa_theme_pref=site-owned; Path=/; SameSite=Lax');
 r.end(`<!doctype html><meta name="color-scheme" content="light dark"><title>Theme QA</title><style>body{background:rgb(255,255,255)}@media(prefers-color-scheme:dark){body{background:rgb(15,15,15)}}body[data-site-theme=dark]{background:rgb(15,15,15)}</style><script>window.changes=[];const m=matchMedia('(prefers-color-scheme: dark)');m.addEventListener('change',e=>changes.push(e.matches));window.sentinel=Math.random().toString();window.chooseSiteDark=()=>{localStorage.setItem('qa-own-theme','dark');document.body.dataset.siteTheme='dark';document.cookie='qa_theme_pref=dark-by-site; Path=/; SameSite=Lax'};document.addEventListener('DOMContentLoaded',()=>{if(localStorage.getItem('qa-own-theme')==='dark')document.body.dataset.siteTheme='dark'});window.getTheme=()=>({dark:m.matches,background:getComputedStyle(document.body).backgroundColor,changes:[...changes],sentinel,cookie:document.cookie,url:location.href});</script><input id="draft" value="unsaved">`);
});
server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const port0=server.address().port;
const url='http://127.0.0.1:'+port0+'/one?themeRefresh=1&draft=kept';
const second='http://localhost:'+port0+'/two';
const reserve=net.createServer();await new Promise(r=>reserve.listen(0,"127.0.0.1",r));const port=reserve.address().port;await new Promise(r=>reserve.close(r));
const proc=spawn(process.execPath,[resolve("scripts/start-encrypted.mjs"),"--user-data-dir="+profile,"--remote-debugging-address=127.0.0.1","--remote-debugging-port="+port],{stdio:["ignore","pipe","pipe"],windowsHide:true,env:{...process.env}});
proc.stdout.on("data",b=>{for(const l of String(b).split("\n"))if(l.startsWith("[blocker] engine")||l.startsWith("[blocker] filters"))console.log(l.slice(0,200))});proc.stderr.resume();const endpoint="http://127.0.0.1:"+port;let exited=false;proc.on("exit",()=>exited=true);
const results={local:{}};
async function list(){try{return await(await fetch(endpoint+"/json/list",{signal:AbortSignal.timeout(2000)})).json()}catch{return[]}}
async function command(t,method,params={}){const ws=new WebSocket(t.webSocketDebuggerUrl);try{return await new Promise((ok,no)=>{const timeout=setTimeout(()=>no(Error("CDP timeout")),30000);ws.onerror=()=>{clearTimeout(timeout);no(Error("CDP error"))};ws.onopen=()=>ws.send(JSON.stringify({id:1,method,params}));ws.onmessage=m=>{const x=JSON.parse(m.data);if(x.id===1){clearTimeout(timeout);if(x.error||x.result?.exceptionDetails)no(Error("CDP expression failed: "+String(x.error?.message??x.result?.exceptionDetails?.exception?.description??"unknown").split("\n")[0].replace(/\b\d{7,}\b/g,"[redacted]")));else ok(x.result)}}})}finally{ws.close()}}
async function ev(t,expression){const r=await command(t,"Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});return r?.result?.value}
async function target(pred,ready,seconds=50){const end=Date.now()+seconds*1000;while(Date.now()<end){if(exited)throw Error("Browser exited");for(const t of await list())if(pred(t)){try{if(!ready||await ev(t,ready))return t}catch{}}await sleep(600)}throw Error("Target unavailable; "+JSON.stringify((await list()).map(t=>({type:t.type,url:t.url===url?"fixture":t.url.includes("startpage")?"internal-start":t.url.includes("renderer")?"header":t.url.startsWith("http")?"http-other":"other"}))))}
try{
const h=await target(t=>/renderer\/index\.html/.test(t.url),"typeof window.silas==='object'",60);
const w=await target(t=>/startpage\/welcome\.html/.test(t.url),"typeof bridge !== 'undefined' && typeof S !== 'undefined' && !!S.number");
await ev(w,'bridge.silasConfirmCall(S.number.replace(/\\D/g,"").slice(-4)).then(x=>Boolean(x))');await sleep(3500);
await ev(h,"window.silas.onState(x=>window.qaThemeState=x)");
await ev(h,"window.silas.createProfile('Theme QA','privacy')");
await target(t=>t.url.includes('/startpage/index.html'),"document.visibilityState==='visible' && document.readyState==='complete'",45);
await ev(h,'window.silas.navigate('+JSON.stringify(url)+')');
const a=await target(t=>t.url===url,"typeof window.getTheme==='function'",35);
await target(t=>t.id===h.id,"Number.isInteger(window.qaThemeState?.activeId)",10);
const tabA=await ev(h,"Number(window.qaThemeState?.activeId)");
await ev(a,"document.querySelector('#draft').value='edited'");
await ev(h,"window.silas.newTab()");await target(t=>t.url.includes('/startpage/index.html'),"document.visibilityState==='visible' && document.readyState==='complete'",35);
await ev(h,'window.silas.navigate('+JSON.stringify(second)+')');
const b=await target(t=>t.url===second,"typeof window.getTheme==='function'",35);
await target(t=>t.id===h.id,`Number.isInteger(window.qaThemeState?.activeId) && window.qaThemeState.activeId!==${tabA}`,10);
const tabB=await ev(h,"Number(window.qaThemeState?.activeId)");
const selector='button[aria-label="Website color preference (light / dark; sites may override)"]';
const getPressed=()=>ev(h,`document.querySelector(${JSON.stringify(selector)})?.getAttribute('aria-pressed')==='true'`);
const initial=[await ev(a,'getTheme()'),await ev(b,'getTheme()')];const initialVisits=visits;
assert.equal(initial[0].dark,false,'fresh website preference is light');assert.equal(initial[1].dark,false);assert.equal(await getPressed(),initial[0].dark);
for(let i=0;i<4;i++){
 const expected=i%2===0?!initial[0].dark:initial[0].dark;
 await ev(h,`document.querySelector(${JSON.stringify(selector)}).click()`);
 for(const [t,id] of [[a,tabA],[b,tabB]]){
   await ev(h,`window.silas.select(${id})`);
   await target(x=>x.id===t.id,`document.visibilityState==='visible' && getTheme().dark===${expected} && getTheme().background===${JSON.stringify(expected?'rgb(15, 15, 15)':'rgb(255, 255, 255)')} && getTheme().changes.length===${i+1}`,25);
 }

 assert.equal(await getPressed(),expected);
 const current=[await ev(a,'getTheme()'),await ev(b,'getTheme()')];
 for(let j=0;j<2;j++){assert.equal(current[j].sentinel,initial[j].sentinel);assert.equal(current[j].cookie,initial[j].cookie);assert.equal(current[j].url,initial[j].url);assert.equal(current[j].changes.length,i+1)}
 assert.equal(await ev(a,"document.querySelector('#draft').value"),'edited');assert.equal(visits,initialVisits);
 console.log('PASS native theme switch '+(i+1)+' in both live tabs upon activation, no reload or cookie changes');
}
// A site can choose dark independently of the light preference. Its own choice survives both preference changes.
await ev(b,'chooseSiteDark()');
assert.equal(await ev(b,'getTheme().dark'),false);
assert.equal(await ev(b,'getTheme().background'),'rgb(15, 15, 15)');
const beforeSite=await ev(b,'getTheme()');
for(const expected of [true,false]){
 await ev(h,`document.querySelector(${JSON.stringify(selector)}).click()`);
 await target(x=>x.id===b.id,`getTheme().dark===${expected}`,25);
 const own=await ev(b,'getTheme()');assert.equal(own.background,'rgb(15, 15, 15)');assert.equal(own.cookie,beforeSite.cookie);assert.equal(own.sentinel,beforeSite.sentinel);assert.equal(await ev(b,"localStorage.getItem('qa-own-theme')"),'dark');
}
assert.equal(visits,initialVisits);
console.log('PASS site-owned dark appearance, cookie and localStorage respected under native light preference');
// An explicit user reload, not a browser preference change, must keep the site's own choice.
await command(b,'Page.reload');
const restored=await target(t=>t.id===b.id,"document.readyState==='complete' && typeof getTheme==='function' && getTheme().sentinel!=="+JSON.stringify(beforeSite.sentinel)+" && document.body.dataset.siteTheme==='dark'",25);
const restoredChoice=await ev(restored,'getTheme()');assert.equal(restoredChoice.dark,false);assert.equal(restoredChoice.background,'rgb(15, 15, 15)');assert.equal(restoredChoice.cookie,beforeSite.cookie);assert.equal(await ev(restored,"localStorage.getItem('qa-own-theme')"),'dark');
assert.equal(visits,initialVisits+1);console.log('PASS explicit reload retained site-managed dark appearance');
const cookies=(await command(b,'Network.getCookies',{urls:['https://www.youtube.com','https://www.google.com']})).cookies;
assert.equal(cookies.length,0);
results.local={initialDark:initial[0].dark,changes:4,tabs:2,documentRequests:visits,additionalRequestsFromThemeSwitch:visits-initialVisits-1,explicitReloads:1,cookiesUntouched:true,formUntouched:true,thirdPartyThemeCookies:0,urlUntouched:true,siteOwnChoice:true};
console.log('PASS actual Silas header and two independent origins; no seeded third-party cookies');
}catch(e){results.error=e.message;console.log("FAIL",e.stack);process.exitCode=1}
finally{console.log(JSON.stringify(results));for(const socket of sockets)socket.destroy();server.close();try{const info=await(await fetch(endpoint+"/json/version",{signal:AbortSignal.timeout(2000)})).json();await command(info,"Browser.close")}catch{};await sleep(1000);if(!exited&&proc.pid){spawn("taskkill",["/PID",String(proc.pid),"/T","/F"],{windowsHide:true,stdio:"ignore"});for(let i=0;i<20&&!exited;i++)await sleep(100)};if(exited){const base=realpathSync(tmpdir());const targetPath=realpathSync(profile);const rel=relative(base,targetPath);if(!isAbsolute(rel)&&!rel.includes(sep)&&rel.startsWith('silas-theme-actual-')){try{rmSync(targetPath,{recursive:true,force:true,maxRetries:3,retryDelay:100})}catch{console.log('Synthetic profile cleanup pending')}}}}
