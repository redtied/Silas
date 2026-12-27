// Downloads are owned by one numeric profile and one live item. Persistent
// metadata (URLs, local paths and filenames) is encrypted like browser history.
import { app, dialog, shell, type DownloadItem, type Session } from 'electron'
import { join, extname, dirname, basename, isAbsolute, resolve } from 'node:path'
import { existsSync, mkdirSync, copyFileSync, unlinkSync, lstatSync, realpathSync, constants } from 'node:fs'
import type { Download, DownloadAction } from '../shared/ipc'
import type { Profiles } from './profiles'
import { checkedQuarantineFolder, removeQuarantineFolder, removeProfileDataFolder, removeLegacyDownloadsPending, validDataId } from './profile-data'
import { readDownloadStore, writeDownloadStore, retryUrl, MAX_IN_LIST, type DownloadsFile } from './downloads-store'
import { defaultDownloadFolder, downloadsConflict, usesAnotherDefaultFolder } from './download-paths'
import { vaultAvailable, writeQueue } from './vault'
import { tr } from '../shared/i18n'

const PROGRAMS = /\.(exe|msi|bat|cmd|scr|ps1|lnk|jar|vbs|dmg|pkg|app|command|sh|tool|terminal|workflow|scpt|scptd|action|appimage|deb|rpm|run|desktop)$/i
const cleanName=(s:string,reserve:string):string=>{
  const n=s.replace(/[\\/:*?"<>|\u0000-\u001f]+/g,'_').replace(/^\.+/,'').replace(/[. ]+$/,'').slice(0,120)
  const name=n||reserve
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)?'_'+name:name
}
function freePath(folder:string,name:string):string {
  const ext=extname(name),base=ext?name.slice(0,-ext.length):name
  let path=join(folder,name),n=1
  while(existsSync(path))path=join(folder,base+' ('+(n++)+')'+ext)
  return path
}
type OwnedItem={profile:number; item:DownloadItem; record:Download}
const key=(profile:number,id:number)=>profile+':'+id

export class Downloads {
  private lists=new Map<number,Download[]>()
  private items=new Map<string,OwnedItem>()
  private sessions=new Map<number,Session>()
  private listeners=new Map<number,(_e:Electron.Event,item:DownloadItem)=>void>()
  private counter=0
  private last=new Map<string,{t:number;byte:number}>()
  private timers=new Map<number,ReturnType<typeof setTimeout>>()
  private cleaning=new Map<number,boolean>()
  private dirty=new Set<number>()
  private unreadable=new Set<number>()
  private retired=new Set<number>()
  private writeTimer:ReturnType<typeof setTimeout>|undefined
  private enqueue=writeQueue('downloads.bin')
  private saveWarning=false
  onChange:((profileNumber:number,newOne:boolean)=>void)|null=null
  onPersistenceWarning:(()=>void)|null=null
  onDestinationWarning:(()=>void)|null=null
  access:()=>boolean=()=>true

  constructor(private profiles:Profiles){}
  private active(id:number):boolean {return validDataId(id)&&!!this.profiles.find(id)&&!this.retired.has(id)}
  private persistable(id:number):boolean {return this.active(id)&&!this.profiles.find(id)?.oneTime&&!this.unreadable.has(id)&&vaultAvailable()}
  // Read only existing, ordinary profiles before any download can use a restored
  // ID. No plaintext fallback when system protection is unavailable.
  async initialize():Promise<boolean> {
    let ok=removeLegacyDownloadsPending()
    for(const p of this.profiles.all()) {
      if(!removeQuarantineFolder(p.id))ok=false
      if(p.oneTime)continue
      try {
        const loaded=await readDownloadStore(p.id)
        if(!loaded.valid){this.unreadable.add(p.id);ok=false;continue}
        const ff=loaded.value
        this.cleaning.set(p.id,ff.cleanup===true)
        const list=ff.cleanup?[]:ff.spisok.map(d=>({...d,id:++this.counter,profileId:p.id}))
        this.lists.set(p.id,list)
        if(loaded.migrate) {
          const saved=await writeDownloadStore(p.id,{cleanup:ff.cleanup===true,spisok:list},()=>this.persistable(p.id))
          if(!saved) {ok=false;this.unreadable.add(p.id)}
        }
      } catch {this.unreadable.add(p.id);ok=false}
    }
    return ok
  }
  private load(id:number):Download[] {
    if(!this.active(id))return []
    const prev=this.lists.get(id)
    if(prev)return prev
    const list:Download[]=[];this.lists.set(id,list);return list
  }
  list(id:number):Download[] {return this.load(id)}
  digest(id:number):{total:number;going:number;waitingList:number}{
    const ss=this.list(id)
    return {total:ss.length,going:ss.filter(d=>d.state==='running'||d.state==='paused').length,waitingList:ss.filter(d=>d.state==='confirm').length}
  }
  private markDirty(id:number):void {
    if(!this.persistable(id))return
    this.dirty.add(id)
    if(!this.writeTimer)this.writeTimer=setTimeout(()=>{void this.writeDirty()},400)
  }
  private warn():void {if(!this.saveWarning){this.saveWarning=true;this.onPersistenceWarning?.()}}
  private snapshot(id:number,clear=false):DownloadsFile {
    return {cleanup:this.cleaning.get(id)===true,spisok:clear?[]:this.load(id).map(d=>({...d}))}
  }
  private save(id:number,clear=false):Promise<boolean>{
    if(!this.persistable(id))return Promise.resolve(false)
    const snapshot=this.snapshot(id,clear)
    return this.enqueue(async()=>{
      if(!this.persistable(id))return
      if(!await writeDownloadStore(id,snapshot,()=>this.persistable(id)))throw new Error('Download metadata not saved')
    }).then(ok=>{if(!ok)this.warn();return ok})
  }
  private async writeDirty(clearOnExit=false):Promise<void>{
    clearTimeout(this.writeTimer);this.writeTimer=undefined
    const ids=new Set(this.dirty);this.dirty.clear()
    if(clearOnExit)for(const id of this.cleaning.keys())if(this.cleaning.get(id))ids.add(id)
    await Promise.all([...ids].map(id=>this.save(id,clearOnExit&&this.cleaning.get(id)===true)))
  }
  clearOnExit(id:number):boolean{return this.active(id)&&this.cleaning.get(id)===true}
  async setClearOnExit(id:number,v:boolean):Promise<void>{
    if(!this.active(id))return
    this.cleaning.set(id,v)
    // Commit the checkbox immediately so a crash after the user enabled it does
    // not revive the old list. Unreadable/disabled vaults cannot persist a change.
    if(!this.profiles.find(id)?.oneTime && !await this.save(id))this.warn()
  }
  async onExit():Promise<void>{await this.writeDirty(true)}
  // A stable default never changes on rename or when another profile is created.
  profileFolder(id:number):string {
    const p=this.profiles.find(id)
    if(p?.downloadFolder&&isAbsolute(p.downloadFolder))return p.downloadFolder
    return validDataId(id)?defaultDownloadFolder(app.getPath('downloads'),id):''
  }
  private destination(id:number):string{
    if(!this.active(id))throw new Error('Profile no longer exists')
    const folder=this.profileFolder(id)
    if(!folder||usesAnotherDefaultFolder(folder,app.getPath('downloads'),id)||this.profiles.all().some(p=>p.id!==id&&downloadsConflict(folder,this.profileFolder(p.id)))){this.onDestinationWarning?.();throw new Error('Profile download folders overlap')}
    return folder
  }

  connect(ses:Session,profileId:number):void{
    if(!this.active(profileId)||this.listeners.has(profileId))return
    this.sessions.set(profileId,ses)
    const listener=(_e:Electron.Event,item:DownloadItem)=>this.accept(profileId,item)
    this.listeners.set(profileId,listener);ses.on('will-download',listener)
  }
  private itemKey(profileId:number,id:number):string{return key(profileId,id)}
  private recordActive(d:Download):boolean{return this.active(d.profileId)&&this.list(d.profileId).includes(d)}
  private accept(profileId:number,item:DownloadItem):void{
    if(!this.active(profileId)){try{item.cancel()}catch{};return}
    const p=this.profiles.find(profileId)
    const name=cleanName(item.getFilename(),tr('m.downloads.file')),program=PROGRAMS.test(name),id=++this.counter
    const d:Download={id,profileId,nameText:name,url:retryUrl(item.getURL()),pathName:'',size:item.getTotalBytes(),received:0,speed:0,state:program?'confirm':'running',program,finished:false}
    const k=this.itemKey(profileId,id),owner={profile:profileId,item,record:d}
    this.items.set(k,owner)
    // Keep active/awaiting-confirmation records; a burst of new downloads cannot
    // evict a live item and stop deletion from cancelling it.
    const all=[d,...this.list(profileId)], keep=new Set(all.slice(0,MAX_IN_LIST))
    this.lists.set(profileId,all.filter(x=>keep.has(x)||x.state==='running'||x.state==='paused'||x.state==='confirm'))
    const live=()=>this.active(profileId)&&this.items.get(k)===owner
    item.on('updated',(_e,state)=>{
      if(!live())return
      d.received=item.getReceivedBytes();d.size=item.getTotalBytes()
      const path=item.getSavePath();if(path&&!program)d.pathName=path
      if(state==='interrupted')d.state='interrupted';else if(d.state!=='confirm')d.state=item.isPaused()?'paused':'running'
      this.speed(d);this.alert(profileId,false)
    })
    item.once('done',(_e,result)=>{
      if(!live())return
      this.items.delete(k);this.last.delete(k)
      d.received=item.getReceivedBytes();d.speed=0
      const path=item.getSavePath();if(path&&!program)d.pathName=path
      if(result==='completed'){d.finished=true;if(d.state!=='confirm')d.state='done'}
      else if(result==='cancelled'){d.state='cancelled';if(program)this.removeQuarantine(d)}
      else d.state='interrupted'
      this.alert(profileId,false,true)
    })
    try {
      const folder=this.destination(profileId)
      if(program) {
        const quarantine=checkedQuarantineFolder(profileId,id,true)!
        d.pathName=join(quarantine,name);item.setSavePath(d.pathName)
      } else if(p?.downloadAsk) item.setSaveDialogOptions({defaultPath:join(folder,name)})
      else {mkdirSync(folder,{recursive:true});d.pathName=freePath(folder,name);item.setSavePath(d.pathName)}
    } catch {d.state='interrupted';try{item.cancel()}catch{}}
    this.alert(profileId,true)
  }
  private speed(d:Download):void {
    const k=this.itemKey(d.profileId,d.id),now=Date.now(),prev=this.last.get(k)
    if(prev&&now-prev.t>=400){const v=((d.received-prev.byte)/(now-prev.t))*1000;d.speed=d.speed?d.speed*.6+v*.4:v;this.last.set(k,{t:now,byte:d.received})}
    else if(!prev)this.last.set(k,{t:now,byte:d.received})
  }
  private alert(profile:number,newOne:boolean,immediately=false):void{
    if(!this.active(profile))return
    if(newOne||immediately){
      clearTimeout(this.timers.get(profile));this.timers.delete(profile);this.markDirty(profile);this.onChange?.(profile,newOne);return
    }
    if(this.timers.has(profile))return
    this.timers.set(profile,setTimeout(()=>{this.timers.delete(profile);if(this.active(profile))this.onChange?.(profile,false)},200))
  }
  private removeQuarantine(d:Download):void {removeQuarantineFolder(d.profileId,d.id)}
  pauseAll():void{
    for(const owned of this.items.values()){
      try{if(!owned.item.isPaused()&&owned.item.getState()==='progressing')owned.item.pause()}catch{}
      if(owned.record.state==='running')owned.record.state='paused'
    }
    for(const id of this.lists.keys())this.alert(id,false,true)
  }
  async action(profileNumber:number,a:DownloadAction,win?:Electron.BaseWindow):Promise<void>{
    if(!this.active(profileNumber)||a.type==='close')return
    if(a.type==='cleanupOnExit'){await this.setClearOnExit(profileNumber,a.value===true);this.alert(profileNumber,false,true);return}
    const list=this.list(profileNumber)
    if(a.type==='clear'){
      this.lists.set(profileNumber,list.filter(x=>x.state==='running'||x.state==='paused'||x.state==='confirm'))
      // Clear is a privacy action: persist immediately rather than just debounce.
      if(!this.profiles.find(profileNumber)?.oneTime && !await this.save(profileNumber))this.warn()
      this.alert(profileNumber,false,true);return
    }
    const d=list.find(x=>x.id===a.id&&x.profileId===profileNumber)
    if(!d)return
    const owned=this.items.get(this.itemKey(profileNumber,d.id))
    const item=owned?.record===d?owned.item:undefined
    if(!this.access()&&(a.type==='resume'||a.type==='again'))return
    switch(a.type){
      case 'paused':if(item&&d.state==='running'){item.pause();d.state='paused'}break
      case 'resume':if(item&&item.canResume()){item.resume();d.state='running'}break
      case 'cancel':if(item)item.cancel();else if(d.state==='confirm'){d.state='cancelled';this.removeQuarantine(d)}break
      case 'open':if(d.finished&&d.state==='done'&&d.pathName&&isAbsolute(d.pathName)&&existsSync(d.pathName))void shell.openPath(d.pathName);break
      case 'show':if(d.pathName&&isAbsolute(d.pathName)&&existsSync(d.pathName))shell.showItemInFolder(d.pathName);break
      case 'again':{
        const ses=this.sessions.get(profileNumber),url=retryUrl(d.url)
        if(ses&&url){this.lists.set(profileNumber,list.filter(x=>x.id!==d.id));ses.downloadURL(url)}
        break
      }
      case 'confirm':await this.confirm(profileNumber,d,item,win);break
    }
    this.alert(profileNumber,false,true)
  }
  private async confirm(profile:number,d:Download,item:DownloadItem|undefined,win?:Electron.BaseWindow):Promise<void>{
    if(d.state!=='confirm'||!this.recordActive(d))return
    if(!d.finished){
      if(!item)return
      d.state='running'
      item.once('done',()=>{if(d.finished&&this.recordActive(d)){d.state='confirm';void this.moveNow(profile,d).then(()=>this.alert(profile,false,true))}})
      return
    }
    await this.moveNow(profile,d,win)
  }
  private async moveNow(profile:number,d:Download,win?:Electron.BaseWindow):Promise<void>{
    try {
      if(!this.recordActive(d))return
      const p=this.profiles.find(profile),folder=this.destination(profile)
      let target:string,overwrite=false
      if(p?.downloadAsk){
        const opts={defaultPath:join(folder,d.nameText)}
        const rr=win?await dialog.showSaveDialog(win,opts):await dialog.showSaveDialog(opts)
        if(rr.canceled||!rr.filePath||!this.recordActive(d))return
        target=rr.filePath;overwrite=true // the native dialog is the explicit choice
      }else{mkdirSync(folder,{recursive:true});target=freePath(folder,d.nameText)}
      if(!this.recordActive(d))return
      const quarantine=checkedQuarantineFolder(profile,d.id)
      if(!quarantine||resolve(d.pathName)!==resolve(join(quarantine,d.nameText))||lstatSync(d.pathName).isSymbolicLink()||dirname(realpathSync(d.pathName))!==quarantine)throw new Error('Invalid quarantined file')
      mkdirSync(dirname(target),{recursive:true})
      // Never replace a file in the default folder just because it appeared
      // between choosing the free name and saving.
      copyFileSync(d.pathName,target,overwrite?0:constants.COPYFILE_EXCL)
      try{unlinkSync(d.pathName)}catch{/* startup cleanup retries only the owned quarantine */}
      this.removeQuarantine(d)
      d.pathName=target;d.state='done';d.finished=true
    }catch{console.error('[downloads] failed to move from quarantine');d.state='interrupted';d.finished=false}
  }

  // Retire ownership first; event callbacks and queued writes must not recreate
  // a profile directory after deletion. Then wait for any active write.
  async forgetProfile(id:number):Promise<boolean>{
    this.retired.add(id)
    const ses=this.sessions.get(id),listener=this.listeners.get(id)
    if(ses&&listener)try{ses.removeListener('will-download',listener)}catch{}
    this.sessions.delete(id);this.listeners.delete(id)
    for(const [k,v] of this.items)if(v.profile===id){
      this.items.delete(k);this.last.delete(k)
      try{v.item.cancel()}catch{}
    }
    clearTimeout(this.timers.get(id));this.timers.delete(id)
    this.lists.delete(id);this.cleaning.delete(id);this.dirty.delete(id);this.unreadable.delete(id)
    await this.enqueue(async()=>{})
    return removeProfileDataFolder(id)
  }
}
