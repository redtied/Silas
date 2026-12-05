// Downloads. session.on('will-download') is attached to the partition of EVERY profile (not default), so a file always knows whose it is.
// Rules matter more than the interface:
//  - The downloads folder is PER PROFILE (by default "Downloads/Silas/<profile name>"). One shared folder for all profiles would mix what we separate.
//  - "Always ask where to save" is a switch in the profile, off by default (then the system file picker).
//  - Programs (.exe .msi .bat .cmd .scr .ps1 .lnk .jar .vbs) get a separate warning BEFORE saving: until confirmed the file lies in quarantine
//    (userData/profile-data/<id>/quarantine, cleaned at start), not in the user's folder. We don't forbid it, but don't pretend it is a picture either.
//  - We NEVER open a downloaded file ourselves and give no "open" button next to "done". Only "show in folder".
//  - Honestly: Electron cannot resume a download after an app restart. An interrupted one is shown as interrupted and we offer to download again.
//    Pause/resume within one run work.
import { app, dialog, shell, type DownloadItem, type Session } from 'electron'
import { join, extname, dirname, isAbsolute } from 'node:path'
import { existsSync, mkdirSync, renameSync, copyFileSync, unlinkSync, rmSync, readFileSync, writeFileSync, readdirSync } from 'node:fs'
import type { Download, DownloadAction, DownloadState } from '../shared/ipc'
import type { Profiles } from './profiles'
import { root, profileDataFolder } from './profile-data'
import { tr } from '../shared/i18n'
import { renameLegacyKeys } from '../shared/legacy-keys'

const STATES: DownloadState[] = ['running', 'paused', 'confirm', 'done', 'cancelled', 'interrupted']
interface DownloadsFile { cleanup?: boolean; spisok: Download[] }
// Executable things on every system we run on: Windows installers and scripts, macOS disk images, packages and shell scripts, Linux packages and AppImage.
const PROGRAMS = /\.(exe|msi|bat|cmd|scr|ps1|lnk|jar|vbs|dmg|pkg|app|command|sh|tool|terminal|workflow|scpt|scptd|action|appimage|deb|rpm|run|desktop)$/i
const MAX_IN_LIST = 50

const cleanName = (ss: string, reserve: string): string => {
  const rr = ss.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').replace(/^\.+/, '').replace(/[. ]+$/, '').slice(0, 120)
  return rr || reserve
}
// A free name in the folder: "file.pdf", "file (1).pdf", ...
function freePath(folder: string, nameText: string): string {
  const rr = extname(nameText), base = rr ? nameText.slice(0, -rr.length) : nameText
  let pathName = join(folder, nameText), n = 1
  while (existsSync(pathName)) pathName = join(folder, `${base} (${n++})${rr}`)
  return pathName
}
function moveFile(from: string, vv: string): void {
  try { renameSync(from, vv) } catch { copyFileSync(from, vv); try { unlinkSync(from) } catch { /* a temporary file remained: the launch will clean it up */ } } // renameSync does not work across disks
}

export class Downloads {
  private lists = new Map<number, Download[]>() // profile -> its downloads (newest first)
  private items = new Map<number, DownloadItem>()
  private sessions = new Map<number, Session>()
  private attached = new Set<number>()
  private counter = 0
  private timer: ReturnType<typeof setTimeout> | undefined
  private last = new Map<number, { t: number; byte: number }>()
  onChange: ((profileNumber: number, newOne: boolean) => void) | null = null
  // The download list is stored IN THE PROFILE DATA (profile-data/<id>/downloads.json): the user must find yesterday's file, and a shared list
  // for all profiles would mix what we separate. The program quarantine is there too, not in the system temp folder.
  access: () => boolean = () => true // until the number is entered, resuming and "download again" do not work (they go to the network from the profile partition)
  private cleaning = new Map<number, boolean>() // "clear the list on exit" is per profile
  private dirty = new Set<number>()
  private writeTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private profiles: Profiles) {
    this.removeQuarantines()
  }

  private quarantine = (id: number) => join(profileDataFolder(id), 'quarantine')
  private listFile = (id: number) => join(profileDataFolder(id), 'downloads.json')

  // The quarantine is cleaned at app START: if it crashed mid-download, a foreign executable must not stay on the user's disk.
  // We also remove the old location (userData/downloads-pending) where the quarantine used to be.
  private removeQuarantines(): void {
    try { rmSync(join(app.getPath('userData'), 'downloads-pending'), { recursive: true, force: true }) } catch { /* no such folder */ }
    try { for (const pp of readdirSync(root())) rmSync(join(root(), pp, 'quarantine'), { recursive: true, force: true }) } catch { /* profile-data does not exist yet */ }
  }

  private readFile2(id: number): DownloadsFile {
    try {
      const j = renameLegacyKeys(JSON.parse(readFileSync(this.listFile(id), 'utf8'))) as Partial<DownloadsFile>
      const listing = Array.isArray(j.spisok) ? j.spisok : []
      const pure: Download[] = []
      for (const x of listing.slice(0, MAX_IN_LIST)) {
        // The file lies on disk and may have been edited by hand: we take only known fields of known types
        if (!x || typeof x !== 'object' || !Number.isInteger(x.id) || typeof x.nameText !== 'string' || !STATES.includes(x.state)) continue
        const running = x.state === 'running' || x.state === 'paused' || x.state === 'confirm'
        pure.push({ id: x.id, profileId: id, nameText: x.nameText.slice(0, 200), url: String(x.url ?? '').slice(0, 2000), pathName: running ? '' : String(x.pathName ?? '').slice(0, 520), size: Number(x.size) || 0, received: Number(x.received) || 0, speed: 0,
          // A download interrupted by a restart cannot be resumed (Electron cannot): show it as interrupted and offer to download again
          state: running ? 'interrupted' : x.state, program: x.program === true, finished: running ? false : x.finished === true })
      }
      return { cleanup: j.cleanup === true, spisok: pure }
    } catch { return { spisok: [] } }
  }
  // Lazily: there are hundreds of profiles, we read the list of whichever was actually asked about
  private load(id: number): Download[] {
    let ss = this.lists.get(id)
    if (ss) return ss
    const ff = this.readFile2(id)
    this.cleaning.set(id, ff.cleanup === true)
    // The box was checked but there was no clean exit (a crash): the list is still on disk, and on this run it is no longer needed
    ss = ff.cleanup ? [] : ff.spisok
    this.lists.set(id, ss)
    // Numbers of new downloads must not collide with those of restored ones
    for (const dd of ss) this.counter = Math.max(this.counter, dd.id)
    if (ff.cleanup && ff.spisok.length) this.markDirty(id)
    return ss
  }
  private markDirty(id: number): void {
    this.dirty.add(id)
    if (!this.writeTimer) this.writeTimer = setTimeout(() => this.writeDirty(), 400)
  }
  private writeDirty(): void {
    clearTimeout(this.writeTimer); this.writeTimer = undefined
    for (const id of this.dirty) {
      const ff: DownloadsFile = { spisok: this.lists.get(id) ?? [], ...(this.cleaning.get(id) ? { cleanup: true } : {}) }
      try { mkdirSync(profileDataFolder(id), { recursive: true }); writeFileSync(this.listFile(id), JSON.stringify(ff)) } catch { console.error('[downloads] the profile list was not written') }
    }
    this.dirty.clear()
  }
  clearOnExit(id: number): boolean { this.load(id); return this.cleaning.get(id) === true }
  setClearOnExit(id: number, v: boolean): void { this.load(id); this.cleaning.set(id, v); this.markDirty(id) }

  // App exit: flush what is unwritten, erase lists with the box checked (for all profiles, not just those opened in this run) and quarantines
  onExit(): void {
    this.writeDirty()
    try {
      for (const pp of readdirSync(root())) {
        const id = Number(pp); if (!Number.isInteger(id)) continue
        const ff = this.readFile2(id)
        if (ff.cleanup && ff.spisok.length) writeFileSync(this.listFile(id), JSON.stringify({ cleanup: true, spisok: [] }))
      }
    } catch { /* profile-data does not exist yet */ }
    this.removeQuarantines()
  }

  // Profile folder: its own if set; otherwise a subfolder with its name (with a number on a name clash, so folders do not mix)
  profileFolder(id: number): string {
    const p = this.profiles.find(id)
    if (p?.downloadFolder && isAbsolute(p.downloadFolder)) return p.downloadFolder
    const base2 = join(app.getPath('downloads'), 'Silas')
    const nameText = cleanName(p?.name ?? tr('m.downloads.profile2'), tr('m.downloads.profile', { id: String(id) }))
    const sameName = this.profiles.all().filter((x) => cleanName(x.name, '') === nameText && !x.downloadFolder)
    return join(base2, sameName.length > 1 ? `${nameText} #${id}` : nameText)
  }

  list(id: number): Download[] { return this.load(id) }
  digest(id: number): { total: number; going: number; waitingList: number } {
    const ss = this.list(id)
    return { total: ss.length, going: ss.filter((x) => x.state === 'running' || x.state === 'paused').length, waitingList: ss.filter((x) => x.state === 'confirm').length }
  }

  // We attach the profile partition once (create() is called for every tab)
  connect(ses: Session, profileId: number): void {
    this.sessions.set(profileId, ses)
    if (this.attached.has(profileId)) return
    this.attached.add(profileId)
    ses.on('will-download', (_e, item) => this.accept(profileId, item))
  }

  private accept(profileId: number, item: DownloadItem): void {
    this.load(profileId) // before issuing a number: restored entries raise the counter, otherwise numbers would collide
    const p = this.profiles.find(profileId)
    const nameText = cleanName(item.getFilename(), tr('m.downloads.file'))
    const program = PROGRAMS.test(nameText)
    const id = ++this.counter
    const d: Download = { id, profileId, nameText, url: item.getURL(), pathName: '', size: item.getTotalBytes(), received: 0, speed: 0, state: program ? 'confirm' : 'running', program, finished: false }
    this.items.set(id, item)
    const list = [d, ...this.list(profileId)]
    this.lists.set(profileId, list.slice(0, MAX_IN_LIST))
    const folder = this.profileFolder(profileId)
    try {
      if (program) {
        // Quarantine: we download outside the user's folder; the file gets there only after an explicit "Save"
        const kk = join(this.quarantine(profileId), String(id)); mkdirSync(kk, { recursive: true })
        d.pathName = join(kk, nameText); item.setSavePath(d.pathName)
      } else if (p?.downloadAsk) {
        item.setSaveDialogOptions({ defaultPath: join(folder, nameText) }) // the system file picker; we learn the path after the choice
      } else {
        mkdirSync(folder, { recursive: true })
        d.pathName = freePath(folder, nameText); item.setSavePath(d.pathName)
      }
    } catch { d.state = 'interrupted'; item.cancel() }
    item.on('updated', (_e, state) => {
      d.received = item.getReceivedBytes(); d.size = item.getTotalBytes()
      const pathName = item.getSavePath(); if (pathName && !program) d.pathName = pathName // after the "ask" dialog the path appears here
      if (state === 'interrupted') d.state = 'interrupted'
      else if (d.state !== 'confirm') d.state = item.isPaused() ? 'paused' : 'running'
      this.speed(d)
      this.alert(profileId, false)
    })
    item.once('done', (_e, result) => {
      d.received = item.getReceivedBytes(); d.speed = 0
      const pathName = item.getSavePath(); if (pathName && !program) d.pathName = pathName
      if (result === 'completed') { d.finished = true; if (d.state !== 'confirm') d.state = 'done' }
      else if (result === 'cancelled') { d.state = 'cancelled'; if (program) this.removeQuarantine(d) }
      else d.state = 'interrupted'
      this.items.delete(id)
      this.alert(profileId, false, true)
    })
    this.alert(profileId, true)
  }

  private speed(d: Download): void {
    const now = Date.now(), pp = this.last.get(d.id)
    if (pp && now - pp.t >= 400) { const v = ((d.received - pp.byte) / (now - pp.t)) * 1000; d.speed = d.speed ? d.speed * 0.6 + v * 0.4 : v; this.last.set(d.id, { t: now, byte: d.received }) }
    else if (!pp) this.last.set(d.id, { t: now, byte: d.received })
  }
  // There are dozens of updated events a second: we send the panels no more than ~5 times a second (at once on appearance, completion and state change)
  private alert(profileNumber: number, newOne: boolean, immediately = false): void {
    if (newOne || immediately) { clearTimeout(this.timer); this.timer = undefined; this.markDirty(profileNumber); this.onChange?.(profileNumber, newOne); return }
    if (this.timer) return
    this.timer = setTimeout(() => { this.timer = undefined; this.onChange?.(profileNumber, false) }, 200)
  }
  private removeQuarantine(d: Download): void { try { rmSync(dirname(d.pathName), { recursive: true, force: true }) } catch { /* already gone */ } }

  // "Sign out": everything downloading goes on pause (can be resumed after sign-in); we cancel nothing, the user does not lose what they started
  pauseAll(): void {
    for (const [id, item] of this.items) {
      try { if (!item.isPaused() && item.getState() === 'progressing') item.pause() } catch { /* already finished */ }
      for (const list of this.lists.values()) { const d = list.find((x) => x.id === id); if (d && d.state === 'running') d.state = 'paused' }
    }
    for (const pp of this.lists.keys()) this.onChange?.(pp, false)
  }

  // An action on a profile download (the panel checks that the id belongs to the active profile of its window)
  async action(profileNumber: number, a: DownloadAction, win?: Electron.BaseWindow): Promise<void> {
    if (a.type === 'close') return
    if (a.type === 'cleanupOnExit') { this.setClearOnExit(profileNumber, a.value === true); this.alert(profileNumber, false, true); return }
    const list = this.list(profileNumber)
    // "Clear list" applies TO THE WHOLE LIST, not to one download: the page sends it with id 0. Before, this
    // case never reached the switch: below there was a search for the download by id and an exit if absent. The button silently did nothing
    // (the owner's complaint 2026-11-27). Running, paused and awaiting-confirmation ones are not touched: "clear list"
    // means remove entries, not cancel a download.
    if (a.type === 'clear') {
      this.lists.set(profileNumber, list.filter((x) => x.state === 'running' || x.state === 'paused' || x.state === 'confirm'))
      this.alert(profileNumber, false, true)
      return
    }
    const d = list.find((x) => x.id === a.id)
    if (!d) return
    const item = this.items.get(d.id)
    if (!this.access() && (a.type === 'resume' || a.type === 'again')) return
    switch (a.type) {
      case 'paused': if (item && d.state === 'running') { item.pause(); d.state = 'paused' } break
      case 'resume': if (item && item.canResume()) { item.resume(); d.state = 'running' } break
      case 'cancel': if (item) item.cancel(); else if (d.state === 'confirm') { d.state = 'cancelled'; this.removeQuarantine(d) } break
      // "Show in folder" is the only thing we do with a finished file. We neither open nor run it.
      // "Open": the system opens the file with the default program. Only a FINISHED file from the profile folder: an incomplete one
      // and one sitting in quarantine (programs await confirmation) is not opened this way, the warning cannot be bypassed.
      case 'open': if (d.finished && d.state === 'done' && d.pathName && existsSync(d.pathName)) void shell.openPath(d.pathName); break
      case 'show': if (d.pathName && existsSync(d.pathName)) shell.showItemInFolder(d.pathName); break
      case 'again': { const ses = this.sessions.get(profileNumber); if (ses && /^https?:\/\//i.test(d.url)) { this.lists.set(profileNumber, list.filter((x) => x.id !== d.id)); ses.downloadURL(d.url) } break }
      case 'confirm': await this.confirm(profileNumber, d, item, win); break
    }
    this.alert(profileNumber, false, true)
  }

  // The user read the warning and agreed: move from quarantine to the profile folder (or where the dialog says in "ask" mode)
  private async confirm(profileNumber: number, d: Download, item: DownloadItem | undefined, win?: Electron.BaseWindow): Promise<void> {
    if (d.state !== 'confirm') return
    if (!d.finished) { d.state = 'running'; this.waitAndMove(profileNumber, d, item); return } // when it finishes downloading we will move it
    await this.moveNow(profileNumber, d, win)
  }
  private waitAndMove(profileNumber: number, d: Download, item: DownloadItem | undefined): void {
    item?.once('done', () => {
      // finished downloading: until the file lies in the profile folder it "awaits confirmation" (changed their mind in the dialog: the warning stays)
      if (d.finished) { d.state = 'confirm'; void this.moveNow(profileNumber, d).then(() => this.alert(profileNumber, false, true)) }
    })
  }
  private async moveNow(profileNumber: number, d: Download, win?: Electron.BaseWindow): Promise<void> {
    const p = this.profiles.find(profileNumber)
    let target: string | undefined
    try {
      if (p?.downloadAsk) {
        const opts = { defaultPath: join(this.profileFolder(profileNumber), d.nameText) }
        const rr = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
        if (rr.canceled || !rr.filePath) return // changed their mind: the file stays in quarantine, the warning stays in the list
        target = rr.filePath
      } else { const folder = this.profileFolder(profileNumber); mkdirSync(folder, { recursive: true }); target = freePath(folder, d.nameText) }
      mkdirSync(dirname(target), { recursive: true })
      moveFile(d.pathName, target)
      this.removeQuarantine({ ...d, pathName: d.pathName })
      d.pathName = target; d.state = 'done'; d.finished = true
    } catch (e) {
      // No disk space or the path is unavailable: the file stays in quarantine, and in the list it is NOT "done" but "interrupted":
      // the user sees the failure and can download again. The list has no separate field for the reason text, so the reason goes to the log.
      console.error('[downloads] failed to move out of quarantine:', e instanceof Error ? e.message : e)
      d.state = 'interrupted'; d.finished = false
    }
  }

  // The profile was deleted: its list and quarantine are not needed
  forgetProfile(id: number): void {
    for (const d of this.lists.get(id) ?? []) { const it = this.items.get(d.id); try { it?.cancel() } catch { /* already finished */ } this.items.delete(d.id) }
    this.lists.delete(id); this.attached.delete(id); this.sessions.delete(id); this.cleaning.delete(id); this.dirty.delete(id)
    try { rmSync(profileDataFolder(id), { recursive: true, force: true }) } catch { /* the profile data is already gone */ } // the list and quarantine leave together with the profile
  }
}
