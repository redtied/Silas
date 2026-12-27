import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'
import { isIP } from 'node:net'
import { join } from 'node:path'
import { Reader, CountryResponse } from 'mmdb-lib'

// Diagnostic only. No profile settings, language, timezone or browser identity.
export const IP_REFLECTION_URL = 'https://api64.ipify.org?format=json'
export const COUNTRY_DATABASE = {
  file: 'dbip-country-lite-2026-12.mmdb', bytes: 8_412_283,
  sha256: '83d74f5ddede7aa8a842e4025318f5428e06db969593a9210b92c80b17c09c1d',
  release: '2026-12', type: 'DBIP-Country-Lite',
} as const
const COUNTRY_CREDIT = 'DB-IP Lite' as const
export interface DiagnosticLocation { countryCode: string; country: string; source: typeof COUNTRY_CREDIT; release: string }
export function parseReflectedIp(body: string): string | null {
  try {
    const value: unknown = JSON.parse(body)
    if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(value, 'ip')) return null
    const ip = (value as Record<string, unknown>).ip
    // No whitespace normalization, scope identifiers, hostnames or numeric coercion.
    return typeof ip === 'string' && ip.length <= 45 && !ip.includes('%') && isIP(ip) ? ip : null
  } catch { return null }
}
function countryLookup(reader: Reader<CountryResponse>, ip: string): DiagnosticLocation | undefined {
  const cc = reader.get(ip)?.country
  const code = cc?.iso_code
  const name = cc?.names?.en
  if (typeof code !== 'string' || !/^[A-Z]{2}$/.test(code) || code === 'ZZ' || typeof name !== 'string' || name.length < 1 || name.length > 200 || /[\x00-\x1f\x7f]/.test(name)) return undefined
  return { countryCode: code, country: name, source: COUNTRY_CREDIT, release: COUNTRY_DATABASE.release }
}

// Only the optional exact verified release is accepted. No arbitrary renderer
// supplied paths, no automatic updates or network requests. Bound actual bytes
// before parsing. The reader is released when the lookup completes.
export async function lookupLocalCountry(ip: string, directory = join(__dirname, 'geo-data')): Promise<DiagnosticLocation | undefined> {
  if (!isIP(ip) || ip.includes('%')) return undefined
  try {
    const file = await open(join(directory, COUNTRY_DATABASE.file), 'r')
    let body: Buffer
    try {
      const st = await file.stat()
      if (!st.isFile() || st.size !== COUNTRY_DATABASE.bytes) return undefined
      body = Buffer.alloc(COUNTRY_DATABASE.bytes)
      let offset = 0
      while (offset < body.length) {
        const { bytesRead } = await file.read(body, offset, body.length - offset, offset)
        if (!bytesRead) return undefined
        offset += bytesRead
      }
      const extra = await file.read(Buffer.alloc(1), 0, 1, body.length)
      if (extra.bytesRead || createHash('sha256').update(body).digest('hex') !== COUNTRY_DATABASE.sha256) return undefined
    } finally { await file.close() }
    const reader = new Reader<CountryResponse>(body)
    if (reader.metadata.databaseType !== COUNTRY_DATABASE.type) return undefined
    return countryLookup(reader, ip)
  } catch { return undefined }
}
