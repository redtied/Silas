import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ipcMain, dialog, app } from 'electron'
import { attachBackups } from '../src/main/bridge-backups'
import { BackupError } from '../src/main/backup-core'
import { CH } from '../src/shared/ipc'
const base=pathToFileURL(join(__dirname,'../startpage','settings.html')).href
const sample='/synthetic-only/selected.silasbackup'
function owner(url=base){
 const frame={url,parent:null,detached:false};const sender=Object.assign(new EventEmitter(),{mainFrame:frame,isDestroyed:()=>false,getURL:()=>frame.url});return {sender,senderFrame:frame}
}
function qa(){
 const handles=new Map<string,(...a:any[])=>any>();(ipcMain as any).handle=(c:string,f:any)=>handles.set(c,f)
 let signedIn=true, picked={canceled:false,filePaths:[sample]}, digestDelay:Promise<unknown>|undefined; const actions:string[]=[];const settingsWrites:unknown[]=[];let pickedAsync:Promise<typeof picked>|undefined
 ;(dialog as any).showOpenDialog=async()=>pickedAsync??picked
 const kk={folder:()=>'/synthetic-only',estimate:async()=>({}),digest:async()=>{if(digestDelay)await digestDelay;return{type:'full',encrypted:true}},prepareRestore:async(p:string,k:string)=>{actions.push(p);if(k!=='synthetic-valid')throw new BackupError('password','synthetic password required')}}
 const settings={get:()=>({}),set:(value:unknown)=>settingsWrites.push(value)}
 const invalidate=attachBackups(kk as any,settings as any,()=>signedIn,()=>({} as any))
 const call=(c:string,e:any,...args:any[])=>handles.get(c)!(e,...args)
 return {call,actions,settingsWrites,changePick:(v:typeof picked)=>picked=v,lock:()=>signedIn=false,unlock:()=>signedIn=true,invalidate,delay:(p:Promise<unknown>)=>digestDelay=p,dialogDelay:(p:Promise<typeof picked>|undefined)=>pickedAsync=p}
}
test('backup bridge only authorizes exact current main settings frame', async()=>{
 const q=qa();const valid=owner(base+'?section=backup#restore');assert.ok(await q.call(CH.backupsData,valid))
 assert.equal(await q.call(CH.backupsData,owner(base+'.old')),null)
 const child=owner();child.senderFrame={...child.senderFrame,parent:{} as never};assert.equal(await q.call(CH.backupsData,child),null)
 const detached=owner();detached.senderFrame.detached=true;assert.equal(await q.call(CH.backupsData,detached),null)
 const unrelated=owner();unrelated.senderFrame={...unrelated.senderFrame};assert.equal(await q.call(CH.backupsData,unrelated),null)
 q.lock();assert.equal(await q.call(CH.backupsData,valid),null)
})
test('backup restore selection belongs to choosing document and remains retryable on password error only while current',async()=>{
 const q=qa(),a=owner(),b=owner();assert.equal((await q.call(CH.backupsPick,a)).pathName,sample)
 assert.ok((await q.call(CH.backupsRestore,b,sample,'synthetic-valid')).error);assert.deepEqual(q.actions,[])
 const wrong=await q.call(CH.backupsRestore,a,sample,'wrong');assert.equal(wrong.passwordNeeded,true);assert.equal(q.actions.length,1)
 a.sender.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});assert.ok((await q.call(CH.backupsRestore,a,sample,'synthetic-valid')).error);assert.equal(q.actions.length,1)
 await q.call(CH.backupsPick,a);q.changePick({canceled:true,filePaths:[]});assert.equal(await q.call(CH.backupsPick,a),null);assert.ok((await q.call(CH.backupsRestore,a,sample,'synthetic-valid')).error);assert.equal(q.actions.length,1)
 q.changePick({canceled:false,filePaths:[sample]});await q.call(CH.backupsPick,a)
 ;(app as any).relaunch=()=>{};(app as any).exit=()=>{}
 assert.deepEqual(await q.call(CH.backupsRestore,a,sample,'synthetic-valid'),{ok:true});assert.equal(q.actions.length,2)
 assert.ok((await q.call(CH.backupsRestore,a,sample,'synthetic-valid')).error);assert.equal(q.actions.length,2)
})
test('pending digest cannot revive selection after navigation',async()=>{
 const q=qa(),a=owner();let finish!:()=>void;q.delay(new Promise<void>(ok=>finish=ok));const work=q.call(CH.backupsPick,a);await Promise.resolve();a.sender.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});finish();assert.equal(await work,null);assert.ok((await q.call(CH.backupsRestore,a,sample,'synthetic-valid')).error);assert.deepEqual(q.actions,[])
})

test('backup folder dialog cannot write after document navigation or account exit/reentry',async()=>{
 const q=qa(),a=owner()
 assert.equal(await q.call(CH.backupsFolder,a),sample);assert.deepEqual(q.settingsWrites,[{backups:{folder:sample}}])
 let finish!:(v:{canceled:boolean;filePaths:string[]})=>void
 q.dialogDelay(new Promise(ok=>finish=ok));const work=q.call(CH.backupsFolder,a)
 a.sender.emit('did-start-navigation',{isMainFrame:true,isSameDocument:false});finish({canceled:false,filePaths:['/synthetic-only/stale']});assert.equal(await work,null);assert.equal(q.settingsWrites.length,1)
 q.dialogDelay(new Promise(ok=>finish=ok));const exitWork=q.call(CH.backupsFolder,a)
 q.lock();q.invalidate();q.unlock();finish({canceled:false,filePaths:['/synthetic-only/stale-account']});assert.equal(await exitWork,null);assert.equal(q.settingsWrites.length,1)
 q.dialogDelay(undefined);assert.equal(await q.call(CH.backupsFolder,a),sample);assert.equal(q.settingsWrites.length,2)
 q.dialogDelay(new Promise(ok=>finish=ok));const first=q.call(CH.backupsFolder,a);const olderFinish=finish
 q.dialogDelay(new Promise(ok=>finish=ok));const second=q.call(CH.backupsFolder,a)
 finish({canceled:false,filePaths:['/synthetic-only/latest']});assert.equal(await second,'/synthetic-only/latest');olderFinish({canceled:false,filePaths:['/synthetic-only/older']});assert.equal(await first,null);assert.equal(q.settingsWrites.length,3)
 q.dialogDelay(new Promise(ok=>finish=ok));const destroyed=q.call(CH.backupsFolder,a);a.sender.emit('destroyed');finish({canceled:false,filePaths:['/synthetic-only/stale-destroyed']});assert.equal(await destroyed,null);assert.equal(q.settingsWrites.length,3)
})
test('account exit invalidates an already selected restore and pending chooser on same retained document',async()=>{
 const q=qa(),a=owner();await q.call(CH.backupsPick,a)
 q.lock();q.invalidate();q.unlock();assert.ok((await q.call(CH.backupsRestore,a,sample,'synthetic-valid')).error);assert.deepEqual(q.actions,[])
 let finish!:(v:{canceled:boolean;filePaths:string[]})=>void;q.dialogDelay(new Promise(ok=>finish=ok));const work=q.call(CH.backupsPick,a)
 q.lock();q.invalidate();q.unlock();finish({canceled:false,filePaths:[sample]});assert.equal(await work,null);assert.ok((await q.call(CH.backupsRestore,a,sample,'synthetic-valid')).error);assert.deepEqual(q.actions,[])
 q.dialogDelay(undefined);await q.call(CH.backupsPick,a);assert.equal((await q.call(CH.backupsRestore,a,sample,'wrong')).passwordNeeded,true);assert.equal(q.actions.length,1)
})
