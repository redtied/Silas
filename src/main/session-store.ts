// The browser's memory between launches: which tabs are open in EACH profile, which profile and tab were active,
// size, position and "maximized" of the window. One JSON in userData (session.json), written with a delay so as not to hammer the disk on
// every loaded frame, and forcibly on window close. Cookies and logins lie in the profile partitions anyway.
// Profiles not opened in this run keep the previous tab list: it is not overwritten with an empty one.
import { app, screen, type BaseWindow } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { writeQueue } from './vault'
import { renameLegacyKeys } from '../shared/legacy-keys'

export interface ProfileTabs { urls: string[]; active: number; sleep?: { title: string; x: number; y: number }[] } // sleep[i] is the title and scroll of tab urls[i] // 'start' is the Silas start page
export interface WindowState { x: number; y: number; width: number; height: number; maximized: boolean }
// windows are which windows with which profiles were open. For now we only remember: restoring will be an EXPLICIT button, not by itself.
export interface WindowRecord { profileNumber: number; x: number; y: number; width: number; height: number; maximized: boolean }
interface File { win?: WindowState; windows?: WindowRecord[]; profiles?: Record<string, ProfileTabs> }

export class SessionObj {
  private file = join(app.getPath('userData'), 'session.json')
  private dd: File = {}
  private timer: ReturnType<typeof setTimeout> | undefined
  shouldKeep: (id: number) => boolean = () => true

  constructor() {
    try { if (existsSync(this.file)) this.dd = renameLegacyKeys(JSON.parse(readFileSync(this.file, 'utf8'))) } catch { this.dd = {} }
    delete (this.dd as { activeProfile?: unknown }).activeProfile // old field: the active profile is no longer restored or stored
  }

  lastTimeWindows(): WindowRecord[] { return Array.isArray(this.dd.windows) ? this.dd.windows : [] }
  rememberWindows(list: WindowRecord[]): void { this.dd.windows = list.filter(w => this.shouldKeep(w.profileNumber)); this.defer() }
  profileTabsList(id: number): ProfileTabs | undefined {
    const vv = this.dd.profiles?.[String(id)]
    return vv && Array.isArray(vv.urls) ? vv : undefined
  }

  // Window parameters for creation. The saved position is discarded if the monitor was disconnected and the window would end up off screen
  windowOnStart(): { x?: number; y?: number; width: number; height: number; maximized: boolean } {
    const oo = this.dd.win
    if (!oo || !(o_ok(oo.width) && o_ok(oo.height))) return { width: 1280, height: 800, maximized: false }
    // The window must not stick out past the screen: we shrink the size to the work area of the monitor where the window mostly is, and shift it inside.
    // Otherwise a saved window wider than the screen (monitor change, scaling) drifted right, and the centered content of the start page
    // looked shifted left by a hundred pixels.
    const screenDisplay = screen.getDisplayMatching({ x: oo.x, y: oo.y, width: oo.width, height: oo.height })
    const a = screenDisplay.workArea
    const crosses = oo.x + oo.width > a.x + 100 && oo.x < a.x + a.width - 100 && oo.y + 100 > a.y && oo.y < a.y + a.height - 100
    if (!crosses) return { width: Math.min(oo.width, a.width), height: Math.min(oo.height, a.height), maximized: !!oo.maximized }
    const width = Math.min(oo.width, a.width), height = Math.min(oo.height, a.height)
    const x = Math.min(Math.max(oo.x, a.x), a.x + a.width - width), y = Math.min(Math.max(oo.y, a.y), a.y + a.height - height)
    return { x, y, width, height, maximized: !!oo.maximized }
  }
  rememberWindow(win: BaseWindow): void {
    if (win.isDestroyed()) return
    const bb = win.getNormalBounds() // normal sizes even when the window is maximized: after "restore down from maximized" the normal size returns
    this.dd.win = { x: bb.x, y: bb.y, width: bb.width, height: bb.height, maximized: win.isMaximized() }
    this.defer()
  }
  rememberTabs(profiles: Record<number, ProfileTabs>): void {
    this.dd.profiles = { ...(this.dd.profiles ?? {}) }
    for (const [id, vv] of Object.entries(profiles)) {
      if (!this.shouldKeep(Number(id))) { delete this.dd.profiles[id]; continue }
      // The scroll taken at close lives while the address list is the same; if it changed it is stale and is discarded
      const previous = this.dd.profiles[id]
      this.dd.profiles[id] = previous?.sleep && JSON.stringify(previous.urls) === JSON.stringify(vv.urls) ? { ...vv, sleep: previous.sleep } : vv
    }
    this.defer()
  }
  // The window was closed: we save the same as on sleep (address, title, scroll of each tab), also to disk so it survives a restart
  rememberProfileOnClose(id: number, tabList: { url: string; title: string; x: number; y: number }[], active: number): void {
    if (!tabList.length || !this.shouldKeep(id)) return
    this.dd.profiles = { ...(this.dd.profiles ?? {}), [String(id)]: { urls: tabList.map((vv) => vv.url), active, sleep: tabList.map((vv) => ({ title: vv.title, x: vv.x, y: vv.y })) } }
    this.defer()
  }
  forgetProfile(id: number): void {
    if (this.dd.profiles) delete this.dd.profiles[String(id)]
    if (Array.isArray(this.dd.windows)) this.dd.windows = this.dd.windows.filter(w => w.profileNumber !== id)
    this.defer()
  }

  pruneProfiles(): void {
    for (const id of Object.keys(this.dd.profiles ?? {})) if (!this.shouldKeep(Number(id))) this.forgetProfile(Number(id))
    if (Array.isArray(this.dd.windows)) this.dd.windows = this.dd.windows.filter(w => this.shouldKeep(w.profileNumber))
    this.writeNow()
  }

  /**
   * PANIC: forget the tabs of all profiles and write that to disk NOW, not deferred. A deferred write after
   * app.exit would never happen, and at the next launch the tabs would return: exactly what the user did not want.
   * Window size and position we keep: they are no trace of anyone's work.
   */
  forgetAllTabs(): void {
    delete this.dd.profiles
    this.dd.windows = []
    clearTimeout(this.timer)
    this.writeNow()
  }

  private defer(): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => { void this.queue(() => this.writeFile2()) }, 800)
  }
  // Writes strictly one after another, as in vault.ts: two windows save almost simultaneously, and without a queue
  // an older write could land on disk after a newer one. The content is taken at write time, not at enqueue time,
  // so a late write always writes the freshest state.
  private queue = writeQueue('session')
  private async writeFile2(): Promise<void> {
    await writeFile(this.file, JSON.stringify(this.dd, null, 2))
  }
  // A synchronous write is needed where we exit right after it (panic, closing the main window): an asynchronous one would not make it
  writeNow(): void {
    clearTimeout(this.timer)
    try { writeFileSync(this.file, JSON.stringify(this.dd, null, 2)) } catch { console.error('[session] was not written') }
  }
}
const o_ok = (n: unknown) => typeof n === 'number' && n >= 300 && n < 20000
