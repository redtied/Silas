// Disk space taken by a profile: its partition in userData/Partitions/profile-<id> (cookies, localStorage, IndexedDB,
// cache, all inside). Computed ON DEMAND and cached: walking the folders of hundreds of profiles on every frame means lag.
// The HTTP cache lies inside the same folder, so we do not add session.getCacheSize() separately: the sum would count it twice.
import { app } from 'electron'
import { join } from 'node:path'
import { readdir, stat } from 'node:fs/promises'

async function folderSize(pathName: string): Promise<number> {
  let sum = 0
  let records
  try { records = await readdir(pathName, { withFileTypes: true }) } catch { return 0 }
  for (const zz of records) {
    const pp = join(pathName, zz.name)
    try { sum += zz.isDirectory() ? await folderSize(pp) : (await stat(pp)).size } catch { /* the file vanished during counting */ }
  }
  return sum
}

const LIFETIME_MS = 5 * 60_000 // a computed value counts as fresh for 5 minutes

export class Place {
  private cache = new Map<number, { byte: number; vv: number }>()
  private root = join(app.getPath('userData'), 'Partitions')

  async profile(id: number, fresher = false): Promise<number> {
    const kk = this.cache.get(id)
    if (kk && !fresher && Date.now() - kk.vv < LIFETIME_MS) return kk.byte
    const byte = await folderSize(join(this.root, `profile-${id}`))
    this.cache.set(id, { byte, vv: Date.now() })
    return byte
  }
  // Profile CACHE size comes from the same partition folders as the total size (not from session.getCacheSize: it does not see Code Cache and GPU cache)
  async profileCache(id: number): Promise<number> {
    const root = join(this.root, `profile-${id}`)
    let ss = 0
    for (const nameText of ['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GrShaderCache', 'ShaderCache', 'Shared Dictionary', 'Service Worker/CacheStorage', 'Service Worker/ScriptCache']) ss += await folderSize(join(root, ...nameText.split('/')))
    return ss
  }
  forget(id: number): void { this.cache.delete(id) }
  // For sorting by size: what is already computed (without walking the disk)
  known2(id: number): number | undefined { return this.cache.get(id)?.byte }
}
