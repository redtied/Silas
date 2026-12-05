// Suggestions in the address bar. The header is a separate narrow window-layer, but the list must drop below it over the tab, so
// it is drawn by a SEPARATE small layer (like the link plate and the autofill list), not by the header.
//
// PRIVACY. Suggestions leak what is typed to the search engine before Enter, so: off by default (settings -> Search),
// the request goes through the ACTIVE PROFILE's session (its proxy/VPN), not directly; the header lives in the main session, and asking from it
// would show the search engine the real address. If an address is typed (a dot and no space) or the input is short, we don't ask:
// the person is going to a site, not searching.
import { WebContentsView, ipcMain, session, type BaseWindow, type WebContents } from 'electron'
import { join } from 'node:path'
import { CH } from '../shared/ipc'
import { requestTips } from './search-suggestions'
import type { Settings } from './settings'
import type { Tabs } from './tabs'

const ITEM_HEIGHT = 38

const instances = new Set<AddressTips>()
let chosenRegistered = false
export class AddressTips {
  private view: WebContentsView | null = null
  private ready = false
  private items: string[] = []
  private chosen = -1
  private opened2 = false
  private counter = 0 // request number: a response to stale input is dropped

  constructor(private win: BaseWindow, private tabList: Tabs, private settings: Settings, private header: () => WebContents | null) {
    const fromHeader = (wc: WebContents) => !!this.header() && wc === this.header()
    ipcMain.on(CH.addressInput, (e, tt: unknown, x: unknown, y: unknown, w: unknown) => {
      if (!fromHeader(e.sender) || typeof tt !== 'string' || ![x, y, w].every((v) => typeof v === 'number' && Number.isFinite(v))) return
      void this.typing(tt, x as number, y as number, w as number)
    })
    ipcMain.on(CH.addressHide, (e) => { if (fromHeader(e.sender)) this.hide() })
    ipcMain.on(CH.addressStep, (e, d: unknown) => {
      if (!fromHeader(e.sender) || !this.opened2 || !this.items.length || (d !== 1 && d !== -1)) return
      const n = this.items.length
      this.chosen = this.chosen < 0 ? (d === 1 ? 0 : n - 1) : (this.chosen + d + n) % n
      this.send()
    })
    // Enter in the header: what was picked with the arrows (empty means the user just pressed Enter on their own text)
    // THE SECOND WINDOW DID NOT OPEN (found 2026-12-04 by inspecting the live process: a window without a header, a 0x0 view with no page). Electron does not let you
    // register a second ipcMain.handle on the same channel and throws, so the window constructor crashed on this line for the second
    // window while the system had already shown it. Hence ONE handler per process, and the owner is found by sender among the windows.
    instances.add(this)
    if (!chosenRegistered) {
      chosenRegistered = true
      ipcMain.handle(CH.addressChosen, (e) => {
        for (const hh of instances) { const rr = hh.replyToEnter(e.sender); if (rr !== null) return rr }
        return ''
      })
    }
    ipcMain.on(CH.addressReady, (e) => { if (this.ownItem(e.sender)) { this.ready = true; this.send() } })
    // Click on an item right in the layer
    ipcMain.on(CH.addressChoice, (e, i: unknown) => {
      if (!this.ownItem(e.sender) || !Number.isInteger(i)) return
      const tt = this.items[i as number]
      this.hide()
      if (tt) this.tabList.navigate(tt)
    })
    win.on('blur', () => this.hide())
    win.on('resize', () => this.hide())
  }

  /** Enter in the header of its own window: what was picked with the arrows. null means the sender is not from this window. */
  replyToEnter(sender: WebContents): string | null {
    const sh = this.header()
    if (!sh || sender !== sh) return null
    const tt = this.opened2 && this.chosen >= 0 ? this.items[this.chosen] ?? '' : ''
    this.hide()
    return tt
  }

  private ownItem(wc: WebContents): boolean { return !!this.view && wc === this.view.webContents }

  private async typing(text: string, x: number, y: number, w: number): Promise<void> {
    const nn = this.settings.get()
    const tt = text.trim()
    const looksLikeAddress = /^[a-z][a-z0-9+.-]*:\/\//i.test(tt) || (/\.[a-z]{2,}/i.test(tt) && !/\s/.test(tt)) || tt.startsWith('about:')
    const profile = this.tabList.activeProfileId()
    if (!nn.searchTips || tt.length < 2 || looksLikeAddress || profile <= 0) { this.hide(); return }
    const number = ++this.counter
    const found = await requestTips(session.fromPartition(`persist:profile-${profile}`), nn.searchEngine, tt)
    if (number !== this.counter) return // while we waited, the user kept typing
    if (!found.length) { this.hide(); return }
    this.items = found; this.chosen = -1
    this.show(x, y, w)
  }

  private create(): WebContentsView {
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/page.js'), sandbox: true, contextIsolation: true } })
    v.setBackgroundColor('#00000000')
    v.webContents.on('will-navigate', (e) => e.preventDefault())
    v.webContents.loadFile(join(__dirname, '../startpage/address-tips.html')).catch(() => {})
    return v
  }

  private show(x: number, y: number, w: number): void {
    this.view ??= this.create()
    const { width } = this.win.getContentBounds()
    const widthPx = Math.min(Math.max(w, 280), width - 16)
    this.view.setBounds({ x: Math.max(8, Math.min(x, width - widthPx - 8)), y, width: widthPx, height: this.items.length * ITEM_HEIGHT + 12 })
    if (!this.opened2) { this.opened2 = true; this.win.contentView.addChildView(this.view) } // added last = on top of the tab; the layer does not take focus
    this.send()
  }

  private send(): void { if (this.ready && this.view && this.opened2) this.view.webContents.send(CH.addressState, { items: this.items, chosen: this.chosen }) }

  hide(): void {
    this.counter++ // cancel responses to requests still in flight to the search engine
    if (!this.opened2) return
    this.opened2 = false; this.items = []; this.chosen = -1
    if (this.view) { try { this.win.contentView.removeChildView(this.view) } catch { /* already removed */ } }
  }
}
