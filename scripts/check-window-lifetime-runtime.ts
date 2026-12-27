// Lightweight actual Electron lifecycle bench, not a whole-browser RAM test.
import { app, BaseWindow, WebContentsView, ipcMain, webContents } from 'electron'
import { freemem } from 'node:os'
import { basename, isAbsolute, resolve } from 'node:path'
import assert from 'node:assert/strict'
import { onWindowIpc, onWindowDispose, disposeWindowResources } from '../src/main/window-lifetime'
import { destroyWindowView } from '../src/main/layer'
import { stableSleepSnapshot } from '../src/main/sleep-snapshot'
import { SettingsWindow } from '../src/main/settings-window'

const dir=process.argv[2]
if(!dir || !isAbsolute(dir) || !basename(resolve(dir)).startsWith('silas-window-runtime-')) throw Error('explicit synthetic profile required')
app.setPath('userData',dir)
app.commandLine.appendSwitch('disable-background-networking')
app.on('window-all-closed',()=>{})
const free=()=>Math.round(freemem()/1048576)
const wait=ms=>new Promise(r=>setTimeout(r,ms))
const channels=Array.from({length:47},(_,i)=>'qa-window-resource-'+i)
const baselineListeners=channels.reduce((n,c)=>n+ipcMain.listenerCount(c),0)
const metrics=()=>{const a=app.getAppMetrics();return {availableMiB:free(),contents:webContents.getAllWebContents().length,processes:a.length,workingSetMiB:Math.round(a.reduce((n,m)=>n+m.memory.workingSetSize,0)/1024),privateMiB:Math.round(a.reduce((n,m)=>n+(m.memory.privateBytes??0),0)/1024),electronCpuPct:Math.round(a.reduce((n,m)=>n+(m.cpu.percentCPUUsage??0),0)*10)/10,listeners:channels.reduce((n,c)=>n+ipcMain.listenerCount(c),0)-baselineListeners}}
const report:any={scope:'actual lightweight Electron BaseWindow and WebContentsView, synthetic data URL; not Silas whole-browser startup',electron:process.versions.electron,stages:[],cycles:0,limit:null}
let mainWindow:BaseWindow|undefined
const body='data:text/html;charset=utf-8,'+encodeURIComponent('<!doctype html><title>Window QA</title><body style="height:1800px">synthetic performance probe</body>')
async function waitDestroyed(wc:Electron.WebContents){for(let i=0;i<80;i++){if(wc.isDestroyed())return;await wait(25)}throw Error('owned WebContents still alive after close')}
async function run(){
 const baseline=webContents.getAllWebContents().length
 report.stages.push({label:'idle app',...metrics()})
 for(let i=0;i<20;i++){
  if(free()<590){report.limit='RAM guard stopped before another window';break}
  const win=new BaseWindow({show:false,width:360,height:240});mainWindow=win
  const v=new WebContentsView({webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});win.contentView.addChildView(v);v.setBounds({x:0,y:0,width:360,height:240})
  const wc=v.webContents
  for(const name of channels)onWindowIpc(win,name,()=>{})
  onWindowDispose(win,()=>destroyWindowView(win,v))
  await wc.loadURL(body);assert.equal(channels.reduce((n,c)=>n+ipcMain.listenerCount(c),0)-baselineListeners,47)
  if(i===0){
   for(let retry=0;retry<30&&wc.isLoadingMainFrame();retry++)await wait(30);const current=wc.getURL();assert(current.startsWith('data:text/html'));const ss=await stableSleepSnapshot(wc,()=>true,u=>u===current?'synthetic':null);assert(ss&&ss.url==='synthetic');assert.equal(await stableSleepSnapshot(wc,()=>false,()=>null),null)
   report.stages.push({label:'one live synthetic window',...metrics()})
  }
  if(i%2===0){disposeWindowResources(win);win.destroy()}else win.destroy()
  await waitDestroyed(wc);mainWindow=undefined
  assert.equal(channels.reduce((n,c)=>n+ipcMain.listenerCount(c),0),baselineListeners)
  assert.equal(webContents.getAllWebContents().length,baseline)
  report.cycles++;if([1,5,10,20].includes(report.cycles)){await wait(350);report.stages.push({label:'closed '+report.cycles+' windows',...metrics()})}
 }
 await wait(1000);report.stages.push({label:'after last close',...metrics()});report.passed=report.cycles>0
 // Optional bounded load: multiple actual sandboxed renderers, not full Silas.
 const small=Number(process.env.SILAS_QA_LIGHT_MAX??5);assert(Number.isInteger(small)&&small>=1&&small<=5)
 if(free()<750){report.loadLimit='RAM guard before small renderer load';return}
 const win=new BaseWindow({show:false,width:360,height:240});mainWindow=win
 const views:WebContentsView[]=[]
 const synthetic='data:text/html;charset=utf-8,'+encodeURIComponent(`<main></main><script>window.buffer=new Uint8Array(4*1024*1024);for(let i=0;i<buffer.length;i+=4096)buffer[i]=1;for(let i=0;i<200;i++){const p=document.createElement('p');p.textContent='fixture '+i;document.querySelector('main').append(p)};setInterval(()=>{let a=0;for(let i=0;i<2500;i++)a+=i;window.counter=a},250);</script>`)
 const add=async()=>{const v=new WebContentsView({webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});views.push(v);win.contentView.addChildView(v);v.setBounds({x:0,y:0,width:360,height:240});await v.webContents.loadURL(synthetic);return v}
 onWindowDispose(win,()=>{for(const v of views)destroyWindowView(win,v)})
 const measure=async(label:string)=>{metrics();await wait(1800);report.stages.push({label,...metrics()})}
 for(let i=1;i<=small;i++){
   if(free()<730){report.loadLimit='RAM guard before another renderer';break}
   await add();await measure('component '+i+' live renderers')
 }
 const max=views.length;report.smallLoad={opened:max,requested:small}
 if(max>1){
  for(const v of views.slice(1)){const wc=v.webContents;const addr=wc.getURL();const ss=await stableSleepSnapshot(wc,()=>true,u=>u===addr?'synthetic':null);assert(ss);destroyWindowView(win,v);await waitDestroyed(wc)}
  assert.equal(webContents.getAllWebContents().length,baseline+1);await measure('component after disposing '+(max-1)+' background renderers')
  if(free()>=750){await add();assert.equal(webContents.getAllWebContents().length,baseline+2);await measure('component after waking one renderer')}
 }
 disposeWindowResources(win);win.destroy();mainWindow=undefined
 for(const v of views){const wc=v.webContents;if(wc&&!wc.isDestroyed())await waitDestroyed(wc)}
 assert.equal(webContents.getAllWebContents().length,baseline);await measure('component all views closed')
 if(free()>=750){
  const w=new BaseWindow({show:false,width:360,height:240});mainWindow=w
  const v=new WebContentsView({webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});w.contentView.addChildView(v);v.setBounds({x:0,y:0,width:360,height:240})
  const wc=v.webContents;await wc.loadURL(body)
  const overlay:any=Object.create(SettingsWindow.prototype);Object.assign(overlay,{win:w,tabList:{focus(){}},page:'welcome.html',view:v,isOpen:true,ready:true,watchdog:{detach(){}}})
  overlay.close();await waitDestroyed(wc);assert.equal(overlay.view,null);assert.equal(overlay.ready,false);assert.equal(webContents.getAllWebContents().length,baseline);w.destroy();mainWindow=undefined;report.welcomeRendererReleased=true
 } else report.welcomeRendererReleased='not run: RAM guard'
}
void app.whenReady().then(run).catch(e=>{report.error=String(e?.message??e);report.passed=false}).finally(()=>{if(mainWindow&&!mainWindow.isDestroyed()){disposeWindowResources(mainWindow);mainWindow.destroy()}console.log('WINDOW_RUNTIME '+JSON.stringify(report));app.exit(report.error?1:0)})
