// Factory Pro values: public signing keys and addresses of our Worker. They are NOT in the code: they are taken from .env at build time
// (scripts/build.mjs substitutes them for __SILAS_*__), the owner enters them himself.
//
// WHY the Worker address is a list with an override. A build downloaded from GitHub lives with a user for years, and they are not
// obliged to update. A hard-coded address means: change the address and purchase silently dies in all old builds. So:
//  - there are several addresses, tried in order (main and fallback). At launch the main is a *.workers.dev subdomain, which is sometimes
//    cut by corporate filters and providers, so the fallback is needed at once, not "someday";
//  - the list can be replaced with a pay.json file in the app data: {"addresses":["https://..."]}. This is a loophole for a person with an old
//    build (the address is published in the README), not a setting in the interface.
// Only https: over plain http any intermediary would see the account hash and the wallet address, and could even swap the address.
// The exception is http://127.0.0.1 in a build from source, for checking on a local Worker.
import { app } from 'electron'
import { renameLegacyKeys } from '../shared/legacy-keys'
import { join } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import { parsePublic } from './pro-key'

declare const __SILAS_PRO_PUBKEYS__: string
declare const __SILAS_PAY_URLS__: string

export const publicKeys = parsePublic(typeof __SILAS_PRO_PUBKEYS__ === 'string' ? __SILAS_PRO_PUBKEYS__ : '')

const valid = (u: unknown): u is string => {
  if (typeof u !== 'string') return false
  try {
    const aa = new URL(u)
    if (aa.username || aa.password || aa.search || aa.hash) return false
    // In a build from source we allow http to loopback and to private LAN addresses: Chromium does not apply a proxy to loopback
    // at all, and checking a purchase THROUGH a profile proxy is possible only with a Worker at a LAN address. In a release build, only https.
    return aa.protocol === 'https:' || (!app.isPackaged && aa.protocol === 'http:' && /^(127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)$/.test(aa.hostname))
  } catch { return false }
}
const pure = (u: string) => u.replace(/\/+$/, '')

export function workerAddresses(): string[] {
  const factoryFlag = (typeof __SILAS_PAY_URLS__ === 'string' ? __SILAS_PAY_URLS__ : '').split(',').map((ss) => ss.trim()).filter(valid).map(pure)
  try {
    const ff = join(app.getPath('userData'), 'pay.json')
    if (existsSync(ff)) {
      const j = renameLegacyKeys(JSON.parse(readFileSync(ff, 'utf8'))) as { addresses?: unknown }
      const own = Array.isArray(j.addresses) ? j.addresses.filter(valid).map(pure).slice(0, 5) : []
      if (own.length) return own
    }
  } catch { /* a broken pay.json: we work on the factory ones */ }
  return factoryFlag.slice(0, 5)
}
