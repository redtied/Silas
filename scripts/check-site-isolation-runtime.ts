// Local real-Electron site isolation regression: separate hosts, no external traffic.
import { app, BrowserWindow, session } from 'electron'
import { createServer } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { configureProcessIsolation } from '../src/main/process-isolation'

const dir=mkdtempSync(join(tmpdir(),'silas-site-isolation-'))
app.setPath('userData',dir)
configureProcessIsolation(app)
app.commandLine.appendSwitch('disable-background-networking')
app.on('window-all-closed',()=>{})
let childUrl=''
const child=createServer((_q,r)=>{r.setHeader('content-type','text/html');r.end('<!doctype html><title>child</title>')})
const parent=createServer((_q,r)=>{r.setHeader('content-type','text/html');r.end('<!doctype html><title>outer</title><iframe src="'+childUrl+'"></iframe>')})
const listen=(server:ReturnType<typeof createServer>)=>new Promise<number>(resolve=>server.listen(0,'127.0.0.1',()=>resolve((server.address() as {port:number}).port)))
async function run(){
 childUrl='http://localhost:'+await listen(child)+'/';
 const outer='http://127.0.0.1:'+await listen(parent)+'/';
 const ses=session.fromPartition('persist:site-isolation-test')
 const win=new BrowserWindow({show:false,webPreferences:{session:ses,sandbox:true,contextIsolation:true,nodeIntegration:false}})
 await win.loadURL(outer)
 const main=win.webContents.mainFrame
 const frame=main.frames.find(f=>f.url===childUrl)
 assert.ok(frame,'cross-site frame loaded')
 assert.notEqual(frame.processId,main.processId,'cross-site frame must have its own renderer process')
 assert.equal(await frame.executeJavaScript('(()=>{try{void parent.document.title;return false}catch{return true}})()'),true)
 assert.equal(await frame.executeJavaScript("typeof process==='undefined' && typeof require==='undefined' && typeof window.silas==='undefined'"),true)
 assert.equal(await main.executeJavaScript("typeof process==='undefined' && typeof require==='undefined' && typeof window.silas==='undefined'"),true)
 console.log('PASS real Chromium: different-site iframe in separate renderer, same-origin policy enforced, no Node or Silas privileged bridge')
 win.destroy()
}
const timeout=setTimeout(()=>{console.error('Site isolation runtime timed out');app.exit(1)},30000)
app.whenReady().then(run).then(()=>{clearTimeout(timeout);parent.close();child.close();app.exit(0)},e=>{clearTimeout(timeout);console.error(e);parent.close();child.close();app.exit(1)})
