// PIN for secrets: a quick lock on "show/copy password".
//
// WHAT THIS IS. Proxy passwords and site passwords are encrypted with DPAPI, the Windows account key. So whoever already
// sits at this machine under your account can read them. The PIN closes the QUICK path: open settings and
// press "show password" or "copy". Until the PIN is entered in this run, main does not fulfill such requests.
//
// WHAT THIS IS NOT, and it is written on screen. It is NOT encryption and NOT protection from whoever sits at the machine:
//   - autofill keeps working (it does not show the password, but fills it into its own site);
//   - the browser has developer tools;
//   - the file itself still opens with the Windows account key.
// Promising more is lying to the buyer.
//
// WHY A HASH AND NOT STORING THE PIN. So that a carried-off settings.json does not give the PIN away in words. The salt is per installation,
// iterations are few on purpose: four digits are brute-forced instantly anyway, and what protects here is not the hash strength
// but that without the PIN the interface does not give the secret.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Settings } from './settings'

export interface PinRecord { salt: string; hash2: string }

const count2 = (pin: string, salt: string): string => createHash('sha256').update(salt + '|' + pin).digest('hex')
const pure = (vv: unknown): string => (typeof vv === 'string' ? vv.replace(/\D/g, '').slice(0, 12) : '')

export class Pin {
  private detached = false
  constructor(private settings: Settings) {}

  has(): boolean { const zz = this.settings.get().pin; return !!zz?.salt && !!zz?.hash2 }
  /** Whether secrets may be shown now: there is no PIN at all or it is already entered in this run. */
  isOpen(): boolean { return !this.has() || this.detached }
  state(): { has: boolean; detached: boolean } { return { has: this.has(), detached: this.isOpen() } }

  /** Check the PIN and unlock until the end of the run. Comparison is timingSafeEqual: the PIN must not be guessable by response time. */
  detach(typing: unknown): boolean {
    const zz = this.settings.get().pin
    const pp = pure(typing)
    if (!zz?.salt || !zz?.hash2 || pp.length < 4) return false
    const aa = Buffer.from(count2(pp, zz.salt)), bb = Buffer.from(zz.hash2)
    if (aa.length !== bb.length || !timingSafeEqual(aa, bb)) return false
    this.detached = true
    return true
  }

  /**
   * Set or change the PIN. If a PIN is set, the old one is needed: otherwise anyone who reached settings would simply set
   * their own, and the lock would be worth nothing.
   */
  set(old: unknown, fresh: unknown): { ok: true } | { error: string } {
    const nn = pure(fresh)
    if (nn.length < 4) return { error: 'short' }
    if (this.has() && !this.detach(old)) return { error: 'old' }
    const salt = randomBytes(12).toString('hex')
    this.settings.set({ pin: { salt, hash2: count2(nn, salt) } })
    this.detached = true // just set: keeping it locked against itself is silly
    return { ok: true }
  }

  /** Remove the PIN entirely: only with the old PIN. */
  remove(old: unknown): { ok: true } | { error: string } {
    if (!this.has()) return { ok: true }
    if (!this.detach(old)) return { error: 'old' }
    this.settings.set({ pin: null })
    return { ok: true }
  }
}
