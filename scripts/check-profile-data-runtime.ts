// Real Electron isolation smoke test. All storage, profiles and network
// requests are synthetic. No external AI service, proxy, or user profile.
import { app, BrowserWindow, session } from 'electron'
import { EventEmitter } from 'node:events'
import { createServer } from 'node:http'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { Profiles } from '../src/main/profiles'
import { Downloads } from '../src/main/downloads'
import { checkedProfileDataFolder } from '../src/main/profile-data'
import { openVault, decrypt } from '../src/main/vault'
import { Agent } from '../src/main/agent'
import { ProfileViewEpochs, reloadAddress } from '../src/main/profile-view-boundary'

const dir=mkdtempSync(join(__dirname,'silas-data-runtime-')),files=join(dir,'downloads')
mkdirSync(files);app.setPath('userData',dir);app.setPath('downloads',files)
const defaults={mode:'privacy' as const,syncZone:true,syncLanguage:true,hideWebrtc:true,geoByCountry:true,clientHints:true}
const server=createServer((req,res)=>{
  if(req.url?.startsWith('/download')){res.setHeader('content-type','application/octet-stream');res.setHeader('content-disposition','attachment; filename="synthetic.txt"');res.end('synthetic file')}
  else{res.setHeader('content-type','text/html');res.end('<!doctype html><title>Synthetic page</title><div style="height:3000px">local test</div>')}
})
const wait=async(fn:()=>boolean)=>{for(let i=0;i<100;i++){if(fn())return;await new Promise(r=>setTimeout(r,70))}throw new Error('test timeout')}
class Item extends EventEmitter {
  cancelled=0;paused=0;path=''
  getFilename(){return 'synthetic.txt'} getURL(){return 'https://example.test/download?token=synthetic'}
  getTotalBytes(){return 10} getReceivedBytes(){return 2} getSavePath(){return this.path} setSavePath(p:string){this.path=p}
  isPaused(){return this.paused>0} getState(){return 'progressing'} canResume(){return true}
  pause(){this.paused++} resume(){this.paused=0}
  cancel(){this.cancelled++;setImmediate(()=>this.emit('done',{},'cancelled'))}
}
async function run(){
  await app.whenReady();assert.equal(await openVault(),true)
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r))
  const addr=server.address();if(!addr||typeof addr==='string')throw new Error('no listener')
  const url='http://127.0.0.1:'+addr.port
  const profiles=new Profiles(),a=profiles.all()[0],b=profiles.create('Same name',defaults)
  for(const id of [a.id,b.id]){
    const folder=checkedProfileDataFolder(id,true)!
    writeFileSync(join(folder,'downloads.json'),JSON.stringify({spisok:[{id:1,profileId:id,nameText:'legacy.txt',pathName:join(files,'legacy.txt'),url:url+'/download?token=synthetic-legacy',state:'done',size:1,received:1,finished:true,program:false}]}))
  }
  const downloads=new Downloads(profiles);assert.equal(await downloads.initialize(),true)
  assert.notEqual(downloads.list(a.id)[0].id,downloads.list(b.id)[0].id)
  const encrypted=readFileSync(join(checkedProfileDataFolder(a.id)!,'downloads.bin'))
  assert.equal(encrypted.includes(Buffer.from('synthetic-legacy')),false)
  assert.match((await decrypt(encrypted)).text,/synthetic-legacy/)
  assert.equal(existsSync(join(checkedProfileDataFolder(a.id)!,'downloads.json')),false)
  console.log('PASS real system encryption migrated old download list and isolated restored IDs')
  const fake=new EventEmitter(),item=new Item()
  downloads.connect(fake as unknown as Electron.Session,a.id);fake.emit('will-download',{},item)
  const live=downloads.list(a.id).find(x=>x.state==='running')!
  assert.ok(live);await downloads.action(b.id,{type:'cancel',id:live.id});assert.equal(item.cancelled,0)
  await downloads.action(a.id,{type:'paused',id:live.id});assert.equal(item.paused,1)
  assert.equal(profiles.deleteIt(a.id),true);await downloads.forgetProfile(a.id)
  await new Promise(r=>setTimeout(r,550))
  assert.equal(item.cancelled,1);assert.equal(existsSync(join(dir,'profile-data',String(a.id))),false)
  assert.equal(downloads.list(a.id).length,0)
  console.log('PASS live download cannot be controlled by another profile; late event cannot recreate deleted metadata')
  const real=session.fromPartition('persist:profile-'+b.id)
  downloads.connect(real,b.id)
  real.downloadURL(url+'/download')
  await wait(()=>downloads.list(b.id).some(d=>d.state==='done'&&d.nameText==='synthetic.txt'))
  const done=downloads.list(b.id).find(d=>d.nameText==='synthetic.txt')!
  assert.equal(readFileSync(done.pathName,'utf8'),'synthetic file')
  assert.match(done.pathName,new RegExp('Profile-'+b.id))
  await downloads.setClearOnExit(b.id,true);await downloads.onExit()
  assert.deepEqual(JSON.parse((await decrypt(readFileSync(join(checkedProfileDataFolder(b.id)!,'downloads.bin')))).text).spisok,[])
  assert.equal(existsSync(done.pathName),true)
  console.log('PASS real loopback Chromium download uses stable profile folder; clear-on-exit erases metadata not saved file')

  const agent=new Agent({} as never,{enabled:()=>true} as never)
  const pa=new BrowserWindow({show:false,webPreferences:{partition:'persist:test-agent-a',sandbox:true,contextIsolation:true,nodeIntegration:false}})
  const pb=new BrowserWindow({show:false,webPreferences:{partition:'persist:test-agent-b',sandbox:true,contextIsolation:true,nodeIntegration:false}})
  const ca=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}})
  const cb=new BrowserWindow({show:false,webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}})
  await Promise.all([pa.loadURL(url),pb.loadURL(url),ca.loadURL('about:blank'),cb.loadURL('about:blank')])
  const text=await agent.snapshotForChat(pa.webContents,ca.webContents,()=>true);assert.ok(text?.includes('Synthetic page'))
  const cmd='SILAS: scroll down'
  assert.equal((await agent.performFromChat(pb.webContents,cmd,ca.webContents,()=>true)).executed,0)
  assert.equal((await agent.performFromChat(pa.webContents,cmd,cb.webContents,()=>true)).executed,0)
  assert.equal((await agent.performFromChat(pa.webContents,cmd,ca.webContents,()=>false)).executed,0)
  const accepted=await agent.performFromChat(pa.webContents,cmd,ca.webContents,()=>true)
  assert.equal(accepted.executed,1)
  assert.equal((await agent.performFromChat(pa.webContents,cmd,ca.webContents,()=>true)).executed,0)
  console.log('PASS exact tab and panel ownership; same-URL foreign view, wrong panel, inactive scope and replay all rejected')

  const epochs=new ProfileViewEpochs(),epoch=epochs.current(b.id)
  const prior=pb.webContents, address=reloadAddress(prior.getURL(),undefined,undefined,undefined,()=>false)
  epochs.advance(b.id);pb.destroy()
  const reopened=new BrowserWindow({show:false,webPreferences:{partition:'persist:test-agent-b',sandbox:true,contextIsolation:true,nodeIntegration:false}})
  await reopened.loadURL(address)
  assert.equal(prior.isDestroyed(),true);assert.equal(epochs.matches(b.id,epoch),false)
  assert.equal(reopened.webContents.getURL(),url+'/')
  console.log('PASS real old renderer retired, preserved local address can load in fresh view only')
  for(const w of [pa,ca,cb,reopened])if(!w.isDestroyed())w.destroy()
}
const timeout=setTimeout(()=>{console.error('TIMEOUT');app.exit(1)},90_000)
run().then(()=>{clearTimeout(timeout);server.close();app.exit(0)},e=>{clearTimeout(timeout);server.close();console.error(e);app.exit(1)})
