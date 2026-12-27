// Link address plate at the bottom left: hover a link and you see where it leads. We take the address from update-target-url (a webContents event),
// draw it with OUR layer over the tab, not in the site's DOM: injecting into a foreign page breaks layout and itself gives the browser away.
//
// This is protection, not cosmetics. We show the domain WHOLE and FIRST, and cut only the path (otherwise "bank.example/..." would turn into "...login" and
// the user would not see that the site is foreign). The host is taken from the parsed URL: it is already in punycode (xn--...) for non-Latin, and we deliberately show it
// exactly that way: replacing one letter with a lookalike is the cheapest phishing. "a login-style prefix before the real host" is parsed for real: the host will be what
// is after the @, and the login is marked separately.
//
// The layer is a small WebContentsView that, transparent, does not intercept clicks only while it is removed: so it is added only while a
// link is under the cursor, and removed (removeChildView) right after; its size is fitted exactly to the text. If the cursor ended up where
// the plate is, it moves to the right corner (as in Chrome), so as not to cover the link the user is aiming at.
import { WebContentsView, screen, type BaseWindow, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CH, type PlateText } from '../shared/ipc'
import type { Tabs } from './tabs'
import { destroyWindowView, layerLeave, cancelLeave, Watchdog, removeLayer } from './layer'
import { onWindowIpc, onWindowDispose } from './window-lifetime'

const PRELIMINARY_HEIGHT = 34

export function parseAddress(address: string): PlateText {
  try {
    const u = new URL(address)
    if (u.protocol === 'http:' || u.protocol === 'https:') {
      return { scheme: u.protocol === 'https:' ? '' : 'http://', hostName: u.host, pathName: u.pathname + u.search + u.hash, loginName: !!u.username, raw: '' }
    }
  } catch { /* not an address: we show it as is */ }
  return { scheme: '', hostName: '', pathName: '', loginName: false, raw: address.slice(0, 300) }
}

export class AddressPlate {
  private view: WebContentsView | null = null
  private ready = false
  private shown2 = false
  private watchdog: Watchdog | null = null
  private awaitsSize = false
  private last: PlateText | null = null

  constructor(private win: BaseWindow, private tabList: Tabs) {
    tabList.onTarget = (url, isActive) => this.target(url, isActive)
    const was = tabList.onSelect
    tabList.onSelect = () => { was?.(); this.remove() }
    win.on('blur', () => this.remove())
    onWindowIpc(win, CH.plateSize, (e, w: unknown, h: unknown) => { if (this.ownItem(e.sender) && Number.isFinite(w) && Number.isFinite(h)) this.size(Math.ceil(w as number), Math.ceil(h as number)) })
    onWindowDispose(win, () => { this.watchdog?.detach(); const v = this.view; this.view = null; this.shown2 = false; this.last = null; destroyWindowView(win, v) })
  }
  private ownItem(wc: WebContents): boolean { return !!this.view && wc === this.view.webContents }

  private create(): WebContentsView {
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/plate.js'), sandbox: true, contextIsolation: true } })
    v.setBackgroundColor('#00000000')
    v.webContents.on('did-finish-load', () => { this.ready = true; if (this.last && this.shown2) v.webContents.send(CH.plateText, { ...this.last, maxVal: Math.round(this.win.getContentBounds().width * 0.7) }) })
    // Watchdog (main/layer.ts): the plate did not draw, the layer is removed. There is deliberately no header message: the user did not open the plate themselves,
    // it appears on hover, and a toast for every link would be worse than the breakage itself. The cause is written to the log.
    this.watchdog = new Watchdog(v.webContents, 'plate', (destroy) => {
      if (!this.view) return
      this.shown2 = false; this.awaitsSize = false
      removeLayer(this.win, this.view, destroy)
      if (destroy) { this.view = null; this.ready = false; this.watchdog = null }
    })
    v.webContents.loadURL(pathToFileURL(join(__dirname, '../renderer/plate.html')).href).catch(() => {})
    return v
  }

  private target(url: string, isActive: boolean): void {
    if (!url || !isActive) { this.remove(); return }
    this.last = parseAddress(url)
    this.view ??= this.create()
    const { width, height } = this.win.getContentBounds()
    cancelLeave(this.view)
    if (!this.shown2) {
      this.shown2 = true
      this.win.contentView.addChildView(this.view) // last = on top of the tab
    }
    // Until the page reports the text size, the layer takes a strip of maximum width; then it shrinks exactly to the plate
    this.awaitsSize = true
    this.watchdog?.wait()
    this.view.setBounds({ x: 0, y: height - PRELIMINARY_HEIGHT, width: Math.round(width * 0.7), height: PRELIMINARY_HEIGHT })
    if (this.ready) this.view.webContents.send(CH.plateText, { ...this.last, maxVal: Math.round(width * 0.7) })
  }

  private size(w: number, h: number): void {
    if (!this.view || !this.shown2 || !this.awaitsSize) return
    this.awaitsSize = false
    const { width, height } = this.win.getContentBounds()
    const widthPx = Math.min(w, width), heightPx = Math.min(h, PRELIMINARY_HEIGHT * 2)
    // The cursor is near the bottom left corner (on the plate or beside it): we move right
    let x = 0
    try {
      const kk = screen.getCursorScreenPoint(), oo = this.win.getContentBounds()
      const inside = kk.x - oo.x < widthPx + 16 && kk.y - oo.y > height - heightPx - 16
      if (inside) x = width - widthPx
    } catch { /* without a cursor: on the left */ }
    this.view.setBounds({ x, y: height - heightPx, width: widthPx, height: heightPx })
  }

  remove(): void {
    this.last = null
    if (!this.shown2 || !this.view) return
    this.shown2 = false; this.awaitsSize = false
    this.watchdog?.detach()
    layerLeave(this.win, this.view) // the exit is played by the page, main removes (layer.ts): we do not hide it with css, a hidden layer would steal clicks
  }
}
