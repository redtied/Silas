// Isolated positive and negative controls for the native Blink SharedWorker setting.
import { app, BrowserWindow, session } from 'electron'
import { createServer } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import {workerPrivacyPreferences} from '../src/main/worker-privacy'
const scratch=mkdtempSync(join(__dirname,'shared-worker-qa-'))
app.setPath('userData',scratch);app.setPath('temp',scratch);app.enableSandbox();app.commandLine.appendSwitch('disable-background-networking')
app.on('window-all-closed',()=>{})
let sharedRequests=0
const server=createServer((q,r)=>{
 r.setHeader('Cache-Control','no-store')
 if(q.url?.startsWith('/shared.js')){sharedRequests++;r.setHeader('content-type','application/javascript');r.end('onconnect=e=>{e.ports[0].postMessage("shared-ok")}');return}
 if(q.url==='/dedicated.js'){r.setHeader('content-type','application/javascript');r.end('postMessage({ok:true,nestedShared:typeof SharedWorker})');return}
 if(q.url==='/worker.js'){r.setHeader('content-type','application/javascript');r.end('self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",e=>e.waitUntil(self.clients.claim()));self.addEventListener("message",e=>e.source.postMessage({sw:true,nestedShared:typeof SharedWorker}))');return}
 r.setHeader('content-type','text/html');r.end('<title>QA</title><iframe src="/frame-child"></iframe>'.replace(/<iframe[^>]+><\/iframe>/,q.url==='/frame-child'?'':'<iframe src="/frame-child"></iframe>'))
})
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms))
async function probe(win:BrowserWindow,shared:boolean){
 const result=await win.webContents.executeJavaScript(`(async()=>{
 const result={top:typeof SharedWorker,frame:typeof document.querySelector('iframe').contentWindow.SharedWorker};
 if(typeof SharedWorker==='function'){result.shared=await new Promise((ok,no)=>{const w=new SharedWorker('/shared.js?positive='+Math.random());w.port.onmessage=e=>{w.port.close();ok(e.data)};w.onerror=no;setTimeout(()=>no(Error('shared timeout')),3000)})}
 result.dedicated=await new Promise((ok,no)=>{const w=new Worker('/dedicated.js');w.onmessage=e=>{w.terminate();ok(e.data)};w.onerror=no});
 const reg=await navigator.serviceWorker.register('/worker.js');await navigator.serviceWorker.ready;
 result.service=await new Promise((ok,no)=>{navigator.serviceWorker.addEventListener('message',e=>ok(e.data),{once:true});reg.active.postMessage('go');setTimeout(()=>no(Error('service timeout')),3000)});
 return result})()`)
 assert.equal(result.top,shared?'function':'undefined');assert.equal(result.frame,shared?'function':'undefined');if(shared)assert.equal(result.shared,'shared-ok');assert.equal(result.dedicated.ok,true);assert.equal(result.dedicated.nestedShared,'undefined');assert.equal(result.service.sw,true);assert.equal(result.service.nestedShared,'undefined');return result
}
async function run(){await app.whenReady();await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+(server.address() as {port:number}).port+'/';const ses=session.fromPartition('persist:shared-qa');let a:BrowserWindow|undefined,b:BrowserWindow|undefined,c:BrowserWindow|undefined;try{
 a=new BrowserWindow({show:false,webPreferences:{session:ses,sandbox:true,contextIsolation:true}});await a.loadURL(url);await probe(a,true);a.destroy();await sleep(250)
 b=new BrowserWindow({show:false,webPreferences:{session:ses,sandbox:true,contextIsolation:true,...workerPrivacyPreferences({mode:'privacy',strictIsolation:true})}});await b.loadURL(url);const before=sharedRequests;await probe(b,false);assert.equal(sharedRequests,before)
 c=new BrowserWindow({show:false,webPreferences:{session:session.fromPartition('ordinary'),sandbox:true,contextIsolation:true}});await c.loadURL(url);await probe(c,true);await probe(b,false);c.destroy();b.destroy();await sleep(250)
 c=new BrowserWindow({show:false,webPreferences:{session:ses,sandbox:true,contextIsolation:true}});await c.loadURL(url);await probe(c,true);
 console.log('PASS native SharedWorker disabled for strict window/frame only; ordinary other profile and same profile after disable retain native shared, dedicated and service workers')
 }finally{for(const win of [a,b,c])if(win&&!win.isDestroyed())win.destroy();server.close()}}
run().then(()=>app.exit(0)).catch(e=>{console.error(e);server.close();app.exit(1)})
