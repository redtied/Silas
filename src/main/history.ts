// History and bookmarks are PER PROFILE and ENCRYPTED (safeStorage, DPAPI on Windows), like passwords.
//
// WHY WE ENCRYPT, though Chrome does not. The list of visited pages is exactly what a person buys from a privacy
// browser. Leaving it in plain text in userData while the site says "private browser" would deceive
// the buyer. The honest boundary is the same as for passwords: this protects against "the file was taken", not against whoever sits at this
// machine under your account.
//
// STORAGE: ONE FILE PER PROFILE (history/<id>.bin). Before, all profiles lay in one history.bin, and every write encrypted and wrote the WHOLE file:
// with hundreds of profiles ("unlimited profiles" is the main selling point) that is tens of megabytes per navigation. Now only the profile where something
// changed goes to disk, and at startup files are read one by one. The old history.bin is split into files on first run and set aside as history.bin.migrated.
//
// WHY ONE FILE FOR BOTH LISTS (history and bookmarks of ONE profile). History and bookmarks are written at the same moments (navigation, adding), read
// by the same pages and deleted together with the profile. Two files would mean two write queues and two encryptions
// per navigation.
//
// WRITING IS NOT ON EVERY NAVIGATION. Encrypting the whole list on every navigation is tens of kilobytes per click on a weak
// machine. So: in memory at once, to disk with a delay and always on exit.
import { app } from 'electron'
import { join, relative } from 'node:path'
import { existsSync, mkdirSync, realpathSync, lstatSync } from 'node:fs'
import { readFile, writeFile, readdir, rename, unlink } from 'node:fs/promises'
import { vaultAvailable, encrypt, decrypt, writeQueue } from './vault'
import { tr } from '../shared/i18n'
import { renameLegacyKeys } from '../shared/legacy-keys'

export interface HistoryEntry { url: string; title: string; when: number }
export interface Bookmark { url: string; title: string; when: number }

const MAX_HISTORY = 3000 // per profile; beyond that we trim the old. This is not an archive but "go back to what I opened"
const MAX_BOOKMARKS = 2000
const WRITE_DELAY = 4000
const ADDRESS_LENGTH = 2000
const TITLE_LENGTH = 300

interface Inside { ii: Record<string, HistoryEntry[]>; zz: Record<string, Bookmark[]> }
const empty = (): Inside => ({ ii: {}, zz: {} })

/** What we do not write to history at all: our own pages, service schemes and extension pages. */
export function suitableForHistory(url: string): boolean {
  return /^https?:\/\//i.test(url) && !url.startsWith('http://127.0.0.1:0')
}

export class History {
  private folder = join(app.getPath('userData'), 'history')
  private oldFile = join(app.getPath('userData'), 'history.bin')
  private data: Inside | null = null
  private unreadables = new Set<string>() // profiles whose file did not decrypt: we leave it alone, writing an empty one would erase the user's history
  private dirty = new Set<string>() // profiles that changed and are not yet written
  private timer: ReturnType<typeof setTimeout> | null = null
  private enqueue = writeQueue('history.bin')
  /** History is off entirely (global setting) or in this profile: asked of whoever created us. */
  shouldKeep: (profileNumber: number) => boolean = () => true
  onChange: (() => void) | null = null
  /** Disk write failure: without this the history would silently vanish after a restart, as it used to. Like passwords. */
  onWriteFailure: ((text: string) => void) | null = null
  private failureSaid = false // so that a series of failed writes does not flood the user with identical plates

  available(): boolean { return vaultAvailable() }

  async load(): Promise<void> {
    this.data = empty()
    if (!this.available()) return
    try { mkdirSync(this.folder, { recursive: true }) } catch { /* creating the folder failed: reading below will also fail and will say so */ }
    // Migration: split the old shared file into profile files once
    if (existsSync(this.oldFile) && !(await this.hasProfileFiles())) {
      try {
        const rr = await decrypt(await readFile(this.oldFile))
        this.data = parse(renameLegacyKeys(JSON.parse(rr.text)))
        for (const kk of new Set([...Object.keys(this.data.ii), ...Object.keys(this.data.zz)])) this.dirty.add(kk)
        this.write()
        await this.enqueue(async () => { await rename(this.oldFile, this.oldFile + '.migrated') })
      } catch {
        this.unreadables.add('*') // the old file could not be read: leave it as is, write nothing over it
        console.error('[history] history.bin was not read')
      }
      return
    }
    let names: string[] = []
    try { names = (await readdir(this.folder)).filter((hh) => /^\d+\.bin$/.test(hh)) } catch { return }
    // A few files at a time: dozens of profiles must not decrypt one after another for seconds
    for (let i = 0; i < names.length; i += 8) {
      await Promise.all(names.slice(i, i + 8).map(async (nameText) => {
        const kk = nameText.slice(0, -4)
        try {
          const rr = await decrypt(await readFile(join(this.folder, nameText)))
          const part = parse(renameLegacyKeys(JSON.parse(rr.text)))
          if (part.ii[kk]) this.everything().ii[kk] = part.ii[kk]
          if (part.zz[kk]) this.everything().zz[kk] = part.zz[kk]
          if (rr.reEncrypt) this.dirty.add(kk)
        } catch { this.unreadables.add(kk); console.error('[history] the profile file was not read:', nameText) }
      }))
    }
    if (this.dirty.size) this.deferWrite()
  }

  private async hasProfileFiles(): Promise<boolean> {
    try { return (await readdir(this.folder)).some((hh) => /^\d+\.bin$/.test(hh)) } catch { return false }
  }

  private everything(): Inside { return (this.data ??= empty()) }

  private deferWrite(profileNumber?: string): void {
    if (profileNumber !== undefined) this.dirty.add(profileNumber)
    if (this.timer) return
    this.timer = setTimeout(() => { this.timer = null; this.write() }, WRITE_DELAY)
    ;(this.timer as unknown as { unref?: () => void }).unref?.()
  }

  private write(): void {
    if (!this.dirty.size) return
    if (this.unreadables.has('*') || !this.available()) { this.dirty.clear(); return } // silently: this is not a lost password but an unwritten history
    const profiles = [...this.dirty]
    this.dirty.clear()
    for (const kk of profiles) {
      if (this.unreadables.has(kk)) continue // this profile's file did not decrypt: do not overwrite
      const file = join(this.folder, kk + '.bin')
      const history = this.everything().ii[kk], bookmarks = this.everything().zz[kk]
      const emptyOne = !(history?.length) && !(bookmarks?.length)
      const snapshot = emptyOne ? '' : JSON.stringify({ ii: { [kk]: history ?? [] }, zz: { [kk]: bookmarks ?? [] } })
      // writeQueue does NOT throw but returns false on failure, so we look at the result instead of attaching .catch (it would not fire).
      // On failure: mark the profile "dirty" again so that the next change or the exit tries once more, and tell the user once per series.
      void this.enqueue(async () => {
        if (emptyOne) { try { await unlink(file) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }; return }
        await writeFile(file, await encrypt(snapshot))
      }).then((okFlag) => {
        if (okFlag) { this.failureSaid = false; return }
        this.dirty.add(kk)
        if (this.failureSaid) return
        this.failureSaid = true
        this.onWriteFailure?.(tr('m.history.historyNotWrittenDiskNo'))
      })
    }
  }

  /** App exit: flush the unwritten to disk. Otherwise the history of the last seconds of work would be lost. */
  async onExit(): Promise<void> {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    this.write()
    // Wait behind all already queued writes, even when there were no new dirty profiles.
    await this.enqueue(async () => {})
  }

  // --- history ---
  /**
   * Navigation in a tab. The same address in a row is not duplicated (a page reload is not a new visit),
   * and the last entry's title is updated: it arrives LATER than the navigation itself.
   */
  visit(profileNumber: number, url: string, title: string): void {
    if (profileNumber <= 0 || !suitableForHistory(url) || !this.shouldKeep(profileNumber)) return
    const kk = String(profileNumber)
    const list = (this.everything().ii[kk] ??= [])
    const lastOne = list[list.length - 1]
    const address = url.slice(0, ADDRESS_LENGTH), nameText = (title || '').slice(0, TITLE_LENGTH)
    if (lastOne && lastOne.url === address) {
      if (nameText && lastOne.title !== nameText) { lastOne.title = nameText; this.deferWrite(kk) }
      return
    }
    list.push({ url: address, title: nameText, when: Date.now() })
    if (list.length > MAX_HISTORY) list.splice(0, list.length - MAX_HISTORY)
    this.deferWrite(kk)
    this.onChange?.()
  }

  /** For the screen: newest first, with search by address and title. */
  history(profileNumber: number, search = '', limit = 300): HistoryEntry[] {
    const pp = search.trim().toLowerCase()
    const all = this.everything().ii[String(profileNumber)] ?? []
    const needed = pp ? all.filter((zz) => zz.url.toLowerCase().includes(pp) || zz.title.toLowerCase().includes(pp)) : all
    return needed.slice(-limit).reverse()
  }

  /** Suggestions for the address bar: by match, fresh and frequent first. */
  tips(profileNumber: number, piece: string, limit = 8): HistoryEntry[] {
    const pp = piece.trim().toLowerCase()
    if (!pp) return []
    const all = this.everything().ii[String(profileNumber)] ?? []
    const bill = new Map<string, { zz: HistoryEntry; howMany: number }>()
    for (const zz of all) {
      if (!zz.url.toLowerCase().includes(pp) && !zz.title.toLowerCase().includes(pp)) continue
      const was = bill.get(zz.url)
      if (was) { was.howMany++; if (zz.when > was.zz.when) was.zz = zz }
      else bill.set(zz.url, { zz, howMany: 1 })
    }
    return [...bill.values()].sort((a, b) => b.howMany - a.howMany || b.zz.when - a.zz.when).slice(0, limit).map((x) => x.zz)
  }

  removeHistory(profileNumber: number, url: string): void {
    const kk = String(profileNumber)
    const list = this.everything().ii[kk]
    if (!list) return
    const became = list.filter((zz) => zz.url !== url)
    if (became.length === list.length) return
    if (became.length) this.everything().ii[kk] = became; else delete this.everything().ii[kk]
    this.deferWrite(kk)
    this.onChange?.()
  }

  clear(profileNumber: number): void {
    if (!(String(profileNumber) in this.everything().ii)) return
    delete this.everything().ii[String(profileNumber)]
    this.deferWrite(String(profileNumber))
    this.onChange?.()
  }

  historyCount(profileNumber: number): number { return (this.everything().ii[String(profileNumber)] ?? []).length }

  // --- bookmarks ---
  bookmarks(profileNumber: number): Bookmark[] { return [...(this.everything().zz[String(profileNumber)] ?? [])].reverse() }
  inBookmarks(profileNumber: number, url: string): boolean { return (this.everything().zz[String(profileNumber)] ?? []).some((zz) => zz.url === url) }

  /** Add or remove with one button, like the star in Chrome. Returns whether it is bookmarked now. */
  toggleBookmark(profileNumber: number, url: string, title: string): boolean {
    if (profileNumber <= 0 || !suitableForHistory(url)) return false
    const kk = String(profileNumber)
    const list = (this.everything().zz[kk] ??= [])
    const i = list.findIndex((zz) => zz.url === url)
    if (i >= 0) list.splice(i, 1)
    else {
      if (list.length >= MAX_BOOKMARKS) return false
      list.push({ url: url.slice(0, ADDRESS_LENGTH), title: (title || '').slice(0, TITLE_LENGTH), when: Date.now() })
    }
    if (!list.length) delete this.everything().zz[kk]
    this.deferWrite(kk)
    this.onChange?.()
    return i < 0
  }

  removeBookmark(profileNumber: number, url: string): void {
    const kk = String(profileNumber)
    const list = this.everything().zz[kk]
    if (!list) return
    const became = list.filter((zz) => zz.url !== url)
    if (became.length === list.length) return
    if (became.length) this.everything().zz[kk] = became; else delete this.everything().zz[kk]
    this.deferWrite(kk)
    this.onChange?.()
  }

  /** Profile deleted: its history and bookmarks vanish with it, like cookies and passwords. */
  removeProfile(profileNumber: number): void {
    const kk = String(profileNumber)
    const was = kk in this.everything().ii || kk in this.everything().zz
    delete this.everything().ii[kk]; delete this.everything().zz[kk]
    if (was || existsSync(join(this.folder, kk + '.bin'))) this.deferWrite(kk)
    this.unreadables.delete(kk) // the profile is deleted entirely: its corrupted file must be deleted too
  }


  /** Delete only the requested profile histories, including legacy shared archives. */
  async purgeProfiles(ids: number[]): Promise<boolean> {
    if (!ids.length) return true
    for (const id of ids) {
      this.removeProfile(id)
      this.dirty.delete(String(id))
    }
    const root = app.getPath('userData')
    return this.enqueue(async () => {
      // The old migrated copy can hold the same history; keep the other profiles untouched.
      for (const file of [this.oldFile, this.oldFile + '.migrated']) {
        if (!existsSync(file)) continue
        if (!this.available()) throw new Error('Legacy history could not be decrypted')
        const raw = renameLegacyKeys(JSON.parse((await decrypt(await readFile(file))).text)) as Inside
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid legacy history')
        for (const id of ids) { if (raw.ii) delete raw.ii[String(id)]; if (raw.zz) delete raw.zz[String(id)] }
        const temporary = file + '.purge.tmp'
        await writeFile(temporary, await encrypt(JSON.stringify(raw)))
        await rename(temporary, file)
      }
      if (existsSync(this.folder)) {
        const base = realpathSync(root)
        if (lstatSync(this.folder).isSymbolicLink() || relative(base, realpathSync(this.folder)) !== 'history') throw new Error('Unexpected history folder')
      }
      for (const id of ids) {
        const file = join(this.folder, String(id) + '.bin')
        try { await unlink(file) } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e }
      }
    })
  }

  /** For the ENCRYPTED backup (backup.ts): out only into a copy with the user's password. */
  exportData(): string { return JSON.stringify(this.everything()) }
  restore(json: string): void {
    const olds = new Set([...Object.keys(this.everything().ii), ...Object.keys(this.everything().zz)])
    this.data = parse(renameLegacyKeys(JSON.parse(json)))
    this.unreadables.clear()
    // We write both those who came from the copy and those not in the copy (their files will vanish: restore REPLACES the state, it does not add)
    for (const kk of new Set([...olds, ...Object.keys(this.data.ii), ...Object.keys(this.data.zz)])) this.dirty.add(kk)
    this.deferWrite()
  }
}

function parse(j: unknown): Inside {
  if (!j || typeof j !== 'object' || Array.isArray(j)) return empty()
  const oo = j as { ii?: unknown; zz?: unknown }
  const cleanUp = (rawValue: unknown, limit: number): Record<string, HistoryEntry[]> => {
    const output: Record<string, HistoryEntry[]> = {}
    if (!rawValue || typeof rawValue !== 'object') return output
    for (const [kk, list] of Object.entries(rawValue as Record<string, unknown>)) {
      if (!Array.isArray(list)) continue
      const own = list
        .filter((zz): zz is HistoryEntry => !!zz && typeof zz === 'object' && typeof (zz as HistoryEntry).url === 'string')
        .map((zz) => ({ url: zz.url.slice(0, ADDRESS_LENGTH), title: String(zz.title ?? '').slice(0, TITLE_LENGTH), when: Number(zz.when) || Date.now() }))
        .slice(-limit)
      if (own.length) output[kk] = own
    }
    return output
  }
  return { ii: cleanUp(oo.ii, MAX_HISTORY), zz: cleanUp(oo.zz, MAX_BOOKMARKS) }
}
