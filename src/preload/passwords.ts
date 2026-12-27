// The password manager on the page side. Lives in preload (an isolated world), so a site does not see its functions and cannot
// call them: the page has neither a bridge nor ipcRenderer. main decides everything (main/passwords.ts), here only two simple jobs:
// notice an entered "login + password" pair and fill in a saved one.
//
// WHY NOT ONLY submit. Half of the sites sign in without submitting a form: a button, fetch, a navigation. So we collect the pair
// also on a press of a sign-in-like button and on leaving the page. We do not ask again about the same pair.
//
// THE PASSWORD GOES NOWHERE ELSE. It is sent by one channel to main and there either gets the user's consent or
// is thrown away. It reaches neither the console, nor window, nor other channels.
import type { IpcRenderer } from 'electron'

const GOOD_TYPES = new Set(['text', 'email', 'tel', 'username', ''])

const RE_EMAIL = /e-?mail|почт|емейл|имейл/i
const RE_PHONE = /phone|tel(?!l)|mobile|моб|телефон|номер/i
const RE_NICK = /nick|user(name)?|login|логин|ник|псевдоним|имя\s?пользов|handle/i
export function fieldKind(ee: Pick<HTMLInputElement, 'type' | 'name' | 'id' | 'placeholder' | 'getAttribute'>): 'password' | 'email' | 'tel' | 'nick' | null {
  const tt = ee.type
  if (tt === 'password') return 'password'
  if (!GOOD_TYPES.has(tt)) return null
  const ac = (ee.getAttribute('autocomplete') || '').toLowerCase()
  const labels = [ee.name, ee.id, ee.placeholder, ee.getAttribute('aria-label') || ''].join(' ')
  if (tt === 'email' || /\bemail\b/.test(ac) || RE_EMAIL.test(labels)) return 'email'
  if (tt === 'tel' || /\btel\b/.test(ac) || RE_PHONE.test(labels)) return 'tel'
  if (/username|nickname/.test(ac) || RE_NICK.test(labels)) return 'nick'
  return null
}

const visibleOne = (ee: HTMLElement): boolean => {
  const r = ee.getBoundingClientRect()
  if (r.width < 2 || r.height < 2) return false
  const s = getComputedStyle(ee)
  return s.visibility !== 'hidden' && s.display !== 'none'
}

/** The login field for this password field: the nearest text one BEFORE it in the same container (as Chrome does). */
function loginField(password: HTMLInputElement): HTMLInputElement | null {
  const root: ParentNode = password.form ?? document
  const all = [...root.querySelectorAll('input')] as HTMLInputElement[]
  const i = all.indexOf(password)
  for (let j = (i < 0 ? all.length : i) - 1; j >= 0; j--) {
    const pp = all[j]
    if (pp.type === 'password') break // two passwords side by side is a password change, there is no login between them
    if (GOOD_TYPES.has(pp.type) && pp.value.trim() && visibleOne(pp)) return pp
  }
  // No login before the password (it happens: first they asked the email, the password is at step two): we look after
  for (let j = (i < 0 ? -1 : i) + 1; j < all.length; j++) {
    const pp = all[j]
    if (GOOD_TYPES.has(pp.type) && pp.value.trim() && visibleOne(pp)) return pp
  }
  return null
}

const LOOKS_LIKE_LOGIN = /(вой|вход|логин|log\s?in|sign\s?in|submit|continue|продолж|далее|next)/i

export interface AutofillChannels { focus2: string; hide: string; page: string; reply: string }

export function attachPasswords(ipcRenderer: IpcRenderer, channelOffer: string, channelForPage: string, channelFill: string, channelAskChoice: string, autofill: AutofillChannels): void {
  const asked = new Set<string>()

  function suggest(): void {
    const passwords = ([...document.querySelectorAll('input[type=password]')] as HTMLInputElement[]).filter((pp) => pp.value && visibleOne(pp))
    if (passwords.length !== 1) return // none, or this is a password change form: there is nothing to ask
    const pp = passwords[0]
    const ll = loginField(pp)
    const loginName = ll?.value.trim() ?? ''
    const key = loginName + '\u0000' + pp.value
    if (asked.has(key)) return
    asked.add(key)
    ipcRenderer.send(channelOffer, loginName, pp.value)
  }

  // submit is the main path; the other two catch sites that sign in without a form
  document.addEventListener('submit', () => suggest(), true)
  document.addEventListener('click', (e) => {
    const ee = e.target as HTMLElement | null
    const kk = ee?.closest?.('button, input[type=submit], [role=button], a')
    if (!kk) return
    const text = (kk.textContent || (kk as HTMLInputElement).value || kk.getAttribute('aria-label') || '').slice(0, 60)
    if (LOOKS_LIKE_LOGIN.test(text)) setTimeout(suggest, 250) // after the press the fields are still filled
  }, true)
  // Enter in the password field is the same sign-in
  document.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') setTimeout(suggest, 250) }, true)
  window.addEventListener('pagehide', () => suggest())

  // --- autofill ---
  let awaitingTap = false // there are several logins on this site: we will ask which to fill in when the user taps the field

  async function fillIn(): Promise<void> {
    type Reply = { login?: string; password?: string; several?: boolean; origin?: string } | null
    let zz: Reply = null
    try { zz = (await ipcRenderer.invoke(channelForPage)) as Reply } catch { return }
    // There are several logins: we do not show the plate until the user goes for the sign-in: otherwise it would pop up on every visit
    if (!zz || zz.origin !== location.origin) return
    if (zz.several) { awaitingTap = true; watchField(); return }
    fill(zz.password ? { login: zz.login ?? '', password: zz.password, origin: zz.origin } : null)
  }

  // Fields may appear later, so we listen on the document, not on the fields themselves.
  // Three events, not one: a mouse click, focus set (from the keyboard or by the site) and the first key press.
  // On sites where a button of their own leads to sign-in, a script sets the focus: click alone would not be enough.
  let watching = false
  function watchField(): void {
    if (!awaitingTap || watching) return
    watching = true
    const poke = (e: Event) => {
      const ee = e.target as HTMLElement | null
      if (!(ee instanceof HTMLInputElement)) return
      if (ee.type !== 'password' && !GOOD_TYPES.has(ee.type)) return
      if (!awaitingTap) return
      awaitingTap = false
      for (const nameText of ['focusin', 'click', 'keydown']) document.removeEventListener(nameText, poke, true)
      ipcRenderer.send(channelAskChoice)
    }
    for (const nameText of ['focusin', 'click', 'keydown']) document.addEventListener(nameText, poke, true)
  }

  // The site had several logins, the user chose one in the header plate: main sends it here.
  // Only main can send that (a channel in the isolated world, unavailable to the site).
  ipcRenderer.on(channelFill, (_e, zz: { login: string; password: string; origin: string } | null) => fill(zz))

  function fill(zz: { login: string; password: string; origin: string } | null): void {
    if (!zz || !zz.password || zz.origin !== location.origin || window !== window.top) return
    const passwords = ([...document.querySelectorAll('input[type=password]')] as HTMLInputElement[]).filter(visibleOne)
    const pp = passwords[0]
    if (!pp || pp.value) return // the user already typed something: we do not interrupt
    const ll = loginField(pp) ?? (() => {
      const root: ParentNode = pp.form ?? document
      const all = [...root.querySelectorAll('input')] as HTMLInputElement[]
      return all.slice(0, Math.max(0, all.indexOf(pp))).reverse().find((x) => GOOD_TYPES.has(x.type) && visibleOne(x)) ?? null
    })()
    // We set the value via the native setter and send input/change: otherwise React and Vue do not notice the fill and consider the field empty
    place(pp, zz.password)
    if (ll && !ll.value && zz.login) place(ll, zz.login)
    // A note for the future: a pair we filled in ourselves has no reason to be offered for saving a second time
    asked.add((zz.login || '') + '\u0000' + zz.password)
  }
  function place(field: HTMLInputElement, value: string): void {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    if (setter) setter.call(field, value); else field.value = value
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.dispatchEvent(new Event('change', { bubbles: true }))
  }

  // --- FIELD HINTS (the dropdown under a field) ---
  // WHY IT IS NOT IN THE PAGE. The list is drawn by OUR layer over the tab (main/autofill.ts). Here only listeners in
  // the isolated world: the site sees neither them nor a single extra element in the DOM: a hint inserted into the page
  // would be noticeable to the site script and would itself give the browser away. The list is only a hint for the user: a site
  // script can set focus (and the list will show), but cannot read anything from it: data goes into the page only after the user's click.
  let lastThing: HTMLInputElement | null = null
  const hide = () => { try { ipcRenderer.send(autofill.hide) } catch { /* the page is leaving */ } }
  document.addEventListener('focusin', (e) => {
    if (!e.isTrusted) return
    const ee = e.target
    if (!(ee instanceof HTMLInputElement) || ee.readOnly || ee.disabled) return
    const kind = fieldKind(ee)
    if (!kind || !visibleOne(ee)) return
    lastThing = ee
    const rr = ee.getBoundingClientRect()
    const passwordsCount = ([...(ee.form ?? document).querySelectorAll('input[type=password]')] as HTMLInputElement[]).filter(visibleOne).length
    // A "new" password field: the site said so itself (new-password) or it is a form with two fields: sign-up and password change
    const fresh = kind === 'password' && ((ee.getAttribute('autocomplete') || '').toLowerCase() === 'new-password' || passwordsCount >= 2)
    ipcRenderer.send(autofill.focus2, { kind, x: rr.left, y: rr.bottom, w: rr.width, h: rr.height, fresh, empty: !ee.value })
  }, true)
  // focusout does not hide at once: when our layer stands over the tab, the page loses window focus while the field stays active:
  // this is not "left the field". We hide only if no active input field remains.
  document.addEventListener('focusout', () => setTimeout(() => { if (!(document.activeElement instanceof HTMLInputElement)) hide() }, 0), true)
  document.addEventListener('keydown', (e) => { if (e.isTrusted && (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Escape' || e.key === 'Enter' || e.key === 'Tab')) hide() }, true)
  window.addEventListener('scroll', hide, true)
  window.addEventListener('resize', hide)
  window.addEventListener('pagehide', hide)
  // Commands from main: focus the needed field and select its content: then main inserts the text with REAL input
  // (webContents.insertText), and the page gets ordinary trusted input events, not forged ones as with dispatchEvent.
  ipcRenderer.on(autofill.page, (_e, kk: { token: string; what: 'current' | 'password'; n?: number }) => {
    let okFlag = false
    try {
      if (kk.what === 'current' && lastThing && lastThing.isConnected) { lastThing.focus(); lastThing.select?.(); okFlag = true }
      else if (kk.what === 'password') {
        const root: ParentNode = lastThing?.form ?? document
        const fields = ([...root.querySelectorAll('input[type=password]')] as HTMLInputElement[]).filter(visibleOne)
        const pp = fields[kk.n ?? 0]
        if (pp) { pp.focus(); pp.select?.(); okFlag = true }
      }
    } catch { /* the field disappeared */ }
    ipcRenderer.send(autofill.reply, kk.token, okFlag)
  })

  const start = () => { void fillIn() }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
  // Fields often appear later (the sign-in is drawn by a script). We look two more times rather than hold an observer: a MutationObserver on
  // the whole page on a weak machine costs more than two deferred attempts.
  setTimeout(start, 1200)
  setTimeout(start, 3500)
}
