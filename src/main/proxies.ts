// Proxy library: userData/proxies.json. Passwords go through safeStorage, each encrypted separately and stored in this same
// file as a base64 string (they do not go to the UI or logs; only the fact "has a password" is given out).
// List import parses the format in which proxies are sold: host:port:login:password line by line.
import { app } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { vaultAvailable, encrypt, decrypt, writeQueue } from './vault'
import type { Proxy, ProxyType, Geo, ProxyLibEntry } from '../shared/ipc'
import { proxySecretBinding } from './secrets'
import { tr } from '../shared/i18n'
import { renameLegacyKeys } from '../shared/legacy-keys'

interface Entry {
  id: number
  name: string
  type: ProxyType
  host: string
  port: number
  login?: string
  passwordEnc?: string // base64 of the safeStorage ciphertext (vault.ts)
  geo?: Geo
  ok?: boolean | null
}

export interface LineParse { host: string; port: number; login?: string; password?: string; type: ProxyType }

// One list line. Formats: host:port | host:port:login:password (the password may contain ":") | with a socks5:// or http:// prefix.
// Returns the parse or an error text: as a separate pure function so it can be tested without Electron.
export function parseLine(rawOne: string): LineParse | string {
  let s = rawOne.trim()
  let type: ProxyType = 'http'
  const scheme = /^(socks5|http|https):\/\//i.exec(s)
  if (scheme) { type = scheme[1].toLowerCase() === 'socks5' ? 'socks5' : 'http'; s = s.slice(scheme[0].length) }
  const ch = s.split(':')
  if (ch.length !== 2 && ch.length < 4) return tr('m.proxies.expectedHostPortHostPort')
  const [host, portText] = ch
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(host)) return tr('m.proxies.invalidHost')
  const port = Number(portText)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return tr('m.proxies.portMust165535')
  if (ch.length === 2) return { host, port, type }
  return { host, port, type, login: ch[2], password: ch.slice(3).join(':') }
}

export class Library {
  private file = join(app.getPath('userData'), 'proxies.json')
  private list: Entry[] = []
  private nextId = 1

  constructor() {
    try {
      if (existsSync(this.file)) this.list = renameLegacyKeys(JSON.parse(readFileSync(this.file, 'utf8')))
    } catch {
      this.list = []
    }
    this.nextId = this.list.reduce((m, p) => Math.max(m, p.id), 0) + 1
  }

  // Out without a password. usage: how many profiles refer to the entry.
  all(usage: (id: number) => number): ProxyLibEntry[] {
    return this.list.map((p) => ({ id: p.id, name: p.name, type: p.type, host: p.host, port: p.port, login: p.login, password: !!p.passwordEnc, geo: p.geo, ok: p.ok, profiles: usage(p.id) }))
  }
  find(id: number): Entry | undefined { return this.list.find((p) => p.id === id) }

  // Passwords in plain form only in process memory. Decryption is asynchronous (vault.ts), but the password is needed synchronously when a tab
  // brings up the proxy (waiting there is not allowed: the first request would go before the rule). So we decrypt all of them once at start.
  private openedOnes = new Map<number, string>()
  private enqueue = writeQueue('proxies.json')

  async load(): Promise<void> {
    if (!vaultAvailable()) return
    for (const zz of this.list) {
      if (!zz.passwordEnc) continue
      try {
        const rr = await decrypt(Buffer.from(zz.passwordEnc, 'base64'))
        this.openedOnes.set(zz.id, rr.text)
        if (rr.reEncrypt) this.encryptAndSave(zz.id, rr.text)
      } catch { /* did not decrypt (another Windows account): the entry has no password, the entry itself stays */ }
    }
  }

  password(id: number): string | null { return this.openedOnes.get(id) ?? null }

  // Profiles/drafts can outlive a removed library record. The reference alone
  // is never authority to disclose this record's password to another endpoint.
  matchesProxy(proxy: Proxy): boolean {
    const id = proxy.libraryId
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) return false
    const entry = this.find(id)
    const binding = proxySecretBinding({ ...proxy, libraryId: undefined })
    return !!(entry && binding && binding === proxySecretBinding(entry))
  }

  passwordFor(proxy: Proxy): string | null {
    return this.matchesProxy(proxy) ? this.password(proxy.libraryId!) : null
  }

  credentialUnavailable(proxy: Proxy): boolean {
    if (!this.matchesProxy(proxy)) return true
    const entry = this.find(proxy.libraryId!)
    return !!entry?.passwordEnc && this.passwordFor(proxy) === null
  }

  // In memory the password is already there; the ciphertext in the file appears right after, in order. The entry could be deleted while encrypting: then we write nothing.
  private encryptAndSave(id: number, password: string): void {
    void this.enqueue(async () => {
      const cipher = (await encrypt(password)).toString('base64')
      const zz = this.find(id)
      if (zz && this.openedOnes.get(id) === password) { zz.passwordEnc = cipher; this.save() }
    })
  }

  // For the encrypted backup: entry passwords in plain form and back (on another machine the old safeStorage ciphertext will not open)
  passwords(): Record<number, string> { const rr: Record<number, string> = {}; for (const zz of this.list) { const pp = this.password(zz.id); if (pp) rr[zz.id] = pp } return rr }
  restorePasswords(mm: Record<string, string>): void {
    if (!vaultAvailable()) return
    for (const zz of this.list) { const pp = mm[String(zz.id)]; if (typeof pp === 'string' && pp) { this.openedOnes.set(zz.id, pp); this.encryptAndSave(zz.id, pp) } }
  }

  // List import. A line with an error does not drop the others: we return the numbers and reasons (without the passwords themselves).
  importIt(text: string): { added: number; errors: string[] } {
    const errors: string[] = []
    let added = 0
    const lines = text.split(/\r?\n/)
    for (let i = 0; i < lines.length; i++) {
      const ss = lines[i].trim()
      if (!ss || ss.startsWith('#')) continue
      const rr = parseLine(ss)
      if (typeof rr === 'string') { errors.push(tr('m.proxies.line', { p1: String(i + 1), rr: String(rr) })); continue }
      if (this.list.some((x) => x.host === rr.host && x.port === rr.port && (x.login ?? '') === (rr.login ?? ''))) { errors.push(tr('m.proxies.lineAlreadyExists', { p1: String(i + 1), host: String(rr.host), port: String(rr.port) })); continue }
      if (rr.password && !vaultAvailable()) { errors.push(tr('m.proxies.lineSystemEncryptionUnavailablePassword', { p1: String(i + 1) })); continue }
      const id = this.nextId++
      this.list.push({ id, name: `${rr.host}:${rr.port}`, type: rr.type, host: rr.host, port: rr.port, login: rr.login, ok: null })
      if (rr.password) { this.openedOnes.set(id, rr.password); this.encryptAndSave(id, rr.password) }
      added++
    }
    if (added) this.save()
    return { added, errors }
  }

  writeCheck(id: number, ok: boolean, geo?: Geo): void {
    const p = this.find(id)
    if (!p) return
    p.ok = ok
    if (geo) p.geo = geo
    this.save()
  }

  deleteIt(id: number): void {
    const previous = this.list
    this.list = this.list.filter((p) => p.id !== id)
    try { this.save() } catch (e) { this.list = previous; throw e }
    this.openedOnes.delete(id)
  }
  private save(): void { writeFileSync(this.file, JSON.stringify(this.list, null, 2)) }
}
