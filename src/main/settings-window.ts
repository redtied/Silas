import { INTERNAL_PAGE_ARG, isTrustedStartURL, isTrustedStartSender } from './internal-page'
// The settings window is a transparent overlay over the tab, built like the profile menu (menu.ts): a separate WebContentsView
// over the whole window area, the backdrop catches a click outside the panel; on close the view is REMOVED (removeChildView), not hidden with
// css: a hidden view would keep stealing clicks from the page. The section and profile come as state over IPC, not as a
// hash in the address: parsing the hash was the source of a bug with a silent fallback to the general settings.
// The class is called SettingsWindow, not Settings: the name Settings is already taken by the settings.json storage (settings.ts).
import { app, WebContentsView, type BaseWindow, type IpcMainEvent } from 'electron'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CH, type SettingsState } from '../shared/ipc'
import type { Tabs } from './tabs'
import { destroyWindowView, Watchdog, removeLayer } from './layer'
import { onWindowIpc, onWindowDispose } from './window-lifetime'

const PAGES_FOLDER = pathToFileURL(join(__dirname, '../startpage')).href + '/'

// Two instances: app settings (settings.html, the big window) and the profile panel (profile.html, compact).
// These are different entities and different pages; only one of them is open at a time.
export type Page = 'settings.html' | 'profile.html' | 'welcome.html' | 'manager.html' | 'choose.html' // welcome is the first-launch screen with the Silas number

export class SettingsWindow {
  private view: WebContentsView | null = null
  private ready = false
  private documentLoaded = false
  private isOpen = false
  private state: SettingsState = { profileNumber: null, section: 'account' }
  onContext: ((wc: Electron.WebContents, p: Electron.ContextMenuParams) => void) | null = null // right click in our field -> our menu (context-menu.ts)
  canClose: () => boolean = () => true // the sign-in screen: the page's request "close me" is fulfilled only when main has accepted the number
  afterFailure: (() => void) | null = null // the layer was removed by the watchdog: what to do next (the sign-in screen tries to open once more)
  private watchdog: Watchdog | null = null

  constructor(private win: BaseWindow, private tabList: Tabs, private page: Page) {
    // There are several windows: the opening channels are shared, so we take a call only from the page of ITS OWN window (otherwise overlays would open in all)
    const fromOurs2 = (e: IpcMainEvent) => !!e.senderFrame && e.senderFrame.url.startsWith(PAGES_FOLDER) && this.win.contentView.children.some((c) => (c as WebContentsView).webContents === e.sender)
    // Opening channels are registered only by its own instance, otherwise one click would open both overlays
    if (page === 'profile.html') onWindowIpc(win, CH.openProfileInfo, (e, id: unknown) => { if (fromOurs2(e) && Number.isInteger(id)) this.tabList.openProfilePanel(id as number) })
    // The section as a parameter: from the profile panel "add a VPN config" is called, and the user must land right in Pro,
    // not at the start of settings, where they would then have to look for what they need themselves
    else if (page === 'settings.html') onWindowIpc(win, CH.openAppInfo, (e, section: unknown) => {
      if (fromOurs2(e)) this.tabList.openSettings(typeof section === 'string' && /^[a-z]{2,20}$/.test(section) ? section : undefined)
    })
    // The layer must explicitly subscribe before main sends its first state.
    // Loading a local HTML file does not establish that the receiver is listening.
    onWindowIpc(win, CH.settingsStateSubscribed, (e) => {
      if (!this.ownItem(e.sender)) return
      const trusted = isTrustedStartSender(e, [this.page])
      if (this.page === 'welcome.html') this.welcomeDiagnostic(trusted ? 'subscription-trusted' : 'subscription-rejected')
      if (!trusted || this.ready) return
      this.ready = true
      if (this.isOpen) this.sendState()
    })
    onWindowIpc(win, CH.closeInfo, (e) => { if (this.ownItem(e.sender) && this.canClose()) this.close() })
    onWindowIpc(win, CH.startPageInfo, (e) => { if (this.ownItem(e.sender) && this.canClose()) { this.close(); this.tabList.openStart('') } })
    if (page === 'profile.html') tabList.showProfilePanel = (ss) => this.open(ss)
    else if (page === 'settings.html') tabList.showSettings = (ss) => this.open(ss)
    else if (page === 'manager.html') tabList.showManager = (ss) => this.open(ss)
    if (page !== 'welcome.html') tabList.overlays.push(this) // the welcome closes only with its own button
    // A tab added after the overlay (saving a profile restarts tabs) would end up ABOVE it: we put the overlay back on top
    tabList.toTop.push(() => { if (this.isOpen && this.view) this.win.contentView.addChildView(this.view) })
    onWindowDispose(win, () => { this.watchdog?.detach(); const v = this.view; this.view = null; this.isOpen = false; destroyWindowView(win, v) })
  }

  private welcomeDiagnostic(category: string): void {
    try { appendFileSync(join(app.getPath('userData'), 'diag.log'), 'welcome diagnostic: ' + category + '\n') } catch { /* diagnostic only */ }
  }

  private ownItem(wc: Electron.WebContents): boolean { return !!this.view && wc === this.view.webContents }

  private createView(): WebContentsView {
    // The same preload as the start page: it gives the window.silasStart bridge to pages of the startpage directory (no fingerprint here)
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/page.js'), additionalArguments: [INTERNAL_PAGE_ARG], sandbox: true, contextIsolation: true } })
    // Use the canonical file URL just as Tabs does for the start page. In a packaged
    // app, loadFile and pathToFileURL may serialize Windows file paths differently.
    // The existing exact trusted-root checks stay unchanged.
    const expectedURL = new URL(this.page, PAGES_FOLDER).href
    v.setBackgroundColor('#00000000') // otherwise the view would fill the page under it with black
    // The overlay goes nowhere: it shows ONE page of its own. Any navigation away from it (a tampered page,
    // a foreign link, a typo in the code) would be an overlay with a site instead of settings, and with our preload at that.
    v.webContents.on('will-navigate', (e, url) => { if (!isTrustedStartURL(url)) e.preventDefault() })
    v.webContents.on('context-menu', (_e, p) => this.onContext?.(v.webContents, p))
    // Diagnostic for a failed local first-run renderer: fixed capability flags only.
    // Never collect account state, numbers, page text, URLs, or arbitrary error messages.
    if (this.page === 'welcome.html') {
      v.webContents.on('preload-error', () => this.welcomeDiagnostic('preload-error'))
      v.webContents.on('console-message', (details) => {
        if (details.level === 'error') {
          const message = details.message
          const kind = message.includes('ReferenceError') ? 'reference-error' : message.includes('SyntaxError') ? 'syntax-error' : message.includes('TypeError') ? 'type-error' : message.includes('ERR_FILE_NOT_FOUND') ? 'file-missing' : message.includes('Content Security Policy') ? 'csp-error' : 'other-console-error'
          this.welcomeDiagnostic(kind)
        }
      })
    }
    v.webContents.on('did-finish-load', () => {
      if (this.view !== v) return
      this.documentLoaded = true
      if (this.page !== 'welcome.html') return
      const loaded = v.webContents.getURL()
      const trusted = isTrustedStartURL(loaded)
      this.welcomeDiagnostic(trusted ? 'load-trusted' : 'load-untrusted')
      this.welcomeDiagnostic(loaded === expectedURL ? 'load-expected' : 'load-other')
      if (!trusted || loaded !== expectedURL) return
      void v.webContents.executeJavaScript('[() => typeof window.silasStart === "object", () => typeof bridge === "object", () => typeof $ === "function", () => typeof overlay === "function", () => typeof S === "object", () => typeof O === "object"].map(check => { try { return check() } catch { return false } })')
        .then((flags: unknown) => {
          if (Array.isArray(flags) && flags.length === 6 && flags.every(x => typeof x === 'boolean')) this.welcomeDiagnostic('flags=' + flags.map(x => x ? '1' : '0').join(''))
        }).catch(() => this.welcomeDiagnostic('probe-failed'))
    })
    // Esc is decided by the page: with an unsaved draft it must not be closed silently. If the page is not loaded we close ourselves.
    v.webContents.on('before-input-event', (e, i) => {
      if (i.type === 'keyDown' && i.key === 'Escape') {
        e.preventDefault()
        if (this.ready) v.webContents.send(CH.closeRequestInfo); else this.close()
      }
    })
    this.watchdog = new Watchdog(v.webContents, this.page, (destroy) => this.layerFailure(destroy))
    // A missing file or interrupted navigation is handled by did-fail-load/watchdog.
    v.webContents.loadURL(expectedURL).catch(() => {})
    return v
  }

  // The layer page did not draw (main/layer.ts): we remove the layer AT ONCE and without animation, return focus to the tab, and show a message in the header.
  private layerFailure(destroy: boolean): void {
    if (!this.view) return
    const previous = this.isOpen
    if (this.page === "welcome.html") {
      try { appendFileSync(join(app.getPath("userData"), "diag.log"), `welcome view: documentLoaded=${this.documentLoaded}, receiverReady=${this.ready}\n`) } catch { /* diagnostic only */ }
    }
    this.isOpen = false
    removeLayer(this.win, this.view, destroy)
    if (destroy) { this.view = null; this.ready = false; this.documentLoaded = false; this.watchdog = null }
    if (!previous) return
    this.tabList.focus()
    this.tabList.onLayerFailure?.(this.page.replace('.html', ''))
    this.afterFailure?.()
  }

  open(ss: SettingsState): void {
    for (const oo of this.tabList.overlays) if (oo !== this) oo.close() // app settings and the profile panel do not hang together
    this.state = ss
    if (!this.view) {
      this.documentLoaded = false
      this.ready = false
      this.view = this.createView()
    }
    if (!this.isOpen) {
      this.isOpen = true
      this.win.contentView.addChildView(this.view) // last = on top of the tab
      this.layout()
    }
    this.watchdog?.wait() // on every opening: the page must report that it drew this state
    if (this.ready) this.sendState()
    this.view.webContents.focus()
  }

  close(): void {
    if (!this.isOpen || !this.view) return
    this.isOpen = false
    this.watchdog?.detach()
    // The accepted sign-in screen is not a reusable settings draft. Keeping its
    // renderer hidden for the whole session costs memory on every fresh launch.
    if (this.page === 'welcome.html') {
      const v = this.view; this.view = null; this.ready = false; this.documentLoaded = false; this.watchdog = null
      destroyWindowView(this.win, v)
    } else this.win.contentView.removeChildView(this.view)
    this.tabList.focus()
  }

  // Over the whole window area, not just under the panel: then a click outside is caught by the backdrop.
  layout(): void {
    if (!this.isOpen || !this.view) return
    const { width, height } = this.win.getContentBounds()
    this.view.setBounds({ x: 0, y: 0, width, height })
  }

  private sendState(): void { this.view?.webContents.send(CH.stateInfo, this.state) }
}
