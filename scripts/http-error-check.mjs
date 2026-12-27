import {spawn} from "node:child_process";
import {mkdtempSync,rmSync,realpathSync} from "node:fs";
import {tmpdir} from "node:os";
import {join,resolve,relative,isAbsolute,sep} from "node:path";
import net from "node:net";
import http from "node:http";
import assert from "node:assert/strict";
const profile=mkdtempSync(join(tmpdir(),"silas-http-error-actual-"));
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const sockets=new Set();const hits=new Map();let recovered=false;
const server=http.createServer((q,r)=>{
 if(q.url.startsWith('/favicon')){r.writeHead(204).end();return}
 hits.set(q.url,(hits.get(q.url)||0)+1);
 r.setHeader('content-type','text/html');r.setHeader('Cache-Control','no-store');
 if(q.url==='/empty423'){r.writeHead(recovered?200:423);r.end(recovered?'<title>Recovered</title><p>Recovered</p>':'<!doctype html><html><head></head><body></body></html>');return}
 if(q.url==='/zero423'){r.writeHead(423);r.end();return}
 if(q.url==='/empty468'){r.writeHead(468);r.end('<!doctype html><html><head></head><body></body></html>');return}
 if(q.url==='/empty500'){r.writeHead(500);r.end('<!doctype html><html><head></head><body></body></html>');return}
 if(q.url==='/own-error'){r.writeHead(403);r.end('<title>Site error</title><h1>Site-owned error</h1>');return}
 if(q.url==='/active-error'){r.writeHead(403);r.end('<script>setTimeout(()=>{document.body.textContent="Site-owned delayed error"},5000)</script>');return}
 if(q.url==='/empty200'){r.writeHead(200);r.end('<!doctype html><html><head></head><body></body></html>');return}
 if(q.url==='/frame'){r.end('<title>Parent</title><h1>Parent page</h1><iframe src="/empty468"></iframe>');return}
 r.end('<title>OK</title><p>OK</p>');
});
server.on('connection',s=>{sockets.add(s);s.on('close',()=>sockets.delete(s));});
await new Promise(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+server.address().port;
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
await ev(h,"window.silas.createProfile('HTTP error QA','privacy')");
await target(t=>t.url.includes('/startpage/index.html'),"document.visibilityState==='visible' && document.readyState==='complete'",45);
const nav=async path=>ev(h,'window.silas.navigate('+JSON.stringify(url+path)+')');
async function empty(path,status){
 await nav(path);const p=await target(t=>t.url.includes('/startpage/error.html')&&new URL(t.url).searchParams.get('u')===url+path,"document.querySelector('h1')?.textContent.includes('HTTP') && !!document.querySelector('#external-browser')",30);
 assert.equal(new URL(p.url).searchParams.get('c'),String(status));assert.equal(await ev(p,"typeof window.silasErr.openExternal==='function'"),true);
 assert.equal(await ev(p,"document.querySelector('.address').textContent"),url+path);
 assert.equal(await ev(h,`!![...document.querySelectorAll('input')].find(x=>x.value===${JSON.stringify(url+path)})`),true);
 console.log('PASS empty HTTP '+status+' shows trusted error page, correct address and explicit external button');return p;
}
const first=await empty('/empty423',423);assert.equal(hits.get('/empty423'),1);
recovered=true;await ev(first,"document.querySelector('button.main').click()");await target(t=>t.url===url+'/empty423',"document.title==='Recovered'",30);assert.equal(hits.get('/empty423'),2);
await empty('/zero423',423);await empty('/empty468',468);await empty('/empty500',500);
await nav('/own-error');const own=await target(t=>t.url===url+'/own-error',"document.body.innerText.includes('Site-owned error')",30);assert.equal(await ev(own,'typeof window.silasErr'), 'undefined');
await nav('/active-error');await target(t=>t.url===url+'/active-error',"document.body.innerText.includes('Site-owned delayed error')",30);
await nav('/empty200');await target(t=>t.url===url+'/empty200',"document.readyState==='complete'",30);await sleep(1000);assert.ok((await list()).some(t=>t.url===url+'/empty200'));
await nav('/frame');await target(t=>t.url===url+'/frame',"document.title==='Parent' && document.readyState==='complete'",30);await sleep(1000);assert.ok((await list()).some(t=>t.url===url+'/frame'));
await nav('/ok');await target(t=>t.url===url+'/ok',"document.title==='OK'",30);
const historical=await empty('/empty468',468);await sleep(600);
await ev(h,'window.silas.back()');await target(t=>t.url===url+'/ok',"document.title==='OK'",30);
await ev(h,'window.silas.forward()');const again=await target(t=>t.url===historical.url,"!!document.querySelector('#external-browser')",30);
assert.equal(await ev(h,`!![...document.querySelectorAll('input')].find(x=>x.value===${JSON.stringify(url+'/empty468')})`),true);
await ev(again,"document.querySelector('button.main').click()");await target(t=>t.url===historical.url,"!!document.querySelector('#external-browser')",30);await sleep(600);
await ev(h,'window.silas.back()');await target(t=>t.url===url+'/ok',"document.title==='OK'",30);
console.log('PASS Back, Forward and repeated failed Reload preserve real history');
results.local={emptyStatuses:[423,468,500],zeroLength:true,retry:true,history:true,siteErrorPreserved:true,delayedScriptPreserved:true,successfulBlankPreserved:true,iframeErrorPreserved:true,externalButtonTrusted:true};console.log('PASS retry and controls: site UI, delayed error, 200 blank and subframe error preserved');
}catch(e){results.error=e.message;console.log("FAIL",e.stack);process.exitCode=1}
finally{console.log(JSON.stringify(results));for(const socket of sockets)socket.destroy();server.close();try{const info=await(await fetch(endpoint+"/json/version",{signal:AbortSignal.timeout(2000)})).json();await command(info,"Browser.close")}catch{};await sleep(1000);if(!exited&&proc.pid){spawn("taskkill",["/PID",String(proc.pid),"/T","/F"],{windowsHide:true,stdio:"ignore"});for(let i=0;i<20&&!exited;i++)await sleep(100)};if(exited){const base=realpathSync(tmpdir());const targetPath=realpathSync(profile);const rel=relative(base,targetPath);if(!isAbsolute(rel)&&!rel.includes(sep)&&rel.startsWith('silas-http-error-actual-')){try{rmSync(targetPath,{recursive:true,force:true,maxRetries:3,retryDelay:100})}catch{console.log('Synthetic profile cleanup pending')}}}}
