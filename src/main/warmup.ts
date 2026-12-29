import { isTrustedStartSender } from './internal-page'
// Profile warm-up (Pro): the profile itself walks sites the way a person does: opens, waits, scrolls, watches, closes. So a new profile gets history, cookies and
// the "trace" of a normal user before its first working day, instead of an emptiness that itself looks suspicious.
//
// TWO MODES.
//  - One run (days = 1): a single pass over the list right now, in a profile that is already open in a window.
//  - A PLAN (days > 1): "N days, M sessions a day, K minutes each, only during the active hours". The plan is kept on disk and a scheduler (once a minute) starts
//    the next session at a random moment inside the active hours; if the profile is not open in a window, a window is opened for the session and closed after it.
//    The plan lives while the browser is running: a closed browser warms nothing (it says so on the screen).
//
// HOW IT IS DONE. These are ordinary background TABS of the same profile (tabs.create): so with the fingerprint spoof, the profile proxy and
// the blocker, exactly as in manual work. There is no separate "invisible browser": it would go with someone else's fingerprint.
// DELIBERATE LIMIT: warm-up only BROWSES (opens, scrolls, watches, pauses). It does not like, comment, follow or post, and does not sign in. Automatic engagement
// from many accounts is platform manipulation, and the browser is not going to be a tool for it.
import { app, ipcMain } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CH } from '../shared/ipc'
import { renameLegacyKeys } from '../shared/legacy-keys'
import type { Windows, SilasWindow } from './windows'

export const DEFAULT_SITES = [
  'https://www.wikipedia.org/', 'https://news.ycombinator.com/', 'https://www.bbc.com/', 'https://www.reddit.com/',
  'https://www.imdb.com/', 'https://stackoverflow.com/', 'https://www.nytimes.com/', 'https://www.weather.com/',
  'https://www.amazon.com/', 'https://github.com/', 'https://www.youtube.com/', 'https://www.theguardian.com/',
]

/** Feed sites (TikTok, Instagram…) are warmed differently: a feed is not "read", it is watched: long stays, swipes to the next item, pauses on an item. */
export const SOCIAL_SITES = ['https://www.tiktok.com/', 'https://www.instagram.com/', 'https://www.youtube.com/shorts', 'https://x.com/', 'https://www.reddit.com/', 'https://www.facebook.com/', 'https://www.pinterest.com/']
const FEED_HOSTS = ['tiktok.com', 'instagram.com', 'facebook.com', 'x.com', 'twitter.com', 'reddit.com', 'pinterest.com', 'youtube.com']
const SWIPE_HOSTS = ['tiktok.com', 'youtube.com'] // vertical one-item feeds: the next item is the Down arrow
const hostIn = (host: string, list: string[]) => list.some((d) => host === d || host.endsWith('.' + d))

interface Move { stopFn: boolean; done2: number; total: number; now: string; end: boolean }
const pause = (ms: number) => new Promise((okFlag) => setTimeout(okFlag, ms))
const randomly = (since: number, until: number) => since + Math.random() * (until - since)
const clamp = (v: unknown, lo: number, hi: number, fallback: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback }

/** We accept only http(s), no more than 20 addresses, without duplicates: the list comes from the page and cannot be trusted. */
export function goodSites(vv: unknown): string[] {
  if (!Array.isArray(vv)) return []
  const output: string[] = []
  for (const ss of vv) {
    if (typeof ss !== 'string' || ss.length > 300) continue
    try { const u = new URL(ss.trim()); if ((u.protocol === 'https:' || u.protocol === 'http:') && !output.includes(u.href)) output.push(u.href) } catch { /* not an address */ }
    if (output.length >= 20) break
  }
  return output
}

export interface PlanOptions { days: number; perDay: number; minutes: number; hourFrom: number; hourTo: number }
interface Plan extends PlanOptions { profile: number; sites: string[]; startedAt: number; done: number; nextAt: number; finished: boolean }
const DEFAULT_PLAN: PlanOptions = { days: 1, perDay: 1, minutes: 10, hourFrom: 9, hourTo: 23 }

export function cleanOptions(vv: unknown): PlanOptions {
  const o = (vv && typeof vv === 'object' ? vv : {}) as Record<string, unknown>
  const hourFrom = clamp(o.hourFrom, 0, 23, DEFAULT_PLAN.hourFrom)
  const hourTo = clamp(o.hourTo, 1, 24, DEFAULT_PLAN.hourTo)
  return { days: clamp(o.days, 1, 30, 1), perDay: clamp(o.perDay, 1, 8, 1), minutes: clamp(o.minutes, 3, 90, 10), hourFrom, hourTo: hourTo > hourFrom ? hourTo : Math.min(24, hourFrom + 1) }
}

/** The hour (0-23) in a time zone; the profile's own zone when it is known, otherwise the machine's. */
function hourIn(tz: string | undefined): number {
  try { return Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', ...(tz ? { timeZone: tz } : {}) }).format(new Date())) } catch { return new Date().getHours() }
}

export class Warmup {
  private running = new Map<number, Move>()
  private plans = new Map<number, Plan>()
  private file = join(app.getPath('userData'), 'warmup-plans.json')
  private busy = new Set<number>()

  constructor(private windows: Windows) {
    this.load()
    const isOurs = (e: Electron.IpcMainInvokeEvent) => isTrustedStartSender(e)
    ipcMain.handle(CH.warmupStart, (e, id: unknown, sites: unknown, options: unknown) => {
      if (!isOurs(e) || !Number.isInteger(id)) return { error: 'bad' }
      if (!this.windows.hasPro()) return { error: 'pro' }
      const opts = cleanOptions(options)
      if (opts.days > 1 || opts.perDay > 1) return this.startPlan(id as number, goodSites(sites), opts)
      return this.launch(id as number, goodSites(sites), opts.minutes * 60_000)
    })
    ipcMain.handle(CH.warmupStop, (e, id: unknown) => {
      if (isOurs(e) && Number.isInteger(id)) { const hh = this.running.get(id as number); if (hh) hh.stopFn = true; this.plans.delete(id as number); this.save() }
      return { ok: true }
    })
    ipcMain.handle(CH.warmupState, (e, id: unknown) => {
      const pid = isOurs(e) && Number.isInteger(id) ? (id as number) : -1
      const hh = this.running.get(pid), pl = this.plans.get(pid)
      const plan = pl ? { day: Math.min(pl.days, Math.floor((Date.now() - pl.startedAt) / 86_400_000) + 1), days: pl.days, done: pl.done, total: pl.days * pl.perDay, nextAt: pl.nextAt } : null
      return hh ? { running: !hh.end, done2: hh.done2, total: hh.total, now: hh.now, plan } : { running: false, done2: 0, total: 0, now: '', plan }
    })
    // The scheduler: once a minute, cheap. It starts a session of a plan whose time has come.
    const timer = setInterval(() => { void this.tick() }, 60_000)
    timer.unref?.()
  }

  private load(): void {
    try {
      if (!existsSync(this.file)) return
      const j = renameLegacyKeys(JSON.parse(readFileSync(this.file, 'utf8'))) as Plan[]
      for (const p of Array.isArray(j) ? j : []) if (Number.isInteger(p?.profile) && !p.finished) this.plans.set(p.profile, { ...p, ...cleanOptions(p), sites: goodSites(p.sites) })
    } catch { /* a broken file: no plans */ }
  }
  private save(): void { try { writeFileSync(this.file, JSON.stringify([...this.plans.values()])) } catch { /* not written: the plan lives in memory */ } }

  private startPlan(profile: number, sites: string[], opts: PlanOptions): { ok?: true; error?: string } {
    const plan: Plan = { ...opts, profile, sites: sites.length ? sites : DEFAULT_SITES, startedAt: Date.now(), done: 0, nextAt: Date.now() + randomly(20_000, 90_000), finished: false }
    this.plans.set(profile, plan); this.save()
    return { ok: true }
  }

  /** When the next session of a plan should start: spread the day's sessions over the active hours, with a random jitter, never at the same minute. */
  private scheduleNext(p: Plan, tz?: string): void {
    const span = (p.hourTo - p.hourFrom) * 3_600_000
    const gap = span / p.perDay
    let at = Date.now() + gap * randomly(0.6, 1.4)
    // Out of the active hours: the next day's start plus up to an hour and a half
    const hourAt = (t: number) => { const d = new Date(t); return Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', ...(tz ? { timeZone: tz } : {}) }).format(d)) }
    for (let guard = 0; guard < 48 && (hourAt(at) < p.hourFrom || hourAt(at) >= p.hourTo); guard++) at += 30 * 60_000
    p.nextAt = at
  }

  private async tick(): Promise<void> {
    if (!this.windows.hasPro()) return
    for (const p of [...this.plans.values()]) {
      if (p.finished || Date.now() < p.nextAt || this.busy.has(p.profile)) continue
      const tz = this.windows.shared.profiles.find(p.profile)?.proxyGeo?.tz
      const h = hourIn(tz)
      if (h < p.hourFrom || h >= p.hourTo) { p.nextAt = Date.now() + 15 * 60_000; continue }
      this.busy.add(p.profile)
      void this.runPlanned(p).finally(() => this.busy.delete(p.profile))
      break // one session at a time: the machine and the user's attention are not for a dozen windows at once
    }
  }

  private async runPlanned(p: Plan): Promise<void> {
    let opened: SilasWindow | null = null
    try {
      let tabList = this.windows.list.map((oo) => oo.tabList).find((vv) => vv.activeProfileId() === p.profile)
      if (!tabList) {
        // The profile is not open anywhere: we open a window just for this session (it is closed afterwards; the profile's data stays)
        opened = this.windows.create({ startProfile: p.profile, bounds: { width: 1100, height: 760 }, maximized: false })
        await pause(4000)
        tabList = opened.tabList
      }
      const turn: Move = { stopFn: false, done2: 0, total: 0, now: '', end: false }
      try { await this.session(tabList, p.profile, p.sites, p.minutes * 60_000, turn) } finally { turn.end = true; turn.now = '' }
      p.done++
      if (p.done >= p.days * p.perDay || Date.now() - p.startedAt > (p.days + 1) * 86_400_000) { p.finished = true; this.plans.delete(p.profile) } else this.scheduleNext(p, this.windows.shared.profiles.find(p.profile)?.proxyGeo?.tz)
      this.save()
    } catch { p.nextAt = Date.now() + 30 * 60_000 } finally {
      if (opened) { try { await this.windows.closeWindow(opened) } catch { /* already closed */ } }
    }
  }

  private launch(profile: number, sites: string[], budgetMs: number): { ok?: true; error?: string } {
    if (this.running.get(profile) && !this.running.get(profile)!.end) return { error: 'busy' }
    const list = sites.length ? sites : DEFAULT_SITES
    const tabList = this.windows.list.map((oo) => oo.tabList).find((vv) => vv.activeProfileId() === profile)
    if (!tabList) return { error: 'open' } // a single run needs the profile open in a window (a plan opens one itself)
    const turn: Move = { stopFn: false, done2: 0, total: list.length, now: '', end: false }
    this.running.set(profile, turn)
    void this.session(tabList, profile, list, budgetMs, turn).finally(() => { turn.end = true; turn.now = '' })
    return { ok: true }
  }

  /** One session: a few sites from the list (random order), the time budget split between them; feeds get more of it. */
  private async session(tabList: SilasWindow['tabList'], profile: number, list: string[], budgetMs: number, turn: Move): Promise<void> {
    this.running.set(profile, turn)
    // We shuffle the order: the same route across different profiles would itself be a tell
    const order = [...list].sort(() => Math.random() - 0.5).slice(0, Math.max(2, Math.min(list.length, Math.round(budgetMs / 150_000))))
    turn.total = order.length
    const weights = order.map((u) => { try { return hostIn(new URL(u).hostname, FEED_HOSTS) ? 2.5 : 1 } catch { return 1 } })
    const sum = weights.reduce((a, b) => a + b, 0)
    for (let i = 0; i < order.length; i++) {
      if (turn.stopFn) break
      const url = order[i]
      let host = ''
      try { host = new URL(url).hostname } catch { /* skipped below */ }
      turn.now = host
      let tid = -1
      try {
        tid = tabList.create(url, profile, false)
        const feed = hostIn(host, FEED_HOSTS)
        const stay = Math.max(12_000, (budgetMs * weights[i]) / sum * randomly(0.8, 1.2))
        const until = Date.now() + stay
        await pause(randomly(4000, 7000)) // the page loads and is "read"
        while (Date.now() < until && !turn.stopFn) {
          const wc = tabList.pageById(tid)
          if (!wc) break
          const x = Math.round(randomly(250, 700)), y = Math.round(randomly(200, 500))
          wc.sendInputEvent({ type: 'mouseMove', x, y }) // the cursor lives on the page, not frozen in one point
          if (feed && hostIn(host, SWIPE_HOSTS) && Math.random() < 0.7) {
            // next item: watch it for 4-18 s (sometimes to the end), occasionally go back one
            const key = Math.random() < 0.12 ? 'Up' : 'Down'
            wc.sendInputEvent({ type: 'keyDown', keyCode: key }); wc.sendInputEvent({ type: 'keyUp', keyCode: key })
            await pause(randomly(4000, 18_000))
          } else {
            const sign = Math.random() < 0.15 ? 1 : -1 // sometimes a little back up
            wc.sendInputEvent({ type: 'mouseWheel', x, y, deltaX: 0, deltaY: sign * Math.round(randomly(150, 550)) })
            await pause(feed ? randomly(2500, 9000) : randomly(1800, 4200))
          }
        }
      } catch { /* the site did not open: we go on */ }
      if (tid >= 0) { try { tabList.close(tid) } catch { /* already closed */ } }
      turn.done2++
      await pause(randomly(1500, 6000)) // between sites a person is not instant
    }
  }
}
