// The only door to Electron safeStorage (on Windows this is DPAPI: the key is tied to the system account).
//
// Why a separate file. The synchronous safeStorage.isEncryptionAvailable / encryptString / decryptString are declared deprecated in Electron
// and will be removed: the browser complained about them in the log on every start, and after the removal would not start at all. The asynchronous
// (...Async) are their replacement, and they also read everything written by the old ones: files of past versions stay readable, no migration needed.
//
// Asynchrony changes the order of the storages' work, and this is deliberate:
//  - decryption is ONCE at start (load() of every storage, before the first window). After that the storages answer from memory
//    synchronously, as before: the proxy password is needed at the moment a tab brings up the proxy, and waiting there is not allowed, otherwise the first
//    request would go before the proxy rule;
//  - writing is in memory at once, to disk right after, strictly in order (writeQueue): two writes in a row must not land on disk in
//    reverse order, otherwise the old value would overwrite the new.
// "Is encryption available" is asked once (openVault) and then read synchronously: if it is not, we do NOT write the secret
// in plain text but refuse: this rule stayed as it was.
import { safeStorage } from 'electron'

// Electron's Linux basic_text fallback uses a built-in password, not a
// protected keyring (Electron safeStorage documentation). Refuse that backend.
export function trustedVaultBackend(platform: string, backend?: string): boolean {
  return platform !== 'linux' || ['gnome_libsecret', 'kwallet', 'kwallet5', 'kwallet6'].includes(backend ?? '')
}
let accessible = false
export async function openVault(): Promise<boolean> {
  try {
    accessible = await safeStorage.isAsyncEncryptionAvailable()
    if (accessible && process.platform === 'linux') accessible = trustedVaultBackend(process.platform, safeStorage.getSelectedStorageBackend())
  } catch { accessible = false }
  if (!accessible) console.error('[vault] system encryption is unavailable: secrets will not be saved')
  return accessible
}
export const vaultAvailable = (): boolean => accessible

export const encrypt = (text: string): Promise<Buffer> => {
  if (!accessible) return Promise.reject(new Error('Secure system storage is unavailable'))
  return safeStorage.encryptStringAsync(text)
}

// re-encrypt: the system changed the key (or a stronger one appeared): what was read is worth writing anew, the storage does this
export async function decrypt(cipher: Buffer): Promise<{ text: string; reEncrypt: boolean }> {
  if (!accessible) throw new Error('Secure system storage is unavailable')
  const rr = await safeStorage.decryptStringAsync(cipher)
  return { text: rr.result, reEncrypt: rr.shouldReEncrypt }
}

// Writes of one storage go strictly one after another. A failure of one does not stop the following; the name is only for the log, without content.
export function writeQueue(nameText: string): (job: () => Promise<void>) => Promise<boolean> {
  let tail: Promise<unknown> = Promise.resolve()
  return (job) => {
    const rr = tail.then(job).then(() => true, () => { console.error(`[vault] ${nameText}: the disk write failed`); return false })
    tail = rr
    return rr
  }
}
