// Profile sleep. Electron has no tab "discard", so sleep = close the profile's WebContents, remembering the address, title
// and scroll position of each tab; on return the tabs are created anew and loaded by address. The partition lies on disk and
// is untouched, so cookies, storage and account sign-ins survive sleep.
// THE HONEST LIMIT: an unfinished form on the page, an unplayed video and state the page kept only in
// memory are lost on sleep. That is why auto-sleep is long by default (30 minutes), not aggressive.
// Electron gives no cache limit per partition (only the global --disk-cache-size at launch), so instead of
// promising a limit there is auto-clearing of the cache for a profile that sleeps longer than a day.
import { session } from 'electron'
import type { SleepSettings } from '../shared/ipc'
import type { SleepingTabs } from './tabs'
import type { Windows } from './windows'
import type { Profiles } from './profiles'
import type { Place } from './disk'

const STEP_MS = 10_000 // how often we look at idleness and the day
const DAY_MS = 24 * 3600_000
const CACHE_LIMIT = 300 * 1048576 // bytes; above this the sleeping profile's cache is cleared at once

export class Sleep {
  private sleepers = new Map<number, SleepingTabs>()
  private cleaned = new Set<number>() // the cache was already cleared during this sleep period
  private timer: ReturnType<typeof setInterval> | undefined
  private inSleep = new Set<number>()
  private walking = false
  private limiting = false
  private limitAgain = false

  constructor(private tabList: Windows, private profiles: Profiles, private placeSpot: Place, private settings: () => SleepSettings) {
    tabList.sleep = this
    tabList.onProfileChange = () => { void this.limitLive().catch(() => console.warn('[sleep] profile limit check failed')) }
    this.timer = setInterval(() => { void this.walk().catch(() => console.warn('[sleep] periodic check failed')) }, STEP_MS)
    this.timer.unref?.()
  }

  // The window was closed: its profiles go "to sleep" the same way as on sleep, with all scroll positions
  put(id: number, ss: SleepingTabs): void { this.sleepers.set(id, ss); this.cleaned.delete(id); this.placeSpot.forget(id) }
  // Sleep data is taken by the tab when the profile wakes (not needed again)
  collect(id: number): SleepingTabs | undefined {
    const ss = this.sleepers.get(id)
    this.sleepers.delete(id); this.cleaned.delete(id)
    return ss
  }
  asleep(id: number): boolean { return this.sleepers.has(id) || !this.tabList.live().includes(id) }

  // Put a profile to sleep. The active one is never put to sleep
  async sleepNow(id: number): Promise<boolean> {
    if (this.inSleep.has(id) || this.tabList.activeProfiles().includes(id) || !this.tabList.live().includes(id)) return false
    this.inSleep.add(id)
    try {
      const ss = await this.tabList.detachTabs(id)
      if (!ss) return false
      this.sleepers.set(id, ss); this.cleaned.delete(id)
      this.placeSpot.forget(id)
      void this.placeSpot.profileCache(id).then(bb => {
        if (bb > CACHE_LIMIT && this.sleepers.get(id) === ss && !this.tabList.live().includes(id) && this.profiles.find(id)) return this.clearCache(id)
      }).catch(() => console.warn('[sleep] cache size unavailable'))
      return true
    } finally { this.inSleep.delete(id) }
  }
  async sleepAll(): Promise<number> {
    let n = 0
    for (const id of this.tabList.live()) if (await this.sleepNow(id)) n++
    return n
  }

  // Ceiling of live ones: when exceeded, the one least recently used falls asleep (except the active)
  async limitLive(): Promise<void> {
    if (this.limiting) { this.limitAgain = true; return }
    this.limiting = true
    try {
      do {
        this.limitAgain = false
        const tried = new Set<number>()
        for (;;) {
          const ceiling = Math.max(1, this.settings().ceiling), live = this.tabList.live()
          if (live.length <= ceiling) break
          const activeOnes = this.tabList.activeProfiles()
          const candidate = live.filter(id => !activeOnes.includes(id) && !tried.has(id)).sort((a,b) => this.tabList.used(a) - this.tabList.used(b))[0]
          if (candidate === undefined) break
          tried.add(candidate)
          // A loading/changed profile is not discardable yet; try another idle one.
          await this.sleepNow(candidate)
        }
      } while (this.limitAgain)
    } finally { this.limiting = false }
  }

  // Auto-sleep on idleness and auto-clearing the cache of long-sleeping ones
  private async walk(): Promise<void> {
    if (this.walking) return
    this.walking = true
    try {
      const nn = this.settings(), now = Date.now()
      if (nn.tabMinutes > 0) await this.tabList.sleepOldTabs(nn.tabMinutes)
      if (nn.minutes > 0) {
        for (const id of this.tabList.live()) {
          if (!this.tabList.activeProfiles().includes(id) && now - this.tabList.used(id) > nn.minutes * 60_000) await this.sleepNow(id)
        }
      }
      if (!nn.cacheCleaning) return
      for (const p of this.profiles.all()) {
        if (this.tabList.live().includes(p.id) || this.cleaned.has(p.id)) continue
        const ss = this.sleepers.get(p.id)?.sleptAt ?? p.lastSignIn ?? 0
        if (ss && now - ss > DAY_MS) {
          await this.clearCache(p.id)
          if (!this.tabList.live().includes(p.id)) this.cleaned.add(p.id)
        }
      }
    } finally { this.walking = false }
  }

  async clearCache(id: number): Promise<void> {
    try { const s = session.fromPartition(`persist:profile-${id}`); await s.clearCache(); await s.clearCodeCaches({}) } catch { console.error('[cache] was not cleared') }
    this.placeSpot.forget(id)
  }
  async clearSleepingCaches(): Promise<number> {
    const live = new Set(this.tabList.live())
    let n = 0
    for (const p of this.profiles.all()) if (!live.has(p.id)) { await this.clearCache(p.id); n++ }
    return n
  }
}
