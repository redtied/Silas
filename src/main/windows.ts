// Browser windows. Each window has ITS OWN: header (ui), tabs, profile menu and overlays (settings, profile panel, manager). One shared by all:
// the profile/secret/settings/theme storages and sleep. A profile lives strictly in ONE window: a second window on the same profile would be two
// instances of one session (a race for cookies and tabs), so an attempt to open a busy profile moves focus to the window where it is open.
// A separate partition per profile keeps the proxy and fingerprint independent in both windows: windows do not interfere with each other.
import { app, BaseWindow, WebContentsView, screen, session, webContents, type WebContents } from 'electron'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CH, type ProfileInput } from '../shared/ipc'
import { tr } from '../shared/i18n'
import { checkProxy } from './proxycheck'
import { HEADER_HEIGHT, PLATE_HEIGHT, TAB_ROW_HEIGHT, MAC_TABS_HEIGHT } from '../shared/tokens'
import { Tabs, NO_PROFILE, type SleepingTabs } from './tabs'
import { Menu } from './menu'
import { ContextMenu } from './context-menu'
import { FindInPage } from './find-bar'
import { DownloadsPanel } from './downloads-panel'
import { AddressPlate } from './link-plate'
import { Autofill } from './autofill'
import { AddressTips } from './address-suggestions'
import type { Downloads } from './downloads'
import { SettingsWindow } from './settings-window'
import type { Profiles } from './profiles'
import { proxySecretBinding, type Secrets } from './secrets'
import { markExplicitDeletion } from './one-time'
import type { Library } from './proxies'
import type { Settings } from './settings'
import type { SessionObj } from './session-store'
import type { Sleep } from './sleep'
import type { Themes } from './themes'
import type { SilasAccount } from './silas-account'
import type { CertificateExceptions } from './cert-exceptions'
import type { Permissions } from './permissions'
import { hostFrom, type SiteRules } from './site-rules'
import { localHtmlAddress } from './system-address'
import type { Extensions } from './extensions'
import { AiPanel } from './ai-panel'
import { SidePanel } from './side-panel'
import { ExtensionPopup } from './extension-popup'
import { disposeWindowResources } from './window-lifetime'
import type { Passwords } from './passwords'
import type { History } from './history'

export interface Shared { downloads: Downloads; profiles: Profiles; secrets: Secrets; library: Library; settings: Settings; sess: SessionObj; themes: Themes; account: SilasAccount; exceptions: CertificateExceptions; permissions: Permissions; rules: SiteRules; extensions: Extensions; passwords: Passwords; history: History
  /** VPN inside a profile (main/vpn.ts): a tunnel in its own process, out comes a local SOCKS5 for this profile */
  vpn?: { profilePort(nameText: string, profile: number): Promise<number>; halt(profile: number): void; list(): Array<{ nameText: string }> }
  /** Profile wallet (main/wallet.ts): what the page starts with if the wallet is on */
  wallet?: { state(profile: number): { linked: boolean; address: string; networkId: string } }
  /** What to do BEFORE panic (hotkeys: "close everything at once"). Panic exits via app.exit, and before-quit will not happen. */
  beforePanic?: () => void }

// What a window is created with. single is a window for ONE tab (moved out from another window): the profile's tabs are not restored in it.
export interface CreateOptions { startProfile?: number; oneOf?: { url: string; scroll: { x: number; y: number } }; bounds: { x?: number; y?: number; width: number; height: number }; maximized: boolean }

export class SilasWindow {
  /** When this window last got focus (an increasing counter): we use it in place of the unavailable z-order. */
  focusNumber = 0
  readonly win: BaseWindow
  readonly ui: WebContentsView
  readonly tabList: Tabs
  readonly menu: Menu
  readonly context: ContextMenu
  readonly search: FindInPage
  readonly downloadsPanel: DownloadsPanel
  readonly addressPlate: AddressPlate
  readonly addressTips2: AddressTips
  readonly autofillObj: Autofill
  readonly settingsOverlay: SettingsWindow
  readonly profilePanel: SettingsWindow
  readonly welcome: SettingsWindow
  readonly manager: SettingsWindow
  readonly choice: SettingsWindow // "which profile to open a link from the system in"
  readonly aiPanel: AiPanel // AI panel to the right of the page: sign-in on the sites themselves, in the profile partition
  readonly extensionsPanel: SidePanel // side panel: chat (Pro) and the extension interface (for a wallet, the transfer confirmation)
  readonly extensionPopup: ExtensionPopup // the extension's popup window under its header icon, as in Chrome
  uiHeight = HEADER_HEIGHT
  closing = false // the window is closing: first we take down the tabs (addresses, scroll), then destroy
  lastProfile = -2 // for writing the window list only on a profile change

  constructor(readonly windows: Windows, opts: CreateOptions) {
    const oo = windows.shared
    this.win = new BaseWindow({
      // We take the window icon from dist, NOT from build/: the build folder is only for the installer, it does not ride inside the app,
      // and in a built version this path did not exist. The icon was silently not set, hence the empty spot in the taskbar.
      ...opts.bounds, backgroundColor: o_background(oo.themes), title: 'Silas', icon: join(__dirname, process.platform === 'win32' ? '../startpage/icon.ico' : '../startpage/icon.png'),
      titleBarStyle: 'hidden',
      // Windows and Linux: the system draws the window buttons over our tab row. macOS: the traffic lights stay on the left, vertically centered in the tab row.
      ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 14, y: Math.round((HEADER_HEIGHT - 14) / 2) } } : { titleBarOverlay: { color: '#07070b', symbolColor: '#8e8e96', height: TAB_ROW_HEIGHT } }),
    })
    this.ui = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/ui.js'), sandbox: true, contextIsolation: true } })
    this.win.contentView.addChildView(this.ui)
    this.tabList = new Tabs(this.win, oo.profiles, oo.secrets, oo.library, oo.settings, oo.sess, (s) => {
        // A second line of defense next to the unsubscribe in tabs.ts: for a destroyed view Electron nulls webContents ITSELF, and
        // `this.ui.webContents.isDestroyed()` fails on undefined: that very crash of the whole app.
        const wc = this.ui?.webContents
        if (wc && !wc.isDestroyed()) wc.send(CH.state, { ...s, windowProfiles: windows.profilesOfOtherWindows(this) })
        this.addressTips2?.invalidateIfStale()
        if(s.activeProfileId!==this.lastProfile){
          this.lastProfile=s.activeProfileId
          this.aiPanel?.invalidateProfile();this.extensionsPanel?.invalidateProfile();this.extensionPopup?.invalidateProfile()
          windows.writeList()
        }
      },
      { main: () => windows.main() === this, startProfile: opts.startProfile, downloads: oo.downloads, exceptions: oo.exceptions, permissions: oo.permissions, rules: oo.rules, extensions: oo.extensions, passwords: oo.passwords, history: oo.history, beforePanic: oo.beforePanic, askRule: (url, id, dd) => this.askRule(url, id, dd), access: () => oo.account.signedIn(), busyInOther: (id) => windows.goToProfileWindow(this, id), busy2: (id) => { const vv = windows.profileOwner(id); return !!vv && vv !== this },
        liveTabsOutside: (id) => windows.list.some((other) => other !== this && other.tabList.hasLiveTabs(id)),
        rememberAll: () => windows.rememberTabsOfAll(),
        moveOut: (id, url, scroll) => windows.moveOutToWindow(this, id, url, scroll),
      hasWindowUnderCursor: (profile) => windows.hasWindowUnder(this, profile),
      // The VPN tunnel is a Pro feature: when Pro ends no new tunnel comes up (the profile stays fail-closed: its pages do not open, they never go direct)
      vpnNames: () => oo.vpn?.list().map((zz) => zz.nameText) ?? [],
      vpnExitWait: (profile) => windows.waitTunnelExit(profile),
      vpn: { profilePort: async (name, profile) => { await windows.proReady; if (!windows.hasPro()) throw new Error(tr('m.bridge-pro.proFeature')); const port = await oo.vpn!.profilePort(name, profile); windows.prepareTunnelExit(profile, port); return port }, halt: (profile) => oo.vpn?.halt(profile) }, wallet: oo.wallet })
    this.tabList.attachHeader(this.ui.webContents)
    // Extensions for the header: what is ACTUALLY loaded into the active profile's partition, plus its pins.
    // We compute here, not in tabs: partitions and profiles are the window's concern, tabs need not know about them.
    this.tabList.headerExtensions = (profile) => {
      const pinned = oo.profiles.pinnedExtensions(profile)
      return oo.extensions.pages(session.fromPartition(`persist:profile-${profile}`))
        .map((rr) => ({ uid: rr.uid, nameText: rr.nameText, icon: rr.icon, hasPage: !!rr.address, pinned: pinned.includes(rr.uid) }))
    }
    this.tabList.sleep = windows.sleep; this.tabList.onProfileChange = windows.onProfileChange
    this.menu = new Menu(this.win, oo.profiles, this.tabList, this.ui.webContents, {
      busyByOthers: () => windows.profilesOfOtherWindows(this),
      newWindow: (id) => windows.openProfileInWindow(id, this),
    })
    this.search = new FindInPage(this.win, this.tabList)
    this.downloadsPanel = new DownloadsPanel(this.win, this.tabList, oo.downloads)
    this.addressPlate = new AddressPlate(this.win, this.tabList)
    // The autofill dropdown under a field (email, nickname, phone, passwords, generation). Turned off together with the password manager.
    this.addressTips2 = new AddressTips(this.win, this.tabList, oo.settings, () => (this.ui.webContents.isDestroyed() ? null : this.ui.webContents))
    this.autofillObj = new Autofill(this.win, this.tabList, oo.passwords, oo.profiles, () => oo.settings.get().passwords !== false && oo.account.signedIn(), (tt) => this.say(tt))
    this.context = new ContextMenu(this.win, this.tabList, oo.profiles, oo.settings, {
      findOnPage: (text) => void this.search.open(text),
      translate: () => windows.onTranslate?.(this),
      profilesOfOtherWindows: () => windows.profilesOfOtherWindows(this),
      header: () => (this.ui.webContents.isDestroyed() ? null : this.ui.webContents),
      bookmark: (uid) => this.bookmarkOfTab(uid),
      inBookmarks: (uid) => this.isBookmarked(uid),
      openInProfile: (id, url) => windows.openLinkInProfile(id, url, this),
    })
    // Right click in OUR fields (address bar, start page search, fields of settings and the profile panel, menu search) is our menu, not the system one
    const showIt = (wc: WebContents, p: Electron.ContextMenuParams) => this.context.show(wc, p)
    this.ui.webContents.on('context-menu', (_e, p) => showIt(this.ui.webContents, p))
    this.menu.onContext = showIt
    this.settingsOverlay = new SettingsWindow(this.win, this.tabList, 'settings.html')
    this.profilePanel = new SettingsWindow(this.win, this.tabList, 'profile.html')
    this.welcome = new SettingsWindow(this.win, this.tabList, 'welcome.html')
    this.manager = new SettingsWindow(this.win, this.tabList, 'manager.html')
    this.choice = new SettingsWindow(this.win, this.tabList, 'choose.html')
    this.aiPanel = new AiPanel(this.win, this.tabList, oo.settings)
    this.aiPanel.onContext = showIt
    this.tabList.toggleAiPanel = () => this.aiPanel.toggle()
    this.tabList.onProfileBoundary = id => { this.aiPanel.invalidateProfile(id); this.extensionsPanel.invalidateProfile(id); this.extensionPopup.invalidateProfile(id) }
    this.extensionsPanel = new SidePanel(this.win, this.tabList, oo.settings, oo.extensions)
    this.extensionsPanel.onContext = showIt
    this.extensionsPanel.pinned2 = () => oo.profiles.pinnedExtensions(this.tabList.profileForPanel())
    this.extensionsPanel.hasPro = () => windows.hasPro()
    this.extensionsPanel.unread = () => windows.chatUnread()
    // Two panels on the right do not live at once: there is little room on the page anyway
    this.tabList.toggleExtensionPanel = async (uid) => { this.aiPanel.close(); await this.extensionsPanel.open(uid) }
    this.tabList.toggleChat = async () => { this.aiPanel.close(); await this.extensionsPanel.toggleChat2() }
    // The chat button in the header appears only with live Pro: without it there is no chat, and a decoy button is not needed there
    this.tabList.chatForHeader = () => (windows.hasPro() && oo.settings.enabled('chat') ? { unread: windows.chatUnread() } : undefined)
    this.extensionsPanel.say = (tt) => this.say(tt)
    // The wallet tab exists only if the wallet is on for THIS profile (wallet.ts: enabled per profile)
    this.extensionsPanel.walletPresent = () => !!oo.profiles.find(this.tabList.profileForPanel())?.wallet
    this.tabList.toggleWallet = async (open) => { this.aiPanel.close(); await this.extensionsPanel.toggleWallet2(open) }
    this.tabList.walletForHeader = () => !!oo.profiles.find(this.tabList.activeProfileId())?.wallet
    // Fullscreen from the page (a player button). We do exactly what any browser does: the window expands
    // to the whole screen, the header and panels go away. Panels are CLOSED, not hidden: a view over a video is a foreign
    // rectangle on a film, and the user would not understand where it came from.
    this.tabList.onFullscreen = (turnOn) => {
      if (turnOn) { this.aiPanel.close(); this.extensionsPanel.close() }
      try { this.win.setFullScreen(turnOn) } catch { /* the window is already being closed */ }
      try {
        if (turnOn) this.win.contentView.removeChildView(this.ui)
        else this.win.contentView.addChildView(this.ui)
      } catch { /* the view is already removed or there is no window */ }
      this.layout2()
      this.tabList.layout(this.uiHeight)
      if (!turnOn) for (const nn of this.tabList.toTop) nn() // overlays and panels return on top of the tab
    }
    // AI service icons in the header: the panel goes right to the needed one, like a pinned extension
    this.tabList.openAiPanel = async (service) => { this.extensionsPanel.close(); await this.aiPanel.open(service) }
    this.extensionPopup = new ExtensionPopup(this.win, this.tabList, oo.extensions)
    this.extensionPopup.say = (tt) => this.say(tt)
    this.tabList.bookmarkOfCurrent = () => { this.bookmarkOfCurrent() }
    for (const okFlag of [this.settingsOverlay, this.profilePanel, this.welcome, this.manager, this.choice]) okFlag.onContext = showIt
    this.welcome.canClose = () => oo.account.signedIn() // the sign-in screen cannot be closed by the page until main has accepted the number
    // The layer was removed by the watchdog (main/layer.ts): we say so in the header, otherwise the user pressed a button and saw nothing
    this.tabList.onLayerFailure = (nameText) => this.say(tr('layer.fail', { name: tr('layer.' + nameText) }))
    // The sign-in screen is the only layer without which there is nowhere further: removed, it would leave the window with no way to enter the number.
    // So one retry with a fresh page; if it fails the second time too, a message in the header asking to restart remains.
    let signInAttempts = 0
    this.welcome.afterFailure = () => { if (!oo.account.signedIn() && ++signInAttempts < 2) this.welcome.open({ profileNumber: null, section: '' }) }
    if (opts.maximized) this.win.maximize()
    this.paint(oo.themes.current())
    this.layout2()
    this.win.on('resize', () => { this.layout2(); this.tabList.layout(this.uiHeight); this.aiPanel.layout(); this.extensionsPanel.layout(); this.menu.layout(); this.settingsOverlay.layout(); this.profilePanel.layout(); this.welcome.layout(); this.manager.layout(); this.choice.layout() })
    this.win.on('focus', () => windows.markFocus(this))
    // A second safety belt against the "dead" window (see disable-features in index.ts): we returned to the window: we ask the header to redraw
    for (const ev of ['focus', 'restore', 'show', 'maximize', 'unmaximize'] as const) this.win.on(ev as 'focus', () => this.inspect())
    // Size and position are remembered only by the main window (one per app); moves of a second window do not touch session.json
    for (const ev of ['resize', 'move', 'maximize', 'unmaximize'] as const) this.win.on(ev as 'resize', () => { if (windows.main() === this) oo.sess.rememberWindow(this.win) })
    for (const ev of ['focus', 'blur', 'minimize', 'restore', 'show', 'hide'] as const) this.win.on(ev as 'focus', () => windows.reportActivity())
    // Closing is asynchronous: tabs must be taken down with scroll. So we cancel the first 'close' and destroy the window ourselves when everything is saved
    this.win.on('close', (e) => { if (this.closing) return; e.preventDefault(); void windows.closeWindow(this) })
    void this.ui.webContents.loadURL(pathToFileURL(join(__dirname, '../renderer/index.html')).href).then(() => {
      // Without a profile (a normal launch): one neutral start page, no partitions, no proxies, no network. With a profile (a new window) its tabs.
      if (this.tabList.activeProfileId() === NO_PROFILE) this.tabList.create()
      // The moved-out tab: exactly it alone, at its own address and with its own scroll. The profile's other tabs stayed in the
      // window they were moved out from: restoring them here would mean opening them in a second instance.
      else if (opts.oneOf) this.tabList.create(opts.oneOf.url === 'start' ? undefined : opts.oneOf.url, this.tabList.activeProfileId(), true, opts.oneOf.scroll)
      else this.tabList.restoreProfile(this.tabList.activeProfileId())
      // The order of screens: sign-in (or first launch) -> the start page without a profile. Until the number is entered, the sign-in screen lies over the window.
      if (!oo.account.signedIn()) this.welcome.open({ profileNumber: null, section: '' })
    })
  }

  // A short message in the header (with a "Go to profile" button if a profile is given)
  // A site permission question: a plate in this window's header with buttons; false means the window did not show it (the request will be rejected)
  askPermission(id: number, text: string): boolean { if (this.ui.webContents.isDestroyed()) return false; this.ui.webContents.send(CH.toast, { text, question: id }); return true }
  // The plate "This site is pinned to profile ...": the user decides (open there / open here anyway / cancel)
  askRule(url: string, profileNumber: number, domainName: string): void {
    if (this.ui.webContents.isDestroyed()) return
    const nameText = this.windows.shared.profiles.find(profileNumber)?.name ?? ''
    this.ui.webContents.send(CH.toast, { text: JSON.stringify({ domain: domainName, name: nameText }), pinned: { url, profileNumber } })
  }
  say(text: string, profileNumber?: number): void { if (!this.ui.webContents.isDestroyed()) this.ui.webContents.send(CH.toast, { text, profileNumber }) }
  /**
   * "Bookmark" for this window's active tab. We take the address and title from the tab itself: the page does not send them,
   * otherwise any page of ours could put anything into bookmarks on behalf of the profile.
   */
  bookmarkOfCurrent(): boolean {
    const url = this.tabList.activeAddress()
    const profile = this.tabList.activeProfileId()
    if (!url || profile <= 0) return false
    const became = this.windows.shared.history.toggleBookmark(profile, url, this.tabList.activeTitle())
    this.ui.webContents.send(CH.bookmarkStateInfo, became)
    return became
  }
  /** The same for ANY tab of this window (the tab menu): we take the profile from the tab itself, not the active one. */
  bookmarkOfTab(uid: number): boolean {
    const url = this.tabList.addressById(uid)
    const profile = this.tabList.profileById(uid)
    if (!url || profile <= 0) return false
    const became = this.windows.shared.history.toggleBookmark(profile, url, this.tabList.tabTitle(uid))
    if (uid === this.tabList.activeId()) this.ui.webContents.send(CH.bookmarkStateInfo, became)
    return became
  }
  isBookmarked(uid: number): boolean {
    const url = this.tabList.addressById(uid)
    const profile = this.tabList.profileById(uid)
    return !!url && profile > 0 && this.windows.shared.history.inBookmarks(profile, url)
  }
  isCurrentBookmarked(): boolean {
    const url = this.tabList.activeAddress()
    const profile = this.tabList.activeProfileId()
    return !!url && profile > 0 && this.windows.shared.history.inBookmarks(profile, url)
  }

  // "Save the password for the site?": the same plate mechanism as for permissions: the question hangs until answered
  askPassword(id: number, host: string, login: string, refresh: boolean): void {
    if (this.ui.webContents.isDestroyed()) return
    this.ui.webContents.send(CH.toast, { text: '', password: { id, host, login, refresh } })
  }
  // "Which account to fill in?": when several logins are saved for a site. We do not choose ourselves: on one site
  // a user can have a work and a personal one, and filling in the wrong one is worse than filling in nothing.
  passwordChoice(id: number, host: string, logins: string[]): void {
    if (this.ui.webContents.isDestroyed()) return
    this.ui.webContents.send(CH.toast, { text: '', passwordChoice: { id, host, logins } })
  }
  layout2(): void { const { width } = this.win.getContentBounds(); this.ui.setBounds({ x: 0, y: 0, width, height: this.uiHeight }) }

  // THE "DEAD" WINDOW (complaint 2026-12-04, seen from a screenshot): after opening a second window the first stays a frame with working system
  // buttons, and inside only the background: no header, no page, nothing is clickable. The processes are alive and "answering", no video process crashes,
  // so the window's views are invisible, removed or at zero size. The cause cannot be seen from another window, so on returning to the window
  // we do two things: (1) repair what is cheap to repair: put the header back into the window, make the views visible, recompute sizes; (2) if
  // we found something odd, we write a state snapshot to diag.log, so the next complaint brings facts instead of guesses.
  private lastInspection = 0
  inspect(): void {
    try {
      if (this.win.isDestroyed() || this.ui.webContents.isDestroyed()) return
      if (this.win.isFullScreen()) return // in fullscreen the header is removed deliberately (onFullscreen)
      if (Date.now() - this.lastInspection < 1500) return
      this.lastInspection = Date.now()
      const children = this.win.contentView.children as WebContentsView[]
      const lines: string[] = []
      let strange = false
      if (!children.includes(this.ui)) { strange = true; lines.push('the header is not among the window views: putting it back'); this.win.contentView.addChildView(this.ui) }
      if (!this.ui.getVisible()) { strange = true; lines.push('the header is hidden: showing it'); this.ui.setVisible(true) }
      const bb = this.ui.getBounds()
      if (bb.width < 10 || bb.height < 10) { strange = true; lines.push(`header ${bb.width}x${bb.height} - recomputing`) }
      for (const vv of children) {
        const wc = vv.webContents
        if (!wc || wc.isDestroyed()) { strange = true; lines.push('the window has a view with a destroyed page'); continue }
        if (!vv.getVisible()) { strange = true; lines.push('hidden view '+String(wc.id)); }
        if (wc.isCrashed()) { strange = true; lines.push('crashed view '+String(wc.id)) }
      }
      if (this.tabList.reattachActive()) { strange = true; lines.push('the active tab was not among the window views: putting it back') }
      this.layout2(); this.tabList.layout(this.uiHeight)
      try { this.ui.webContents.invalidate() } catch { /* closing */ }
      if (strange) appendFileSync(join(app.getPath('userData'), 'diag.log'), `${new Date().toISOString()} window inspection: children ${children.length}; ${lines.join('; ')}\n`)
    } catch { /* the inspection must not crash the window */ }
  }
  setHeight(px: number): void {
    // The value comes from the renderer: we clamp it so a bad call does not collapse/inflate the header
    this.uiHeight = Math.min(HEADER_HEIGHT + PLATE_HEIGHT * 2 + (process.platform === 'darwin' ? MAC_TABS_HEIGHT : 0), Math.max(HEADER_HEIGHT, Math.round(Number(px) || HEADER_HEIGHT)))
    this.layout2(); this.tabList.layout(this.uiHeight); this.aiPanel.layout(); this.extensionsPanel.layout()
  }
  // Whether a WebContents belongs to this window: the header, any of its tabs or a currently attached overlay
  belongsTo(wc: WebContents): boolean {
    return wc === this.ui.webContents || this.tabList.owns(wc) || this.win.contentView.children.some((c) => (c as WebContentsView).webContents === wc)
  }
  paint(tt: { tokens: { panel: string; background: string; steel: string } }): void {
    try { this.win.setBackgroundColor(tt.tokens.background); this.win.setTitleBarOverlay({ color: tt.tokens.panel, symbolColor: tt.tokens.steel, height: TAB_ROW_HEIGHT }) } catch { /* the window is closing */ }
  }
  show(): void { if (this.win.isMinimized()) this.win.restore(); this.win.show(); this.win.focus(); this.tabList.focus() }
}
const o_background = (tt: Themes) => { try { return tt.current().tokens.background } catch { return '#000000' } }

export class Windows {
  readonly list: SilasWindow[] = []
  /** Set by index.ts: translates the page of a window (the context menu and the header button do the same thing). */
  onTranslate: ((w: SilasWindow) => void) | null = null
  private lastFocused: SilasWindow | null = null
  private first: SilasWindow | null = null // the main window: its size and "active profile" are remembered; when it closes the role passes on
  // Sleep and the "live ceiling" are attached once and act in all windows, including those created later
  private _sleep: Sleep | null = null
  private _onChange: (() => void) | null = null
  get sleep(): Sleep | null { return this._sleep }
  set sleep(ss: Sleep | null) { this._sleep = ss; for (const oo of this.list) oo.tabList.sleep = ss }
  get onProfileChange(): (() => void) | null { return this._onChange }
  set onProfileChange(ff: (() => void) | null) { this._onChange = ff; for (const oo of this.list) oo.tabList.onProfileChange = ff }

  // Windows of the PREVIOUS launch: a snapshot taken before the first window is created. Otherwise it does not remain at all: creating
  // a window at once rewrites the list in the session with the current one (found by the test bench: there was nothing to offer although the file was full).
  private pastWindows: ReturnType<SessionObj['lastTimeWindows']>

  // Whether Pro is live and how many unread in chat. Supplied by index.ts AFTER windows are created: the license and chat there
  // are created later than windows, and the side panel and header need this only during operation, not when building a window.
  // The exit address shown in the header (the chip) must be the REAL exit of the tunnel that is up now, not a number remembered from some earlier check of another config
  // (the owner saw an address that was not the VPN's). Once per tunnel port we ask ip-api THROUGH the tunnel and write the result into the profile.
  private exitChecks = new Map<number, { port: number; ready: Promise<void> }>()
  waitTunnelExit(profile: number): Promise<void> { return this.exitChecks.get(profile)?.ready ?? Promise.resolve() }
  prepareTunnelExit(profile: number, port: number): void {
    if (this.exitChecks.get(profile)?.port === port) return
    const ready = Promise.resolve().then(async () => {
      try { await this.noteTunnelExit(profile, port) } catch {
        if (this.exitChecks.get(profile)?.ready === ready) this.exitChecks.delete(profile)
      }
    })
    this.exitChecks.set(profile, { port, ready })
  }
  async noteTunnelExit(profile: number, port: number): Promise<void> {
    const px = this.shared.profiles.find(profile)?.proxy
    if (!px || px.type !== 'vpn') return
    // The tunnel's first seconds are flaky (the handshake may still be settling): three tries, because the first page waits for this answer to get its time zone.
    let rr = await checkProxy(px, null, `socks5://127.0.0.1:${port}`)
    for (let k = 0; k < 2 && !(rr.ok && rr.geo); k++) { await new Promise((r) => setTimeout(r, 1500)); rr = await checkProxy(px, null, `socks5://127.0.0.1:${port}`) }
    if (rr.ok && rr.geo && this.exitChecks.get(profile)?.port === port && this.shared.profiles.find(profile)?.proxy?.vpn === px.vpn) { this.shared.profiles.writeGeo(profile, rr.geo); for (const oo of this.list) oo.tabList.refreshState() }
    if (!(rr.ok && rr.geo)) throw new Error('VPN exit lookup failed')
  }
  hasPro: () => boolean = () => false
  /** Resolves when the first license check has finished: before it hasPro() is false for everyone, and a VPN tab must not be refused because of that. */
  proReady: Promise<unknown> = Promise.resolve()
  chatUnread: () => number = () => 0

  constructor(readonly shared: Shared) {
    this.pastWindows = shared.sess.lastTimeWindows()
    // The profile's downloads changed: panels and header buttons in all windows must update (regardless of which window the profile is in)
    shared.downloads.onChange = (id, newOne) => {
      for (const oo of this.list) { oo.downloadsPanel.refresh(id, newOne); oo.tabList.refreshState() }
      if (newOne) this.startFlight(id)
    }
  }

  /**
   * A download started: the header sends a file from the click spot to the downloads button (as in Safari).
   *
   * WHERE THE POINT COMES FROM. The browser does not know which link was clicked: the download comes from the network, not the DOM. But it knows where
   * the cursor is, and the download starts exactly where the user just pressed. So we take the cursor position and
   * convert it to window coordinates. This is more honest than watching every press in every page (and so pushing
   * mouse events through IPC) for the sake of one animation.
   */
  private startFlight(profileNumber: number): void {
    const oo = this.list.find((x) => x.tabList.activeProfileId() === profileNumber) ?? this.focused()
    if (!oo || oo.ui.webContents.isDestroyed()) return
    const kk = screen.getCursorScreenPoint()
    const gg = oo.win.getContentBounds()
    const x = kk.x - gg.x, y = kk.y - gg.y
    // The cursor is outside the window (a script started the download or the user already went to another app): we launch from the page center:
    // a flight from beyond the screen edge would look like junk flying across the header.
    const outside = x < 0 || y < 0 || x > gg.width || y > gg.height
    oo.ui.webContents.send(CH.downloadFlight, outside ? { x: Math.round(gg.width / 2), y: Math.round(gg.height / 2) } : { x: Math.round(x), y: Math.round(y) })
  }

  main(): SilasWindow | null { return this.first && this.list.includes(this.first) ? this.first : (this.list[0] ?? null) }
  focused(): SilasWindow { return this.lastFocused && this.list.includes(this.lastFocused) ? this.lastFocused : this.list[0] }
  // The start page video background must not run while no window is focused: on a weak machine that is a silent CPU load
  reportActivity(): void {
    const aa = this.list.some((oo) => oo.win.isFocused() && !oo.win.isMinimized() && oo.win.isVisible())
    for (const wc of webContents.getAllWebContents()) if (!wc.isDestroyed() && wc.getURL().startsWith('file:')) wc.send(CH.windowActive, aa)
  }
  // Focus order is our replacement for window depth order: Electron does not give the system z-order, and we need it
  // when a tab is dropped at a point where windows overlap. Without this the tab flew into whichever window was
  // earlier in the list, i.e. "somewhere behind", and the user did not understand where the tab went.
  markFocus(oo: SilasWindow): void { this.lastFocused = oo; oo.focusNumber = ++this.focusCounter }
  private focusCounter = 0
  bySender(wc: WebContents): SilasWindow | undefined { return this.list.find((oo) => oo.belongsTo(wc)) }
  // "Sign out" stops EVERYTHING, not just covers with a screen: the profiles of all windows fall asleep with the same code as on window close (addresses, titles,
  // scroll), SOCKS5 relays go down with the profile's last tab, downloads pause, windows return to "no profile".
  async stopEverything(): Promise<void> {
    // A profile can be open in two windows (a moved-out tab), and both sleep and session memory are keyed by profile. So
    // first we take down the tabs of all windows, ASSEMBLING them per profile, and only then put to sleep and to memory: otherwise the second window
    // would overwrite the first's tabs and the user would find half after signing in.
    const summary = new Map<number, { tabList: SleepingTabs['tabList']; active: number }>()
    for (const oo of this.list) {
      for (const id of oo.tabList.windowProfiles()) {
        const ss = await oo.tabList.detachTabs(id, true)
        if (!ss) continue
        const was = summary.get(id)
        if (was) was.tabList.push(...ss.tabList)
        else summary.set(id, { tabList: [...ss.tabList], active: ss.active })
      }
      oo.tabList.toNeutral()
    }
    for (const [id, ss] of summary) {
      this.sleep?.put(id, { tabList: ss.tabList, active: ss.active, sleptAt: Date.now() })
      this.shared.sess.rememberProfileOnClose(id, ss.tabList, ss.active)
    }
    this.shared.downloads.pauseAll()
  }
  // A link from the system (messenger, email, a second launch with an address): we do not silently open it in the "last active" one (that is a work account). If there is a site rule,
  // we open there; otherwise the overlay "which profile?" with a "remember for the domain" box.
  linkFromSystem(url: string, rules: SiteRules): void {
    const hh = hostFrom(url); if (!hh && !localHtmlAddress(url)) return
    const oo = this.focused()
    if (!this.shared.account.signedIn()) { this.pendingLink = url; return }
    const rr = hh ? rules.profileFor(hh) : undefined
    if (rr && this.shared.profiles.find(rr.profileNumber)) { this.openLinkInProfile(rr.profileNumber, url, oo); oo.show(); return }
    oo.show(); oo.choice.open({ profileNumber: null, section: '', element: url })
  }
  pendingLink: string | null = null
  // "Sign out": the sign-in screen in ALL windows (otherwise the second window would stay working without a number)
  showSignIn(): void { for (const oo of this.list) oo.welcome.open({ profileNumber: null, section: '' }) }
  // Signed in in one window: we remove the sign-in screen in the others at once; the window where we signed in will close it itself after the animation
  closeSignInExcept(wc: WebContents): void { for (const oo of this.list) if (!oo.belongsTo(wc)) oo.welcome.close() }
  profileByWc(wc: WebContents): number | undefined { for (const oo of this.list) { const pp = oo.tabList.tabProfile(wc); if (pp !== undefined) return pp } return undefined }
  tabsFor(wc: WebContents): Tabs { return (this.bySender(wc) ?? this.focused()).tabList }
  profilesOfOtherWindows(except: SilasWindow): number[] { return this.list.filter((oo) => oo !== except).flatMap((oo) => [...new Set([oo.tabList.activeProfileId(), ...oo.tabList.windowProfiles()])]).filter((id) => id >= 0) }
  profileOwner(id: number): SilasWindow | undefined { return this.list.find((oo) => oo.tabList.activeProfileId() === id || oo.tabList.windowProfiles().includes(id)) }

  // "Open the link in another profile": a new tab in that profile wherever it lives (in this window in the background or in another). We do NOT switch the profile
  // for the user: we say where the link went, and the switch is done by a button in the message.
  openLinkInProfile(id: number, url: string, from: SilasWindow): void {
    if (!this.shared.account.signedIn()) return
    const nameText = this.shared.profiles.find(id)?.name
    if (nameText === undefined) return
    const vv = this.profileOwner(id) ?? from
    vv.tabList.createInProfile(id, url)
    from.say(vv === from ? tr('m.windows.linkOpenedProfileBackground', { nameText: String(nameText) }) : tr('m.windows.linkOpenedProfileAnotherWindow', { nameText: String(nameText) }), id)
  }
  // The profile is already open in another window: we show that window (true: the caller does not switch)
  goToProfileWindow(from: SilasWindow, id: number): boolean {
    const vv = this.profileOwner(id)
    if (!vv || vv === from) return false
    vv.show()
    return true
  }
  // "Open the profile in a new window": profile busy: focus goes there; free: a new window with it (the window's first profile is not touched)
  async openProfileInWindow(id: number, from: SilasWindow): Promise<void> {
    if (!this.shared.account.signedIn()) return
    if (!this.shared.profiles.find(id)) return
    const vv = this.profileOwner(id)
    if (vv && vv !== from) { vv.show(); return } // open in another window: we show it
    // The profile lies in the background in THIS same window (tabs alive but not shown): we move it: put to sleep here, the new window brings up its tabs
    // by the saved addresses. A live profile cannot be held in two windows at once, and the "active" one in this window is never put to sleep.
    if (vv === from) { if (from.tabList.activeProfileId() === id) return; await this.sleep?.sleepNow(id) }
    const bb = from.win.getNormalBounds()
    this.create({ startProfile: id, bounds: { x: bb.x + 36, y: bb.y + 36, width: bb.width, height: bb.height }, maximized: false })
  }
  create(opts: CreateOptions): SilasWindow {
    let oo: SilasWindow
    try { oo = new SilasWindow(this, opts) } catch (e) {
      // The constructor failed halfway: the system already showed the window, and the user sees an empty frame. We write the cause to diag.log (before it was lost).
      try { appendFileSync(join(app.getPath('userData'), 'diag.log'), `${new Date().toISOString()} the window was not built (constructor error)\n`) } catch { /* diagnostics must not fail */ }
      for (const bb of BaseWindow.getAllWindows()) if (!this.list.some((hh) => hh.win === bb) && !bb.isDestroyed()) bb.destroy() // we remove the empty half-built frame
      throw e
    }
    this.list.push(oo)
    this.writeList()
    this.first ??= oo
    this.lastFocused = oo
    return oo
  }
  // The window was closed: we shut down its tabs and views. The main role and "last focused" pass to the remaining one: the second window lives on
  // The window is closing: each of its profiles is taken down THE SAME WAY as on sleep (address, title, scroll) and put to sleep: the same code.
  // The same data is written to session.json, to survive a restart and come back when the user enters the profile themselves.
  async closeWindow(oo: SilasWindow): Promise<void> {
    if (oo.closing) return
    oo.closing = true
    try {
      for (const id of oo.tabList.windowProfiles()) {
        const ss = await oo.tabList.detachTabs(id, true)
        if (!ss) continue
        // The profile stayed open in another window (a moved-out tab): its tabs live there, and overwriting them with the snapshot
        // of the closing window is not allowed. The tabs of the closed window are simply closed, as in any browser.
        if (this.list.some((other) => other !== oo && (other.tabList.activeProfileId() === id || other.tabList.windowProfiles().includes(id)))) continue
        this.sleep?.put(id, ss)
        this.shared.sess.rememberProfileOnClose(id, ss.tabList, ss.active)
      }
    } catch { console.error('[window] tabs were not saved on close') }
    this.onClosing(oo)
    if (!oo.win.isDestroyed()) oo.win.destroy()
  }
  // The tabs of all windows in one snapshot. Session memory is keyed by profile, and a profile can be open in two windows (a moved-out
  // tab): if every window wrote only its own tabs, the last one to write would overwrite the other's tabs.
  // The order is simple: first the owner window's tabs, then the others'. The active one is the one named by the first window.
  rememberTabsOfAll(): void {
    const summary: Record<number, { urls: string[]; active: number; sleep?: { title: string; x: number; y: number }[] }> = {}
    for (const oo of this.list) {
      for (const [id, vv] of Object.entries(oo.tabList.tabsSnapshot())) {
        const key = Number(id)
        const was = summary[key]
        if (!was) { summary[key] = { urls: [...vv.urls], active: vv.active }; continue }
        was.urls.push(...vv.urls)
      }
    }
    this.shared.sess.rememberTabs(summary)
  }

  // "Move a tab into its own window": a new window with THE SAME profile (cookies and account sign-in are shared: it is one partition) and one
  // tab at the same address. The profile then lives in two windows at once: the only case where we allow this,
  // and we allow it deliberately: the user asked to lay out two pages of one account side by side. So the proxy relay is
  // shared per profile, and the tabs go into session memory assembled across all windows.
  moveOutToWindow(from: SilasWindow, profileNumber: number, url: string, scroll: { x: number; y: number }): boolean {
    if (!this.shared.account.signedIn() || !this.shared.profiles.find(profileNumber)) return false
    // FIRST we check whether the tab was released over ANOTHER window of ours: then it is not "move out" but "move there".
    // We take the cursor position from the system (screen.getCursorScreenPoint) at the moment of release: the page knows only its own
    // coordinates and does not know about other windows at all, and there is no way to follow the cursor over another window from the renderer.
    const where = this.windowUnderCursor(from)
    if (where) {
      // WHERE EXACTLY the tab lands, the user must understand at once. It used to be: the tab went as a background tab of its
      // profile, while the window showed another profile, and from outside the tab simply DISAPPEARED, with nothing to bring it back.
      // Now there are three honest cases:
      // THE TAB MUST BE VISIBLE WHERE IT WAS DROPPED. So we transfer only into a window where THE SAME profile is open.
      // It was not always so: the tab went as a background tab of its profile into a window with another profile, and from outside
      // it looked like it vanished (the owner's complaint 2026-11-26). Switching the receiving window to its profile is not allowed either:
      // entering a profile brings up ALL its remembered tabs, and they would double with those already open in the first
      // window (caught by the test bench). So a window with another profile does not count as a receiver: the tab goes to its own window,
      // as in an ordinary move out, and this is visible in advance by the hint in the header.
      if (where.tabList.activeProfileId() === profileNumber) {
        where.tabList.createFromTransfer(url, profileNumber, scroll)
        where.win.show()
        where.win.focus()
        return true
      }
    }
    const bb = from.win.getNormalBounds()
    // The new window does NOT restore the profile's tabs (otherwise all the others, already open in the first window, would be added to the moved one):
    // it is told directly to open one, this one.
    this.create({
      startProfile: profileNumber,
      oneOf: { url, scroll },
      bounds: { x: bb.x + 48, y: bb.y + 48, width: Math.max(600, Math.round(bb.width * 0.75)), height: Math.max(400, Math.round(bb.height * 0.85)) },
      maximized: false,
    })
    return true
  }

  /**
   * Which OTHER window of ours is under the cursor now. Needed for moving a tab with the mouse into an already open window.
   * Minimized windows are not counted: the user could not drop a tab into a window that is not visible.
   * We take the topmost by window list order if there are several under the cursor (overlap): main cannot determine more precisely,
   * and an error here is not scary: the tab ends up in a neighboring window, and it can be dragged once more.
   */
  /**
   * Restoring the previous session is ONLY by an explicit button (plan.md, decided 2026-11-14). The browser itself does not bring up windows
   * at launch: automatic restore would mean it goes to the network with all profiles at once, and
   * a user waiting with a laptop in a foreign country did not choose that.
   * Returns how many windows were brought up. Profiles that no longer exist are skipped silently: they were deleted together with the data.
   */
  restoreSessionNow(): number {
    const records = this.pastWindows.filter((zz) => this.shared.profiles.find(zz.profileNumber))
    if (!records.length) return 0
    let raised = 0
    for (const zz of records) {
      // A profile already open in some window is not brought up a second time: two windows of one profile is the user's deliberate
      // choice (moving a tab out), not something that should happen by itself on restore
      if (this.profileOwner(zz.profileNumber)) continue
      const empty = this.list.find((oo) => oo.tabList.activeProfileId() === NO_PROFILE)
      if (empty) { empty.tabList.selectProfile(zz.profileNumber); raised++; continue }
      this.create({ startProfile: zz.profileNumber, bounds: { x: zz.x, y: zz.y, width: Math.max(600, zz.width), height: Math.max(400, zz.height) }, maximized: zz.maximized })
      raised++
    }
    return raised
  }

  /** What is in the last time's memory: the number of windows and profile names, for the button on the start page. */
  pastSession(): { windowCount: number; profiles: string[] } {
    const records = this.pastWindows.filter((zz) => this.shared.profiles.find(zz.profileNumber))
    const busyOnes = new Set(this.list.flatMap((oo) => [oo.tabList.activeProfileId(), ...oo.tabList.windowProfiles()]))
    const waitingList = records.filter((zz) => !busyOnes.has(zz.profileNumber))
    return { windowCount: waitingList.length, profiles: waitingList.map((zz) => this.shared.profiles.find(zz.profileNumber)?.name ?? '').filter(Boolean) }
  }

  /** The same as a yes/no question: tabs ask before moving out, to tell a transfer from creating a window. */
  hasWindowUnder(except: SilasWindow, profile: number): boolean { return this.windowNameUnder(except, profile) !== null }
  /**
   * The name of the profile of the window under the cursor goes to the header, so that on dragging it honestly says WHERE the tab will go.
   * Empty if there is nobody to accept the tab: no window under the cursor or another profile is open there (see moveToWindow).
   */
  windowNameUnder(except: SilasWindow, profile: number): string | null {
    const oo = this.windowUnderCursor(except)
    if (!oo || oo.tabList.activeProfileId() !== profile) return null
    return this.shared.profiles.find(profile)?.name ?? ''
  }

  private windowUnderCursor(except: SilasWindow): SilasWindow | null {
    let point: { x: number; y: number }
    try { point = screen.getCursorScreenPoint() } catch { return null }
    const fit = this.list.filter((oo) => {
      if (oo === except || oo.closing || oo.win.isDestroyed() || oo.win.isMinimized() || !oo.win.isVisible()) return false
      const bb = oo.win.getBounds()
      return point.x >= bb.x && point.x < bb.x + bb.width && point.y >= bb.y && point.y < bb.y + bb.height
    })
    // There may be several windows under a point (they overlap): we take the one the user worked with last:
    // most likely that one is visible on top. It is an approximation, but a predictable one.
    return fit.sort((a, b) => b.focusNumber - a.focusNumber)[0] ?? null
  }

  // The list of open windows and their profiles goes into the state. For now we only write; restore is a separate explicit button later.
  // When the LAST window closes, we do not overwrite the list with an empty one: what was open at exit stays in it.
  writeList(): void {
    this.shared.sess.rememberWindows(this.list.map((oo) => {
      const bb = oo.win.getNormalBounds()
      return { profileNumber: oo.tabList.activeProfileId(), x: bb.x, y: bb.y, width: bb.width, height: bb.height, maximized: oo.win.isMaximized() }
    }))
  }
  onClosing(oo: SilasWindow): void {
    if (this.main() === oo) { this.shared.sess.rememberWindow(oo.win); this.shared.sess.writeNow() }
    const i = this.list.indexOf(oo); if (i >= 0) this.list.splice(i, 1)
    if (this.list.length > 0) this.writeList()
    if (this.first === oo) this.first = this.list[0] ?? null
    if (this.lastFocused === oo) this.lastFocused = this.list[0] ?? null
    disposeWindowResources(oo.win) // removes exact IPC listeners and closes every owned overlay before destroying the window
    oo.downloadsPanel.destroy()
    oo.tabList.destroy()
    oo.extensionPopup.destroy()
    for (const v of [oo.ui]) { try { v.webContents.close() } catch { /* already */ } }
  }

  // ---- summary for sleep, the manager and the bridges: the same as in Tabs, but across all windows ----
  live(): number[] { return [...new Set(this.list.flatMap((oo) => oo.tabList.live()))] }
  // Sleep of individual tabs: goes across all windows at once. Each window's active tab is never put to sleep: that is Tabs' concern.
  async sleepOldTabs(minutes: number): Promise<number> {
    let n = 0
    for (const oo of this.list) n += await oo.tabList.sleepOld(minutes)
    return n
  }
  activeProfiles(): number[] { return this.list.map((oo) => oo.tabList.activeProfileId()) }
  activeProfileId(): number { return this.focused().tabList.activeProfileId() }
  used(id: number): number { return Math.max(0, ...this.list.map((oo) => oo.tabList.used(id))) }
  tabCount(id: number): number { return this.list.reduce((n, oo) => n + oo.tabList.tabCount(id), 0) }
  detachTabs(id: number): Promise<SleepingTabs | null> { const vv = this.profileOwner(id); return vv ? vv.tabList.detachTabs(id) : Promise.resolve(null) }
  selectProfile(id: number): void { this.focused().tabList.selectProfile(id) }
  createProfile(name: string, mode?: Parameters<Tabs['createProfile']>[1]): number { return this.focused().tabList.createProfile(name, mode) }
  /** The proxy check passed: the tabs of this profile in ALL windows stop hanging on an error (see Tabs.proxyCheckedWorking) */
  async proxyChecked(profile: number): Promise<void> { await Promise.all(this.list.map((oo) => oo.tabList.proxyChecked(profile))) }
  async proxySettingsChanged(profile: number): Promise<void> {
    const owner = this.profileWindows(profile)[0]
    if (owner) await owner.tabList.proxySettingsChanged(profile, this.live().includes(profile))
    else await this.focused().tabList.proxySettingsChanged(profile, false)
  }
  openProfilePanel(id?: number, fresh = false, section = 'account'): void { this.focused().tabList.openProfilePanel(id, fresh, section) }
  openManager(): void { this.focused().tabList.openManager() }
  openSettings(section = 'account', element?: string): void { this.focused().tabList.openSettings(section, element) }
  // Validate a draft first, quiesce every old view and close its route, then
  // atomically persist endpoint-bound credentials before publishing metadata.
  async saveProfile(vv: ProfileInput): Promise<string | null> {
    const profiles=this.shared.profiles,secrets=this.shared.secrets
    let prepared:ReturnType<Profiles['prepareForm']>
    try{prepared=profiles.prepareForm(vv)}catch{return tr('m.profiles.saveTransactionFailed')}
    if(typeof prepared==='string')return prepared
    const id=prepared.draft.id,previous=prepared.previous
    const target=(previous?this.profileOwner(id):undefined)??this.focused()
    if(!profiles.beginEdit(id))return tr('m.profiles.saveBusy')
    const affected=previous?this.profileWindows(id):[]
    const prior=secrets.captureProxyCredential(id)
    const before=proxySecretBinding(previous?.proxy),after=proxySecretBinding(prepared.draft.proxy)
    let change:string|null|undefined
    if(after&&typeof vv.proxyPassword==='string')change=vv.proxyPassword||null
    else if(previous&&before!==after)change=null
    // A brand new non-auth proxy has no former credential; it need not depend
    // on a keyring. Existing endpoint changes do require a durable tombstone.
    if(!previous&&change===null)change=undefined
    let committed=false,quiesced=false,published=false,rollbackSafe=true
    let expected=prior
    try {
      if(change!==undefined)secrets.assertWritable()
      if(previous){
        quiesced=true
        for(const oo of affected)oo.tabList.quiesceProfile(id)
        // The focused/owner window also closes a dormant session's route.
        await target.tabList.gateProfileEdit(id)
      }
      if(change!==undefined){
        await secrets.commitChanges(id,{proxyPassword:change},prepared.draft.proxy)
        committed=true;expected=secrets.captureProxyCredential(id)
      }
      profiles.commitForm(prepared);published=true
    }catch{
      if(committed&&!published){
        try{await secrets.restoreProxyCredential(id,prior,expected)}
        catch{rollbackSafe=false;if(!previous)markExplicitDeletion(id,prepared.draft.seed)}
      }
      if(rollbackSafe){
        profiles.endEdit(id)
        if(quiesced)for(const oo of affected)try{oo.tabList.restartProfile(id)}catch{}
      }
      // A failed rollback is deliberately left locked and gated until restart;
      // bound credential lookup also prevents a mismatched endpoint authenticating.
      return tr(rollbackSafe?'m.profiles.saveTransactionFailed':'m.profiles.saveRollbackBlocked')
    }
    profiles.endEdit(id)
    try{
      if(previous)for(const oo of affected)oo.tabList.restartProfile(id)
      else target.tabList.selectProfile(id)
    }catch{return tr('m.profiles.savedReopenRequired')}
    return null
  }
  // All windows where this profile is active or lives in the background
  profileWindows(id: number): SilasWindow[] { return this.list.filter((oo) => oo.tabList.activeProfileId() === id || oo.tabList.windowProfiles().includes(id)) }
  // We delete in the owner window; if the profile was active there, the window switches to a free profile (not busy in another window)
  async deleteProfile(id: number): Promise<boolean> {
    // In all windows, not just the owner: a deleted profile must not stay alive with tabs in a second window
    const all = this.profileWindows(id)
    const vv = all[0] ?? this.focused()
    return vv.tabList.deleteProfile(id, () => {
      for (const oo of all.slice(1)) oo.tabList.removeProfileTabs(id)
    })
  }
  proxyCredentials(wc: WebContents | null, info: { isProxy: boolean; host: string; port: number }): { user: string; pass: string } | null {
    for (const oo of this.list) { const uu = oo.tabList.proxyCredentials(wc, info); if (uu) return uu }
    return null
  }
  startActive(): WebContents | null { return this.focused().tabList.startActive() }
  navigate(url: string): void { this.focused().tabList.navigate(url) }
  blockingForSite(turnOff: boolean): Promise<void> { return this.focused().tabList.blockingForSite(turnOff) }
  paint(tt: Parameters<SilasWindow['paint']>[0]): void { for (const oo of this.list) oo.paint(tt) }
}
