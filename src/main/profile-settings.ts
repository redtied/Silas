// Validate user-entered display/language options before saving a profile or its defaults.
// This does not change browser-reported fingerprints or any detection test.
import type { FingerprintSettings } from '../shared/ipc'
import { fromDb } from '../fingerprint/device-db'

export function validTimezone(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 64) return false
  try { new Intl.DateTimeFormat('en-US', { timeZone: value }); return true } catch { return false }
}
export function sanitizeProfileSettings(input: unknown): FingerprintSettings | undefined {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined
  const f = input as Partial<FingerprintSettings>
  const r: FingerprintSettings = {}
  if (f.systemLanguage === true) r.systemLanguage = true
  else if (Array.isArray(f.languages)) {
    const languages: string[] = []
    for (const word of f.languages.slice(0, 20)) {
      if (typeof word !== 'string' || word.length > 35) continue
      try {
        const [canonical] = Intl.getCanonicalLocales(word)
        if (canonical && !languages.includes(canonical)) languages.push(canonical)
      } catch { /* reject malformed input */ }
      if (languages.length === 5) break
    }
    if (languages.length) r.languages = languages
  }
  if (f.systemHardware === true) r.systemHardware = true
  if (typeof f.cores === 'number' && Number.isInteger(f.cores) && f.cores >= 1 && f.cores <= 32) r.cores = f.cores
  if (typeof f.memory === 'number' && [1, 2, 4, 8, 16].includes(f.memory)) r.memory = f.memory
  const dimension = (x: unknown): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 1 && x <= 16384
  if (f.screen && dimension(f.screen.width) && dimension(f.screen.height)) r.screen = { width: f.screen.width, height: f.screen.height }
  if (typeof f.gpu === 'number' && Number.isSafeInteger(f.gpu) && f.gpu >= 0) r.gpu = f.gpu
  if (f.device === 'win' || f.device === 'mac' || f.device === 'android' || f.device === 'ios') r.device = f.device
  if (validTimezone(f.timezone)) r.timezone = f.timezone
  if (fromDb(f.baza)) r.baza = f.baza
  return Object.keys(r).length ? r : undefined
}
