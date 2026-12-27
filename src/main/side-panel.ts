import { INTERNAL_PAGE_ARG, isTrustedStartURL } from './internal-page'
﻿// Side panel to the right of the page: the "Chat" tab (Pro) and the "Extensions" tab.
//
// WHY ONE PANEL FOR TWO JOBS. There is one strip on the right: two panels, each with its own width and its own cross, would fight
// for the same place, and the user would get "opened chat, the wallet vanished". So there is one panel, with tabs on top, like
// in Chrome's side panel. The AI panel (ai-panel.ts) stayed a separate entity: in its strip lives a FOREIGN SITE in
// the profile partition, with its own header of services and its own "give the page to the chat" logic, and mixing that with our
// tabs would mean rewriting both.
//
// WHY THE EXTENSIONS TAB. In Chrome an extension shows its interface in a popup window at the button. That
// now exists (extension-popup.ts), but a popup lives exactly until a click outside, while a wallet's page can have a half-typed
// vault password and a list of pending confirmations that must be kept open next to the site.
// So the extension page is also available in the panel: the popup is for "press and close", the panel for "let it hang".
//
// THE CHAT TAB EXISTS ONLY WITH LIVE Pro. Not "present, but locked": a lock in place of a working button is exactly the
// lie to the buyer we already got hit for (a lock on the "Country template" with Pro purchased). No Pro means no
// tab strip at all, and the panel looks like the former extension panel.
//
// Layout: two neighboring views, our header (startpage/ext.html) and the content. The content for chat is our own
// page (startpage/chat.html, an ordinary partition: the correspondence belongs to the account, not to a profile), for an extension it is
// chrome-extension://... in the profile partition.
import { WebContentsView, session, type BaseWindow, type IpcMainEvent } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CH, type PanelTab, type ExtensionPanelState } from '../shared/ipc'
import { barrierWord } from './extension-trouble'
import type { Tabs } from './tabs'
import type { Settings } from './settings'
import type { Extensions, ExtensionPage } from './extensions'
import { onWindowIpc, onWindowDispose } from './window-lifetime'

const WIDTHS = [360, 460, 580] as const
const HEADER_PANEL_HEIGHT = 38

export class SidePanel {
  private header: WebContentsView | null = null
  private page: WebContentsView | null = null // content of the "Extensions" tab
  private chatView: WebContentsView | null = null // content of the "Chat" tab: our page
  private walletView: WebContentsView | null = null // content of the "Wallet" tab: our page
  private pageProfile = -1
  private panelProfile=-1
  private generation=0
  private preparingProfile=-1
  private uid = '' // which extension is shown
  private bookmark: PanelTab = 'ext'
  private opened = false
  private widthPx: number
  private preparing = false
  private unloadTimer: NodeJS.Timeout | null = null // a closed panel releases the extension page not at once but after a delay
  onContext: ((wc: Electron.WebContents, p: Electron.ContextMenuParams) => void) | null = null
  /** Extensions of the current profile pinned in the header: the panel shows the pin pressed. Supplied by the window. */
  pinned2: () => string[] = () => []
  /** Whether Pro is live: whether the chat tab exists at all depends on it. Supplied by the window (the license is one per app). */
  hasPro: () => boolean = () => false
  /** Unread in the chat: the dot on the tab. Supplied by the window. */
  unread: () => number = () => 0
  /** Tell the user with a plate in the window header (why the extension will not work here). Supplied by the window. */
  say: (text: string) => void = () => {}

  constructor(private win: BaseWindow, private tabList: Tabs, private settings: Settings, private extensions: Extensions) {
    const pp = settings.get().extensionsPanel
    this.widthPx = WIDTHS.includes((pp?.widthPx ?? 0) as (typeof WIDTHS)[number]) ? (pp!.widthPx as number) : WIDTHS[0]

    const ownOne = (e: IpcMainEvent) => this.opened&&this.panelProfile===this.tabList.profileForPanel()&&!!this.header&&e.sender===this.header.webContents
    onWindowIpc(win, CH.extPanelClose, (e) => { if (ownOne(e)) this.close() })
    onWindowIpc(win, CH.extPanelSelect, (e, uid: unknown) => { if (ownOne(e) && typeof uid === 'string') void this.open(uid) })
    onWindowIpc(win, CH.extPanelRefresh, (e) => { if (ownOne(e)) this.content()?.webContents.reload() })
    onWindowIpc(win, CH.extPanelWider, (e) => { if (ownOne(e)) this.nextWidth() })
    onWindowIpc(win, CH.extPanelTab, (e, zz: unknown) => { if (ownOne(e) && (zz === 'chat' || zz === 'ext')) void this.openBookmark(zz) })
    tabList.toTop.push(() => { if (this.opened) this.toTop() })
    onWindowDispose(win, () => { this.destroy() })
  }

  isThere(): boolean { return this.opened }
  async toggle(): Promise<void> { if (this.opened) this.close(); else await this.open() }

  /** The chat button in the header: open the panel right on chat, and if chat is already shown, close it (one button for both gestures). */
  async toggleChat2(): Promise<void> {
    if (!this.hasPro() || !this.settings.enabled('chat')) return
    if (this.opened && this.bookmark === 'chat') { this.close(); return }
    await this.openBookmark('chat')
  }

  /** Whether the wallet is on for the current profile: whether its tab exists depends on it. Supplied by the window. */
  walletPresent: () => boolean = () => false

  /** The wallet button and a site's request "give an account": the panel opens right on the wallet. */
  async toggleWallet2(open?: boolean): Promise<void> {
    if (!this.walletPresent()) return
    if (!open && this.opened && this.bookmark === 'wallet') { this.close(); return }
    await this.openBookmark('wallet')
  }

  private content(): WebContentsView | null {
    return this.bookmark === 'chat' ? this.chatView : this.bookmark === 'wallet' ? this.walletView : this.page
  }

  /** Extensions actually loaded into the CURRENT profile's partition, together with their pages. */
  private availableOnes(): ExtensionPage[] {
    const profile = this.tabList.profileForPanel()
    if (profile <= 0) return []
    return this.extensions.pages(session.fromPartition(`persist:profile-${profile}`))
  }

  async openBookmark(zz: PanelTab): Promise<void> {
    if (zz === 'chat' && (!this.hasPro() || !this.settings.enabled('chat'))) return
    if (zz === 'wallet' && !this.walletPresent()) return
    if (zz !== this.bookmark) {
      // The content of the previous tab is removed from the window but not unloaded: the user may come back to it in a second,
      // and bringing it up anew means losing what was typed into the field (both in chat and in the wallet).
      const pastThing = this.content()
      if (pastThing) { try { this.win.contentView.removeChildView(pastThing) } catch { /* was not in the window */ } }
      this.bookmark = zz
    }
    await this.open()
  }

  async open(uid?: string): Promise<void> {
    if (this.preparing) return
    const profile=this.tabList.profileForPanel(),generation=this.generation
    if(profile<=0)return
    this.preparingProfile=profile
    this.cancelUnload() // the panel is needed again: reset the unload timer
    if (uid !== undefined) this.bookmark = 'ext' // they came for a specific extension, so for the extensions tab
    if (this.bookmark === 'chat' && (!this.hasPro() || !this.settings.enabled('chat'))) this.bookmark = 'ext'
    if (this.bookmark === 'wallet' && !this.walletPresent()) this.bookmark = 'ext'
    this.preparing = true
    try {
      this.header ??= this.createHeader()
      if (this.bookmark === 'chat') {
        this.chatView ??= this.createChat()
      } else if (this.bookmark === 'wallet') {
        this.walletView ??= this.ourPage('wallet.html')
      } else if (!(await this.raiseExtension(uid,profile,generation))) return
      if(generation!==this.generation||profile!==this.tabList.profileForPanel())return
      this.panelProfile=profile
      this.opened = true
      this.toTop()
      this.layout()
      this.tabList.setRightInset(this.widthPx)
      this.sendState()
      this.content()?.webContents.focus()
    } finally { this.preparing = false;this.preparingProfile=-1 }
  }

  /** Bring up the page of the chosen extension. false means nothing to bring up and no reason to open the panel. */
  private async raiseExtension(uid: string|undefined,profile:number,generation:number): Promise<boolean> {
    const list = this.availableOnes()
    if (!list.length) return false // there are no extensions in the profile: nothing to show
    const want = list.find((rr) => rr.uid === uid) ?? list.find((rr) => rr.uid === this.uid) ?? list[0]
    // An extension this engine will not bring up (a module service worker) we do not open at all: its page
    // would load and show an empty rectangle, and the user would think we broke. We say it directly.
    if (want.barrier.startsWith('ext.trouble.swModule')) { this.say(barrierWord(want.barrier, want.nameText)); return false }
    // The extension or profile changed: bring the page up anew: the partition and address of a ready view cannot be changed
    if (this.page && (want.uid !== this.uid || this.pageProfile !== this.tabList.profileForPanel())) this.detachPage()
    this.uid = want.uid
    if (this.page) return true
    if (!want.address) return true // the extension has no page of its own: the header will say it in words, we open the panel anyway
    const v = await this.tabList.viewForPanel(want.address)
    if (!v) return false
    if(generation!==this.generation||profile!==this.tabList.profileForPanel()){v.webContents.close();return false}
    this.page = v
    this.pageProfile = profile
    return true
  }

  invalidateProfile(id?:number):void {
    if(id!==undefined&&this.pageProfile!==id&&this.panelProfile!==id&&this.preparingProfile!==id)return
    this.generation++
    this.close();this.cancelUnload();this.detachPage()
    if(this.walletView){try{this.win.contentView.removeChildView(this.walletView);this.walletView.webContents.close()}catch{};this.walletView=null}
    if(this.header){try{this.win.contentView.removeChildView(this.header);this.header.webContents.close()}catch{};this.header=null}
    this.panelProfile=-1
  }
  close(): void {
    if (!this.opened) return
    this.opened = false
    for (const v of [this.header, this.page, this.chatView, this.walletView]) if (v) { try { this.win.contentView.removeChildView(v) } catch { /* was not in the window */ } }
    // We do NOT unload the extension page at once: a wallet may have a half-typed vault password in it,
    // and closing the panel is "move out of sight", not "log out". But we cannot keep it forever either: it is a background page
    // that eats memory like a tab. We release it on the same schedule as tabs (0 means the user disabled sleep).
    this.startUpload()
    this.tabList.setRightInset(0)
    this.tabList.focus()
  }

  private startUpload(): void {
    this.cancelUnload()
    const minVal = this.settings.get().sleep?.tabMinutes ?? 0
    if (minVal <= 0) return
    this.unloadTimer = setTimeout(() => { this.unloadTimer = null; if (!this.opened) { this.detachPage(); this.detachChat() } }, minVal * 60_000)
  }
  private cancelUnload(): void { if (this.unloadTimer) { clearTimeout(this.unloadTimer); this.unloadTimer = null } }

  destroy(): void {
    this.cancelUnload()
    this.opened = false
    for (const v of [this.header, this.page, this.chatView, this.walletView]) { try { v?.webContents.close() } catch { /* already */ } }
    this.header = null; this.page = null; this.chatView = null; this.walletView = null; this.pageProfile = -1
  }

  private detachPage(): void {
    if (!this.page) return
    try { this.win.contentView.removeChildView(this.page) } catch { /* was not in the window */ }
    try { this.page.webContents.close() } catch { /* already */ }
    this.page = null
    this.pageProfile = -1
  }

  private detachChat(): void {
    if (!this.chatView) return
    try { this.win.contentView.removeChildView(this.chatView) } catch { /* was not in the window */ }
    try { this.chatView.webContents.close() } catch { /* already */ }
    this.chatView = null
  }

  private nextWidth(): void {
    const i = WIDTHS.indexOf(this.widthPx as (typeof WIDTHS)[number])
    this.widthPx = WIDTHS[(i + 1) % WIDTHS.length]
    this.settings.set({ extensionsPanel: { widthPx: this.widthPx } })
    if (!this.opened) return
    this.layout()
    this.tabList.setRightInset(this.widthPx)
    this.sendState()
  }

  private createHeader(): WebContentsView {
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/page.js'), additionalArguments: [INTERNAL_PAGE_ARG], sandbox: true, contextIsolation: true } })
    v.setBackgroundColor('#00000000')
    v.webContents.on('will-navigate', (e, url) => { if (!isTrustedStartURL(url)) e.preventDefault() })
    v.webContents.on('did-finish-load', () => this.sendState())
    v.webContents.on('context-menu', (_e, p) => this.onContext?.(v.webContents, p))
    v.webContents.loadURL(pathToFileURL(join(__dirname, '../startpage/ext.html')).href).catch(() => {})
    return v
  }

  /**
   * The chat page. The partition is an ordinary one (not the profile's) and this is deliberate: the Nostr correspondence and key belong to the browser
   * account, not to a separate profile, otherwise switching profiles would change the user's contacts.
   * Links from messages open as a tab of the active profile: the chat itself goes nowhere.
   */
  private createChat(): WebContentsView { return this.ourPage('chat.html') }

  /** Our page as the panel content (chat, wallet): an ordinary partition, it does not go out, links open as a profile tab. */
  private ourPage(file: string): WebContentsView {
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/page.js'), additionalArguments: [INTERNAL_PAGE_ARG], sandbox: true, contextIsolation: true } })
    v.setBackgroundColor('#00000000')
    v.webContents.on('will-navigate', (e, url) => { if (!isTrustedStartURL(url)) e.preventDefault() })
    v.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:\/\//i.test(url)) this.tabList.create(url); return { action: 'deny' } })
    v.webContents.on('context-menu', (_e, p) => this.onContext?.(v.webContents, p))
    v.webContents.loadURL(pathToFileURL(join(__dirname, '../startpage/' + file)).href).catch(() => {})
    return v
  }

  private toTop(): void {
    const ss = this.content()
    for (const v of [this.header, ss]) if (v) this.win.contentView.addChildView(v)
  }

  layout(): void {
    if (!this.opened || !this.header) return
    const { width, height } = this.win.getContentBounds()
    const top = this.tabList.headerHeightNow()
    const w = Math.min(this.widthPx, Math.max(260, width - 240))
    const x = width - w
    this.header.setBounds({ x, y: top, width: w, height: HEADER_PANEL_HEIGHT })
    this.content()?.setBounds({ x, y: top + HEADER_PANEL_HEIGHT, width: w, height: Math.max(0, height - top - HEADER_PANEL_HEIGHT) })
  }

  /** A new message: the dot on the tab must appear even when the panel is open on extensions. */
  refreshChat(): void { if (this.opened) this.sendState() }

  featuresChanged(): void {
    if (!this.settings.enabled('chat')) {
      if (this.bookmark === 'chat') { this.close(); this.bookmark = 'ext' }
      this.detachChat()
    }
    this.refreshChat()
  }

  private sendState(): void {
    const ss: ExtensionPanelState = {
      uid: this.uid,
      widthPx: this.widthPx,
      bookmark: this.bookmark,
      chat: this.hasPro() && this.settings.enabled('chat'),
      wallet: this.walletPresent(),
      unread: this.unread(),
      extensions: this.availableOnes().map((rr) => ({ uid: rr.uid, nameText: rr.nameText, hasPage: !!rr.address, pinned: this.pinned2().includes(rr.uid) })),
    }
    if (this.header && !this.header.webContents.isDestroyed()) this.header.webContents.send(CH.extPanelState, ss)
  }
}
