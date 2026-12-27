// Profile menu. It CANNOT live inside the header: a tab is a WebContentsView over the window, starting right under
// the header, and would clip any dropdown; raising the header height for the menu will not do either: the whole layout jerks.
// So the menu is a separate transparent WebContentsView that on a chip click is added AT THE VERY TOP of the
// contentView over the whole window area (the backdrop catches a click outside the menu and closes it), and on close
// is REMOVED via removeChildView, not hidden with css: a hidden view would keep intercepting clicks on the page.
import { WebContentsView, type BaseWindow } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CH, type MenuAction } from '../shared/ipc'
import { destroyWindowView, layerLeave, cancelLeave, Watchdog, removeLayer } from './layer'
import type { Profiles } from './profiles'
import type { Tabs } from './tabs'
import { onWindowIpc, onWindowDispose } from './window-lifetime'

export class Menu {
  private view: WebContentsView | null = null
  private ready = false
  private isOpen = false
  private watchdog: Watchdog | null = null
  onContext: ((wc: Electron.WebContents, p: Electron.ContextMenuParams) => void) | null = null // right click in the menu search: our menu

  // There are several windows, and IPC handlers are shared: we open the menu only on a click from the header of ITS OWN window, otherwise it would open in all
  constructor(private win: BaseWindow, private profiles: Profiles, private tabList: Tabs, private ui: Electron.WebContents,
    private external: { busyByOthers(): number[]; newWindow(id: number): void }) {
    onWindowIpc(win, CH.openMenu, (e) => { if (e.sender === this.ui) this.open() })
    onWindowIpc(win, CH.menuClose, (e) => { if (this.ownItem(e.sender)) this.close() })
    onWindowIpc(win, CH.menuAction, (e, a: MenuAction) => { if (this.ownItem(e.sender)) this.action(a) })
    // Switching a tab or profile closes the menu
    tabList.onSelect = () => this.close()
    onWindowDispose(win, () => { this.watchdog?.detach(); const v = this.view; this.view = null; this.isOpen = false; destroyWindowView(win, v) })
  }

  private ownItem(wc: Electron.WebContents): boolean { return !!this.view && wc === this.view.webContents }

  private createView(): WebContentsView {
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/menu.js'), sandbox: true, contextIsolation: true } })
    // Without a transparent background the view would fill the page under it with black.
    v.setBackgroundColor('#00000000')
    v.webContents.on('context-menu', (_e, p) => this.onContext?.(v.webContents, p))
    v.webContents.on('did-finish-load', () => { this.ready = true; if (this.isOpen) this.sendState() })
    // Esc while focus is in the menu (the menu page also listens, but this is more reliable with a page not yet loaded)
    v.webContents.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && i.key === 'Escape') { e.preventDefault(); this.close() } })
    this.watchdog = new Watchdog(v.webContents, 'menu', (destroy) => this.layerFailure(destroy))
    v.webContents.loadURL(pathToFileURL(join(__dirname, '../renderer/menu.html')).href).catch(() => {}) // a load failure will be reported to the watchdog by did-fail-load
    return v
  }

  // The menu page did not draw (main/layer.ts): we remove the whole-window layer at once, otherwise it invisibly eats mouse and keyboard
  private layerFailure(destroy: boolean): void {
    if (!this.view) return
    const previous = this.isOpen
    this.isOpen = false
    removeLayer(this.win, this.view, destroy)
    if (destroy) { this.view = null; this.ready = false; this.watchdog = null }
    if (previous) { this.tabList.focus(); this.tabList.onLayerFailure?.('menu') }
  }

  open(): void {
    if (this.isOpen) { this.close(); return }
    this.view ??= this.createView()
    this.isOpen = true
    cancelLeave(this.view)
    this.win.contentView.addChildView(this.view) // last = on top of the tab
    this.layout()
    this.watchdog?.wait()
    if (this.ready) this.sendState()
    this.view.webContents.focus()
  }

  close(): void {
    if (!this.isOpen || !this.view) return
    this.isOpen = false
    this.watchdog?.detach()
    layerLeave(this.win, this.view, () => this.tabList.focus())
  }

  // Over the whole window area, not just under the menu: then a click outside is caught by the backdrop.
  layout(): void {
    if (!this.isOpen || !this.view) return
    const { width, height } = this.win.getContentBounds()
    this.view.setBounds({ x: 0, y: 0, width, height })
  }

  private sendState(): void {
    const tabs: Record<number, number> = {}
    for (const p of this.profiles.all()) tabs[p.id] = this.tabList.tabCount(p.id)
    this.view?.webContents.send(CH.menuState, {
      features: this.tabList.featureSettings(),
      profiles: this.profiles.all(), activeId: this.tabList.activeProfileId(), avatarsUrl: this.profiles.avatarsUrl(), tabs, elsewhere: this.external.busyByOthers(),
    })
  }

  // The action comes from the menu page: we check the shape, we do not trust it.
  private action(a: MenuAction): void {
    if (!a || typeof a !== 'object') return
    switch (a.type) {
      case 'switch':
        if (Number.isInteger(a.id)) this.tabList.selectProfile(a.id) // will close the menu via onPick
        else this.close()
        return
      // "Profile settings" and "Silas settings" are one window, different sections; a new profile is created at once and opened in it
      case 'new-window': if (Number.isInteger(a.id)) { this.close(); this.external.newWindow(a.id) } return
      case 'profile-settings': this.close(); this.tabList.openProfilePanel(); return
      // One-time profile: one visit and nothing after it. Deletion is at app exit (index.ts)
      case 'one-off': this.close(); this.tabList.createOneTime(); return
      case 'new-profile': { this.close(); const id = this.tabList.createProfile(''); this.tabList.openProfilePanel(id, true); return }
      case 'all-profiles': this.close(); this.tabList.openManager(); return
      case 'silas-settings': this.close(); this.tabList.openSettings(); return
      case 'ai-panel': this.close(); void this.tabList.toggleAiPanel?.(); return
    }
  }
}
