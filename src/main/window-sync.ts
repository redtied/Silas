// Window synchronizer (Pro): what you do in the leading window (clicks, scrolling, typing, navigations by address) is repeated
// in the active tab of all the other windows. So one action is done in a dozen profiles at once, each with its own fingerprint and proxy.
//
// HOW. On the leading window's active page we listen to 'input-event' (the user's real input) and forward it to the followers via sendInputEvent with
// coordinates recalculated for the follower page's window size. A navigation of the leading page by address is loadURL in the followers. No echo:
// we listen ONLY to the leading page, and events we send to followers do not reach it.
// LIMITS to know: pages in different profiles may diverge (different cookies mean different layout), so coordinates
// will not always hit the same button; the synchronizer is a routine accelerator, not a guarantee. A mouse without a press (a plain move) is not
// forwarded: the followers' cursor "jumps" only on a click.
import { ipcMain, type WebContents } from 'electron'
import { CH } from '../shared/ipc'
import { tr } from '../shared/i18n'
import type { Windows } from './windows'
import type { Settings } from './settings'

interface Size { w: number; h: number }
const POLL_THRESHOLD = 1200

export class Synchronizer {
  private leading: WebContents | null = null
  private leadingWindow: object | null = null
  private timer: NodeJS.Timeout | null = null
  private sizes = new Map<WebContents, Size>()
  private listener: ((e: Electron.Event, i: Electron.InputEvent) => void) | null = null
  private navigation: ((e: Electron.Event, url: string) => void) | null = null

  constructor(private windows: Windows, private settings: Settings) {
    ipcMain.on(CH.toggleSync, (e) => {
      const okFlag = this.windows.bySender(e.sender)
      if (!okFlag) return
      if (!this.settings.enabled('sync')) return
      if (!this.windows.hasPro()) { okFlag.say(tr('sync.needPro')); return }
      if (this.leadingWindow === okFlag) { this.disable(); okFlag.say(tr('sync.off')); return }
      this.enable(okFlag as unknown as { tabList: { agentPage(): WebContents | undefined } })
      okFlag.say(tr('sync.on'))
    })
  }

  private pages(): WebContents[] {
    return this.windows.list.map((oo) => oo.tabList.agentPage()).filter((w): w is WebContents => !!w && !w.isDestroyed())
  }

  featuresChanged(): void { if (!this.settings.enabled('sync')) this.disable() }

  private enable(win: { tabList: { agentPage(): WebContents | undefined } }): void {
    this.disable()
    this.leadingWindow = win
    this.bind()
    this.timer = setInterval(() => { this.bind(); void this.updateSizes() }, POLL_THRESHOLD)
    this.timer.unref?.()
  }

  private disable(): void {
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    this.unlink()
    this.leadingWindow = null
  }

  private unlink(): void {
    if (this.leading && !this.leading.isDestroyed()) {
      if (this.listener) this.leading.off('input-event', this.listener)
      if (this.navigation) this.leading.off('did-navigate', this.navigation as never)
    }
    this.leading = null; this.listener = null; this.navigation = null
  }

  /** The leading page is the active tab of the leading window; if the tab changed, we rehang the listener. */
  private bind(): void {
    const wc = (this.leadingWindow as { tabList: { agentPage(): WebContents | undefined } } | null)?.tabList.agentPage()
    if (!wc || wc === this.leading) return
    this.unlink()
    this.leading = wc
    this.listener = (_e, ii) => this.forward2(ii)
    wc.on('input-event', this.listener)
    this.navigation = (_e, url) => { if (/^https?:\/\//i.test(url)) for (const vv of this.followers()) void vv.loadURL(url).catch(() => {}) }
    wc.on('did-navigate', this.navigation as never)
    void this.updateSizes()
  }

  private followers(): WebContents[] { return this.pages().filter((w) => w !== this.leading) }

  private async updateSizes(): Promise<void> {
    for (const w of this.pages()) {
      try { const [widthPx, heightPx] = (await w.executeJavaScriptInIsolatedWorld(996, [{ code: '[innerWidth, innerHeight]' }])) as number[]; this.sizes.set(w, { w: widthPx, h: heightPx }) } catch { /* the page is still loading */ }
    }
  }

  private scrollTimer: NodeJS.Timeout | null = null
  private scheduleScrollCopy(): void {
    if (this.scrollTimer) clearTimeout(this.scrollTimer)
    this.scrollTimer = setTimeout(() => { this.scrollTimer = null; void this.copyScroll() }, 60)
  }
  private async copyScroll(): Promise<void> {
    const lead = this.leading
    if (!lead || lead.isDestroyed()) return
    try {
      const share = (await lead.executeJavaScriptInIsolatedWorld(996, [{ code: 'const m = Math.max(1, document.documentElement.scrollHeight - innerHeight); scrollY / m' }])) as number
      if (typeof share !== 'number' || !Number.isFinite(share)) return
      for (const vv of this.followers()) {
        if (vv.isDestroyed()) continue
        void vv.executeJavaScriptInIsolatedWorld(996, [{ code: `scrollTo(scrollX, ${share} * Math.max(1, document.documentElement.scrollHeight - innerHeight))` }]).catch(() => {})
      }
    } catch { /* the page closed in the middle */ }
  }

  private forward2(ii: Electron.InputEvent): void {
    const mm = this.leading ? this.sizes.get(this.leading) : undefined
    for (const vv of this.followers()) {
      if (vv.isDestroyed()) continue
      const rr = this.sizes.get(vv)
      const kx = mm && rr ? rr.w / m_width(mm) : 1, ky = mm && rr ? rr.h / m_height(mm) : 1
      try {
        if (ii.type === 'mouseDown' || ii.type === 'mouseUp') {
          const e = ii as Electron.MouseInputEvent
          vv.sendInputEvent({ type: ii.type, x: Math.round((e.x ?? 0) * kx), y: Math.round((e.y ?? 0) * ky), button: e.button ?? 'left', clickCount: e.clickCount ?? 1 })
        } else if (ii.type === 'mouseWheel' || ii.type === 'gestureScrollUpdate' || ii.type === 'gestureScrollEnd') {
          // Electron's input-event for scrolling carries NO deltas and no coordinates (found by the live check: only {type, modifiers}), so the amount cannot be
          // forwarded. We copy the RESULT instead: after the scroll settles, the leader's position as a share of the page is applied to every follower.
          this.scheduleScrollCopy()
        } else if (ii.type === 'keyDown' || ii.type === 'keyUp' || ii.type === 'char') {
          const e = ii as Electron.KeyboardInputEvent
          vv.sendInputEvent({ type: ii.type, keyCode: e.keyCode, modifiers: e.modifiers })
        }
      } catch { /* the follower closed in the middle of the event */ }
    }
  }
}
const m_width = (rr: Size) => Math.max(1, rr.w)
const m_height = (rr: Size) => Math.max(1, rr.h)
