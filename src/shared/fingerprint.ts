// The fingerprint contract: assembled by main (fingerprint/index.ts) and applied by preload (fingerprint/inject.ts).
// Client Hints: ONE source for both JS (navigator.userAgentData) and the HTTP Sec-CH-UA-* headers.
// The brand order and the GREASE brand are fixed here, so the header and JS match character by character.
export interface ClientHints {
  brands: { brand: string; version: string }[] // low entropy: major versions
  fullVersionList: { brand: string; version: string }[]
  mobile: boolean
  platform: string
  platformVersion: string
  architecture: string
  bitness: string
  model: string
  uaFullVersion: string
  navigatorPlatform: string // navigator.platform
}

export interface ServiceWorkerProfile {
  hardwareConcurrency?: number
  deviceMemory?: number
  languages?: string[]
  userAgent?: string
  platform?: string
  clientHints?: ClientHints
  denyHighEntropyUa?: boolean
  ios?: boolean
}

export interface Fingerprint {
  ch: ClientHints
  userAgent: string
  chromeMajor: string
  chromeFull: string
  languages: string[]
  hardwareConcurrency: number
  deviceMemory: number
  screen: { width: number; height: number; availHeight: number; colorDepth: number }
  webglVendor: string
  webglRenderer: string
  // The canvas noise seed: the profile's own, one for everyone in "Privacy" mode.
  seed: number
  // Keep Chromium's native screen, font and graphics behavior in Privacy mode.
  nativeRendering?: boolean
  // Keep the navigator values that Chromium also exposes in native Workers.
  nativeWorkerValues?: boolean
  nativeLanguage?: boolean
  nativePlatform?: boolean
  // The device preset (MacBook): the font set we answer "present" for (otherwise ordinary Windows), and the screen pixel density
  fonts?: string[]
  dpr?: number
  touch?: number // maxTouchPoints of the phone preset
  // The iPhone preset: Safari has no Client Hints, navigator.userAgentData, deviceMemory or window.chrome: they must be removed, not faked
  denyHighEntropyUa?: boolean
  ios?: boolean
  // The name of the one-time bridge to main for the permissions.query spoof (created by preload; the spoof takes the function and removes the name from window at once)
  permissionsBridge?: string
}
