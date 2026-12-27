// Real Chromium opt-in origin boundary; positive local controls, no external traffic.
import { app, BrowserWindow, session } from 'electron'
import { createServer } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { setPrivacyResponsePolicy } from '../src/main/privacy-policy'
import { applyStrictNavigationGuard, configureProfileRoute } from '../src/main/proxy-routing'

const data=mkdtempSync(join(__dirname,'strict-isolation-data-'))
app.setPath('userData',data)
app.setPath('temp',data)
app.enableSandbox()
app.commandLine.appendSwitch('disable-background-networking')
app.on('window-all-closed',()=>{})
let hits=0,localPort=0
let baselineCookie=false
function body(){
  const foreign='http://localhost:'+localPort
  return '<!doctype html><title>Strict fixture</title><body data-foreign="'+foreign+'"><script>'
    + 'window.qa={own:false,foreign:false,redirect:false,ownFrame:false,foreignFrame:false,done:false};'
    + 'addEventListener("message",e=>{if(e.data==="own-frame")qa.ownFrame=true;if(e.data?.qa||e.data==="foreign-cache")qa.foreignFrame=true});'
    + '(async()=>{qa.own=await fetch("/own").then(r=>r.ok).catch(()=>false);qa.foreign=await fetch(document.body.dataset.foreign+"/foreign").then(r=>r.ok).catch(()=>false);qa.redirect=await fetch("/redirect").then(r=>r.ok).catch(()=>false);qa.done=true})()'
    + '</script><iframe src="/own-frame"></iframe><iframe src="'+foreign+'/foreign-frame"></iframe><iframe src="'+foreign+'/cached-frame"></iframe></body>'
}
const server=createServer((q,r)=>{
 r.setHeader('content-type','text/html');r.setHeader('Cache-Control','no-store')
 if(q.url==='/seed'){r.setHeader('Set-Cookie','qa_third=synthetic-cookie; Path=/; Secure; SameSite=None; Max-Age=3600');r.end('<title>Seed</title>');return}
 if(q.url==='/first'){baselineCookie=(q.headers.cookie||'').includes('qa_third=synthetic-cookie');r.end('<title>First party</title>');return}
 if(q.url==='/foreign-frame'||q.url==='/foreign'||q.url==='/cached-frame'){hits++;r.setHeader('Access-Control-Allow-Origin','*');r.end('<script>parent.postMessage({qa:true,cookie:document.cookie.includes("qa_third=synthetic-cookie")},"*")</script>');return}
 if(q.url==='/own-frame'){r.end('<script>parent.postMessage("own-frame","*")</script>');return}
 if(q.url==='/redirect'){r.writeHead(302,{Location:'http://localhost:'+localPort+'/foreign'}).end();return}
 if(q.url==='/worker.js'){r.setHeader('content-type','application/javascript');r.end("self.addEventListener('install',()=>self.skipWaiting());self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',e=>{if(new URL(e.request.url).pathname==='/offline')e.respondWith(new Response("+JSON.stringify(body())+",{headers:{'content-type':'text/html'}}))})");return}
 if(q.url==='/own'){r.end('ok');return}
 r.end(body())
})
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms))
async function observe(win:BrowserWindow){
 for(let attempt=0;attempt<30;attempt++){
   const v=await win.webContents.executeJavaScript('window.qa || null')
   if(v?.done&&v.ownFrame){await sleep(600);return await win.webContents.executeJavaScript('window.qa')}
   await sleep(200)
 }
 throw Error('Fixture did not finish same-origin positive control')
}
async function run(){
 await app.whenReady()
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));localPort=(server.address() as {port:number}).port
 const local='http://127.0.0.1:'+localPort, foreign='http://localhost:'+localPort
 const ses=session.fromPartition('persist:strict-qa')
 await configureProfileRoute(ses,null,true,{})
 const win=new BrowserWindow({show:false,webPreferences:{session:ses,sandbox:true,contextIsolation:true,nodeIntegration:false}})
 applyStrictNavigationGuard(win.webContents)
 try{
   setPrivacyResponsePolicy(ses,true,false)
   await win.loadURL(foreign+'/seed');await win.loadURL(foreign+'/first');assert.equal(baselineCookie,true)
   await win.loadURL(local+'/baseline');const baseline=await observe(win)
   assert.equal(baseline.own,true);assert.equal(baseline.foreign,true);assert.equal(baseline.foreignFrame,true);assert.ok(hits>0)
   setPrivacyResponsePolicy(ses,true,true)
   const baselineHits=hits
   await win.loadURL(local+'/strict');const strict=await observe(win)
   const expected={own:true,foreign:false,redirect:false,ownFrame:true,foreignFrame:false,done:true}
   assert.deepEqual(strict,expected);assert.equal(hits,baselineHits)
   assert.equal(await win.webContents.executeJavaScript("(async()=>{await navigator.serviceWorker.register('/worker.js');await navigator.serviceWorker.ready;return true})()"),true)
   await sleep(500)
   await win.loadURL(local+'/offline');const offline=await observe(win)
   assert.deepEqual(offline,expected);assert.equal(hits,baselineHits)
   assert.equal(await win.webContents.executeJavaScript('!!navigator.serviceWorker.controller'),true)
   setPrivacyResponsePolicy(ses,true,false)
   await win.loadURL(local+'/ordinary');const restored=await observe(win)
   assert.equal(restored.foreign,true);assert.equal(restored.foreignFrame,true);assert.ok(hits>baselineHits)
   console.log('PASS strict opt-in: ordinary positive, block foreign resources and frames, offline SW response, ordinary restored')
 }finally{win.destroy();server.close()}
}
run().then(()=>app.exit(0)).catch(e=>{console.error(e);server.close();app.exit(1)})
