// Building the fingerprint from a profile. The fingerprint is deterministic from the profile seed: the same profile
// always looks the same (otherwise a site sees a "new device" on every visit,
// which is worse than any fingerprint). Inside, the set comes from pools of REAL combinations,
// not random numbers: 1366x768 with an RTX 4090 and 2 cores is exactly what gives an anti-detect browser away.
import type { Profile, FingerprintOptions, FingerprintValues } from '../shared/ipc'
import type { Fingerprint } from '../shared/fingerprint'
import { tips } from './clienthints'
import { geoPoint } from './geo'
import { COUNTRY_LANGUAGES, languagesByCountry } from './languages'
import { templates } from './templates'
import { reconcile } from './consistency'
import { tr } from '../shared/i18n'
export { clientHintHeaders, HintsMemory } from './clienthints'
export { geoPoint } from './geo'
import { DEVICE_DB, fromDb } from './device-db'

const SCREENS = [
  { width: 1920, height: 1080 }, { width: 1920, height: 1080 }, { width: 1536, height: 864 },
  { width: 1366, height: 768 }, { width: 1440, height: 900 }, { width: 2560, height: 1440 },
]
const GPUS: Array<[string, string]> = [
  ['Google Inc. (NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)'],
  ['Google Inc. (NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)'],
  ['Google Inc. (NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1060 6GB Direct3D11 vs_5_0 ps_5_0, D3D11)'],
  ['Google Inc. (Intel)', 'ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)'],
  ['Google Inc. (Intel)', 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)'],
  ['Google Inc. (AMD)', 'ANGLE (AMD, AMD Radeon RX 580 Series Direct3D11 vs_5_0 ps_5_0, D3D11)'],
  ['Google Inc. (AMD)', 'ANGLE (AMD, AMD Radeon RX 6600 Direct3D11 vs_5_0 ps_5_0, D3D11)'],
]
const LANGUAGES = [
  ['ru-RU', 'ru', 'en-US', 'en'], ['ru-RU', 'ru'], ['en-US', 'en'],
  ['en-GB', 'en-US', 'en'], ['de-DE', 'de', 'en-US', 'en'], ['es-ES', 'es', 'en'],
]
const LANGUAGE_OPTIONS = [...new Map([...LANGUAGES, ...Object.values(COUNTRY_LANGUAGES)]
  .map((languages) => [languages.join(','), languages])).values()]
// "MacBook" PRESET (Apple Silicon). Values are typical for Apple laptops, not captured from a specific device: screen, chip and
// architecture are consistent with each other and with UA/Client Hints, and canvas is computed from the profile seed as usual.
// HONEST LIMIT: the font set and exact font rasterization stay from a Windows machine (can't be fully spoofed in JS), so
// against a serious check this is a "Mac by looks", not a copy of a real Mac. Reference from a live MacBook: design/collector-devices.html.
// Sizes and availHeight captured from a real MacBook Air 13" M3 (1470x956, availHeight 859: notch menu bar 37 px + Dock); the rest are standard sizes by analogy
const SCREENS_MAC = [{ width: 1470, height: 956 }, { width: 1470, height: 956 }, { width: 1512, height: 982 }, { width: 1728, height: 1117 }, { width: 1440, height: 900 }]
// Fonts of a real Mac (captured by the collector on a MacBook): we answer "present" for them and "no" for the rest, including Windows fonts
const FONTS_MAC = ['Arial', 'Arial Black', 'Arial Narrow', 'Avenir', 'Avenir Next', 'Baskerville', 'Big Caslon', 'Bodoni 72', 'Brush Script MT', 'Chalkboard', 'Chalkduster', 'Cochin', 'Comic Sans MS', 'Copperplate', 'Courier', 'Courier New', 'Didot', 'Futura', 'Geneva', 'Georgia', 'Gill Sans', 'Helvetica', 'Helvetica Neue', 'Hoefler Text', 'Impact', 'Lucida Grande', 'Marker Felt', 'Menlo', 'Monaco', 'Optima', 'Palatino', 'Papyrus', 'Rockwell', 'Skia', 'Tahoma', 'Times', 'Times New Roman', 'Trebuchet MS', 'Verdana', 'Zapfino', 'Apple Color Emoji', 'Apple SD Gothic Neo', 'American Typewriter', 'Andale Mono', 'Charter', 'PingFang SC', 'Hiragino Sans']
const GPUS_MAC: Array<[string, string]> = [
  ['Google Inc. (Apple)', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)'], // reference: captured from a real MacBook
  ['Google Inc. (Apple)', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M3, Unspecified Version)'],
  ['Google Inc. (Apple)', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)'],
  ['Google Inc. (Apple)', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1, Unspecified Version)'],
  ['Google Inc. (Apple)', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M1 Pro, Unspecified Version)'],
  ['Google Inc. (Apple)', 'ANGLE (Apple, ANGLE Metal Renderer: Apple M2 Pro, Unspecified Version)'],
]
const CORES_MAC = [8, 8, 10, 10, 12]
// "Android phone" PRESET. Models, screen sizes (CSS pixels), density and GPUs are typical values of well-known phones, not captured from
// a live device (we have none). HONEST LIMITS: the engine stays desktop Chromium (no real touch, no gestures, pointer/hover media
// queries stay "mouse"), the page is shown as a phone-width column. Against a serious check it's a "phone by looks".
const PHONES = [
  { model: 'Pixel 8', version: '14', w: 412, h: 915, dpr: 2.625, gpu: ['Google Inc. (ARM)', 'ANGLE (ARM, Mali-G715, OpenGL ES 3.2)'] as [string, string], cores: 8 },
  { model: 'Pixel 7', version: '14', w: 412, h: 915, dpr: 2.625, gpu: ['Google Inc. (ARM)', 'ANGLE (ARM, Mali-G710, OpenGL ES 3.2)'] as [string, string], cores: 8 },
  { model: 'SM-S911B', version: '14', w: 360, h: 780, dpr: 3, gpu: ['Google Inc. (Qualcomm)', 'ANGLE (Qualcomm, Adreno (TM) 740, OpenGL ES 3.2)'] as [string, string], cores: 8 },
  { model: 'SM-A546B', version: '14', w: 412, h: 915, dpr: 2.625, gpu: ['Google Inc. (ARM)', 'ANGLE (ARM, Mali-G68, OpenGL ES 3.2)'] as [string, string], cores: 8 },
]
const FONTS_ANDROID = ['Roboto', 'Noto Sans', 'Noto Serif', 'Droid Sans', 'Droid Sans Mono', 'Droid Serif', 'Cutive Mono', 'Dancing Script', 'Coming Soon', 'Carrois Gothic SC', 'Noto Color Emoji', 'sans-serif-medium', 'sans-serif-condensed']
// "iPhone" PRESET. A real iPhone has a Safari engine inside (even "Chrome for iOS", Apple requires it), and we have Chromium, so this is
// weaker than Android: we hide what Safari lacks (Client Hints, userAgentData, deviceMemory, window.chrome), the rest are sizes and values of
// well-known models. A serious engine check (WebKit-specific APIs, font rendering) will expose it: "phone by looks".
const PHONES_IOS = [
  { model: 'iPhone 15', version: '17_5', w: 393, h: 852, dpr: 3, gpu: ['Apple Inc.', 'Apple GPU'] as [string, string], cores: 6 },
  { model: 'iPhone 14', version: '17_5', w: 390, h: 844, dpr: 3, gpu: ['Apple Inc.', 'Apple GPU'] as [string, string], cores: 6 },
  { model: 'iPhone 15 Pro Max', version: '17_5', w: 430, h: 932, dpr: 3, gpu: ['Apple Inc.', 'Apple GPU'] as [string, string], cores: 6 },
  { model: 'iPhone 13', version: '17_5', w: 390, h: 844, dpr: 3, gpu: ['Apple Inc.', 'Apple GPU'] as [string, string], cores: 6 },
]
const FONTS_IOS = ['Helvetica Neue', 'Helvetica', 'Arial', 'Times New Roman', 'Courier New', 'Georgia', 'Menlo', 'Avenir', 'Avenir Next', 'Gill Sans', 'Palatino', 'Optima', 'Verdana', 'Trebuchet MS', 'American Typewriter', 'Marker Felt', 'Apple Color Emoji', 'Arial Rounded MT Bold', 'Baskerville', 'Futura', 'Cochin']
export const profilePhone = (seed: number, os: 'android' | 'ios' = 'android') => { const list = os === 'ios' ? PHONES_IOS : PHONES; return list[(seed >>> 0) % list.length] }
function assembleIos(seed: number): Omit<Fingerprint, 'userAgent' | 'chromeMajor' | 'chromeFull' | 'ch'> {
  const tt = profilePhone(seed, 'ios')
  return { languages: LANGUAGES[2], hardwareConcurrency: tt.cores, deviceMemory: 8, screen: { width: tt.w, height: tt.h, availHeight: tt.h, colorDepth: 24 }, webglVendor: tt.gpu[0], webglRenderer: tt.gpu[1], seed: (seed ^ 0x9e3779b9) >>> 0, fonts: FONTS_IOS, dpr: tt.dpr, touch: 5, ios: true }
}
function assembleAndroid(seed: number): Omit<Fingerprint, 'userAgent' | 'chromeMajor' | 'chromeFull' | 'ch'> {
  const tt = profilePhone(seed)
  return { languages: LANGUAGES[2], hardwareConcurrency: tt.cores, deviceMemory: 8, screen: { width: tt.w, height: tt.h, availHeight: tt.h, colorDepth: 24 }, webglVendor: tt.gpu[0], webglRenderer: tt.gpu[1], seed: (seed ^ 0x9e3779b9) >>> 0, fonts: FONTS_ANDROID, dpr: tt.dpr, touch: 5 }
}
const CORES = [4, 6, 8, 8, 12, 16]
const MEMORY = [4, 8, 8] // navigator.deviceMemory in Chrome is capped at 8

// mulberry32: a tiny deterministic RNG, to avoid pulling in a dependency.
function prng(seed: number) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function assembleMac(seed: number): Omit<Fingerprint, 'userAgent' | 'chromeMajor' | 'chromeFull' | 'ch'> {
  const rr = prng(seed)
  const select = <T>(a: T[]) => a[Math.floor(rr() * a.length)]
  const screen = select(SCREENS_MAC)
  const [v, r] = select(GPUS_MAC)
  // availHeight: menu bar (25 px) and Dock (about 70 px) with standard macOS settings; colorDepth 30 - wide gamut of Apple displays
  return { languages: LANGUAGES[2], hardwareConcurrency: select(CORES_MAC), deviceMemory: 8, screen: { ...screen, availHeight: screen.height - (screen.height >= 956 ? 97 : 95), colorDepth: 30 }, webglVendor: v, webglRenderer: r, seed: (seed ^ 0x9e3779b9) >>> 0, fonts: FONTS_MAC, dpr: 2 }
}

function assemble(seed: number, crowdMode: boolean, chrome: string): Omit<Fingerprint, 'userAgent' | 'chromeMajor' | 'chromeFull' | 'ch'> {
  // "Privacy": one set for everyone, the most mainstream (1080p, Intel, en-US).
  if (crowdMode) {
    const [v, r] = GPUS[3]
    return { languages: LANGUAGES[2], hardwareConcurrency: 8, deviceMemory: 8, screen: { ...SCREENS[0], availHeight: 1040, colorDepth: 24 }, webglVendor: v, webglRenderer: r, seed: 1 }
  }
  const rr = prng(seed)
  const select = <T>(a: T[]) => a[Math.floor(rr() * a.length)]
  const screen = select(SCREENS)
  const [v, r] = select(GPUS)
  return {
    languages: select(LANGUAGES), hardwareConcurrency: select(CORES), deviceMemory: select(MEMORY),
    // 40 px is the Windows taskbar height, availHeight on real machines is almost always this
    screen: { ...screen, availHeight: screen.height - 40, colorDepth: 24 }, webglVendor: v, webglRenderer: r,
    seed: (seed ^ 0x9e3779b9) >>> 0,
  }
}

// We hand the pools to the profile form: manual choice is also only from real combinations, not arbitrary numbers.
// GPU name without the ANGLE wrapper: "NVIDIA GeForce GTX 1650" instead of the long WebGL string.
export const gpuName = (r: string): string => r.replace(/^ANGLE \((?:[^,]+, )?/, '').replace(/ Direct3D11.*$/, '').replace(/, D3D11\)$/, '')

// Common time zones for manual choice (the full IANA list is hundreds of lines, the user doesn't need it)
const TIMEZONES = ['Europe/Moscow', 'Europe/Kaliningrad', 'Europe/Kyiv', 'Europe/Minsk', 'Europe/Berlin', 'Europe/Paris', 'Europe/London', 'Europe/Warsaw', 'Europe/Madrid', 'Europe/Rome', 'Europe/Istanbul', 'Asia/Dubai', 'Asia/Almaty', 'Asia/Tbilisi', 'Asia/Yerevan', 'Asia/Bangkok', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Sao_Paulo']

export const fingerprintOptions = (): FingerprintOptions => ({
  base2: DEVICE_DB.map(({ id, nameText }) => ({ id, nameText })),
  screens: SCREENS, gpus: GPUS.map(([, r]) => gpuName(r)), timezones: TIMEZONES,
  languages: LANGUAGE_OPTIONS, cores: [...new Set(CORES)], memory: [...new Set(MEMORY)],
  // Templates by country (fingerprint/templates.ts): language, time zone and screen in one choice
  templates: templates(),
})

export function systemDesktopFingerprint(chromeFull: string, host = {
  platform: process.platform, arch: process.arch, version: process.getSystemVersion?.() ?? '',
}): Pick<Fingerprint, 'userAgent' | 'ch'> {
  const chromeMajor = chromeFull.split('.')[0]
  const mac = host.platform === 'darwin'
  const linux = host.platform === 'linux'
  const arm = host.arch === 'arm' || host.arch === 'arm64'
  const platform = mac ? 'Macintosh; Intel Mac OS X 10_15_7' : linux ? 'X11; Linux x86_64' : 'Windows NT 10.0; Win64; x64'
  const hints = tips(chromeMajor, chromeFull, mac ? 'mac' : 'win')
  // Keep the OS coherent with the native navigator and workers. A Linux kernel version is unnecessary in Client Hints.
  if (linux) {
    const navigatorArch = host.arch === 'arm64' ? 'aarch64' : host.arch === 'arm' ? 'armv7l' : host.arch === 'ia32' ? 'i686' : 'x86_64'
    hints.platform = 'Linux'
    hints.platformVersion = ''
    hints.navigatorPlatform = `Linux ${navigatorArch}`
  } else if (mac) {
    const version = /^\d+(?:\.\d+){0,2}/.exec(host.version)?.[0]
    hints.platformVersion = version ? [...version.split('.'), '0', '0'].slice(0, 3).join('.') : ''
  }
  hints.architecture = arm ? 'arm' : 'x86'
  hints.bitness = host.arch === 'arm' || host.arch === 'ia32' ? '32' : '64'
  return {
    userAgent: `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${chromeMajor}.0.0.0 Safari/537.36`,
    ch: hints,
  }
}

export function fingerprintForProfile(pp: Profile, chromeFull: string): Fingerprint {
  const major = chromeFull.split('.')[0]
  const privacy = pp.mode === 'privacy'
  // The preset emulates another device. Privacy uses the host desktop platform instead.
  const mac = pp.mode === 'profiles' && pp.fp?.device === 'mac'
  const ios = pp.mode === 'profiles' && pp.fp?.device === 'ios'
  const phone = pp.mode === 'profiles' && pp.fp?.device === 'android' ? profilePhone(pp.seed) : null
  const auto0 = ios ? assembleIos(pp.seed) : phone ? assembleAndroid(pp.seed) : mac ? assembleMac(pp.seed) : assemble(pp.seed, privacy, chromeFull)
  // Manual edits are only in "Profiles" mode.
  const rr = pp.mode === 'profiles' ? pp.fp : undefined
  const nativeLanguage = pp.mode === 'privacy' || rr?.systemLanguage === true
  const nativeHardware = pp.mode === 'privacy' || (rr?.systemHardware === true && !mac && !phone && !ios)
  // Device database (device-db.ts): for a Windows profile with a database row the hardware goes as a whole consistent set, not from independent pools
  const db = !mac && !phone && !ios ? fromDb(rr?.baza) : undefined
  const auto = db
    ? { ...auto0, hardwareConcurrency: db.cores, deviceMemory: db.memory, screen: { ...db.screen, availHeight: db.screen.height - 40, colorDepth: 24 }, webglVendor: db.gpu[0], webglRenderer: db.gpu[1] }
    : auto0
  // For the Mac preset the screen and GPU come entirely from the preset: manual-choice indexes refer to Windows pools and don't fit here
  const screen = mac || phone || ios ? auto.screen : (rr?.screen ?? auto.screen)
  const card = !mac && !phone && !ios && rr?.gpu !== undefined ? GPUS[rr.gpu] : undefined
  return {
    // Chrome version is the real engine version: we can't change the engine, and a UA of another version
    // is exposed by the API set. We build the string without "Electron/..." ourselves (Electron appends it by default).
    userAgent: ios
      ? `Mozilla/5.0 (iPhone; CPU iPhone OS ${profilePhone(pp.seed, 'ios').version} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/${profilePhone(pp.seed, 'ios').version.replace('_', '.')} Mobile/15E148 Safari/604.1`
      : phone
      ? `Mozilla/5.0 (Linux; Android ${phone.version}; ${phone.model}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Mobile Safari/537.36`
      : mac
      ? `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`
      : `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
    chromeMajor: major,
    chromeFull: chromeFull,
    ch: ios ? { ...tips(major, chromeFull, 'win'), navigatorPlatform: 'iPhone', mobile: true, platform: 'iOS' } : tips(major, chromeFull, phone ? { model: phone.model, version: phone.version } : mac ? 'mac' : 'win'),
    ...auto,
    ...(privacy ? systemDesktopFingerprint(chromeFull) : {}),
    nativeRendering: nativeHardware,
    nativeWorkerValues: nativeHardware,
    nativeLanguage,
    nativePlatform: privacy,
    languages: nativeLanguage ? [] : effectiveLanguage(pp, auto.languages).languages2,
    hardwareConcurrency: rr?.cores ?? auto.hardwareConcurrency,
    deviceMemory: rr?.memory ?? auto.deviceMemory,
    screen: mac || phone || ios ? auto.screen : { width: screen.width, height: screen.height, availHeight: screen.height - 40, colorDepth: 24 },
    webglVendor: card ? card[0] : auto.webglVendor,
    webglRenderer: card ? card[1] : auto.webglRenderer,
  }
}

export function applySessionFingerprint(session: Pick<Electron.Session, 'setUserAgent'>, fp: Fingerprint, locale: string, systemLanguages: string[]): void {
  // Electron retains the session's previous Accept-Language if this argument is omitted.
  session.setUserAgent(fp.userAgent, profileLanguages(fp, locale, systemLanguages).join(','))
}

export function profileLanguages(fp: Fingerprint, locale: string, systemLanguages: string[]): string[] {
  return fp.nativeLanguage ? [...new Set([locale, ...systemLanguages].filter(Boolean))] : fp.languages
}

export function screenMetrics(fp: Fingerprint) {
  const mobile = Boolean(fp.touch)
  // Desktop profiles keep the tab viewport. Phone profiles use the chosen device width so
  // responsive pages see a phone-sized layout as well as a phone-sized screen.
  return {
    width: mobile ? fp.screen.width : 0, height: 0, deviceScaleFactor: fp.dpr ?? 0, mobile,
    screenWidth: fp.screen.width, screenHeight: fp.screen.height,
    ...(mobile ? { screenOrientation: { type: 'portraitPrimary', angle: 0 } } : {}),
  }
}

const decline = (n: number, oo: [string, string, string]) => (n % 10 === 1 && n % 100 !== 11 ? oo[0] : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? oo[1] : oo[2])
export const systemTimezone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

/**
 * Effective profile language by the same rule as the time zone: manual (only "Anti-detect") -> by proxy country -> from the seed.
 * One list for both layers: it goes into both navigator.languages and Accept-Language (ses.setUserAgent), so they
 * have no way to diverge. "Privacy" does NOT set a language by proxy: the point there is to be like everyone, and a unique pair
 * "country language + mass fingerprint" stands out from the crowd.
 */
export function effectiveLanguage(pp: Profile, fromSeed: string[]): { languages2: string[]; source: 'manual' | 'by proxy' | 'from seed' } {
  if (pp.mode === 'profiles' && pp.fp?.languages?.length) return { languages2: pp.fp.languages, source: 'manual' }
  if (pp.mode === 'profiles' && pp.syncLanguage !== false && pp.proxy && pp.proxy.type !== 'net') {
    const ya = languagesByCountry(pp.proxyGeo?.countryCode)
    if (ya) return { languages2: ya, source: 'by proxy' }
  }
  return { languages2: fromSeed, source: 'from seed' }
}

// Effective profile time zone: manual (only "Anti-detect") -> by proxy country (if sync is on and the proxy
// is checked) -> otherwise undefined (the system one stays). The zone is spoofed separately from the JS fingerprint, via CDP in tabs.ts.
export function effectiveTimezone(pp: Profile): { tz: string; source: 'manual' | 'by proxy' } | undefined {
  if (pp.mode === 'profiles' && pp.fp?.timezone) return { tz: pp.fp.timezone, source: 'manual' }
  if (pp.syncZone && pp.proxy && pp.proxy.type !== 'net' && pp.proxyGeo?.tz) return { tz: pp.proxyGeo.tz, source: 'by proxy' }
  return undefined
}

// Show the user their fingerprint: REAL values from the seed (not the word "Auto"), exactly what the site will get.
export function fingerprintValues(pp: Profile): FingerprintValues {
  const f = fingerprintForProfile(pp, process.versions.chrome)
  const ee = effectiveTimezone(pp)
  const ya = effectiveLanguage(pp, assemble(pp.seed, pp.mode === 'privacy', process.versions.chrome).languages)
  return {
    seedHex: (pp.mode === 'privacy' ? 1 : pp.seed).toString(16).padStart(8, '0'),
    languages: f.nativeLanguage ? tr('fp.src.system') : f.languages.join(', '),
    languagesSource: f.nativeLanguage ? 'system' : ya.source,
    screen: f.nativeRendering ? tr('fp.src.system') : `${f.screen.width} × ${f.screen.height}`,
    cores: f.nativeWorkerValues ? tr('fp.src.system') : `${f.hardwareConcurrency} ${decline(f.hardwareConcurrency, [tr('sprof.core'), tr('sprof.cores'), tr('sprof.cores2')])}`,
    memory: f.nativeWorkerValues ? tr('fp.src.system') : tr('fp.gb', { n: f.deviceMemory }),
    gpu: f.nativeRendering ? tr('fp.src.system') : gpuName(f.webglRenderer),
    timezone: ee?.tz ?? systemTimezone(),
    timezoneSource: ee?.source ?? 'system',
    summary: reconcile(pp, f, ee, systemTimezone(), geoPoint(pp)),
  }
}
