// Action recording: the page part. Lives in the TAB's preload (an isolated world): listens to page events, turns them into steps and sends to main
// (main/recorder.ts). Enabled only at main's request: while there is no recording, the page gets not a single listener of ours.
//
// WHAT IS RECORDED: click, input into a field (the final value), Enter/Escape/Tab, scroll (when it stopped). What must NOT be recorded as typed:
// passwords, card numbers, one-time codes: instead of the value a "type it yourself" mark goes in: the recording lies in a file in plain text, and secrets must not be in it.
//
// SELECTOR. The shortest of the reliable ones: id, data-testid, aria-label, name, otherwise a path by tags with indexes. We check that it finds EXACTLY one
// element, otherwise we lengthen it. Sites with auto-generated ids (long numeric tails, random hashes) are skipped: such a selector breaks the next day.

import type { IpcRenderer } from 'electron'

interface Channels { ask: string; step: string; state: string }

// CSS quoted-string escaping: backslash, quote and control characters must all be escaped.
export function escapeCssString(value: string): string {
  let result = ''
  for (const ch of value) {
    const code = ch.codePointAt(0)!
    if (code === 0) result += '\uFFFD'
    else if (ch === '"' || ch === '\\') result += '\\' + ch
    else if (code < 0x20 || code === 0x7f) result += '\\' + code.toString(16) + ' '
    else result += ch
  }
  return result
}

export function attachRecorder(ipc: IpcRenderer, kk: Channels): void {
  let running = false
  let last = Date.now()
  const listeners: Array<[string, EventListener]> = []

  const extraId = (id: string): boolean => /\d{4,}|[a-f0-9]{8,}|:r[0-9a-z]+:/i.test(id) // random tails: react-id, hashes, long numbers
  const scr = (ss: string): string => (window.CSS && CSS.escape ? CSS.escape(ss) : ss.replace(/[^\w-]/g, '\\$&'))
  const one = (ss: string, expected: Element): boolean => { try { const matches = document.querySelectorAll(ss); return matches.length === 1 && matches[0] === expected } catch { return false } }

  function selector(ee: Element): string {
    const tag = ee.tagName.toLowerCase()
    if (ee.id && !extraId(ee.id) && one('#' + scr(ee.id), ee)) return '#' + scr(ee.id)
    for (const aa of ['data-testid', 'data-test', 'data-qa', 'aria-label', 'name', 'placeholder', 'title', 'alt']) {
      const zz = ee.getAttribute(aa)
      if (zz && zz.length < 60 && !extraId(zz)) { const ss = `${tag}[${aa}="${escapeCssString(zz)}"]`; if (one(ss, ee)) return ss }
    }
    // A path up the parents with the index among same-named siblings until the selector becomes unambiguous
    const parts: string[] = []
    let tt: Element | null = ee
    while (tt && tt !== document.documentElement && parts.length < 6) {
      const parentEl: Element | null = tt.parentElement
      const nameText = tt.tagName.toLowerCase()
      let part = nameText
      if (tt.id && !extraId(tt.id)) { parts.unshift('#' + scr(tt.id)); break }
      if (parentEl) { const sameName = Array.from(parentEl.children).filter((hh) => hh.tagName === tt!.tagName); if (sameName.length > 1) part += `:nth-of-type(${sameName.indexOf(tt) + 1})` }
      parts.unshift(part)
      const ss = parts.join(' > ')
      if (one(ss, ee)) return ss
      tt = parentEl
    }
    return parts.join(' > ')
  }

  // A field whose value must not be recorded
  function secretOne(ee: HTMLInputElement | HTMLTextAreaElement): boolean {
    const av = (ee.getAttribute('autocomplete') || '').toLowerCase()
    const nameText = `${ee.name || ''} ${ee.id || ''}`.toLowerCase()
    return (ee as HTMLInputElement).type === 'password' || /cc-|one-time-code|current-password|new-password/.test(av) || /pass|pwd|card|cvv|cvc|otp|token|secret|pin\b/.test(nameText)
  }

  // An element label for the reader of the recording: the user will later look at the code and must understand what button it is
  // value is taken ONLY from buttons (there it is the caption): for an input field value is what the user typed, and it must not get into the label (a password!)
  const signature = (ee: Element): string => {
    const button = ee instanceof HTMLInputElement && ['button', 'submit', 'reset'].includes(ee.type)
    return (((ee as HTMLElement).innerText || ee.getAttribute('aria-label') || ee.getAttribute('title') || (button ? (ee as HTMLInputElement).value : '') || '').trim().replace(/\s+/g, ' ')).slice(0, 40)
  }

  function submit(step: Record<string, unknown>): void {
    const now = Date.now()
    const pause = Math.min(4000, Math.max(0, now - last)) // the user's real pause, but no longer than four seconds: waiting for the server's answer is not dragged into the recording
    last = now
    try { ipc.send(kk.step, { ...step, pause }) } catch { /* the page is closing */ }
  }

  function listen(type: string, ff: (e: Event) => void, capture = true): void {
    const wrapper: EventListener = (e) => { try { ff(e) } catch { /* recording must not break the page */ } }
    window.addEventListener(type, wrapper, capture)
    listeners.push([type, wrapper])
  }

  let scrollTimer: ReturnType<typeof setTimeout> | null = null
  function enable(): void {
    if (running) return
    running = true
    last = Date.now()
    listen('click', (e) => {
      const cc = (e.target as Element | null)?.closest?.('a,button,input,select,textarea,label,summary,[role="button"],[role="link"],[role="menuitem"],[role="tab"],[onclick]') ?? (e.target as Element | null)
      if (!cc || !(cc instanceof Element)) return
      // A click on a text field is setting focus, the value will be recorded by "change"; the click itself is needed to get to the field on replay
      submit({ type: 'click', sel: selector(cc), label: signature(cc) })
    })
    listen('change', (e) => {
      const ee = e.target as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null
      if (!ee || !(ee instanceof Element)) return
      if (ee instanceof HTMLSelectElement) { submit({ type: 'select', sel: selector(ee), value: ee.value }); return }
      if (!(ee instanceof HTMLInputElement || ee instanceof HTMLTextAreaElement)) return
      if (ee instanceof HTMLInputElement && (ee.type === 'checkbox' || ee.type === 'radio')) return // the click is already recorded
      if (secretOne(ee)) { submit({ type: 'secret', sel: selector(ee), label: signature(ee) || ee.name || '' }); return }
      submit({ type: 'type', sel: selector(ee), value: ee.value.slice(0, 500) })
    })
    listen('keydown', (e) => {
      const k2 = e as KeyboardEvent
      if (!['Enter', 'Escape', 'Tab'].includes(k2.key)) return
      const ee = k2.target as Element | null
      if (!ee || !(ee instanceof Element)) return
      submit({ type: 'key', sel: selector(ee), key2: k2.key })
    })
    listen('scroll', () => {
      if (scrollTimer) clearTimeout(scrollTimer)
      scrollTimer = setTimeout(() => { submit({ type: 'scroll', y: Math.round(window.scrollY) }) }, 500)
    }, false)
  }

  function disable(): void {
    running = false
    if (scrollTimer) clearTimeout(scrollTimer)
    for (const [tt, ff] of listeners) window.removeEventListener(tt, ff, true)
    listeners.length = 0
  }

  ipc.on(kk.state, (_e, turnOn: boolean) => { if (turnOn) enable(); else disable() })
  // A new page (after navigation) was born during recording: main says "keep recording"
  void ipc.invoke(kk.ask).then((vv: boolean) => { if (vv) enable() }).catch(() => {})
}
