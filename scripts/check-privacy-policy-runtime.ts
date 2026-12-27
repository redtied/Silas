// Real Chromium privacy policies; no sensor data or identifiers are logged.
import { app, BrowserWindow, session } from 'electron'
import { createServer } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { updateServiceWorkerProfile, needsServiceWorkerRefresh, refreshServiceWorkerProfile } from '../src/main/service-worker-profile'
import type { Fingerprint } from '../src/shared/fingerprint'
import assert from 'node:assert/strict'
import { setPrivacyResponsePolicy, attachPrivacyResponseFilter, attachPrivacyRequestFilter, stripHighEntropyUAHeaders } from '../src/main/privacy-policy'

const testData=mkdtempSync(join(__dirname,'privacy-policy-data-'))
app.setPath('userData',testData)
app.setPath('temp',testData)
app.enableSandbox()
app.commandLine.appendSwitch('disable-background-networking')
app.on('window-all-closed',()=>{})
let leakedHigh = false, ordinaryHeader = false
let localReferrer: string|undefined, crossReferrer: string|undefined, navigationReferrer: string|undefined, frameReferrer: string|undefined
const hintNames=['device-memory','sec-ch-device-memory','rtt','downlink','ect','sec-ch-rtt','sec-ch-downlink','sec-ch-ect'];let exposedNetworkHints: string[]=[]
const crossServer=createServer((req,res)=>{
 if(req.url==='/cross'){crossReferrer=req.headers.referer;res.setHeader('Access-Control-Allow-Origin','*');res.end('cross-ok');return}
 if(req.url==='/frame-ref'){frameReferrer=req.headers.referer;res.setHeader('content-type','text/html');res.end('<script>parent.postMessage({qaReferrer:document.referrer},"*")</script>');return}
 if(req.url==='/nav'){navigationReferrer=req.headers.referer;res.setHeader('content-type','text/html');res.end('<!doctype html><title>Navigation referrer test</title><script>window.firstReferrer=document.referrer</script>');return}
 res.writeHead(404).end()
})
const server=createServer((req,res)=>{
 if(req.url==='/hint-check'){exposedNetworkHints=hintNames.filter(k=>Object.hasOwn(req.headers,k));res.end('hint-ok');return}
 if(req.url==='/cross-redirect'){const a=crossServer.address() as {port:number};res.writeHead(302,{Location:'http://127.0.0.1:'+a.port+'/cross'}).end();return}
 if (req.url === '/same') { localReferrer=req.headers.referer;res.end('same-ok');return }
 if (req.url === '/worker.js') {
   res.setHeader('content-type','application/javascript')
   res.end("self.addEventListener('install',e=>e.waitUntil(self.skipWaiting()));self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));self.addEventListener('fetch',e=>{if(new URL(e.request.url).pathname==='/offline-navigation')e.respondWith(new Response('<!doctype html><title>Offline controlled page</title>',{headers:{'content-type':'text/html','Permissions-Policy':'ch-ua-high-entropy-values=*'}}))});self.addEventListener('message',e=>e.waitUntil((async()=>{const u=navigator.userAgentData;const v=await u.getHighEntropyValues(['architecture','bitness','platformVersion']);e.ports[0].postMessage({high:['architecture','bitness','platformVersion'].filter(k=>Object.hasOwn(v,k)).length,basic:typeof v.platform==='string'})})()))")
   return
 }
 if (req.headers['sec-ch-ua-arch']) leakedHigh = true
 if (req.headers['x-qa-synthetic']==='preserved') ordinaryHeader = true
 res.setHeader('content-type','text/html')
 // A site's existing restrictions must remain; a permissive directive must
 // not undo the browser's own stricter policy.
 res.setHeader('Accept-CH','Device-Memory, Sec-CH-Device-Memory, RTT, Downlink, ECT, Sec-CH-RTT, Sec-CH-Downlink, Sec-CH-ECT')
 res.setHeader('Referrer-Policy',req.url==='/private-no-referrer'?'no-referrer':'unsafe-url')
 const variants:Record<string,string>={'/space-equals':'camera = ()','/space-param':'camera=(); report-to = "x"','/tab-list':'camera=(\tself)','/non-ascii':'camera=("https://é.test")'}
 res.setHeader('Permissions-Policy', variants[req.url??''] ?? (req.url === '/malformed' ? 'camera=(), broken ? !' : 'camera=(), compute-pressure=*, ch-ua-high-entropy-values=*'))
 const address=crossServer.address() as {port:number}
 res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'none'; worker-src 'self'; connect-src 'self' http://127.0.0.1:*; frame-src 'self' http://127.0.0.1:"+address.port)
 res.end('<!doctype html><title>Local privacy policy QA</title><body data-cross-url="http://127.0.0.1:'+address.port+'/cross" data-nav-url="http://127.0.0.1:'+address.port+'/nav"></body>')
})
async function run(){
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r))
 await new Promise<void>(r=>crossServer.listen(0,'127.0.0.1',r))
 const url='http://127.0.0.1:'+(server.address() as {port:number}).port+'/'
 const fp={ nativeWorkerValues: true, nativeLanguage: true, nativePlatform: true, ios: false } as Fingerprint
 const failure=session.fromPartition('privacy-worker-registration-failure-qa')
 assert.equal(updateServiceWorkerProfile(failure,fp,join(__dirname,'missing-preload.js')),false)
 assert.equal(needsServiceWorkerRefresh(failure),true,'registration failure must be visible to navigation gate')
 const failureWindow=new BrowserWindow({show:false,webPreferences:{session:failure,sandbox:true,contextIsolation:true,nodeIntegration:false}})
 await assert.rejects(refreshServiceWorkerProfile(failureWindow.webContents),/privacy settings unavailable/)
 assert.equal(updateServiceWorkerProfile(failure,fp,join(__dirname,'service-worker.js')),true)
 assert.equal(needsServiceWorkerRefresh(failure),false)
 await refreshServiceWorkerProfile(failureWindow.webContents)
 failureWindow.destroy()
 console.log('PASS failed service worker preload registration blocks refresh and verified retry clears failure')
 const ses=session.fromPartition('privacy-minimization-qa')
 let blockerCalls=0
 setPrivacyResponsePolicy(ses,true)
 assert.equal(updateServiceWorkerProfile(ses,fp,join(__dirname, 'service-worker.js')),true)
 attachPrivacyRequestFilter(ses,(details,cb)=>cb({requestHeaders:{...details.requestHeaders,'Sec-CH-UA-Arch':'synthetic','X-QA-Synthetic':'preserved'}}))
 attachPrivacyResponseFilter(ses,(details,callback)=>{blockerCalls++;callback({responseHeaders:{...details.responseHeaders,'X-Local-QA':['blocker-preserved']}})})
 const win=new BrowserWindow({show:false,webPreferences:{session:ses,sandbox:true,contextIsolation:true,nodeIntegration:false,nodeIntegrationInSubFrames:true,preload:join(__dirname,'privacy-page.js')}})
 await win.loadURL(url)
 const policy=await win.webContents.executeJavaScript(`(()=>{const p=document.featurePolicy||document.permissionsPolicy;const tested=['accelerometer','gyroscope','magnetometer','compute-pressure','local-fonts','usb','serial','hid','bluetooth','midi','browsing-topics','ch-ua-high-entropy-values'];const supported=tested.filter(x=>p.features().includes(x));return {supported:supported.length,allowed:supported.filter(x=>p.allowsFeature(x)),camera:p.allowsFeature('camera'),fullscreen:p.allowsFeature('fullscreen')}})()`)
 const adPolicy=await win.webContents.executeJavaScript(`(()=>{const p=document.featurePolicy||document.permissionsPolicy;const wanted=['join-ad-interest-group','run-ad-auction','attribution-reporting','shared-storage','shared-storage-select-url','private-aggregation'];return {supported:wanted.filter(x=>p.features().includes(x)),allowed:wanted.filter(x=>p.features().includes(x)&&p.allowsFeature(x))}})()`)
 console.log('Advertising API policy',JSON.stringify(adPolicy))
 assert.equal(await win.webContents.executeJavaScript("fetch('/hint-check').then(r=>r.text())"),'hint-ok')
 console.log('Optional device/network hint header names',JSON.stringify(exposedNetworkHints))
 assert.ok(policy.supported>0)
 assert.deepEqual(policy.allowed,[],'restricted capabilities must not be re-enabled by a permissive site header')
 assert.equal(policy.camera,false,'site camera denial must be preserved')
 assert.equal(policy.fullscreen,true,'unrelated API stays available')
 assert.ok(blockerCalls>0,'existing blocker callback remains installed')
 console.log('PASS actual Chromium: '+policy.supported+' supported sensitive features denied, existing camera denial and fullscreen preserved, blocker composed')
 await win.loadURL(url+'malformed')
 const malformed=await win.webContents.executeJavaScript("(()=>{const p=document.featurePolicy||document.permissionsPolicy;return {compute:p.allowsFeature('compute-pressure'),camera:p.allowsFeature('camera'),ua:p.allowsFeature('ch-ua-high-entropy-values')}})()")
 console.log('Malformed policy observed',JSON.stringify(malformed))
 assert.equal(malformed.compute,false,'malformed server policy may not disable browser protection')
 assert.equal(malformed.camera,false)
 assert.equal(malformed.ua,false)
 assert.equal(leakedHigh,false,'high entropy UA must not be sent even when another handler inserts it')
 assert.equal(ordinaryHeader,true,'ordinary request header should be preserved')
 console.log('PASS malformed site policy stays denied and outgoing high-entropy UA is removed, ordinary header preserved')
 for(const variant of ['space-equals','space-param','tab-list','non-ascii']){
   await win.loadURL(url+variant)
   const observed=await win.webContents.executeJavaScript("(()=>({compute:document.featurePolicy.allowsFeature('compute-pressure'),ua:document.featurePolicy.allowsFeature('ch-ua-high-entropy-values')}))()")
   console.log('Policy grammar '+variant,JSON.stringify(observed))
   assert.deepEqual(observed,{compute:false,ua:false},'malformed structured field cannot disable mandatory restrictions')
 }
 const headers={'Sec-CH-UA':'native','Sec-CH-UA-Arch':'synthetic'};stripHighEntropyUAHeaders(headers)
 assert.deepEqual(headers,{'Sec-CH-UA':'native'})
 const worker=await win.webContents.executeJavaScript(`(async()=>{const r=await navigator.serviceWorker.register('/worker.js');await navigator.serviceWorker.ready;const w=r.active;return new Promise((ok,no)=>{const t=setTimeout(()=>no(Error('worker timeout')),4000);const c=new MessageChannel;c.port1.onmessage=e=>{clearTimeout(t);ok(e.data)};w.postMessage('check',[c.port2])})})()`)
 assert.deepEqual(worker,{high:0,basic:true},'service worker must retain basic UA without high entropy fields')
 console.log('PASS service worker retains native basic UA and denies high entropy fields')
 const privateUrl=url+'private-document?synthetic=private-value'
 await win.loadURL(privateUrl)
 const results=await win.webContents.executeJavaScript(`Promise.all([fetch('/same',{referrerPolicy:'unsafe-url'}).then(r=>r.text()),fetch(document.body.dataset.crossUrl,{referrerPolicy:'unsafe-url'}).then(r=>r.text())])`)
 assert.deepEqual(results,['same-ok','cross-ok'])
 assert.equal(localReferrer,privateUrl,'same-origin functionality should not be changed')
 console.log('Cross-origin request: path/query exposed='+String(crossReferrer===privateUrl))
 assert.equal(crossReferrer,url,'cross-origin request may not disclose the private path/query')
 crossReferrer=undefined
 assert.equal(await win.webContents.executeJavaScript("fetch('/cross-redirect',{referrerPolicy:'unsafe-url'}).then(r=>r.text())"),'cross-ok')
 assert.equal(crossReferrer,url,'cross-origin redirect must not expose source path/query')
 await win.loadURL(url+'private-no-referrer')
 crossReferrer=undefined
 assert.equal(await win.webContents.executeJavaScript(`fetch(document.body.dataset.crossUrl).then(r=>r.text())`),'cross-ok')
 assert.equal(crossReferrer,undefined,'browser must not recreate referrer when site opts out')
 await win.loadURL(privateUrl)
 console.log('PASS cross-origin redirect and no-referrer default')
 const loaded=new Promise<void>((ok,no)=>{const timeout=setTimeout(()=>no(Error('navigation timeout')),5000);win.webContents.once('did-finish-load',()=>{clearTimeout(timeout);ok()})})
 await win.webContents.executeJavaScript(`(()=>{const a=document.createElement('a');a.href=document.body.dataset.navUrl;a.referrerPolicy='unsafe-url';document.body.append(a);setTimeout(()=>a.click(),50)})()`)
 await loaded
 const navDom=await win.webContents.executeJavaScript('document.referrer')
 console.log('Cross-origin navigation: HTTP path/query exposed='+String(navigationReferrer===privateUrl)+', DOM path/query exposed='+String(navDom===privateUrl))
 assert.equal(navigationReferrer,url,'navigation HTTP referrer must be minimized')
 assert.equal(navDom,url,'destination DOM must expose only the source origin')
 assert.equal(await win.webContents.executeJavaScript('window.firstReferrer'),url,'first inline script must not read the path')
 await win.loadURL(privateUrl)
 const ordinaryLoaded=new Promise<void>((ok,no)=>{const timeout=setTimeout(()=>no(Error('navigation timeout')),5000);win.webContents.once('did-finish-load',()=>{clearTimeout(timeout);ok()})})
 await win.webContents.executeJavaScript(`(()=>{const a=document.createElement('a');a.href=document.body.dataset.navUrl;document.body.append(a);setTimeout(()=>a.click(),50)})()`)
 await ordinaryLoaded
 assert.equal(navigationReferrer,url)
 const ordinaryDom=await win.webContents.executeJavaScript('document.referrer')
 assert.equal(ordinaryDom,url,'the unsafe server default must not leak the page path to the destination DOM')
 console.log('PASS cross-origin navigation with weak site default: HTTP and document.referrer contain origin only')
 await win.loadURL(privateUrl)
 const frameDom=await win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const a=document.createElement('iframe');const destination=new URL(document.body.dataset.navUrl);destination.pathname='/frame-ref';a.referrerPolicy='unsafe-url';a.src=destination.href;const timer=setTimeout(()=>reject(Error('frame referrer timeout')),5000);addEventListener('message',e=>{if(e.source!==a.contentWindow||!e.data||typeof e.data.qaReferrer!=='string')return;clearTimeout(timer);resolve(e.data.qaReferrer)});document.body.append(a)})`)
 assert.equal(frameReferrer,url,'cross-origin frame request may expose only origin')
 assert.equal(frameDom,url,'cross-origin first inline frame script may expose only origin')
 console.log('PASS explicit permissive cross-origin iframe referrer: HTTP and first inline DOM capped')
 await win.loadURL(url+'offline-navigation')
 const swPage=await win.webContents.executeJavaScript(`(async()=>{const fields=['architecture','bitness','platformVersion'];const v=await navigator.userAgentData.getHighEntropyValues(fields);return {controlled:!!navigator.serviceWorker.controller,synthetic:document.title==='Offline controlled page',allowed:document.featurePolicy.allowsFeature('ch-ua-high-entropy-values'),high:fields.filter(k=>Object.hasOwn(v,k)).length}})()`)
 console.log('Service worker response document policy',JSON.stringify(swPage))
 assert.equal(swPage.synthetic,true,'fixture must be served by service worker')
 assert.equal(swPage.high,0,'offline document must not expose high entropy UA through page API')
 win.destroy()
}
const timeout=setTimeout(()=>{console.error('Privacy policy runtime timed out');app.exit(1)},30000)
app.whenReady().then(run).then(()=>{clearTimeout(timeout);server.close();crossServer.close();app.exit(0)},e=>{clearTimeout(timeout);console.error(e);server.close();crossServer.close();app.exit(1)})
