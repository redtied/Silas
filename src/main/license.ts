// Pro license: offline, by signature. Lives only in main: a page can be tampered with, so it gets the ready conclusion
// ("Pro until such-and-such date"), not the key and not the decision.
//
// The network does NOT go here. At all. The Worker may be down, may not exist: for someone who already paid, Pro must work, because
// everything needed for the check lies on their disk: the key in account.bin and the public key in the build. So this file has not a single
// "could not verify" state: the check either passes or not.
//
// The term ended: Pro goes dark, and that is all: neither profiles, nor themes, nor settings are deleted or blocked, the key stays
// (the screen says until what date it was valid).
//
// CLOCK. We compare the end date with the computer's clock, and it can be set back or can lie itself (a dead battery,
// dual boot with Linux). We store the last date seen; a jump back by more than a day and a half is a reason to say "the date
// looks strange", but NOT a reason to cut off access: punishing a person with a dead battery for the sake of protection that open source
// anyway strips out in one line is a bad trade. We count the term by the clock as it is.
import { app } from 'electron'
import { renameLegacyKeys } from '../shared/legacy-keys'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { LicenseState, KeyInputResult } from '../shared/pro'
import type { SilasAccount } from './silas-account'
import { verifyKey, numberHash } from './pro-key'
import { publicKeys } from './pay-config'

const ALLOWED_BACK = 36 * 3600_000 // a time zone change and clock shift give up to a day; a day and a half is no longer them
const WRITE_STEP = 3600_000 // we write the seen date no more than once an hour: it is not a log

export class License {
  private file = join(app.getPath('userData'), 'license-state.json') // only { seen: ms }; neither number nor key is here
  private seen = 0
  private cache: { number: string; hash: Buffer } | null = null
  private lastItem: LicenseState = { status: 'free', until: null, hasCheck: publicKeys.length > 0, strangeDate: false }
  /**
   * The plan changed: a key entered, a key expired, signed out. Subscribed to by index.ts, which updates headers and panels.
   * WITHOUT THIS it was: the user enters a purchased key, and the chat button does not appear in the header until the next action
   * that happens to redraw the tab state. From outside it looks like "bought and it doesn't work" (found by the test bench).
   */
  onChange2: (() => void) | null = null

  constructor(private account: SilasAccount) {
    try { if (existsSync(this.file)) this.seen = Math.max(0, +renameLegacyKeys(JSON.parse(readFileSync(this.file, 'utf8'))).seen || 0) } catch { /* we start from scratch */ }
    // The "Account" section reads the plan from the account state: we give the last computed date and do not recompute (scrypt)
    account.proUntil = () => (this.hasPro2() ? this.lastItem.until : null)
  }

  // scrypt costs ~50 ms, so we compute once per number and hold it in memory
  async hash(): Promise<Buffer | null> {
    const number = this.account.numberForDisplay()
    if (!number) { this.cache = null; return null }
    if (this.cache?.number !== number) this.cache = { number, hash: await numberHash(number) }
    return this.cache.hash
  }

  private hours(): { now: number; strangeOne: boolean } {
    const now = Date.now()
    const strangeOne = this.seen > 0 && now < this.seen - ALLOWED_BACK
    if (now > this.seen + WRITE_STEP) {
      this.seen = now
      try { writeFileSync(this.file, JSON.stringify({ seen: now })) } catch { /* it was not written: no trouble, we will write next time */ }
    }
    return { now, strangeOne }
  }

  async state(): Promise<LicenseState> {
    const { now, strangeOne } = this.hours()
    const base = { hasCheck: publicKeys.length > 0, strangeDate: strangeOne }
    const key = this.account.proKey2(), hash = await this.hash()
    if (!key || !hash) return this.remember({ status: 'free', until: null, ...base, strangeDate: false }) // without a key there is no point talking about the clock
    const rr = verifyKey(key, hash, publicKeys, now)
    if ('ok' in rr) return this.remember({ status: 'pro', until: rr.until, ...base })
    if (rr.error === 'term') return this.remember({ status: 'expired', until: rr.until ?? null, ...base })
    // The stored key stopped matching (a build without the public key, the signing key changed): an honest "Free", we do not erase the key:
    // with the next build it may fit again
    return this.remember({ status: 'free', until: null, ...base, strangeDate: false })
  }

  /** Remember the computed value and, if the plan changed, tell the interface (header and side panel). */
  private remember(ss: LicenseState): LicenseState {
    const changedOnes = this.lastItem.status !== ss.status || this.lastItem.until !== ss.until
    this.lastItem = ss
    if (changedOnes) { try { this.onChange2?.() } catch { /* the window is already gone */ } }
    return ss
  }

  // For future Pro features: synchronous, by the last check, but the term is checked against the clock on every call: Pro goes dark that very minute,
  // not at the next opening of settings
  hasPro2(): boolean { return this.lastItem.status === 'pro' && this.lastItem.until !== null && this.lastItem.until > Date.now() }

  // Key entry. We save only a key that is valid right now: a broken, foreign or expired one must not overwrite a working one.
  async enter(key: string): Promise<KeyInputResult> {
    const hash = await this.hash()
    if (!hash) return { error: 'source' }
    const rr = verifyKey(key, hash, publicKeys, Date.now())
    if (!('ok' in rr)) return rr
    // A key with a later date is already set: we do not replace it with a shorter one: the user pasted an old email, not gave up the subscription
    const was = await this.state()
    if (was.status === 'pro' && was.until !== null && was.until >= rr.until) return { ok: true, until: was.until }
    if (!await this.account.setProKey(key.replace(/[\s"'«»]/g, ''))) return { error: 'nostore' }
    await this.state()
    return { ok: true, until: rr.until }
  }
}
