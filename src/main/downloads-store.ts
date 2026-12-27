// Download metadata can contain signed URLs and paths. Keep it under the same
// protected OS storage policy as history, and migrate a legacy JSON only after
// a verified encrypted write. No encryption means no new persistent metadata.
import { join, isAbsolute, basename, extname } from 'node:path'
import { existsSync, lstatSync } from 'node:fs'
import { readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import type { Download, DownloadState } from '../shared/ipc'
import { checkedProfileDataFolder, validDataId } from './profile-data'
import { renameLegacyKeys } from '../shared/legacy-keys'
import { vaultAvailable, decrypt, encrypt } from './vault'

const STATES: DownloadState[]=['running','paused','confirm','done','cancelled','interrupted']
export const MAX_IN_LIST=50
export interface DownloadsFile { cleanup?: boolean; spisok: Download[] }
export const retryUrl=(raw:unknown):string=>{
  try {
    if(typeof raw!=='string' || raw.length>8192) return ''
    const u=new URL(raw)
    if(!['http:','https:'].includes(u.protocol) || u.username || u.password) return ''
    // Preserve the actual authorized URL in the encrypted store for retry.
    return u.href
  } catch { return '' }
}
export function normalizeDownloads(raw: unknown, id: number): DownloadsFile {
  if(!validDataId(id) || !raw || typeof raw!=='object' || Array.isArray(raw)) throw new Error('Invalid download metadata')
  const j=raw as Partial<DownloadsFile>, listing=Array.isArray(j.spisok)?j.spisok:[]
  const records:Download[]=[]
  for(const x of listing.slice(0,MAX_IN_LIST)) {
    if(!x || typeof x!=='object' || typeof x.nameText!=='string' || !STATES.includes(x.state)) continue
    const running=x.state==='running'||x.state==='paused'||x.state==='confirm'
    const pathName=typeof x.pathName==='string' && isAbsolute(x.pathName) && x.pathName.length<=1024 ? x.pathName : ''
    const done=!running && x.state==='done' && x.finished===true && !!pathName
    records.push({id:Number.isSafeInteger(x.id)?x.id:0, profileId:id,nameText:x.nameText.slice(0,200),url:retryUrl(x.url),
      pathName:running?'':pathName,size:Number.isFinite(x.size)?Math.max(0,x.size):0,received:Number.isFinite(x.received)?Math.max(0,x.received):0,speed:0,
      state:running || (x.state==='done'&&!done)?'interrupted':x.state,program:x.program===true,finished:done})
  }
  return {cleanup:j.cleanup===true,spisok:records}
}
function checkedFile(folder:string,name:string):string {
  const file=join(folder,name)
  if(existsSync(file)) { const st=lstatSync(file); if(st.isSymbolicLink()||!st.isFile())throw new Error('Unsafe download metadata file') }
  return file
}
export interface LoadedDownloads { value:DownloadsFile; migrate:boolean; valid:boolean }
export async function readDownloadStore(id:number):Promise<LoadedDownloads> {
  const empty=()=>({value:{spisok:[]},migrate:false,valid:true})
  const folder=checkedProfileDataFolder(id)
  if(!folder)return empty()
  const file=checkedFile(folder,'downloads.bin'), legacy=checkedFile(folder,'downloads.json')
  if(!existsSync(file)&&!existsSync(legacy))return empty()
  if(!vaultAvailable())return {value:{spisok:[]},migrate:false,valid:false}
  try {
    if(existsSync(file)) {
      const decoded=await decrypt(await readFile(file))
      const value=normalizeDownloads(renameLegacyKeys(JSON.parse(decoded.text)),id)
      return {value,migrate:decoded.reEncrypt||existsSync(legacy)||value.cleanup===true,valid:true}
    }
    const value=normalizeDownloads(renameLegacyKeys(JSON.parse(await readFile(legacy,'utf8'))),id)
    return {value,migrate:true,valid:true}
  } catch { return {value:{spisok:[]},migrate:false,valid:false} }
}
export async function writeDownloadStore(id:number,value:DownloadsFile,isLive:()=>boolean=()=>true):Promise<boolean> {
  if(!vaultAvailable()||!isLive())return false
  let temp:string|undefined
  try {
    const encoded=JSON.stringify(value), cipher=await encrypt(encoded)
    if(!isLive())return false
    const folder=checkedProfileDataFolder(id,true)!
    const file=checkedFile(folder,'downloads.bin'),legacy=checkedFile(folder,'downloads.json')
    temp=join(folder,'downloads-'+randomUUID()+'.tmp')
    await writeFile(temp,cipher,{flag:'wx'})
    if(!isLive())return false
    // Prove the encrypted replacement can be read before retiring plaintext.
    const decoded=await decrypt(await readFile(temp))
    if(decoded.text!==encoded || !isLive())return false
    await rename(temp,file); temp=undefined
    if(existsSync(legacy))await unlink(legacy)
    return true
  } catch {return false}
  finally {if(temp)await unlink(temp).catch(()=>{})}
}
