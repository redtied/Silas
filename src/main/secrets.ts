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
import { readFile, writeFile } from 'node:fs/promises'
import { vaultAvailable, encrypt, decrypt, writeQueue } from './vault'
import { tr } from '../shared/i18n'

export type SecretName = 'password' | 'totp' | 'proxyPassword'
const NAMES: SecretName[] = ['password', 'totp', 'proxyPassword']

export class Secrets {
  private file = join(app.getPath('userData'), 'secrets.bin')
  private data: Record<string, Partial<Record<SecretName, string>>> | null = null // the key is the profile id (a number) or <id> for an account from the library (see accounts.ts)

  private enqueue = writeQueue('secrets.bin')

  available(): boolean { return vaultAvailable() }

  // Once at start, before the first window (index.ts). Decryption is now asynchronous (vault.ts), while secrets are read synchronously: when a tab
  // brings up the proxy there is no waiting. So the file is decrypted here and then lives in memory, as it did after the first read.
  async load(): Promise<void> {
    this.data = {}
    try {
      if (!existsSync(this.file) || !this.available()) return
      const rr = await decrypt(await readFile(this.file))
      this.data = renameLegacyKeys(JSON.parse(rr.text))
      if (rr.reEncrypt) this.writeOut()
    } catch {
      // The file did not decrypt (another Windows account, broken): we start empty, WITHOUT printing the reason with the content.
      this.data = {}
      this.unreadable = true // we do not touch an existing file: writing an empty one over it would erase other people's secrets
      console.error('[secrets] secrets.bin was not read')
    }
  }

  private read(): Record<string, Partial<Record<SecretName, string>>> {
    return (this.data ??= {}) // decrypted at start (load)
  }

  private unreadable = false

  // Refusals (file did not decrypt, no encryption) are an exception at once, as before. The write itself goes into a queue: in memory the value
  // is already new, and on disk it lands right after. We take the snapshot NOW, not at write time, so exactly what was at the call goes to disk.
  // A failure of the disk write ITSELF (no space, file busy, no rights) comes here: supplied by index.ts, shown as a plate in the header.
  // Silence about it is not allowed: in memory the password is already new, the user sees "saved" and leaves, and after a restart the proxy password is gone,
  // and the profile goes to the network without authorization. The secret value does not get into the text, of course: only the file name from the fs error.
  onWriteFailure: ((text: string) => void) | null = null

  private writeOut(): void {
    if (this.unreadable) throw new Error(tr('m.secrets.secretsBinCouldNotDecrypted'))
    if (!this.available()) throw new Error(tr('m.secrets.systemEncryptionUnavailableSecretNot'))
    const snapshot = JSON.stringify(this.data ?? {})
    // The same trouble as with passwords: writeQueue returns false and throws nothing, so .catch was silent, and a failure
    // of writing a secret (proxy password, chat key) vanished without a trace. Now we check the result.
    void this.enqueue(async () => { await writeFile(this.file, await encrypt(snapshot)) }).then((okFlag) => {
      if (okFlag) return
      this.onWriteFailure?.(tr('m.secrets.secretNotWrittenDiskNo'))
    })
  }

  // For the ENCRYPTED backup (backup.ts): all secrets decrypted and back. Out by this path only into a copy with the user's password
  exportData(): string { return JSON.stringify(this.read()) }
  restore(json: string): void {
    const dd = renameLegacyKeys(JSON.parse(json)) as Record<string, Partial<Record<SecretName, string>>>
    const clean: Record<string, Partial<Record<SecretName, string>>> = {}
    for (const [kk, zz] of Object.entries(dd)) for (const ii of NAMES) if (typeof zz?.[ii] === 'string') (clean[kk] ??= {})[ii] = zz[ii] as string
    this.data = clean; this.unreadable = false; this.writeOut()
  }

  has(id: number | string, nameText: SecretName): boolean { return !!this.read()[String(id)]?.[nameText] }
  give(id: number | string, nameText: SecretName): string | null { return this.read()[String(id)]?.[nameText] ?? null }

  // null or '' means delete, a string means write
  set(id: number | string, nameText: SecretName, value: string | null): void {
    if (!NAMES.includes(nameText)) return
    const dd = this.read()
    const kk = String(id)
    if (value) (dd[kk] ??= {})[nameText] = value
    else if (dd[kk]) { delete dd[kk][nameText]; if (!Object.keys(dd[kk]).length) delete dd[kk] }
    this.writeOut()
  }

  removeAll(id: number | string): void {
    const dd = this.read()
    if (String(id) in dd) { delete dd[String(id)]; this.writeOut() }
  }
}