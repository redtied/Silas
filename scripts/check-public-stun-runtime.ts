
import { app, BrowserWindow, session } from 'electron'
import { createServer } from 'node:http'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { configureProfileRoute, rememberProfileRtc, applyKnownProfileRtc } from '../src/main/proxy-routing'
const data=process.argv[2]
if(!data || !data.includes('silas-public-stun-qa-')) throw Error('Isolated path required')
app.setPath('userData',data)
app.commandLine.appendSwitch('disable-background-networking')
app.on('web-contents-created',(_e,wc)=>applyKnownProfileRtc(wc))
app.on('window-all-closed',()=>{})
const origin=createServer((_q,r)=>{r.writeHead(200,{'content-type':'text/html'});r.end('<title>Network QA</title>')})
let code=1
const run=async()=>{
 origin.listen(0,'127.0.0.1');await once(origin,'listening')
 const address='http://127.0.0.1:'+(origin.address() as {port:number}).port
 const ses=session.fromPartition('silas-external-stun-qa')
 await configureProfileRoute(ses,null,true,{})
 async function gather(strict:boolean){
  rememberProfileRtc(ses,strict,undefined)
  const win=new BrowserWindow({show:false,webPreferences:{session:ses,sandbox:true,contextIsolation:true}})
  try {
   assert.equal(win.webContents.getWebRTCIPHandlingPolicy(),strict?'disable_non_proxied_udp':'default')
   await win.loadURL(address)
   return await win.webContents.executeJavaScript(`(async()=>{
    const r={host:0,srflx:0,relay:0,prflx:0,udp:0,errors:0,complete:false}
    const pc=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'}]})
    try{
     pc.onicecandidate=(e)=>{if(e.candidate){const k=e.candidate.type;if(k in r)r[k]++;if(e.candidate.protocol==='udp')r.udp++}}
     pc.onicecandidateerror=()=>{r.errors++}
     pc.createDataChannel('qa')
     await pc.setLocalDescription(await pc.createOffer())
     await Promise.race([new Promise(resolve=>{pc.onicegatheringstatechange=()=>{if(pc.iceGatheringState==='complete'){r.complete=true;resolve(null)}}}),new Promise(resolve=>setTimeout(resolve,11000))])
     if(pc.iceGatheringState==='complete')r.complete=true
     return r
    }finally{pc.close()}
   })()`)
  }finally{win.destroy()}
 }
 const baseline=await gather(false)
 const protectedResult=await gather(true)
 console.log(JSON.stringify({baseline,protected:protectedResult,positiveControl:baseline.srflx>0}))
 assert.equal(protectedResult.udp,0,'Protected renderer exposed non-proxied UDP candidate')
 if(baseline.srflx===0){ console.log('INCONCLUSIVE: no public STUN server-reflexive positive control');code=2;return }
 code=0
}
void app.whenReady().then(run).catch(e=>{console.error(e.message)}).finally(()=>{origin.closeAllConnections();origin.close();app.exit(code)})
