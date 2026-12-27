// The page context menu is OUR OWN. A native Menu looks like a foreign program and gives away that we are Electron. Built like the profile menu
// (menu.ts) and the settings window: a separate transparent WebContentsView over the tab, setBackgroundColor('#00000000'), addChildView last and
// removeChildView on close (we do not hide it with css: a hidden view would keep intercepting clicks on the page).
// Closes on: click outside, Esc, wheel, tab/profile change, window focus loss, resize. The set of items comes from the params of the context-menu
// event: we show what relates to the click spot, not everything. The action is run by main on the WebContents where the click happened.
import { WebContentsView, clipboard, dialog, type BaseWindow, type WebContents, type ContextMenuParams } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { tr } from '../shared/i18n'
import { destroyWindowView, layerLeave, cancelLeave, Watchdog, removeLayer } from './layer'
import { CH, type ContextItem, type ContextState } from '../shared/ipc'
import { SEARCH_ENGINES } from '../shared/search'
import { offeredContextAction } from '../shared/ui-navigation'
import type { Tabs } from './tabs'
import type { Profiles } from './profiles'
import type { Settings } from './settings'
import { onWindowIpc, onWindowDispose } from './window-lifetime'

const mp0 = (id: string, text: string, enabled = true): ContextItem => ({ id, text, enabled })
const HAS_SCHEME = /^https?:\/\//i // links from a page can be opened only if http(s): javascript:, file:, data: are not allowed

export interface ContextExternal {
  profilesOfOtherWindows(): number[]
  openInProfile(id: number, url: string): void
  findOnPage(text: string): void
  /** Translate the page of this window (the same as the header button). */
  translate(): void
  /** The header of THIS window: only from it do we accept a request to open the tab menu (channels are shared by all windows). */
  header(): WebContents | null
  /** Add to / remove from bookmarks for the tab with this id. Returns whether it is bookmarked now. */
  bookmark(uid: number): boolean
  inBookmarks(uid: number): boolean
}

export class ContextMenu {
  private view: WebContentsView | null = null
  private ready = false
  private isOpen = false
  private watchdog: Watchdog | null = null
  private state: ContextState | null = null
  private target: { wc: WebContents; p: ContextMenuParams } | null = null
  private targetTab: number | null = null // the menu is open on a right click of a tab: its id

  constructor(private win: BaseWindow, private tabList: Tabs, private profiles: Profiles, private settings: Settings, private external: ContextExternal) {
    onWindowIpc(win, CH.ctxAction, (e, a: { id?: unknown; profile?: unknown }) => { if (this.ownItem(e.sender) && a && typeof a.id === 'string') this.action(a.id, typeof a.profile === 'number' ? a.profile : undefined) })
    onWindowIpc(win, CH.ctxClose, (e) => { if (this.ownItem(e.sender)) this.close() })
    // Right click on a tab in the strip: called by the header of THIS window (only it knows its own webContents)
    onWindowIpc(win, CH.tabsMenuInfo, (e, uid: unknown, x: unknown, y: unknown) => {
      if (e.sender !== this.external.header() || !Number.isInteger(uid)) return
      this.showForTab(uid as number, Math.max(0, Math.round(Number(x) || 0)), Math.max(0, Math.round(Number(y) || 0)))
    })
    tabList.onContext = (wc, p) => this.show(wc, p)
    // Choosing a tab closes the menu: the onPick slot is single (the profile menu is already there), so we extend it with a chain
    const was = tabList.onSelect
    tabList.onSelect = () => { was?.(); this.close(false) }
    win.on('blur', () => this.close())
    win.on('resize', () => this.close())
    onWindowDispose(win, () => { this.watchdog?.detach(); const v = this.view; this.view = null; this.isOpen = false; this.target = null; this.targetTab = null; this.state = null; destroyWindowView(win, v) })
  }

  private ownItem(wc: WebContents): boolean { return !!this.view && wc === this.view.webContents }

  private createView(): WebContentsView {
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/ctx.js'), sandbox: true, contextIsolation: true } })
    v.setBackgroundColor('#00000000') // otherwise the view would fill the page under it with black
    v.webContents.on('did-finish-load', () => { this.ready = true; if (this.isOpen) this.send() })
    v.webContents.on('before-input-event', (e, i) => { if (i.type === 'keyDown' && i.key === 'Escape') { e.preventDefault(); this.close() } })
    this.watchdog = new Watchdog(v.webContents, 'ctx', (destroy) => this.layerFailure(destroy))
    v.webContents.loadURL(pathToFileURL(join(__dirname, '../renderer/ctx.html')).href).catch(() => {}) // a load failure will be reported to the watchdog by did-fail-load
    return v
  }

  // The menu page did not draw (main/layer.ts): we remove the whole-window layer at once, otherwise it invisibly eats mouse and keyboard
  private layerFailure(destroy: boolean): void {
    if (!this.view) return
    const previous = this.isOpen, cc = this.target
    this.isOpen = false; this.target = null; this.targetTab = null; this.state = null
    removeLayer(this.win, this.view, destroy)
    if (destroy) { this.view = null; this.ready = false; this.watchdog = null }
    if (!previous) return
    if (cc && !cc.wc.isDestroyed()) cc.wc.focus(); else this.tabList.focus()
    this.tabList.onLayerFailure?.('ctx')
  }

  // Shown for OUR pages too (header, start page, settings, profile panel, manager, profile menu): there are no foreign controls,
  // so a right click in our field must give our menu, not nothing and not the system one. In our pages only edit items.
  show(wc: WebContents, p: ContextMenuParams): void {
    const isOurs = wc.getURL().startsWith('file:')
    if (isOurs && !p.isEditable) return // our pages have no context menu outside input fields
    this.targetTab = null
    this.target = { wc, p }
    const { x, y } = this.inWindow(wc, p)
    this.state = { x, y, items: isOurs ? this.editItems(p) : this.items(wc, p), profiles: isOurs ? [] : this.otherProfiles() }
    this.view ??= this.createView()
    cancelLeave(this.view)
    if (!this.isOpen) { this.isOpen = true; this.win.contentView.addChildView(this.view) } // last = on top of the tab
    this.layout()
    this.watchdog?.wait()
    if (this.ready) this.send()
    this.view.webContents.focus()
  }

  // Focus goes back to THE WebContents we opened from (a settings field, the address bar), not to the tab: otherwise typing would be lost
  close(returnFocus = true): void {
    if (!this.isOpen || !this.view) return
    this.isOpen = false
    this.watchdog?.detach()
    layerLeave(this.win, this.view)
    const cc = this.target
    this.target = null
    this.targetTab = null
    this.state = null
    if (returnFocus && cc && !cc.wc.isDestroyed()) cc.wc.focus(); else this.tabList.focus()
  }

  // A layer over the whole window area: the backdrop catches a click outside, and the menu may go over the header
  private layout(): void {
    if (!this.isOpen || !this.view) return
    const { width, height } = this.win.getContentBounds()
    this.view.setBounds({ x: 0, y: 0, width, height })
  }
  // The params coordinates are inside the view where the click happened. The tab sits under the header, so we shift its y by the header height;
  // the header and overlays occupy the window from zero
  private inWindow(wc: WebContents, p: ContextMenuParams): { x: number; y: number } { return { x: p.x, y: p.y + (this.tabList.owns(wc) ? this.tabList.headerHeightNow() : 0) } }
  private send(): void { if (this.state) this.view?.webContents.send(CH.ctxState, this.state) }

  private otherProfiles() {
    const busyOnes = new Set(this.external.profilesOfOtherWindows())
    const currentOne = this.tabList.activeProfileId()
    return this.profiles.all().filter((p) => p.id !== currentOne).map((p) => ({ id: p.id, name: p.name, mark: p.mark, inOtherWindow: busyOnes.has(p.id) }))
  }

  /**
   * Menu of the TAB itself (right click on a tab in the strip). A separate entry, not part of show(): a right click on our
   * header gives only edit items, and here we need not a click on the page but the specific tab under the cursor.
   * Coordinates come from the header: it occupies the window from zero, no recalculation needed.
   */
  showForTab(uid: number, x: number, y: number): void {
    const url = this.tabList.addressById(uid)
    if (!url) return // the tab was already closed
    this.target = null
    this.targetTab = uid
    const total = this.tabList.inProfileOfTabs(uid)
    const right = this.tabList.rightOf(uid)
    const asleep = this.tabList.isAsleep(uid)
    const mp = (id: string, text: string, enabled = true, submenu = false): ContextItem => ({ id, text, enabled, ...(submenu ? { submenu: true } : {}) })
    const items: ContextItem[] = [
      mp('tab-reload', tr('ctx.reload')),
      mp('tab-dup', tr('ctx.tabDup')),
      // We have no star in the header (its layout is configured by the user), so the bookmark lives here and on Ctrl+D
      mp('tab-bookmark', tr(this.external.inBookmarks(uid) ? 'ctx.tabUnbookmark' : 'ctx.tabBookmark'), HAS_SCHEME.test(url)),
      // Put to sleep manually: the point is to give memory back now, without waiting for the timer. We do not put an already sleeping one to sleep.
      mp('tab-sleep', tr('ctx.tabSleep'), !asleep),
      { id: 'sep', text: '', enabled: false, separator: true },
      mp('tab-out', tr('ctx.tabOut'), total > 1), // there is nowhere to move the last one: the window would stay empty
      mp('tab-other-profile', tr('ctx.otherProfile'), this.otherProfiles().length > 0 && HAS_SCHEME.test(url), true),
      { id: 'sep', text: '', enabled: false, separator: true },
      mp('tab-close', tr('ctx.tabClose')),
      mp('tab-close-right', tr('ctx.tabCloseRight', { n: String(right) }), right > 0),
      mp('tab-close-others', tr('ctx.tabCloseOthers'), total > 1),
    ]
    this.state = { x, y, items, profiles: this.otherProfiles() }
    this.view ??= this.createView()
    cancelLeave(this.view)
    if (!this.isOpen) { this.isOpen = true; this.win.contentView.addChildView(this.view) }
    this.layout()
    this.watchdog?.wait()
    if (this.ready) this.send()
    this.view.webContents.focus()
  }

  // Tab menu actions. The tab may have been closed while the menu hung: all tab methods check themselves that it exists.
  private tabAction(id: string, uid: number, profile?: number): void {
    switch (id) {
      case 'tab-reload': this.tabList.select(uid); this.tabList.refresh(); return
      case 'tab-dup': this.tabList.duplicate(uid); return
      case 'tab-bookmark': this.external.bookmark(uid); return
      case 'tab-sleep': void this.tabList.sleepTab(uid); return
      case 'tab-out': this.tabList.moveTabOut(uid); return
      case 'tab-close': this.tabList.close(uid); return
      case 'tab-close-right': this.tabList.closeToRight(uid); return
      case 'tab-close-others': this.tabList.closeOthers(uid); return
      // "Open in another profile": a new tab IN THAT profile, this one is untouched: the user asked to open, not to move
      case 'open-in-profile': { const url = this.tabList.addressById(uid); if (profile !== undefined && HAS_SCHEME.test(url)) this.external.openInProfile(profile, url); return }
      default: return
    }
  }

  private editItems(p: ContextMenuParams): ContextItem[] {
    const ff = p.editFlags
    return [mp0('edit-cut', tr('ctx.cut'), ff.canCut), mp0('edit-copy', tr('ctx.copy'), ff.canCopy), mp0('edit-paste', tr('ctx.paste'), ff.canPaste), mp0('edit-paste-text', tr('ctx.pasteText'), ff.canPaste), mp0('edit-select-all', tr('ctx.selectAll'), ff.canSelectAll)]
  }
  // Items by click location. Groups are separated by a line; "always" ones are at the bottom.
  private items(wc: WebContents, p: ContextMenuParams): ContextItem[] {
    const pp: ContextItem[] = []
    const group = (gg: ContextItem[]) => { if (!gg.length) return; if (pp.length) pp.push({ id: 'sep', text: '', enabled: false, separator: true }); pp.push(...gg) }
    const ff = p.editFlags
    const selected = p.selectionText.trim()
    if (p.linkURL && HAS_SCHEME.test(p.linkURL)) {
      group([mp('link-new-tab', tr('ctx.newTab')), mp('link-other-profile', tr('ctx.otherProfile'), this.otherProfiles().length > 0, true), mp('link-copy', tr('ctx.copyLink'))])
    }
    if (p.mediaType === 'image' && p.srcURL) group([mp('img-copy', tr('ctx.copyImage')), mp('img-copy-url', tr('ctx.copyImageUrl')), mp('img-save', tr('ctx.saveImage'))])
    if (p.isEditable) {
      group([mp('edit-cut', tr('ctx.cut'), ff.canCut), mp('edit-copy', tr('ctx.copy'), ff.canCopy), mp('edit-paste', tr('ctx.paste'), ff.canPaste), mp('edit-paste-text', tr('ctx.pasteText'), ff.canPaste), mp('edit-select-all', tr('ctx.selectAll'), ff.canSelectAll)])
    } else if (selected) group([mp('sel-copy', tr('ctx.copy'), ff.canCopy)])
    if (selected) group([mp('sel-find', tr('ctx.find')), mp('sel-search', tr('ctx.search', { q: selected.length > 26 ? selected.slice(0, 26) + '…' : selected }))])
    const h = wc.navigationHistory
    group([mp('back', tr('ctx.back'), h.canGoBack()), mp('forward', tr('ctx.forward'), h.canGoForward()), mp('reload', tr('ctx.reload')), mp('translate', tr('ctx.translate'), HAS_SCHEME.test(p.pageURL)), mp('print', tr('ctx.print')), mp('save-as', tr('ctx.saveAs')), mp('inspect', tr('ctx.inspect')), mp('view-source', tr('ctx.viewSource'), HAS_SCHEME.test(p.pageURL))])
    return pp

    function mp(id: string, text: string, enabled = true, submenu = false): ContextItem { return { id, text, enabled, ...(submenu ? { submenu: true } : {}) } }
  }

  // An action on the page where the click happened. The target may have closed while the menu was open: then do nothing.
  private action(id: string, profile?: number): void {
    if (!this.isOpen || !offeredContextAction(this.state, id, profile)) return
    if (profile !== undefined && !this.profiles.find(profile)) return
    const cc = this.target
    if (this.targetTab !== null) { const vv = this.targetTab; this.close(); this.tabAction(id, vv, profile); return }
    this.close()
    if (!cc || cc.wc.isDestroyed()) return
    const { wc, p } = cc
    switch (id) {
      case 'back': wc.navigationHistory.goBack(); return
      case 'forward': wc.navigationHistory.goForward(); return
      case 'reload': wc.reload(); return
      case 'translate': this.external.translate(); return
      // "Inspect" = developer tools on the element under the cursor. As a separate window (detach): inside the tab they would shift our layout
      case 'inspect': wc.openDevTools({ mode: 'detach' }); wc.inspectElement(p.x, p.y); return
      case 'view-source': if (HAS_SCHEME.test(p.pageURL)) this.tabList.create('view-source:' + p.pageURL); return
      case 'save-as': void this.savePage(wc); return
      // Print uses the Chromium system dialog: it knows about printers and "print to PDF", nothing of our own to draw
      case 'print': wc.print({}, () => {}); return
      case 'link-new-tab': if (HAS_SCHEME.test(p.linkURL)) this.tabList.openInBackground(p.linkURL); return
      case 'link-copy': clipboard.writeText(p.linkURL); return
      // "Open in another profile": a new tab IN THAT profile; the current one and the active profile are untouched (tabs.ts -> createInProfile)
      case 'open-in-profile': if (profile !== undefined && HAS_SCHEME.test(p.linkURL)) this.external.openInProfile(profile, p.linkURL); return
      case 'img-copy': wc.copyImageAt(p.x, p.y); return
      case 'img-copy-url': clipboard.writeText(p.srcURL); return
      case 'img-save': wc.downloadURL(p.srcURL); return
      case 'edit-cut': wc.cut(); return
      case 'edit-copy': case 'sel-copy': wc.copy(); return
      case 'edit-paste': wc.paste(); return
      case 'edit-paste-text': wc.pasteAndMatchStyle(); return
      case 'edit-select-all': wc.selectAll(); return
      case 'sel-find': this.external.findOnPage(p.selectionText.trim().split('\n')[0].slice(0, 200)); return
      case 'sel-search': { const q = p.selectionText.trim().slice(0, 500); if (q) this.tabList.create(`${SEARCH_ENGINES[this.settings.get().searchEngine].url}${encodeURIComponent(q)}`); return }
    }
  }

  private async savePage(wc: WebContents): Promise<void> {
    const nameText = (wc.getTitle() || tr('m.context-menu.page')).replace(/[\\/:*?"<>|]+/g, '_').slice(0, 80)
    const rr = await dialog.showSaveDialog(this.win, { defaultPath: `${nameText}.html`, filters: [{ name: tr('ctx.webpage'), extensions: ['html'] }] })
    if (rr.canceled || !rr.filePath || wc.isDestroyed()) return
    try { await wc.savePage(rr.filePath, 'HTMLComplete') } catch { console.error('[save as] failed to save the page') }
  }
}
