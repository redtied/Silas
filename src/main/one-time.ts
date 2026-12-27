// Temporary profiles reserve their cleanup ticket before any partition is opened.
// On startup we retry until both Chromium files and encrypted stores are purged.
import { app } from 'electron'
import { join, relative, isAbsolute, sep } from 'node:path'
import { existsSync, readFileSync, writeFileSync, rmSync, unlinkSync, renameSync, realpathSync, lstatSync } from 'node:fs'

const markerName = 'one-time-deletions.json'
const oldName = 'razovye-k-deletion.json'
const valid = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0
const root = () => app.getPath('userData')
function readMarker(path: string): number[] {
  if (!existsSync(path)) return []
  const raw: unknown = JSON.parse(readFileSync(path, 'utf8'))
  if (!Array.isArray(raw) || !raw.every(valid)) throw new Error('Invalid temporary profile cleanup marker')
  return raw
}
export function invalidDeletionMarkers(): boolean {
  return [markerName, oldName].some(name => { try { readMarker(join(root(), name)); return false } catch { return true } }) || (()=>{try{readExplicitDeletionFile(join(root(),explicitName));return false}catch{return true}})()
}
export function pendingDeletionIds(): number[] {
  const ids = new Set<number>()
  for (const name of [markerName, oldName]) {
    try { for (const id of readMarker(join(root(), name))) ids.add(id) }
    catch { console.error('[one-time] invalid cleanup marker, retaining it for recovery') }
  }
  return [...ids]
}
function writeMarker(ids: number[]): void {
  const file = join(root(), markerName), tmp = file + '.tmp'
  writeFileSync(tmp, JSON.stringify([...new Set(ids)]))
  renameSync(tmp, file)
}
/** An invalid existing marker is never overwritten. Refuse creation rather than lose cleanup tickets. */
export function markForDeletion(ids: number[]): boolean {
  if (!ids.length) return true
  try {
    if (!ids.every(valid)) throw new Error('Invalid temporary profile ID')
    writeMarker([...readMarker(join(root(), markerName)), ...readMarker(join(root(), oldName)), ...ids])
    return true
  } catch { console.error('[one-time] could not save cleanup marker'); return false }
}
/** After disk and encrypted store deletion have succeeded, retire only those tickets. */
export function completeOneTime(ids: number[]): boolean {
  if (!ids.length) return true
  try {
    const all = [...readMarker(join(root(), markerName)), ...readMarker(join(root(), oldName))]
    writeMarker(all.filter(id => !ids.includes(id)))
    const legacy = join(root(), oldName)
    if (existsSync(legacy)) unlinkSync(legacy)
    return true
  } catch { console.error('[one-time] cleanup ticket retained'); return false }
}
/** Check resolved directory boundaries before deleting; refuse reparse points or unexpected files. */
function eraseFolder(base: string, parent: string, name: string): boolean {
  const directory = join(base, parent), folder = join(directory, name)
  try {
    if (!existsSync(directory)) return true
    if (lstatSync(directory).isSymbolicLink() || !lstatSync(directory).isDirectory()) return false
    const resolved = realpathSync(directory)
    const rel = relative(base, resolved)
    if (isAbsolute(rel) || rel === '..' || rel.startsWith('..' + sep) || rel !== parent) return false
    if (!existsSync(folder)) return true
    const st = lstatSync(folder)
    if (st.isSymbolicLink() || !st.isDirectory()) return false
    if (relative(resolved, realpathSync(folder)) !== name) return false
    rmSync(folder, { recursive: true, force: true })
    return !existsSync(folder)
  } catch { return false }
}
/** Runs before any Chromium partitions are opened. Failed tickets remain for the next startup. */
export function eraseOneTime(ids: number[]): number[] {
  const base = realpathSync(root())
  const completed = ids.filter(valid).filter(id => {
    const a = eraseFolder(base, 'Partitions', 'profile-' + id)
    const b = eraseFolder(base, 'profile-data', String(id))
    if (!a || !b) console.error('[profiles] cleanup incomplete; will retry')
    return a && b
  })
  return completed
}


// Explicit ordinary deletion is a separate intent from legacy temporary
// tickets. Bind an extant record to its seed; a conflicting record is never
// erased automatically. IDs already absent can still have residual files.
const explicitName='profile-deletions.json'
interface DeletionIntent { id:number; seed:number }
export function readExplicitDeletionFile(file:string):DeletionIntent[]{
  if(!existsSync(file))return []
  const raw:unknown=JSON.parse(readFileSync(file,'utf8'))
  if(!Array.isArray(raw))throw new Error('Invalid profile deletion marker')
  const seen=new Set<number>()
  return raw.map(entry=>{
    if(!entry||typeof entry!=='object'||!valid(entry.id)||!valid(entry.seed)||seen.has(entry.id))throw new Error('Invalid profile deletion marker')
    seen.add(entry.id);return {id:entry.id,seed:entry.seed}
  })
}
export function pendingExplicitDeletions():DeletionIntent[]{
  try{return readExplicitDeletionFile(join(root(),explicitName))}
  catch{console.error('[profile] invalid deletion marker retained');return []}
}
function saveExplicit(intents:DeletionIntent[]):void{
  const path=join(root(),explicitName),temp=path+'.tmp'
  writeFileSync(temp,JSON.stringify(intents));renameSync(temp,path)
}
export function markExplicitDeletion(id:number,seed:number):boolean{
  try {
    if(!valid(id)||!valid(seed))return false
    const list=readExplicitDeletionFile(join(root(),explicitName)),old=list.find(x=>x.id===id)
    if(old)return old.seed===seed
    list.push({id,seed});saveExplicit(list);return true
  }catch{return false}
}
export function completeExplicitDeletions(ids:number[]):boolean{
  if(!ids.length)return true
  try{
    saveExplicit(readExplicitDeletionFile(join(root(),explicitName)).filter(x=>!ids.includes(x.id)));return true
  }catch{return false}
}
