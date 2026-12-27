// Find in page (Ctrl+F). The plate is our own transparent layer over the tab (same rule as the menu and settings: setBackgroundColor
// '#00000000', addChildView last, removeChildView on close), top right under the header. The layer occupies ONLY the plate's space, not
// the whole window: we do not cover the page under it, it stays live while you search.
// Search state is PER TAB (text, "3 / 17"): the plate draws the active one's state, switch tabs and come back and each has its own.
// Chromium draws the highlight of matches: it sets the color, we do not recolor it. We insert no highlight of our own into the site DOM.
import { WebContentsView, type BaseWindow, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { destroyWindowView, layerLeave, cancelLeave, Watchdog, removeLayer } from './layer'
import { CH, type SearchEvent, type SearchState } from '../shared/ipc'
import type { Tabs } from './tabs'
import { onWindowIpc, onWindowDispose } from './window-lifetime'

const WIDTH = 372, HEIGHT = 46, FIELD = 10 // plate + field for the shadow; the FIELD is a margin around it so the shadow is not clipped by the view boundary

// step is the last "next/back": needed to notice the list wrapping around. With findInPage at a wrap (last -> first and back) Chromium
// once answers with the same number as before; then we repeat the step (once), and the user does not have to press Enter twice.
interface State { text: string; total: number; number: number; step?: { from: number; forward: boolean; repeat: boolean } }

export class FindInPage {
  private view: WebContentsView | null = null
  private ready = false
  private shown = false
  private watchdog: Watchdog | null = null
  private focusAfterLoad = false // first open: the plate page is still loading, we give focus to the field when it loads
  private states = new Map<number, State>() // tab -> state; an entry exists = the tab has a search open

  constructor(private win: BaseWindow, private tabList: Tabs) {
    onWindowIpc(win, CH.findEvent, (e, ev: SearchEvent) => { if (this.ownItem(e.sender)) this.event(ev) })
    tabList.findOpen = () => void this.open()
    tabList.findClose = () => this.closeIf()
    tabList.onFound = (id, r) => {
      const ss = this.states.get(id)
      if (!ss) return
      // Chromium sends a series of events; we take the last values. No matches: activeMatchOrdinal 0, matches 0.
      ss.total = r.matches ?? ss.total; ss.number = r.activeMatchOrdinal ?? ss.number
      // Wrap: after "next" the number did not change although there is more than one match: repeat the step once
      const sh = ss.step
      if (sh && r.finalUpdate) {
        if (!sh.repeat && r.matches > 1 && r.activeMatchOrdinal === sh.from) {
          sh.repeat = true
          const aa = this.tabList.activeTab()
          if (aa && aa.id === id && !aa.wc.isDestroyed()) { aa.wc.findInPage(ss.text, { findNext: true, forward: sh.forward }); return }
        }
        ss.step = undefined
      }
      if (id === this.tabList.activeTab()?.id) this.send(false)
    }
    // A new page in this tab or the tab closed: the search is reset (otherwise the counter would refer to someone else's document)
    tabList.onTabNavigation = (id) => this.reset(id, false)
    tabList.onTabClose = (id) => { this.states.delete(id); if (!this.activeState()) this.hideIt() }
    tabList.onTabChange = () => this.reconcile2()
    tabList.onLayout = () => this.layout()
    // A tab chosen after the plate would lie ABOVE it: we put the plate back on top
    tabList.toTop.push(() => { if (this.shown && this.view) this.win.contentView.addChildView(this.view) })
    win.on('resize', () => this.layout())
    onWindowDispose(win, () => { this.watchdog?.detach(); const v = this.view; this.view = null; this.shown = false; this.states.clear(); destroyWindowView(win, v) })
  }

  private ownItem(wc: WebContents): boolean { return !!this.view && wc === this.view.webContents }
  private activeState(): State | undefined { const aa = this.tabList.activeTab(); return aa ? this.states.get(aa.id) : undefined }

  private createView(): WebContentsView {
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/find.js'), sandbox: true, contextIsolation: true } })
    v.setBackgroundColor('#00000000') // otherwise the view would fill the page under it with black
    v.webContents.on('did-finish-load', () => { this.ready = true; if (this.shown) this.send(this.focusAfterLoad); this.focusAfterLoad = false })
    this.watchdog = new Watchdog(v.webContents, 'find', (destroy) => this.layerFailure(destroy))
    v.webContents.loadURL(pathToFileURL(join(__dirname, '../renderer/find.html')).href).catch(() => {}) // a load failure will be reported to the watchdog by did-fail-load
    return v
  }

  // The plate page did not draw (main/layer.ts). The layer is small, but it takes the keyboard focus entirely: the user presses Ctrl+F, types,
  // and the letters go into an invisible field. We remove the layer and consider the search closed for all tabs (otherwise Esc would "close" what is not visible).
  private layerFailure(destroy: boolean): void {
    if (!this.view) return
    const previous = this.shown
    this.shown = false; this.focusAfterLoad = false
    removeLayer(this.win, this.view, destroy)
    if (destroy) { this.view = null; this.ready = false; this.watchdog = null }
    this.states.clear()
    const aa = this.tabList.activeTab()
    try { if (aa && !aa.wc.isDestroyed()) { aa.wc.stopFindInPage('clearSelection'); if (previous) aa.wc.focus() } } catch { /* the tab is closed */ }
    if (previous) this.tabList.onLayerFailure?.('find')
  }

  // Ctrl+F: open search on the active tab. Text selected on the page goes into the field (as in Chrome).
  async open(prefill?: string): Promise<void> {
    const aa = this.tabList.activeTab()
    if (!aa) return
    let text = prefill ?? this.states.get(aa.id)?.text ?? ''
    if (prefill === undefined) {
      try {
        const vv = await Promise.race([aa.wc.executeJavaScript('String(getSelection())'), new Promise<string>((r) => setTimeout(() => r(''), 250))])
        const firstOne = String(vv).split('\n')[0].trim().slice(0, 200)
        if (firstOne) text = firstOne
      } catch { /* the page does not respond: without insertion */ }
    }
    const ss = this.states.get(aa.id) ?? { text: '', total: 0, number: 0 }
    ss.text = text
    this.states.set(aa.id, ss)
    this.view ??= this.createView()
    cancelLeave(this.view)
    if (!this.shown) { this.shown = true; this.win.contentView.addChildView(this.view) }
    this.layout()
    this.watchdog?.wait()
    if (text) this.find2(aa.wc, text) // the first call is without findNext
    if (this.ready) this.send(true); else this.focusAfterLoad = true
    this.view.webContents.focus()
  }

  // Esc from the page (hotkeys): close if the active tab has a search open. true means the key was handled.
  private closeIf(): boolean {
    const aa = this.tabList.activeTab()
    if (!aa || !this.states.has(aa.id)) return false
    this.close(aa.id)
    return true
  }
  // Closing must clear the highlight (stopFindInPage('clearSelection')), otherwise it stays on the page
  private close(id: number): void {
    const aa = this.tabList.activeTab()
    this.reset(id, true)
    if (aa && aa.id === id && !aa.wc.isDestroyed()) aa.wc.focus()
  }
  private reset(id: number, returnFocus: boolean): void {
    const was = this.states.delete(id)
    if (!was) return
    const aa = this.tabList.activeTab()
    const wc = aa && aa.id === id ? aa.wc : null
    // the search belongs to tab id; we find wc for an inactive one too through its record, but Tabs returns only the active one, so for background ones
    // (navigation or closing in the background) the highlight goes away with the document change/closing
    try { wc?.stopFindInPage('clearSelection') } catch { /* the tab is closed */ }
    if (!this.activeState()) this.hideIt()
    void returnFocus
  }

  private find2(wc: WebContents, text: string, further?: { forward: boolean }): void {
    if (wc.isDestroyed()) return
    if (!text) { try { wc.stopFindInPage('clearSelection') } catch { /* nothing to remove */ } return }
    // The first call with this text is without findNext (otherwise the search would jump from the start); after that with findNext and the same text
    if (further) wc.findInPage(text, { findNext: true, forward: further.forward })
    else wc.findInPage(text)
  }

  private event(ev: SearchEvent): void {
    const aa = this.tabList.activeTab()
    if (!aa || !ev || typeof ev !== 'object') return
    const ss = this.states.get(aa.id)
    if (!ss) return
    if (ev.type === 'close') { this.close(aa.id); return }
    if (ev.type === 'input' && typeof ev.text === 'string') {
      ss.text = ev.text.slice(0, 500)
      if (!ss.text) { ss.total = 0; ss.number = 0; this.find2(aa.wc, ''); this.send(false); return }
      this.find2(aa.wc, ss.text)
      return
    }
    if (ev.type === 'next' && ss.text) {
      ss.step = { from: ss.number, forward: ev.forward !== false, repeat: false }
      this.find2(aa.wc, ss.text, { forward: ev.forward !== false })
    }
  }

  // Tab switched: the plate shows the state of the NEW active tab or hides if that tab has no search open
  private reconcile2(): void {
    const ss = this.activeState()
    if (!ss) { this.hideIt(); return }
    this.view ??= this.createView()
    cancelLeave(this.view)
    if (!this.shown) { this.shown = true; this.win.contentView.addChildView(this.view); this.watchdog?.wait() }
    this.layout()
    if (this.ready) this.send(false)
  }

  private hideIt(): void {
    if (!this.shown || !this.view) return
    this.shown = false
    this.watchdog?.detach()
    layerLeave(this.win, this.view)
  }

  private layout(): void {
    if (!this.shown || !this.view) return
    const { width } = this.win.getContentBounds()
    this.view.setBounds({ x: Math.max(0, width - WIDTH - FIELD * 2 - 6), y: this.tabList.headerHeightNow() + 2, width: WIDTH + FIELD * 2, height: HEIGHT + FIELD * 2 })
  }

  private send(focus2: boolean): void {
    const ss = this.activeState()
    if (!ss || !this.view || this.view.webContents.isDestroyed()) return
    const s: SearchState = { text: ss.text, total: ss.total, number: ss.number, focus2 }
    this.view.webContents.send(CH.findState, s)
  }
}
