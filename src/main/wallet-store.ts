// WalletConnect storage contains session credentials (not wallet private keys).
// Use the same OS-bound encrypted storage as other browser vaults.
import { app } from 'electron'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync } from 'node:fs'
import { readFile, writeFile, rename, unlink } from 'node:fs/promises'
import { vaultAvailable, encrypt, decrypt, writeQueue } from './vault'
import { renameLegacyKeys } from '../shared/legacy-keys'

export class WalletStore {
  private readonly file: string
  private readonly queue = writeQueue('walletconnect.bin')
  private constructor(private readonly root: string, private data: Record<string, unknown>) {
    this.file = join(root, 'walletconnect.bin')
  }
  static hasLegacy(root = app.getPath('userData')): boolean { return existsSync(join(root, 'walletconnect.json')) }
  static async open(root = app.getPath('userData')): Promise<WalletStore> {
    if (!vaultAvailable()) throw new Error('System encryption unavailable')
    const file = join(root, 'walletconnect.bin'), legacy = join(root, 'walletconnect.json')
    const validate = (p: string) => {
      const st = lstatSync(p)
      if (!st.isFile() || st.isSymbolicLink()) throw new Error('Unexpected wallet storage path')
    }
    const parse = (s: string) => {
      const raw: unknown = renameLegacyKeys(JSON.parse(s))
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Invalid wallet storage')
      return Object.assign(Object.create(null), raw) as Record<string, unknown>
    }
    let data: Record<string, unknown> = Object.create(null)
    let migrated = false
    if (existsSync(file)) { validate(file); data = parse((await decrypt(await readFile(file))).text) }
    if (existsSync(legacy)) {
      validate(legacy)
      const old = parse(await readFile(legacy, 'utf8'))
      if (existsSync(file)) {
        // A crash before removal of legacy is safe to retry, but don't discard
        // a different legacy store or overwrite either one.
        if (JSON.stringify(old) !== JSON.stringify(data)) throw new Error('Conflicting wallet stores; preserved for recovery')
      } else { data=old; migrated=true }
    }
    const store = new WalletStore(root, data)
    if (migrated) await store.persist()
    if (existsSync(legacy)) await unlink(legacy)
    return store
  }
  private async persist(): Promise<void> {
    const snapshot = JSON.stringify(this.data)
    const ok = await this.queue(async () => {
      const tmp = this.file + '.' + randomUUID() + '.tmp'
      try { await writeFile(tmp, await encrypt(snapshot), { mode: 0o600, flag: 'wx' }); await rename(tmp, this.file) } finally { await unlink(tmp).catch(() => {}) }
    })
    if (!ok) throw new Error('Encrypted wallet storage could not be written')
  }
  getKeys(): Promise<string[]> { return Promise.resolve(Object.keys(this.data)) }
  getEntries<T = unknown>(): Promise<[string, T][]> { return Promise.resolve(Object.entries(this.data) as [string, T][]) }
  getItem<T = unknown>(key: string): Promise<T | undefined> { return Promise.resolve(this.data[key] as T | undefined) }
  async setItem<T = unknown>(key: string, value: T): Promise<void> { this.data[key]=value; await this.persist() }
  async removeItem(key: string): Promise<void> { delete this.data[key]; await this.persist() }
}
