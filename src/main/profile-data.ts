// Profile metadata stays under a numeric, non-reused ID. Paths are not
// accepted from site messages or from stored JSON.
import { app } from 'electron'
import { join, relative, isAbsolute, sep } from 'node:path'
import { existsSync, lstatSync, realpathSync, mkdirSync, rmSync, readdirSync } from 'node:fs'

export const root = (): string => join(app.getPath('userData'), 'profile-data')
export const validDataId = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0
export const profileDataFolder = (id: number): string => {
  if (!validDataId(id)) throw new Error('Invalid profile ID')
  return join(root(),String(id))
}
function childFolder(parent: string, name: string, create: boolean): string | null {
  const child=join(parent,name)
  if (!existsSync(child)) { if (!create) return null; mkdirSync(child) }
  const stat=lstatSync(child)
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe profile data directory')
  const resolved=realpathSync(child), rel=relative(parent,resolved)
  if (rel!==name) throw new Error('Unsafe profile data directory')
  return resolved
}
export function checkedProfileDataFolder(id: number, create=false): string | null {
  if (!validDataId(id)) throw new Error('Invalid profile ID')
  const base=realpathSync(app.getPath('userData'))
  const parent=childFolder(base,'profile-data',create)
  return parent ? childFolder(parent,String(id),create) : null
}
export function checkedQuarantineFolder(id: number, downloadId?: number, create=false): string | null {
  const parent=checkedProfileDataFolder(id,create)
  if (!parent) return null
  const quarantine=childFolder(parent,'quarantine',create)
  if (!quarantine || downloadId===undefined) return quarantine
  if (!validDataId(downloadId)) throw new Error('Invalid download ID')
  return childFolder(quarantine,String(downloadId),create)
}
function safeRemove(folder: string): void {
  // Check all descendants before recursion. A symlink or junction must never
  // cause cleanup to follow a path outside the profile-owned directory.
  const stack=[folder]
  while (stack.length) {
    const current=stack.pop()!
    for (const name of readdirSync(current)) {
      const file=join(current,name), st=lstatSync(file)
      if (st.isSymbolicLink()) throw new Error('Unsafe link in profile-owned data')
      const rel=relative(folder,realpathSync(file))
      if (isAbsolute(rel) || rel==='..' || rel.startsWith('..'+sep)) throw new Error('Unsafe path in profile-owned data')
      if (st.isDirectory()) stack.push(file)
    }
  }
  rmSync(folder,{recursive:true,force:true})
}
export function removeQuarantineFolder(id: number, downloadId?: number): boolean {
  try { const folder=checkedQuarantineFolder(id,downloadId); if (folder) safeRemove(folder); return true }
  catch { return false }
}
export function removeProfileDataFolder(id: number): boolean {
  try { const folder=checkedProfileDataFolder(id); if (folder) safeRemove(folder); return true }
  catch { return false }
}
export function removeLegacyDownloadsPending(): boolean {
  try {
    const base=realpathSync(app.getPath('userData'))
    const folder=childFolder(base,'downloads-pending',false)
    if(folder) safeRemove(folder)
    return true
  } catch { return false }
}
