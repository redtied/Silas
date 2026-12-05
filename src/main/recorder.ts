// Action recording (Pro): the user turns on recording, does their thing in the page, stops, and gets a ready scenario (main/scripts.ts) that can be
// run with a button. This is not a bot or a schedule: the recording is made ONLY on a press, and the replay only on a press (see scripts.ts for why).
//
// WHAT COMES OUT. Plain JS: find an element by selector, click, type, scroll. Pauses are those the user had (up to 4 seconds), so the replay
// does not look like a machine rhythm. Passwords, cards and codes are NOT recorded: in their place a comment "type it yourself".
//
// THE HONEST LIMIT. A scenario lives in ONE page: after navigating to another address the page is born anew, and the old script dies with it. So
// the recording is cut into parts at navigations, and each part is saved as a separate scenario ("... part 1", "... part 2"): they must be run in order, each on its own page.
import type { WebContents } from 'electron'
import { CH } from '../shared/ipc'
import { tr } from '../shared/i18n'
import type { Scripts } from './scripts'

type Step = { type: string; pause: number; sel?: string; label?: string; value?: string; key2?: string; y?: number }
interface Entry { wc: WebContents; profile: number; segments: Step[][]; addresses: string[]; start2: number }

const MAX_STEPS = 400

export class Recorder {
  private record: Entry | null = null
  /** The state changed (turned on or stopped): the header will redraw. Supplied by the window. */
  onChange: (() => void) | null = null
  private onNavigate = (): void => {}

  constructor(private scripts: Scripts) {}

  running(): boolean { return !!this.record }
  /** The window in whose page the recording runs (the header shows the icon only for it). */
  owner2(): WebContents | null { return this.record?.wc ?? null }
  /** The page asks at birth: "am I being recorded?" */
  isRecording(wc: WebContents): boolean { return !!this.record && this.record.wc === wc }

  start(wc: WebContents, profile: number): { ok: true } | { error: string } {
    if (this.record) return { error: tr('rec.already') }
    if (wc.isDestroyed()) return { error: tr('m.scripts.pageClosed') }
    const url = wc.getURL()
    if (!/^https?:/i.test(url)) return { error: tr('rec.onlyWeb') }
    this.record = { wc, profile, segments: [[]], addresses: [url], start2: Date.now() }
    // Navigation to another address = a new page = a new scenario part
    this.onNavigate = () => {
      const zz = this.record
      if (!zz || zz.wc.isDestroyed()) return
      const address = zz.wc.getURL()
      if (!/^https?:/i.test(address)) return
      if (zz.addresses[zz.addresses.length - 1] === address) return
      zz.segments.push([]); zz.addresses.push(address)
    }
    wc.on('did-navigate', this.onNavigate)
    wc.once('destroyed', () => { if (this.record?.wc === wc) this.reset() })
    this.dispatch(true)
    this.onChange?.()
    return { ok: true }
  }

  /** A step from the page. We accept only from the recorded tab and only known kinds. */
  step(wc: WebContents, sh: unknown): void {
    const zz = this.record
    if (!zz || zz.wc !== wc || !sh || typeof sh !== 'object') return
    const hh = sh as Record<string, unknown>
    const type = typeof hh.type === 'string' ? hh.type : ''
    if (!['click', 'type', 'select', 'secret', 'key', 'scroll'].includes(type)) return
    const segment = zz.segments[zz.segments.length - 1]
    if (segment.length >= MAX_STEPS) return
    const line = (vv: unknown, maxVal: number): string | undefined => (typeof vv === 'string' ? vv.slice(0, maxVal) : undefined)
    segment.push({
      type, pause: Number.isFinite(hh.pause) ? Math.min(4000, Math.max(0, Number(hh.pause))) : 0,
      sel: line(hh.sel, 300), label: line(hh.label, 60), value: line(hh.value, 500), key2: line(hh.key2, 12),
      y: Number.isFinite(hh.y) ? Number(hh.y) : undefined,
    })
  }

  /** Stop and save. Returns the names of the saved scenarios. */
  stopFn(): { names: string[] } | { error: string } {
    const zz = this.record
    if (!zz) return { error: tr('rec.none') }
    const segments = zz.segments.map((ss, i) => ({ steps: ss, address: zz.addresses[i] })).filter((ss) => ss.steps.length)
    this.reset()
    if (!segments.length) return { error: tr('rec.empty') }
    const dd = new Date(zz.start2)
    const two = (n: number) => String(n).padStart(2, '0')
    const base = `Recording ${two(dd.getDate())}.${two(dd.getMonth() + 1)} ${two(dd.getHours())}:${two(dd.getMinutes())}`
    const names: string[] = []
    segments.forEach((ss, i) => {
      const nameText = segments.length > 1 ? `${base} p.${i + 1}` : base
      const rr = this.scripts.write(nameText, isCode(ss.steps, ss.address, i + 1, segments.length))
      if ('ok' in rr) names.push(nameText)
    })
    return names.length ? { names } : { error: tr('rec.notSaved') }
  }

  private reset(): void {
    const zz = this.record
    this.record = null
    if (zz && !zz.wc.isDestroyed()) { try { zz.wc.removeListener('did-navigate', this.onNavigate) } catch { /* no */ } this.dispatch(false, zz.wc) }
    this.onChange?.()
  }

  private dispatch(turnOn: boolean, wc?: WebContents): void {
    const cc = wc ?? this.record?.wc
    if (cc && !cc.isDestroyed()) cc.send(CH.recState, turnOn)
  }
}

const q = (ss: string): string => JSON.stringify(ss)

function isCode(steps: Step[], address: string, number: number, total: number): string {
  const lines: string[] = [
    `// Recorded actions${total > 1 ? `, part ${number} of ${total}` : ''}. Run it on this page: ${address.slice(0, 100)}`,
    `// Edit freely: it is plain JS. The pauses are the ones you made while recording.`,
    `const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))`,
    `const find = async (selector, wait = 8000) => { const t0 = Date.now(); for (;;) { const el = document.querySelector(selector); if (el) return el; if (Date.now() - t0 > wait) throw new Error('element not found: ' + selector); await pause(150) } }`,
    `const typeInto = (el, value) => { const desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value'); if (desc && desc.set) desc.set.call(el, value); else el.value = value; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })) }`,
    ``,
  ]
  for (const sh of steps) {
    // Semicolons are mandatory: a line that starts with a parenthesis would otherwise glue onto the previous line as one call (caught by the replay test)
    if (sh.pause >= 150) lines.push(`await pause(${Math.round(sh.pause)});`)
    const ss = sh.sel ? q(sh.sel) : '""'
    const oo = sh.label ? ` // ${sh.label.replace(/[\r\n]+/g, ' ')}` : ''
    if (sh.type === 'click') lines.push(`(await find(${ss})).click();${oo}`)
    else if (sh.type === 'type') lines.push(`typeInto(await find(${ss}), ${q(sh.value ?? '')});`)
    else if (sh.type === 'select') lines.push(`typeInto(await find(${ss}), ${q(sh.value ?? '')});`)
    else if (sh.type === 'secret') lines.push(`// FILL IN YOURSELF: the field "${(sh.label || 'password').replace(/[\r\n]+/g, ' ')}" (${sh.sel ?? ''}) is not recorded: passwords and codes are never stored in scripts`)
    else if (sh.type === 'key') lines.push(`(await find(${ss})).dispatchEvent(new KeyboardEvent('keydown', { key: ${q(sh.key2 ?? 'Enter')}, bubbles: true }));`)
    else if (sh.type === 'scroll') lines.push(`window.scrollTo({ top: ${Math.round(sh.y ?? 0)}, behavior: 'smooth' });`)
  }
  lines.push(`return 'done: ${steps.length} steps'`)
  return lines.join('\n')
}

