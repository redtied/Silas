// Silas account: one 16-digit number instead of an email and password (plan.md 8b). The number is both login and password, and what Pro will later be bound to.
//
// Where it lies: userData/account.bin under safeStorage (DPAPI), in the APP data, not a profile's. It is the key to the app, not to the accounts
// inside it. The number is NOWHERE else: not in profiles.json, not in exports, not in backups, not in logs (it is written neither to
// console.* nor to error texts), not in the fingerprint and tab preloads. Otherwise it would become a common sign linking all of a user's profiles.
// Next to it is account-state.json: ONLY the failed-attempt counter and "a number was once created", without the number itself.
//
// The number: 15 random digits (crypto.randomInt) + a Luhn check digit. The check digit is needed because there is no server and nobody to ask "is the number valid":
// a typo on entry on a new machine could otherwise not be caught. The price is 10^15 variants instead of 10^16, which does not affect guessing.
import { app, clipboard, dialog, type BaseWindow } from 'electron'
import { join } from 'node:path'
import { randomInt, timingSafeEqual } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, unlinkSync, copyFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { vaultAvailable, encrypt, decrypt, writeQueue } from './vault'
import type { AccountState, AccountResult } from '../shared/ipc'
import { renameLegacyKeys } from '../shared/legacy-keys'

export const checksum = (digits15: string): string => {
  // Luhn: doubling every second digit from the right, starting at the position before the check digit
  let sum = 0
  for (let i = 0; i < digits15.length; i++) {
    let dd = +digits15[digits15.length - 1 - i]
    if (i % 2 === 0) { dd *= 2; if (dd > 9) dd -= 9 }
    sum += dd
  }
  return String((10 - (sum % 10)) % 10)
}
export const numberValid = (nn: string) => /^\d{16}$/.test(nn) && checksum(nn.slice(0, 15)) === nn[15]
export const inGroups = (nn: string) => nn.replace(/(\d{4})(?=\d)/g, '$1 ')
// Spaces, hyphens and their typographic twins (copying from notes/Word brings an en dash and a non-breaking space)
const clear = (ss: unknown) => String(ss ?? '').replace(/[\s\-‐-―−]/g, '')

const PAUSE_MAX = 60 // seconds: 1, 2, 4, 8 ... and a ceiling, so an honest user does not wait forever

export class SilasAccount {
  private numberFile = join(app.getPath('userData'), 'account.bin')
  // The Pro key ALSO lives in its own file. It is signed for the number and is useless without it, and a re-entered number (new install, an unreadable account.bin)
  // used to overwrite account.bin and silently drop the paid key. Twice (2026-12-05). Now the key survives any of that, and is checked against the number as always.
  private proFile = join(app.getPath('userData'), 'pro-key.bin')
  private stateFile = join(app.getPath('userData'), 'account-state.json')
  private oldFile = join(app.getPath('userData'), 'account.json') // the previous version stored the number in plain text
  private number: string | null = null
  private pro: string | null = null
  private signedIn_ = false
  private awaits: string | null = null // a created but not yet confirmed number: only in memory
  private state = { was: false, errors: 0, do: 0 }

  constructor() {
    try { if (existsSync(this.stateFile)) { const j = renameLegacyKeys(JSON.parse(readFileSync(this.stateFile, 'utf8'))); this.state = { was: j.was === true, errors: Math.max(0, Math.min(20, +j.errors || 0)), do: +j.do || 0 } } } catch { /* we start from scratch */ }
  }

  // Once at start, BEFORE the first window (index.ts): decryption is asynchronous (vault.ts), and the sign-in screen decides "create or sign in"
  // by whether there is a saved number. If the window opened earlier, a user with a number would be offered to create a new one.
  async load(): Promise<void> {
    await this.migrateOld()
    await this.read()
  }

  // The previous version put the number in account.json in plain text. We move it under safeStorage and erase the file: there must be no second copy.
  private async migrateOld(): Promise<void> {
    if (!existsSync(this.oldFile)) return
    let moved = true
    try {
      const j = renameLegacyKeys(JSON.parse(readFileSync(this.oldFile, 'utf8'))) as { number?: string; pro?: { kluch?: string } }
      if (typeof j.number === 'string' && numberValid(j.number) && vaultAvailable() && !existsSync(this.numberFile)) {
        this.number = j.number; this.pro = typeof j.pro?.kluch === 'string' ? j.pro.kluch : null
        moved = await this.writeNumber()
      }
      if (j.number) this.state.was = true
    } catch { /* the file is broken: we just remove it */ }
    this.number = null; this.pro = null
    // We erase the old file only if the number really landed in the new one: the write is now asynchronous and may fail,
    // and erasing the only copy of the number would take paid Pro away from the user.
    if (moved) try { unlinkSync(this.oldFile) } catch { /* already gone */ }
    this.writeState()
  }

  private async read(): Promise<void> {
    this.number = null; this.pro = null
    try {
      if (!existsSync(this.numberFile) || !vaultAvailable()) return
      const rr = await decrypt(await readFile(this.numberFile))
      const j = renameLegacyKeys(JSON.parse(rr.text)) as { number?: string; pro?: string }
      if (typeof j.number === 'string' && numberValid(j.number)) {
        this.number = j.number; this.pro = typeof j.pro === 'string' ? j.pro : await this.readProFile(); this.state.was = true
        // As in Mullvad: the number is entered ONCE per device. Asking for it on every launch is not protection but irritation:
        // it already lies in account.bin, encrypted with this Windows user's key, and whoever sits at the machine will read it
        // anyway. The sign-in screen stays where it makes sense: a new device and "Sign out" (it erases the number).
        this.signedIn_ = true
        this.state = { was: true, errors: 0, do: 0 }
        this.writeState()
        if (this.pro && !existsSync(this.proFile)) await this.writeProFile(this.pro) // a key that only lived in account.bin gets its own copy
        if (rr.reEncrypt) await this.writeNumber()
      }
    } catch { console.error('[account] account.bin was not read') } // we do not print the reason: a piece of content could be in it
  }
  private async readProFile(): Promise<string | null> {
    try {
      if (!existsSync(this.proFile) || !vaultAvailable()) return null
      const rr = await decrypt(await readFile(this.proFile))
      const j = renameLegacyKeys(JSON.parse(rr.text)) as { key?: string }
      return typeof j.key === 'string' && j.key.length > 20 ? j.key : null
    } catch { return null }
  }
  private async writeProFile(key: string | null): Promise<void> {
    try {
      if (!key) { try { unlinkSync(this.proFile) } catch { /* none */ } return }
      if (vaultAvailable()) await writeFile(this.proFile, await encrypt(JSON.stringify({ key })))
    } catch { console.error('[account] the Pro key file was not written') }
  }
  // true means the number landed on disk. We wait for the write itself, not "put in the queue": whether the user is let further depends on the answer
  // (confirm/sign in): saying "done" and losing the number on a disk failure is not allowed.
  private enqueue = writeQueue('account.bin')
  private writeNumber(): Promise<boolean> {
    if (!this.number || !vaultAvailable()) return Promise.resolve(false)
    const snapshot = JSON.stringify({ number: this.number, ...(this.pro ? { pro: this.pro } : {}) })
    return this.enqueue(async () => {
      // The file holds the paid Pro key: before overwriting we keep the previous copy next to it (one generation), so that a bad write or a bad read
      // of the old format can never silently cost the user their subscription (it happened once: a re-sign-in overwrote the key).
      try { if (existsSync(this.numberFile)) copyFileSync(this.numberFile, this.numberFile + '.prev') } catch { /* no copy: we still write */ }
      await writeFile(this.numberFile, await encrypt(snapshot))
    })
  }
  private writeState(): void { try { writeFileSync(this.stateFile, JSON.stringify(this.state)) } catch { console.error('[account] the state was not written') } }

  signedIn(): boolean { return this.signedIn_ }
  screenState(): AccountState {
    const sec = Math.max(0, Math.ceil((this.state.do - Date.now()) / 1000))
    const mode = this.signedIn_ ? 'ok' : this.number || this.state.was ? 'signIn' : 'create'
    const proUntil = this.signedIn_ ? this.proUntil() : null
    return { mode, hasNumber: !!this.number, proUntil, wait2: sec }
  }
  numberForDisplay(): string | null { return this.signedIn_ ? this.number : null }

  // The Pro key lies in the same account.bin as the number: it is signed for this number and meaningless without it, and "Sign out" and a number change
  // must take it away together with the number. The key is verified not by the account but by license.ts: here it arrives already verified.
  proUntil: () => number | null = () => null // supplied by license.ts: the last computed end date
  proKey2(): string | null { return this.signedIn_ ? this.pro : null }
  async setProKey(key: string | null): Promise<boolean> {
    if (!this.signedIn_ || !this.number) return false
    const previous = this.pro
    this.pro = key
    if (await this.writeNumber()) { await this.writeProFile(key); return true }
    this.pro = previous
    return false
  }

  // 15 digits from crypto.randomInt: not from time, not from a counter, not from a hash: a predictable number would mean someone else's paid Pro
  newNumber(): string {
    let ss = ''
    for (let i = 0; i < 15; i++) ss += String(randomInt(0, 10))
    return ss + checksum(ss)
  }
  // The number is born in main and waits in memory. It is saved only after the user has entered its last four digits (confirm()):
  // the check is here and not on the page, so it cannot be skipped
  create(): string { this.awaits = this.newNumber(); return this.awaits }

  async confirm(typing: unknown): Promise<AccountResult> {
    if (!this.awaits) return { error: 'nopending' }
    const ch = clear(typing)
    if (ch !== this.awaits.slice(12)) return { error: 'last4' }
    if (!vaultAvailable()) return { error: 'nostore' }
    if (this.number !== this.awaits) this.pro = await this.readProFile() // a key for another number will simply not verify; we never throw a paid key away
    this.number = this.awaits; this.awaits = null
    if (!await this.writeNumber()) { this.number = null; return { error: 'nostore' } }
    this.signedIn_ = true; this.state = { was: true, errors: 0, do: 0 }; this.writeState()
    return { ok: true }
  }

  // Sign-in. If a number is saved, we compare with it, a wrong one is slowed with a growing pause (1, 2, 4 ... seconds), otherwise it would be brute-forced by a script.
  // The pause is counted here and stored on disk: the page cannot get around it, and a restart does not reset it. If nothing is saved (after "Sign out" or on a new
  // machine) we accept any number with a valid check digit: there is nothing to check against, and the number will later be checked only by the Pro key's signature.
  async signIn(typing: unknown): Promise<AccountResult> {
    const now = Date.now()
    if (now < this.state.do) return { error: 'pause', wait2: Math.ceil((this.state.do - now) / 1000) }
    const nn = clear(typing)
    if (!/^\d{16}$/.test(nn)) return { error: 'format' }
    if (!numberValid(nn)) return { error: 'typo' } // cannot mismatch a real one: no penalty is charged
    if (this.number) {
      const aa = Buffer.from(nn), bb = Buffer.from(this.number)
      if (aa.length !== bb.length || !timingSafeEqual(aa, bb)) {
        this.state.errors = Math.min(this.state.errors + 1, 20)
        const pause = Math.min(PAUSE_MAX, 2 ** (this.state.errors - 1))
        this.state.do = now + pause * 1000
        this.writeState()
        return { error: 'wait', wait2: pause }
      }
    } else {
      if (!vaultAvailable()) return { error: 'nostore' }
      this.number = nn; this.pro = await this.readProFile() // the saved key comes back with the number (it is checked against it anyway)
      if (!await this.writeNumber()) { this.number = null; return { error: 'nostore' } }
    }
    this.signedIn_ = true; this.state = { was: true, errors: 0, do: 0 }; this.writeState()
    return { ok: true }
  }

  // "Sign out": the number is forgotten (the file is erased), the sign-in screen returns. Profiles and their data are not touched
  signOut(): void {
    this.number = null; this.pro = null; this.signedIn_ = false; this.awaits = null
    try { unlinkSync(this.numberFile) } catch { /* there was none */ }
    this.state = { was: true, errors: 0, do: 0 }; this.writeState()
  }

  private text(what: 'current' | 'new'): string | null { return what === 'new' ? this.awaits : this.numberForDisplay() }
  copy(what: 'current' | 'new'): boolean {
    const nn = this.text(what)
    if (!nn) return false
    clipboard.writeText(inGroups(nn))
    return true
  }
  async toFile(what: 'current' | 'new', win?: BaseWindow): Promise<'ok' | 'cancel' | 'error'> {
    const nn = this.text(what)
    if (!nn) return 'error'
    const opts = { defaultPath: join(app.getPath('documents'), 'silas-number.txt'), filters: [{ name: 'Text', extensions: ['txt'] }] }
    const rr = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
    if (rr.canceled || !rr.filePath) return 'cancel'
    try { writeFileSync(rr.filePath, `Silas\r\n${inGroups(nn)}\r\n`); return 'ok' } catch { return 'error' }
  }
}
