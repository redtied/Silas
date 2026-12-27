// Real Electron permission boundary test. Synthetic media devices only:
// never opens the computer's actual camera, microphone, or location service.
import { app, BrowserWindow, session } from 'electron'
import { createServer } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { Profiles } from '../src/main/profiles'
import { Permissions } from '../src/main/permissions'

const dir=mkdtempSync(join(tmpdir(),'silas-permission-runtime-'))
app.setPath('userData',dir)
app.commandLine.appendSwitch('use-fake-device-for-media-stream')
app.commandLine.appendSwitch('disable-background-networking')
app.on('window-all-closed',()=>{})
const child=createServer((_q,r)=>{
  r.setHeader('content-type','text/html')
  r.end("<!doctype html><script>window.addEventListener('message',async()=>{let granted=false;try{const s=await navigator.mediaDevices.getUserMedia({video:true});granted=true;s.getTracks().forEach(t=>t.stop())}catch{};parent.postMessage({permissionQA:granted},'*')})</script>")
})
const parent=createServer((_q,r)=>{r.setHeader('content-type','text/html');r.end('<!doctype html><title>Silas permission runtime QA</title>')})
const listen=(server:ReturnType<typeof createServer>)=>new Promise<number>(resolve=>server.listen(0,'127.0.0.1',()=>resolve((server.address() as {port:number}).port)))
async function run(){
 const pUrl='http://127.0.0.1:'+await listen(parent)
 const cUrl='http://127.0.0.1:'+await listen(child)
 const profiles=new Profiles(), id=profiles.all()[0].id
 const p=new Permissions(profiles)
 const ses=session.fromPartition('persist:profile-'+id)
 p.connect(ses,id)
 const win=new BrowserWindow({show:false,webPreferences:{session:ses,sandbox:true,contextIsolation:true,nodeIntegration:false}})
 const requests:Array<{permission:string,media?:string[]}>= []
 p.ask=(wc,n,details)=>{
   requests.push({permission:details.permission,media:details.media})
   const allow=details.permission==='media'&&details.media?.length===1&&details.media[0]==='video'
   setImmediate(()=>p.reply2(n,allow,true,wc))
   return wc
 }
 await win.loadURL(pUrl)
 const before=await win.webContents.executeJavaScript('(async()=>{const d=await navigator.mediaDevices.enumerateDevices();return d.every(x=>!x.label&&!x.deviceId&&!x.groupId)})()')
 assert.equal(before,true,'no ungranted device labels or identifiers')
 const camera=await win.webContents.executeJavaScript('(async()=>{try{const s=await navigator.mediaDevices.getUserMedia({video:true,audio:false});const ok=s.getVideoTracks().length===1&&s.getAudioTracks().length===0;s.getTracks().forEach(t=>t.stop());return ok}catch{return false}})()')
 assert.equal(camera,true,'synthetic camera permitted on explicit consent')
 assert.equal(p.states(id,pUrl,win.webContents).camera,'granted')
 assert.notEqual(p.states(id,pUrl,win.webContents).microphone,'granted')
 const mic=await win.webContents.executeJavaScript('(async()=>{try{const s=await navigator.mediaDevices.getUserMedia({audio:true,video:false});s.getTracks().forEach(t=>t.stop());return true}catch{return false}})()')
 assert.equal(mic,false,'microphone independently denied')
 assert.deepEqual(requests,[{permission:'media',media:['video']},{permission:'media',media:['audio']}])
 const embedded=await win.webContents.executeJavaScript(`new Promise(resolve=>{const frame=document.createElement('iframe');frame.allow='camera; microphone';frame.src=${JSON.stringify(cUrl)};const listener=e=>{if(e.source===frame.contentWindow&&e.data&&'permissionQA'in e.data){window.removeEventListener('message',listener);clearTimeout(timer);frame.remove();resolve(e.data.permissionQA)}};window.addEventListener('message',listener);const timer=setTimeout(()=>{window.removeEventListener('message',listener);frame.remove();resolve('timeout')},8000);frame.onload=()=>frame.contentWindow.postMessage('check','*');document.body.append(frame)})`)
 assert.equal(embedded,false,'foreign embedded origin cannot inherit camera approval')
 assert.equal(requests.length,2,'no forwarded prompt to ambiguous embedded site')
 // No confirmed location override exists, so Chromium must deny the request
 // before consulting a host location provider.
 const location=await win.webContents.executeJavaScript('new Promise(resolve=>{navigator.geolocation.getCurrentPosition(()=>resolve("allowed"),e=>resolve(e.code===1?"denied":"other"),{timeout:3000})})')
 assert.equal(location,'denied')
 assert.equal(requests.length,2)
 console.log('PASS real Chromium: ungranted device identifiers absent; synthetic camera allowed, microphone independently denied, foreign iframe and unconfigured location denied')
 win.destroy()
}
const timeout=setTimeout(()=>{console.error('Permission runtime timed out');app.exit(1)},45000)
app.whenReady().then(run).then(()=>{clearTimeout(timeout);parent.close();child.close();app.exit(0)},e=>{clearTimeout(timeout);console.error(e);parent.close();child.close();app.exit(1)})
