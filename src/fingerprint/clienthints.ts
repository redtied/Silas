// Fingerprint Client Hints. The trouble this file exists for: navigator.userAgentData was spoofed in JS, but the Sec-CH-UA headers
// went out as the real Chromium ones, a mismatch caught with a single request. Now both JS (inject.ts) and headers
// (clientHintHeaders -> tabs.ts) take values from one ClientHints object.
import type { ClientHints, Fingerprint } from '../shared/fingerprint'

// Client Hints brands are built exactly the way Chromium does it (GenerateBrandVersionList): the GREASE brand name, its version and the ORDER
// of the three brands depend on the major version. Checked against real Chrome 158 on Mac: "Not.A/Brand" version 24, order
// Chromium -> Not.A/Brand -> Google Chrome. Before, the order and version were made up, the same for all versions: that differed from real Chrome.
function brands(major: string, chromeVersion: (majorNum: string) => string): { brand: string; version: string }[] {
  const n = Number(major) || 0
  const signs = [' ', '(', ':', '-', '.', '/', ')', ';', '=', '?', '_']
  const greaseVersions = ['8', '99', '24']
  const grease = { brand: `Not${signs[n % 11]}A${signs[(n + 1) % 11]}Brand`, version: greaseVersion(n, greaseVersions) }
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]]
  const oo = orders[n % 6]
  const list: { brand: string; version: string }[] = [grease, grease, grease]
  list[oo[0]] = { brand: grease.brand, version: grease.version }
  list[oo[1]] = { brand: 'Chromium', version: chromeVersion(major) }
  list[oo[2]] = { brand: 'Google Chrome', version: chromeVersion(major) }
  return list
}
const greaseVersion = (n: number, vv: string[]): string => vv[n % 3]

export type DeviceCH = 'win' | 'mac' | { model: string; version: string } // object is a phone on Android

export function tips(chromeMajor: string, chromeFull: string, dev: DeviceCH = 'win'): ClientHints {
  const mac = dev === 'mac'
  const phone = typeof dev === 'object' ? dev : null
  return {
    brands: brands(chromeMajor, (mm) => mm),
    fullVersionList: brands(chromeMajor, () => chromeFull).map((bb) => (bb.brand.startsWith('Not') ? { brand: bb.brand, version: bb.version + '.0.0.0' } : bb)),
    // MacBook on Apple Silicon: platform macOS 15 (Sequoia), architecture arm. navigator.platform on Chrome for Mac is always 'MacIntel' (even on M chips)
    // Android Chrome: mobile = true, doesn't reveal architecture and bitness (empty strings), the model is a real phone model
    mobile: !!phone, platform: phone ? 'Android' : mac ? 'macOS' : 'Windows', platformVersion: phone ? `${phone.version}.0.0` : mac ? '15.5.0' : '10.0.0', architecture: phone ? '' : mac ? 'arm' : 'x86', bitness: phone ? '' : '64', model: phone ? phone.model : '',
    uaFullVersion: chromeFull, navigatorPlatform: phone ? 'Linux armv81' : mac ? 'MacIntel' : 'Win32',
  }
}

const list = (bb: { brand: string; version: string }[]) => bb.map((x) => `"${x.brand}";v="${x.version}"`).join(', ')

// Request headers. We send only those the caller marked "this one must be in the request" (present). Decided in tabs.ts:
// the three basic ones go on every https request, high-entropy ones only if the site asked via Accept-CH (hint memory below).
//
// What was wrong (caught with live requests during the leak pass):
//  1. The three low-entropy hints were added ALWAYS, including on http://. Real Chrome sends no Client Hints at all
//     over an insecure connection, so a non-https site saw headers from us that Chrome never has.
//  2. High-entropy hints were "spoofed if Chromium added them", but Electron never adds them: it lacks the part of Chrome
//     that remembers a site's Accept-CH. A site asked for Sec-CH-UA-Full-Version-List and got nothing, with a Chrome
//     User-Agent that mismatch is visible with one request, no JS needed.
export function clientHintHeaders(oo: Fingerprint, has: (nameText: string) => boolean = () => true): Record<string, string> {
  // Safari (and so iPhone) sends no Client Hints at all: any Sec-CH-UA in a request from an "iPhone" would give the fake away with one header
  if (oo.ios) return {}
  const c = oo.ch
  const all: Record<string, string> = {
    'Sec-CH-UA': list(c.brands),
    'Sec-CH-UA-Mobile': c.mobile ? '?1' : '?0',
    'Sec-CH-UA-Platform': `"${c.platform}"`,
    'Sec-CH-UA-Platform-Version': `"${c.platformVersion}"`,
    'Sec-CH-UA-Full-Version-List': list(c.fullVersionList),
    'Sec-CH-UA-Arch': `"${c.architecture}"`,
    'Sec-CH-UA-Bitness': `"${c.bitness}"`,
    'Sec-CH-UA-Model': `"${c.model}"`,
    'Sec-CH-UA-Full-Version': `"${c.uaFullVersion}"`,
    'Sec-CH-UA-WoW64': '?0',
    'Sec-CH-UA-Form-Factors': c.mobile ? '"Mobile"' : '"Desktop"',
  }
  return Object.fromEntries(Object.entries(all).filter(([k]) => has(k)))
}

// Which high-entropy hints a site asked for. Rules as in Chrome: Accept-CH counts only from a top-level navigation response
// and only over https; it applies to following requests to the SAME origin; an empty Accept-CH cancels the previous one.
// Other origins (images, scripts from other domains) get no high-entropy hints, Chrome needs a Permissions-Policy for that.
// Memory lives until the browser closes (Chrome keeps it on disk): after a restart the first request to a site goes without hints,
// like Chrome with cleared site data.
const HIGH = new Set(['sec-ch-ua-platform-version', 'sec-ch-ua-full-version-list', 'sec-ch-ua-arch', 'sec-ch-ua-bitness', 'sec-ch-ua-model', 'sec-ch-ua-full-version', 'sec-ch-ua-wow64', 'sec-ch-ua-form-factors'])
export class HintsMemory {
  private by = new Map<string, Set<string>>()
  private origin(url: string): string | null { try { const u = new URL(url); return u.protocol === 'https:' ? u.origin : null } catch { return null } }
  remember(url: string, acceptCH: string | undefined): void {
    const o = this.origin(url)
    if (!o || acceptCH === undefined) return
    const set2 = new Set(acceptCH.split(',').map((ss) => ss.trim().toLowerCase()).filter((ss) => HIGH.has(ss)))
    if (set2.size) this.by.set(o, set2); else this.by.delete(o)
    if (this.by.size > 2000) this.by.delete(this.by.keys().next().value as string) // hundreds of tabs a day must not grow memory without bound
  }
  asked2(url: string, nameText: string): boolean { const o = this.origin(url); return !!o && !!this.by.get(o)?.has(nameText.toLowerCase()) }
}
