// The extension's popup window under its icon in the header, like in Chrome.
//
// WHY, IF THERE IS A PANEL. Pressing a wallet icon used to open a full-height side panel and squeeze
// the page. For "press, confirm, close" that is wrong: the user loses sight of the site they pressed for.
// In Chrome this is a small window at the button, it closes on a click outside and shifts nothing. Now the same: the icon is a popup,
// the panel (side-panel.ts, the "Extensions" tab) is for the case "let it hang next to the site".
//
// WHY A SEPARATE WINDOW AND NOT A VIEW IN THE WINDOW. A popup must close on a click OUTSIDE itself. A view (WebContentsView)
// does not learn about a click in a neighbor view: events go to the view that was hit, and there is no way to intercept them from the
// site page. A separate window gets a real blur from the system, and that is the "clicked outside".
//
// WE SET NO PARENT. BrowserWindow's parent accepts only a BrowserWindow, and our windows are BaseWindow (tabs are
// views with us). So the popup lives on its own: frameless, outside the taskbar and alt-tab, and goes away on blur, on
// any window movement and on profile change. It has nowhere to hang forgotten.
import { BrowserWindow, screen, session, type BaseWindow } from 'electron'
import { barrierWord } from './extension-trouble'
import type { Tabs } from './tabs'
import type { Extensions } from './extensions'

// Popup sizes differ per extension (a wallet is narrow and tall). We take what the page measured itself, but keep it within
// limits: 800 px tall for a window under a button is no longer a popup but a frameless window in the middle of the screen.
const W_MIN = 240, W_MAX = 480, H_MIN = 120, H_MAX = 640
const DEFAULT_W = 360, DEFAULT_H = 480

export interface IconPlace { x: number; y: number; w: number; h: number }

export class ExtensionPopup {
  private smallWindow: BrowserWindow | null = null
  private popupProfile=-1
  private uid = ''
  /** Tell the user with a plate in the window header. Supplied by the window. */
  say: (text: string) => void = () => {}

  constructor(private win: BaseWindow, private tabList: Tabs, private extensions: Extensions) {
    // The window moved or changed: the popup would hang away from its icon. We close rather than recompute:
    // recomputing during window dragging would yank it after the mouse, and that looks like a breakage.
    for (const ev of ['move', 'resize', 'minimize', 'hide'] as const) this.win.on(ev as 'move', () => this.close())
  }

  isThere(): boolean { return !!this.smallWindow && !this.smallWindow.isDestroyed() }

  /** Icon pressed: close if it is the same one (second press = "dismiss"), otherwise show under the icon. */
  async toggle(uid: string, placeSpot: IconPlace): Promise<void> {
    const that = this.uid === uid && this.isThere()
    this.close()
    if (that) return
    await this.show(uid, placeSpot)
  }

  private async show(uid: string, placeSpot: IconPlace): Promise<void> {
    const profile = this.tabList.profileForPanel()
    if (profile <= 0) return
    const ses = session.fromPartition(`persist:profile-${profile}`)
    const rr = this.extensions.pages(ses).find((x) => x.uid === uid)
    if (!rr || !rr.address) return // the extension has no page of its own: nothing to show, and the panel will say so in words
    // The engine will not bring up its service worker: the popup would be an empty rectangle (checked on Phantom).
    // Better a plate with the reason than a grey window at the button.
    if (rr.barrier.startsWith('ext.trouble.swModule')) { this.say(barrierWord(rr.barrier, rr.nameText)); return }

    const point = this.onScreen(placeSpot, DEFAULT_W, DEFAULT_H)
    const w = new BrowserWindow({
      ...point, width: DEFAULT_W, height: DEFAULT_H,
      show: false, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      skipTaskbar: true, backgroundColor: '#0b0b11', title: 'Silas',
      // No OUR preload: this is a foreign extension page, and it must have no bridge to our IPC.
      // Its own environment (chrome.*) is provided by the session the extension is loaded in.
      webPreferences: { session: ses, sandbox: true, contextIsolation: true, ...this.tabList.workerPrivacyForProfile(profile) },
    })
    this.smallWindow = w;this.popupProfile=profile
    this.uid = uid
    // A click outside the popup is the "close". No "press the cross": Chrome has none, and nobody will wait for it
    w.on('blur', () => { if (this.smallWindow === w) this.close() })
    w.on('closed', () => { if (this.smallWindow === w) { this.smallWindow = null; this.uid = '';this.popupProfile=-1 } })
    // Links from the popup (a wallet's "view in explorer") go out as a profile TAB, not a second frameless window
    w.webContents.setWindowOpenHandler(({ url }) => { if (this.popupProfile===profile&&this.tabList.profileForPanel()===profile&&/^https?:\/\//i.test(url)) { this.tabList.create(url); this.close() } return { action: 'deny' } })
    try { await w.loadURL(rr.address) } catch { this.close(); return }
    if (w.isDestroyed()||this.popupProfile!==profile||this.tabList.profileForPanel()!==profile){if(!w.isDestroyed())w.destroy();return}
    await this.fit2(w, placeSpot)
    if(w.isDestroyed()||this.popupProfile!==profile||this.tabList.profileForPanel()!==profile){if(!w.isDestroyed())w.destroy();return}
    w.show()
    w.focus()
  }

  /**
   * Fit the window to what the extension page measured itself. This is how a popup lives in Chrome: the window has
   * no width of its own, the content sets it. We ask the page for its size and apply it, within sane limits.
   */
  private async fit2(w: BrowserWindow, placeSpot: IconPlace): Promise<void> {
    let sh = DEFAULT_W, vv = DEFAULT_H
    try {
      const rr = await w.webContents.executeJavaScript(
        '(() => { const d = document.documentElement, b = document.body; return { w: Math.max(d.scrollWidth, b ? b.scrollWidth : 0), h: Math.max(d.scrollHeight, b ? b.scrollHeight : 0) } })()', true,
      ) as { w?: number; h?: number } | null
      if (rr) {
        if (Number.isFinite(rr.w) && (rr.w as number) > 0) sh = Math.round(rr.w as number)
        if (Number.isFinite(rr.h) && (rr.h as number) > 0) vv = Math.round(rr.h as number)
      }
    } catch { /* the page did not answer: the default sizes stay */ }
    sh = Math.min(W_MAX, Math.max(W_MIN, sh))
    vv = Math.min(H_MAX, Math.max(H_MIN, vv))
    if (w.isDestroyed()) return
    w.setBounds({ ...this.onScreen(placeSpot, sh, vv), width: sh, height: vv })
  }

  /** Popup position in screen coordinates: under the icon, right edge at the icon, and always within the screen. */
  private onScreen(placeSpot: IconPlace, sh: number, vv: number): { x: number; y: number } {
    const oo = this.win.getContentBounds()
    // The header sends the icon in its own coordinates (CSS pixels of its view), and it sits in the top left corner of the window content
    const underIcon = { x: Math.round(oo.x + placeSpot.x), y: Math.round(oo.y + placeSpot.y + placeSpot.h + 4) }
    const dd = screen.getDisplayNearestPoint(underIcon).workArea
    // Right edge at the icon if there is more room to the left: at the window's right edge the popup would otherwise go off screen
    let x = underIcon.x
    if (x + sh > dd.x + dd.width) x = Math.round(oo.x + placeSpot.x + placeSpot.w - sh)
    x = Math.max(dd.x, Math.min(x, dd.x + dd.width - sh))
    let y = underIcon.y
    if (y + vv > dd.y + dd.height) y = Math.max(dd.y, Math.round(oo.y + placeSpot.y - vv - 4)) // does not fit below: show above the icon
    y = Math.max(dd.y, Math.min(y, dd.y + dd.height - vv))
    return { x, y }
  }

  invalidateProfile(id?:number):void{if(id===undefined||this.popupProfile===id)this.close()}
  close(): void {
    const w = this.smallWindow
    this.smallWindow = null;this.popupProfile=-1
    this.uid = ''
    if (w && !w.isDestroyed()) { try { w.destroy() } catch { /* already */ } }
  }

  destroy(): void { this.close() }
}
