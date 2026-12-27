
import { app, BrowserWindow, ipcMain, session } from 'electron'
import { createServer } from 'node:http'
import { readFileSync, existsSync, mkdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { freemem } from 'node:os'
const root=process.argv[2];mkdirSync(join(root,'profile'),{recursive:true});app.setPath('userData',join(root,'profile'))
app.on('window-all-closed',()=>{})
const server=createServer((req,res)=>{
 const raw=req.url||''
 if(!/^\/[A-Za-z0-9_./-]+$/.test(raw)||raw.includes('..')){res.writeHead(404).end();return}
 const file=join(root,'pages',raw.slice(1));if(!existsSync(file)||!statSync(file).isFile()){res.writeHead(404).end();return}
 const type=raw.endsWith('.html')?'text/html; charset=utf-8':raw.endsWith('.js')?'application/javascript':raw.endsWith('.css')?'text/css':raw.endsWith('.woff2')?'font/woff2':'application/octet-stream'
 res.writeHead(200,{'content-type':type});res.end(readFileSync(file))
})
let win:BrowserWindow|null=null
const actions:{name:string,args:unknown[]}[]=[]
const sleep=(ms:number)=>new Promise(r=>setTimeout(r,ms))
async function until(fn:()=>Promise<boolean>){for(let i=0;i<80;i++){if(await fn())return;await sleep(75)}throw Error('QA condition unavailable')}
const headerState={tabs:[1,2,3].map(id=>({id,title:'Tab '+id,url:'https://fixture.test/'+id,loading:false,sleeping:false})),activeId:1,profiles:[],activeProfileId:0,site:null,avatarsUrl:''}
async function run(){
 await app.whenReady()
 await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const addr=server.address();if(!addr||typeof addr==='string')throw Error('no loopback')
 const origin='http://127.0.0.1:'+addr.port
 if(freemem()/1048576<750){console.log('NAV_QA skipped: insufficient RAM');return}
 const ses=session.fromPartition('qa-navigation');await ses.setProxy({mode:'direct'})
 ses.webRequest.onBeforeRequest({urls:['http://*/*','https://*/*','ws://*/*','wss://*/*']},(d,cb)=>cb({cancel:!d.url.startsWith(origin+'/')}))
 win=new BrowserWindow({show:false,width:800,height:460,webPreferences:{session:ses,sandbox:true,contextIsolation:true,nodeIntegration:false,backgroundThrottling:false,preload:join(root,'preload.cjs')}})
 const wc=win.webContents;const errors:string[]=[]
 wc.on('preload-error',(_e,_path,error)=>errors.push(String(error)))
 wc.on('console-message',event=>{if(event.level==='error')errors.push(event.message)})
 ipcMain.on('qa-action',(event,name,args)=>{
  if(event.sender!==wc)return
  actions.push({name,args})
  if(name==='select'){headerState.activeId=Number(args[0]);wc.send('qa-header-state',headerState)}
 })
 async function go(page:string){await wc.loadURL('data:text/html,%3Ctitle%3EQA%3C/title%3E');assert.equal((await fetch(origin+'/'+page)).status,200);await wc.loadURL(origin+'/'+page)}
 async function ev(s:string){return wc.executeJavaScript(s)}
 const selected=()=>actions.filter(x=>x.name==='select').map(x=>x.args[0])
 await go('index.html');wc.send('qa-header-state',headerState)
 await until(async()=>await ev("document.querySelectorAll('.title[role=tab]').length===3"))
 await ev("document.querySelector('[data-id=\"2\"] .title').click()")
 await until(async()=>selected().length===1);await sleep(120);assert.deepEqual(selected(),[2])
 await ev("document.querySelector('[data-id=\"3\"] .slot').click()");await until(async()=>selected().length===2);await sleep(120);assert.deepEqual(selected(),[2,3])
 await ev("document.querySelector('[data-id=\"1\"]').click()");await until(async()=>selected().length===3);assert.deepEqual(selected(),[2,3,1])
 const focused=()=>ev("document.activeElement?.closest('[data-id]')?.getAttribute('data-id')")
 await ev("document.querySelector('[data-id=\"1\"] .title').focus();document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))")
 assert.equal(await focused(),'2');assert.deepEqual(selected(),[2,3,1])
 await ev("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}))")
 assert.equal(await focused(),'3')
 await ev("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'F10',shiftKey:true,bubbles:true}))")
 await until(async()=>actions.some(x=>x.name==='tabsMenu'));assert.equal(actions.find(x=>x.name==='tabsMenu')?.args[0],3)
 await ev("document.querySelector('[data-id=\"1\"] .title').dispatchEvent(new PointerEvent('pointerdown',{button:0,pointerId:28,clientX:50,clientY:20,bubbles:true}));window.dispatchEvent(new PointerEvent('pointermove',{pointerId:28,clientX:110,clientY:110}));window.dispatchEvent(new PointerEvent('pointercancel',{pointerId:28}));")
 await sleep(180);assert.equal(actions.some(x=>x.name==='moveTabOut'||x.name==='reorderTab'),false);assert.equal(await ev("document.querySelectorAll('.lifted,.moveOut').length"),0)
 console.log('PASS actual renderer: single selection from title/icon/padding, arrows and End from keyboard, Shift+F10, cancelled drag sends no move/reorder')
 await go('ctx.html')
 const state=(id:string)=>({x:770,y:430,items:[{id:'tab-reload',text:'Reload',enabled:true},{id:'tab-sleep',text:'Sleep',enabled:false},{id,text:'Other profile',enabled:true,submenu:true},{id:'tab-close',text:'Close',enabled:true}],profiles:[{id:2,name:'Fixture B',mark:{type:'solid',color:'#ffffff'},inOtherWindow:false},{id:3,name:'Fixture C',mark:{type:'solid',color:'#cccccc'},inOtherWindow:false}]})
 wc.send('qa-context-state',state('tab-other-profile'))
 await until(async()=>await ev("document.activeElement?.textContent?.trim()==='Reload'"))
 await ev("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))")
 assert.equal(await ev("document.activeElement.textContent.trim()"),'Other profile')
 await ev("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))")
 await until(async()=>await ev("document.querySelector('.pod')?.contains(document.activeElement)===true"))
 assert.equal(await ev("document.activeElement.textContent.trim()"),'Fixture B')
 await ev("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}))")
 assert.equal(await ev("document.activeElement.textContent.trim()"),'Other profile')
 assert.equal(actions.filter(x=>x.name==='context').length,0)
 await ev("document.activeElement.click()")
 await until(async()=>await ev("document.querySelector('.pod')?.contains(document.activeElement)===true"))
 await ev("document.querySelector('.pod button').click()")
 await until(async()=>actions.filter(x=>x.name==='context').length===1)
 assert.deepEqual(actions.filter(x=>x.name==='context')[0].args,['open-in-profile',2])
 wc.send('qa-context-state',state('link-other-profile'))
 await until(async()=>await ev("document.activeElement?.textContent?.trim()==='Reload'"))
 await ev("document.querySelector('[data-submenu=true]').click()")
 await until(async()=>await ev("document.querySelector('.pod')?.contains(document.activeElement)===true"))
 const bounds=await ev("Array.from(document.querySelectorAll('.menu')).map(e=>{let b=e.getBoundingClientRect();return b.left>=0&&b.top>=0&&b.right<=innerWidth+1&&b.bottom<=innerHeight+1})")
 assert.deepEqual(bounds,[true,true])
 await ev("document.querySelector('.pod button:nth-of-type(2)').click()")
 await until(async()=>actions.filter(x=>x.name==='context').length===2)
 assert.deepEqual(actions.filter(x=>x.name==='context')[1].args,['open-in-profile',3])
 assert.deepEqual(errors,[])
 console.log('PASS actual context renderer: disabled item skipped; right/left arrows focus submenu and return; both submenu types open, no phantom action; leaf runs exactly once; clipped viewport fit')
}
const timer=setTimeout(()=>{console.error('NAV QA timeout');app.exit(1)},60000)
run().then(()=>{clearTimeout(timer);server.closeAllConnections();server.close();win?.destroy();app.exit(0)}).catch(e=>{clearTimeout(timer);console.error(e);server.closeAllConnections();server.close();win?.destroy();app.exit(1)})
