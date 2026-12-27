import { INTERNAL_PAGE_ARG } from './internal-page'
// Autofill: a dropdown under the field (saved logins, personal data, "suggest a strong password").
//
// WHY THIS IS OUR LAYER OVER THE TAB AND NOT AN ELEMENT IN THE PAGE. Everything inserted into the site's DOM is visible to the site's script:
// it finds a foreign element and recognizes the browser by it. Chrome draws such a list bypassing the page, and so do we.
// The page sees only what the user chose and what we inserted as ORDINARY INPUT (webContents.insertText): to it
// this is indistinguishable from keyboard typing: the input events are real (isTrusted), not forged dispatchEvent.
//
// PRIVACY, BRIEFLY:
//  - the list appears only on a REAL focus of the field (isTrusted, checked by preload): a site script cannot call it;
//  - the value enters the page only after the user picks it with the mouse: not on load, not on a timer;
//  - personal data bound to ANOTHER profile is never offered; passwords of other profiles come as a separate
//    signed group and only by choice (a shared vault: no silent substitution between profiles);
//  - the host is taken from the sender frame's address, not from what the page sent.
import { WebContentsView, type BaseWindow, type WebContents, type WebFrameMain } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { randomUUID } from 'node:crypto'
import { CH } from '../shared/ipc'
import { tr } from '../shared/i18n'
import { passwordFrameOrigin, type Passwords, type PersonalLook } from './passwords'
import type { Tabs } from './tabs'
import type { Profiles } from './profiles'
import { onWindowIpc, onWindowDispose } from './window-lifetime'
import { destroyWindowView } from './layer'

interface Item { id: string; text: string; under: string; mark: string }
interface Target { wc: WebContents; profile: number; host: string; kind: 'password' | 'email' | 'tel' | 'nick'; fresh: boolean; x: number; y: number; w: number; h: number }

const ITEM_HEIGHT = 44
const LIFETIME_MS = 25_000 // a forgotten list must not hang forever and cover part of the page

export class Autofill {
  private view: WebContentsView | null = null
  private ready = false
  private target: Target | null = null
  private items: Item[] = []
  private shown = 0
  private cursorOver = false // while the cursor is on the list, focus leaving the field does not hide it: a click on the list moves focus itself
  private timer: NodeJS.Timeout | null = null
  private awaitingReply = new Map<string, (okFlag: boolean) => void>()
  private profileByTab: (wc: WebContents) => number

  constructor(
    private win: BaseWindow, private tabList: Tabs, private passwords: Passwords, private profiles: Profiles,
    private permitted: () => boolean, private say: (tt: string) => void,
  ) {
    this.profileByTab = (wc) => this.tabList.tabProfile(wc) ?? 0
    onWindowIpc(win, CH.autofillFocus, (e, dd: unknown) => this.onFocus(e.sender, e.senderFrame, dd))
    onWindowIpc(win, CH.autofillHide, (e) => { if (this.target && e.sender === this.target.wc && !this.cursorOver) this.hide() })
    onWindowIpc(win, CH.autofillReply, (e, token: unknown, okFlag: unknown) => {
      if (typeof token !== 'string') return
      const zz = this.awaitingReply.get(token); if (!zz) return
      this.awaitingReply.delete(token); zz(okFlag === true)
      void e
    })
    onWindowIpc(win, CH.autofillOver, (e, above: unknown) => { if (this.ownItem(e.sender)) this.cursorOver = above === true })
    onWindowIpc(win, CH.autofillReady, (e) => { if (this.ownItem(e.sender)) { this.ready = true; this.send() } })
    onWindowIpc(win, CH.autofillChoice, (e, id: unknown) => { if (this.ownItem(e.sender) && typeof id === 'string') void this.chosenOne(id) })
    const was = tabList.onSelect
    tabList.onSelect = () => { was?.(); this.hide() }
    // window blur right after showing is the layer itself taking window focus; we give it 400 ms, otherwise the list vanishes before it appears
    win.on('blur', () => { if (!this.cursorOver && Date.now() - this.shown > 400) this.hide() })
    win.on('resize', () => this.hide())
    onWindowDispose(win, () => { if (this.timer) clearTimeout(this.timer); this.timer = null; this.target = null; this.items = []; for (const reply of this.awaitingReply.values()) reply(false); this.awaitingReply.clear(); const v = this.view; this.view = null; destroyWindowView(win, v) })
  }

  private ownItem(wc: WebContents): boolean { return !!this.view && wc === this.view.webContents }

  private onFocus(wc: WebContents, frame: WebFrameMain | null, dd: unknown): void {
    if (!this.tabList.owns(wc) || !this.permitted()) return
    const oo = dd as { kind?: unknown; x?: unknown; y?: unknown; w?: unknown; h?: unknown; fresh?: unknown; empty?: unknown } | null
    if (!oo || typeof oo !== 'object') return
    const kind = oo.kind
    if (kind !== 'password' && kind !== 'email' && kind !== 'tel' && kind !== 'nick') return
    const host = passwordFrameOrigin(wc, frame)
    const profile = this.profileByTab(wc)
    if (!host || profile <= 0) return
    const numberVal = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
    // A field that already has something typed is left alone: a hint over someone's typing would only get in the way
    if (oo.empty === false) { this.hide(); return }
    const target: Target = { wc, profile, host, kind, fresh: oo.fresh === true, x: numberVal(oo.x), y: numberVal(oo.y), w: numberVal(oo.w), h: numberVal(oo.h) }
    const items = this.assemble(target)
    if (!items.length) { this.hide(); return }
    this.target = target; this.items = items
    this.show()
  }

  /** What to offer in this field. Everything is taken from the storage HERE, the page sends only the field's type. */
  private assemble(cc: Target): Item[] {
    const pp: Item[] = []
    if (cc.kind === 'password') {
      for (const loginName of this.passwords.hostLogins(cc.profile, cc.host).slice(0, 4)) p_push(pp, { id: 'p:' + loginName, text: loginName || tr('pwd.noLogin'), under: tr('fill.savedFor', { site: cc.host }), mark: 'key' })
      if (cc.fresh) pp.push({ id: 'g', text: tr('fill.generate'), under: tr('fill.generateHint'), mark: 'gen' })
      // Passwords of OTHER profiles: only as a list and only by choice: no silent substitution between profiles (a shared vault)
      for (const zz of this.passwords.foreignLogins(cc.profile, cc.host).slice(0, 3)) {
        const nameText = this.profiles.find(zz.profile)?.name ?? '#' + zz.profile
        pp.push({ id: `c:${zz.profile}:${zz.login}`, text: zz.login || tr('pwd.noLogin'), under: tr('fill.fromProfile', { name: nameText }), mark: 'other' })
      }
      return pp
    }
    // Email, nickname and phone: first the logins saved for this site (they are the "login" in most forms), then personal data
    if (cc.kind === 'email' || cc.kind === 'nick') {
      for (const loginName of this.passwords.hostLogins(cc.profile, cc.host).slice(0, 3)) if (loginName) pp.push({ id: 'l:' + loginName, text: loginName, under: tr('fill.loginFor', { site: cc.host }), mark: 'key' })
    }
    for (const zz of this.passwords.personalFor(cc.kind as PersonalLook, cc.profile).slice(0, 5)) {
      pp.push({ id: 'i:' + zz.id, text: zz.value, under: zz.label || (zz.profile === undefined ? tr('fill.forAll') : tr('fill.forThis')), mark: cc.kind })
    }
    return pp
  }

  private create(): WebContentsView {
    const v = new WebContentsView({ webPreferences: { preload: join(__dirname, '../preload/page.js'), additionalArguments: [INTERNAL_PAGE_ARG], sandbox: true, contextIsolation: true } })
    v.setBackgroundColor('#00000000')
    v.webContents.on('will-navigate', (e) => e.preventDefault())
    v.webContents.loadURL(pathToFileURL(join(__dirname, '../startpage/autofill.html')).href).catch(() => {})
    return v
  }

  private show(): void {
    const cc = this.target; if (!cc) return
    this.view ??= this.create()
    const { width, height } = this.win.getContentBounds()
    const zoom2 = cc.wc.getZoomFactor() || 1
    const top = this.tabList.headerHeightNow()
    const widthPx = Math.round(Math.min(Math.max(cc.w * zoom2, 260), 380))
    const heightPx = this.items.length * ITEM_HEIGHT + 12
    let x = Math.round(cc.x * zoom2), y = Math.round(top + (cc.y + 4) * zoom2)
    if (y + heightPx > height - 8) y = Math.max(top, Math.round(top + (cc.y - cc.h) * zoom2 - heightPx - 4)) // there is no room below: above the field
    x = Math.max(8, Math.min(x, width - widthPx - 8))
    this.view.setBounds({ x, y, width: widthPx, height: heightPx })
    // The layer does NOT take focus: the user keeps typing in the field, and the first key removes the list (preload -> hide)
    this.shown = Date.now()
    this.win.contentView.addChildView(this.view)
    this.send()
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => this.hide(), LIFETIME_MS)
    this.timer.unref?.()
  }

  private send(): void {
 if (this.ready && this.view && this.target) this.view.webContents.send(CH.autofillState, this.items) }

  hide(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    this.cursorOver = false
    this.target = null; this.items = []
    if (this.view) { try { this.win.contentView.removeChildView(this.view) } catch { /* already removed */ } }
  }

  /** Command to the page and the "it worked" answer: focus and selection of the field are done by preload, insertion by us, with real input. */
  private command(wc: WebContents, kk: { what: 'current' | 'password'; n?: number }): Promise<boolean> {
    return new Promise((okFlag) => {
      const token = randomUUID()
      const tt = setTimeout(() => { this.awaitingReply.delete(token); okFlag(false) }, 600)
      this.awaitingReply.set(token, (rr) => { clearTimeout(tt); okFlag(rr) })
      wc.send(CH.autofillPage, { token, ...kk })
    })
  }

  private currentTarget(cc: Target): boolean {
    return !cc.wc.isDestroyed() && this.permitted() && this.tabList.owns(cc.wc) && this.profileByTab(cc.wc) === cc.profile && passwordFrameOrigin(cc.wc, cc.wc.mainFrame) === cc.host
  }

  private async paste(cc: Target, text: string, kk: { what: 'current' | 'password'; n?: number }): Promise<boolean> {
    if (!this.currentTarget(cc)) return false
    cc.wc.focus()
    if (!(await this.command(cc.wc, kk)) || !this.currentTarget(cc)) return false
    await cc.wc.insertText(text)
    return true
  }

  private async chosenOne(id: string): Promise<void> {
    const cc = this.target
    this.hide()
    if (!cc || cc.wc.isDestroyed()) return
    // The page may have moved to another site while the list hung: we give data only to the SAME host
    if (!this.currentTarget(cc)) return
    const [type, ...tail] = id.split(':')
    const remainder = tail.join(':')
    if (type === 'p') {
      const password = this.passwords.password(cc.profile, cc.host, remainder)
      if (password) cc.wc.send(CH.passwordFillChannel, { login: remainder, password, origin: cc.host })
    } else if (type === 'c') {
      const [prof, ...ll] = tail
      const loginName = ll.join(':')
      const foreign = Number(prof)
      if (!Number.isInteger(foreign) || foreign === cc.profile) return
      const password = this.passwords.password(foreign, cc.host, loginName)
      if (password) cc.wc.send(CH.passwordFillChannel, { login: loginName, password, origin: cc.host })
    } else if (type === 'l') {
      await this.paste(cc, remainder, { what: 'current' })
    } else if (type === 'i') {
      const zz = this.passwords.personalOnes().find((x) => x.id === remainder)
      // We don't fill in anything bound to another profile, even if the id is guessed: the check is here, not only at display time
      if (zz && (zz.profile === undefined || zz.profile === cc.profile)) await this.paste(cc, zz.value, { what: 'current' })
    } else if (id === 'g') {
      const password = this.passwords.generate()
      // Password confirmation fields are filled with the same value: otherwise the sign-up form complains that the passwords don't match
      let n = 0
      while (n < 4 && await this.paste(cc, password, { what: 'password', n })) n++
      if (n > 0) {
        // Remember: when the form is submitted this password saves itself (bridge-passwords.ts), the user neither saw nor typed it
        this.passwords.rememberGeneration(cc.wc.id, cc.host, password)
        this.say(tr('fill.generated'))
      }
    }
  }
}

const p_push = (list: Item[], pp: Item): void => { list.push(pp) }
