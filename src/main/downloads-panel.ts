// Downloads panel: our own layer over the tab (like the profile menu): a transparent view over the whole window, the backdrop catches a click outside, removeChildView
// on close. Shows the downloads of this window's ACTIVE profile. Opened by a header button, Ctrl+J, and by itself when a new download starts.
import { WebContentsView, ipcMain, type BaseWindow, type WebContents } from 'electron'
import { join } from 'node:path'
import { CH, type DownloadAction, type DownloadsState } from '../shared/ipc'
import type { Tabs } from './tabs'
import { layerLeave, cancelLeave, Watchdog, removeLayer } from './layer'
import type { Downloads } from './downloads'

export class DownloadsPanel {
  private view: WebContentsView | null = null
  private ready = false
  private isOpen = false
  private watchdog: Watchdog | null = null
  // The panel opens itself ONCE per window session, on the first download. After that only the header button is highlighted: Chrome dropped showing it for
  // every file because the panel covers the page for every little thing. The highlight is cleared when the user opens the panel themselves.
  private already = false
  private newOnes = new Set<number>() // profiles with downloads the user has not seen yet

  constructor(private win: BaseWindow, private tabList: Tabs, private downloads: Downloads) {
    ipcMain.on(CH.downloadsAction, (e, a: DownloadAction) => { if (this.ownItem(e.sender)) void this.action(a) })
    tabList.toggleDownloads = () => this.toggle()
    tabList.downloadsNew = (id) => this.newOnes.has(id)
    const was = tabList.onSelect
    tabList.onSelect = () => { was?.(); this.close(false) } // switched tab or profile: close the panel
    win.on('blur', () => this.close(false))
    win.on('resize', () => this.layout())
  }

  private ownItem(wc: WebContents): boolean { return !!this.view && wc === this.view.webContents }
  private createView(): WebContentsView {
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/dl.js'), sandbox: true, contextIsolation: true } })
    v.setBackgroundColor('#00000000') // otherwise the view would fill the page under it with black
    v.webContents.on('did-finish-load', () => { this.ready = true; if (this.isOpen) this.send() })
    v.webContents.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && i.key === 'Escape') { e.preventDefault(); this.close(true) } })
    this.watchdog = new Watchdog(v.webContents, 'downloads', (destroy) => this.layerFailure(destroy))
    v.webContents.loadFile(join(__dirname, '../renderer/dl.html')).catch(() => {}) // a load failure will be reported to the watchdog by did-fail-load
    return v
  }
  // The panel page did not draw (main/layer.ts): we remove the whole-window layer at once, otherwise it invisibly eats mouse and keyboard
  private layerFailure(destroy: boolean): void {
    if (!this.view) return
    const previous = this.isOpen
    this.isOpen = false
    removeLayer(this.win, this.view, destroy)
    if (destroy) { this.view = null; this.ready = false; this.watchdog = null }
    if (previous) { this.tabList.focus(); this.tabList.onLayerFailure?.('downloads') }
  }

  toggle(): void { if (this.isOpen) this.close(true); else this.open() }
  open(): void {
    this.view ??= this.createView()
    cancelLeave(this.view)
    if (!this.isOpen) { this.isOpen = true; this.win.contentView.addChildView(this.view) } // last = on top of the tab
    this.already = true
    if (this.newOnes.delete(this.tabList.activeProfileId())) this.tabList.refreshState() // the user saw the list: no highlight needed
    this.layout()
    this.watchdog?.wait()
    if (this.ready) this.send()
    this.view.webContents.focus()
  }
  close(returnFocus: boolean): void {
    if (!this.isOpen || !this.view) return
    this.isOpen = false
    this.watchdog?.detach()
    layerLeave(this.win, this.view, () => { if (returnFocus) this.tabList.focus() })
  }
  private layout(): void {
    if (!this.isOpen || !this.view) return
    const { width, height } = this.win.getContentBounds()
    this.view.setBounds({ x: 0, y: 0, width, height })
  }

  // The profile's downloads changed (or a new one started). The first of the session in the active profile opens the panel; the following ones only highlight.
  refresh(profileNumber: number, newOne: boolean): void {
    const activeOne = profileNumber === this.tabList.activeProfileId()
    if (newOne && !(this.isOpen && activeOne)) {
      if (!this.already && activeOne) { this.open(); return }
      if (!this.newOnes.has(profileNumber)) { this.newOnes.add(profileNumber); this.tabList.refreshState() }
    }
    if (activeOne && this.isOpen && this.ready) this.send()
  }
  private send(): void {
    const id = this.tabList.activeProfileId()
    const s: DownloadsState = { list: this.downloads.list(id), folder: this.downloads.profileFolder(id), cleaning: this.downloads.clearOnExit(id) }
    if (this.view && !this.view.webContents.isDestroyed()) this.view.webContents.send(CH.downloadsState, s)
  }
  private async action(a: DownloadAction): Promise<void> {
    if (!a || typeof a !== 'object') return
    if (a.type === 'close') { this.close(true); return }
    if (a.type === 'cleanupOnExit') { await this.downloads.action(this.tabList.activeProfileId(), { type: 'cleanupOnExit', value: a.value === true }, this.win); return }
    if (!Number.isInteger(a.id)) return
    // The action is only on a download of this window's profile (the id comes from the page, we do not trust it)
    await this.downloads.action(this.tabList.activeProfileId(), a, this.win)
  }
}
