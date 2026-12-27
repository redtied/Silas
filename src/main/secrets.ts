// Profile secrets: account password, 2FA secret, proxy password. ONLY through Electron safeStorage (on Windows this is DPAPI:
// the key is tied to the system account, we write no cryptography of our own). They lie in ONE encrypted file
// userData/secrets.bin, not in profiles.json: the profile list is read often and goes to the UI, secrets have no place there.
//
// Rules that must not be broken:
//  - values never get into console.log or error texts (errors carry only the field name, not the value);
//  - if encryption is unavailable, we do NOT write the secret "somehow": we refuse instead of falling back to plain text;
//  - the honest limit: this protects against "the file was stolen", not against "someone sits under your Windows account". There is no master password.
import { app } from 'electron'
import { renameLegacyKeys } from '../shared/legacy-keys'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { readFile, open, rename, unlink } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import type { Proxy } from '../shared/ipc'
import { vaultAvailable, encrypt, decrypt, writeQueue } from './vault'
import { tr } from '../shared/i18n'

export type SecretName = 'password' | 'totp' | 'proxyPassword'
const NAMES: SecretName[] = ['password', 'totp', 'proxyPassword']
type SecretRecord = Partial<Record<SecretName, string>> & { proxyPasswordBinding?: string }
type SecretData = Record<string, SecretRecord>
export type ProxyCredentialState = Readonly<{password:string | null; binding:string | null}>

/** Bind only an own HTTP/SOCKS password to its exact endpoint and login. */
export function proxySecretBinding(proxy: Proxy | null | undefined): string | null {
  if (!proxy || (proxy.type !== 'http' && proxy.type !== 'socks5') || proxy.libraryId !== undefined || typeof proxy.host !== 'string' || !proxy.host || !Number.isInteger(proxy.port) || proxy.port < 1 || proxy.port > 65535 || (proxy.login !== undefined && typeof proxy.login !== 'string')) return null
  const host=proxy.host.trim().toLowerCase().replace(/^\[|\]$/g,'')
  if (!host) return null
  return JSON.stringify([proxy.type,host,proxy.port,proxy.login ?? ''])
}
export function isProxySecretBinding(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 1024) return false
  try {
    const parts: unknown = JSON.parse(value)
    if (!Array.isArray(parts) || parts.length !== 4) return false
    return proxySecretBinding({type:parts[0],host:parts[1],port:parts[2],login:parts[3]}) === value
  } catch { return false }
}

export class Secrets {
  private file = join(app.getPath('userData'), 'secrets.bin')
  private data: SecretData | null = null // the key is the profile id (a number) or <id> for an account from the library (see accounts.ts)

  private enqueue = writeQueue('secrets.bin')
  private committing = false

  available(): boolean { return vaultAvailable() }

  // Once at start, before the first window (index.ts). Decryption is now asynchronous (vault.ts), while secrets are read synchronously: when a tab
  // brings up the proxy there is no waiting. So the file is decrypted here and then lives in memory, as it did after the first read.
  async load(): Promise<void> {
    this.data = {}; this.unreadable = false
    try {
      if (!existsSync(this.file) || !this.available()) return
      const rr = await decrypt(await readFile(this.file))
      const data: unknown = renameLegacyKeys(JSON.parse(rr.text))
      if (!data || typeof data !== 'object' || Array.isArray(data) || Object.values(data).some(row=>!row || typeof row !== 'object' || Array.isArray(row))) throw new Error('Invalid encrypted store')
      this.data = data as SecretData
      if (rr.reEncrypt) this.writeOut()
    } catch {
      // The file did not decrypt (another Windows account, broken): we start empty, WITHOUT printing the reason with the content.
      this.data = {}
      this.unreadable = true // we do not touch an existing file: writing an empty one over it would erase other people's secrets
      console.error('[secrets] secrets.bin was not read')
    }
  }

  private read(): SecretData {
    return (this.data ??= {}) // decrypted at start (load)
  }

  private unreadable = false

  // Refusals (file did not decrypt, no encryption) are an exception at once, as before. The write itself goes into a queue: in memory the value
  // is already new, and on disk it lands right after. We take the snapshot NOW, not at write time, so exactly what was at the call goes to disk.
  // A failure of the disk write ITSELF (no space, file busy, no rights) comes here: supplied by index.ts, shown as a plate in the header.
  // Silence about it is not allowed: in memory the password is already new, the user sees "saved" and leaves, and after a restart the proxy password is gone,
  // and the profile goes to the network without authorization. The secret value does not get into the text, of course: only the file name from the fs error.
  onWriteFailure: ((text: string) => void) | null = null

  assertWritable(): void {
    if (this.unreadable) throw new Error(tr('m.secrets.secretsBinCouldNotDecrypted'))
    if (!this.available()) throw new Error(tr('m.secrets.systemEncryptionUnavailableSecretNot'))
    if (this.committing) throw new Error(tr('m.secrets.secretNotWrittenDiskNo'))
  }

  private async writeSnapshot(snapshot: string): Promise<void> {
    const temporary = this.file + '.' + randomUUID() + '.tmp'
    const encrypted = await encrypt(snapshot)
    const handle = await open(temporary, 'wx', 0o600)
    try {
      try { await handle.writeFile(encrypted); await handle.sync() } finally { await handle.close() }
      await rename(temporary, this.file)
    } catch (e) { await unlink(temporary).catch(() => {}); throw e }
  }

  private writeOut(): void {
    this.assertWritable()
    const snapshot = JSON.stringify(this.data ?? {})
    // The same trouble as with passwords: writeQueue returns false and throws nothing, so .catch was silent, and a failure
    // of writing a secret (proxy password, chat key) vanished without a trace. Now we check the result.
    void this.enqueue(() => this.writeSnapshot(snapshot)).then((okFlag) => {
      if (okFlag) return
      this.onWriteFailure?.(tr('m.secrets.secretNotWrittenDiskNo'))
    })
  }

  // For the ENCRYPTED backup (backup.ts): all secrets decrypted and back. Out by this path only into a copy with the user's password
  exportData(): string { return JSON.stringify(this.read()) }
  restore(json: string): void {
    this.assertWritable()
    const dd = renameLegacyKeys(JSON.parse(json)) as SecretData
    const clean: SecretData = Object.create(null)
    for (const [kk, zz] of Object.entries(dd)) {
      for (const ii of NAMES) if (typeof zz?.[ii] === 'string') (clean[kk] ??= {})[ii] = zz[ii] as string
      if (clean[kk]?.proxyPassword && isProxySecretBinding(zz?.proxyPasswordBinding)) clean[kk].proxyPasswordBinding = zz.proxyPasswordBinding
    }
    this.data = clean; this.writeOut()
  }

  has(id: number | string, nameText: SecretName): boolean { return !!this.read()[String(id)]?.[nameText] }
  give(id: number | string, nameText: SecretName): string | null { return this.read()[String(id)]?.[nameText] ?? null }

  // Unbound legacy values remain available to the explicit show/copy path,
  // but no network caller may send them to an unverified endpoint.
  giveProxy(id: number | string, proxy: Proxy | null | undefined): string | null {
    const binding = proxySecretBinding(proxy), row = this.read()[String(id)]
    return binding && row?.proxyPasswordBinding === binding && typeof row.proxyPassword === 'string' ? row.proxyPassword : null
  }

  captureProxyCredential(id: number | string): ProxyCredentialState {
    const row = this.read()[String(id)]
    return {password: typeof row?.proxyPassword === 'string' ? row.proxyPassword : null, binding: isProxySecretBinding(row?.proxyPasswordBinding) ? row.proxyPasswordBinding : null}
  }

  /** Restore the exact previous credential after a failed metadata commit. An
   * old unbound password stays unbound rather than being attached to a draft. */
  async restoreProxyCredential(id: number | string, state: ProxyCredentialState, expected?: ProxyCredentialState): Promise<void> {
    this.assertWritable()
    const current=this.captureProxyCredential(id)
    if (expected && (current.password!==expected.password || current.binding!==expected.binding)) throw new Error('Proxy credential changed during save')
    if (current.password===state.password && current.binding===state.binding) return
    if ((state.password !== null && typeof state.password !== 'string') || (state.binding !== null && !isProxySecretBinding(state.binding))) throw new Error('Invalid proxy credential rollback')
    this.committing=true
    try {
      const next=structuredClone(this.read())
      this.apply(next,id,'proxyPassword',state.password,state.binding)
      if (!await this.enqueue(() => this.writeSnapshot(JSON.stringify(next)))) throw new Error(tr('m.secrets.secretNotWrittenDiskNo'))
      this.data=next
    } finally { this.committing=false }
  }

  private apply(data: SecretData, id: number | string, name: SecretName, value: string | null, binding?: string | null): void {
    const key = String(id)
    if (value) {
      const row = { ...data[key], [name]: value }
      if (name === 'proxyPassword') { if (binding) row.proxyPasswordBinding = binding; else delete row.proxyPasswordBinding }
      Object.defineProperty(data,key,{value:row,enumerable:true,writable:true,configurable:true})
    } else if (Object.hasOwn(data,key)) {
      const row = data[key]; delete row[name]
      if (name === 'proxyPassword') delete row.proxyPasswordBinding
      if (!Object.keys(row).length) delete data[key]
    }
  }

  // Ordinary legacy callers retain synchronous semantics, but cannot change
  // memory if the vault already refuses writes. Unbound writes clear old bindings.
  set(id: number | string, nameText: SecretName, value: string | null, proxy?: Proxy | null): void {
    if (!NAMES.includes(nameText)) return
    this.assertWritable()
    const binding = nameText === 'proxyPassword' && value ? proxySecretBinding(proxy) : null
    if (nameText === 'proxyPassword' && value && proxy !== undefined && !binding) throw new Error('Invalid proxy credential binding')
    this.apply(this.read(),id,nameText,value,binding)
    this.writeOut()
  }

  /** Commit the entire encrypted snapshot before changing the in-memory view.
   * A changed endpoint never reads a credential from an earlier binding, even
   * if the browser dies between the credential and profile metadata writes. */
  async commitChanges(id: number | string, changes: Partial<Record<SecretName,string | null>>, proxy?: Proxy | null): Promise<void> {
    const entries = Object.entries(changes) as [SecretName,string | null][]
    if (!entries.length) return
    this.assertWritable()
    const binding = proxySecretBinding(proxy)
    if (entries.some(([name,value]) => !NAMES.includes(name) || (value !== null && typeof value !== 'string') || (name === 'proxyPassword' && !!value && !binding))) throw new Error('Invalid secret update')
    this.committing = true
    try {
      const next = structuredClone(this.read())
      for (const [name,value] of entries) this.apply(next,id,name,value,binding)
      if (!await this.enqueue(() => this.writeSnapshot(JSON.stringify(next)))) throw new Error(tr('m.secrets.secretNotWrittenDiskNo'))
      this.data = next
    } finally { this.committing = false }
  }


  /** Startup recovery; a marker is retired only after the encrypted snapshot is on disk. */
  async purgeProfiles(ids: number[]): Promise<boolean> {
    if (!ids.length) return true
    if (this.committing || this.unreadable || (!this.available() && existsSync(this.file))) return false
    const dd = structuredClone(this.read())
    let changed = false
    for (const id of ids) if (String(id) in dd) { delete dd[String(id)]; changed = true }
    if (!changed && !existsSync(this.file)) return true
    if (!this.available()) return false
    const snapshot = JSON.stringify(dd)
    this.committing = true
    try {
      const ok = await this.enqueue(() => this.writeSnapshot(snapshot))
      if (ok) this.data = dd
      return ok
    } finally { this.committing = false }
  }

  removeAll(id: number | string): void {
    const dd = this.read()
    if (Object.hasOwn(dd,String(id))) { this.assertWritable(); delete dd[String(id)]; this.writeOut() }
  }
}