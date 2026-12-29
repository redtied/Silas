// "One machine in one country" check. Any mismatch between fingerprint layers is worse than no spoofing at all,
// so all layers are compared in one place and the result is shown to the user as rows in the "Fingerprint" section.
// What is compared: userAgent, Sec-CH-UA headers, navigator.userAgentData, navigator.platform, languages,
// Accept-Language, time zone and coordinates (proxy country).
import type { Fingerprint } from '../shared/fingerprint'
import type { Profile, ConsistencySummary } from '../shared/ipc'
import { clientHintHeaders } from './clienthints'
import type { GeoPoint } from './geo'
import { ALLOWED_LANGUAGES } from './languages'
import { tr } from '../shared/i18n'

type Line2 = ConsistencySummary['lines'][number]

// Country -> languages plausible for a person there. One map for the whole fingerprint, living in languages.ts next to the one
// used to pick the language: two copies of this list would diverge one day, and the check would start complaining about what it set itself.

export function reconcile(pp: Profile, oo: Fingerprint, timezone: { tz: string; source: string } | undefined, system: string, point: GeoPoint | undefined): ConsistencySummary {
  const ss: Line2[] = []
  const okFlag = (nameText: string, value: string) => ss.push({ nameText, value, status: 'ok' })
  const bad = (nameText: string, value: string) => ss.push({ nameText, value, status: 'warn' })
  const info = (nameText: string, value: string) => ss.push({ nameText, value, status: 'info' })

  // 1. One Chrome in all layers: UA, CH header, JS brands
  const majorUA = /Chrome\/(\d+)/.exec(oo.userAgent)?.[1]
  const header2 = clientHintHeaders(oo)
  const brandsJS = oo.ch.brands.map((b) => `"${b.brand}";v="${b.version}"`).join(', ')
  // The GREASE brand ("Not:A-Brand", "Not?A_Brand", etc.) in real Chrome differs every time and has a different version, so we compare only
  // "Chromium" and "Google Chrome". The GREASE name used to be hard-coded, and the check falsely went red for profiles with another name (found by a test 2026-12-04).
  const versionsMatch = majorUA === oo.chromeMajor && oo.ch.brands.every((b) => !['Chromium', 'Google Chrome'].includes(b.brand) || b.version === oo.chromeMajor)
  // iPhone: Safari has neither Client Hints nor userAgentData, so "consistency" here means exactly the opposite: they must be absent everywhere
  // (otherwise the check showed red for correctly hidden fields, and on Mac and Android the platform always showed "mismatch" because
  // it was compared only with Windows)
  if (oo.ios) okFlag('Chrome', tr('fp.iosOk'))
  else if (versionsMatch && header2['Sec-CH-UA'] === brandsJS) okFlag('Chrome', tr('fp.chromeOk', { v: oo.chromeMajor }))
  else bad('Chrome', tr('fp.chromeBad'))

  if (pp.clientHints === false && !oo.ios) bad('Client Hints', tr('fp.chBad'))

  // 2. One platform: UA, CH, navigator.platform. The expected pair is taken from the UA itself, for any device preset
  const platforms: [RegExp, string, RegExp][] = [
    [/iPhone/, 'iOS', /^iPhone$/],
    [/Android/, 'Android', /^Linux armv81$/],
    [/Macintosh/, 'macOS', /^MacIntel$/],
    [/Windows NT/, 'Windows', /^Win32$/],
    [/X11; Linux/, 'Linux', /^Linux /],
  ]
  const expected = platforms.find(([ua]) => ua.test(oo.userAgent))
  const platformMatched = !!expected && oo.ch.platform === expected[1] && expected[2].test(oo.ch.navigatorPlatform) &&
    (oo.ios || header2['Sec-CH-UA-Platform'] === `"${expected[1]}"`)
  if (platformMatched) okFlag(tr('fp.platform'), tr('fp.platformOk'))
  else bad(tr('fp.platform'), tr('fp.platformBad'))

  // 3. Language: navigator.languages and Accept-Language are built from one list (ses.setUserAgent in tabs.ts)
  const lang = oo.languages[0]
  if (oo.nativeLanguage) info(tr('fp.language'), tr('fp.src.system'))
  else info(tr('fp.language'), tr('fp.languageWorker', { list: oo.languages.join(', ') }))

  // 4. Time zone and proxy country
  const gg = pp.proxy && pp.proxy.type !== 'net' ? pp.proxyGeo : undefined
  const tz = timezone?.tz ?? system
  if (!pp.proxy || pp.proxy.type === 'net') {
    info(tr('fp.tzCountry'), tr('fp.tzNoProxy', { tz }))
  } else if (!gg) {
    bad(tr('fp.tzCountry'), tr('fp.tzUnchecked', { tz }))
  } else {
    if (tz === gg.tz) okFlag(tr('fp.tz'), tr('fp.tzOk', { tz, country: gg.country }))
    else bad(tr('fp.tz'), tr('fp.tzBad', { tz, country: gg.country, ipTz: gg.tz }))
    const expected = ALLOWED_LANGUAGES[gg.countryCode]
    if (expected && !oo.nativeLanguage) {
      if (expected.includes(lang.split('-')[0])) okFlag(tr('fp.langCountry'), tr('fp.langCountryOk', { lang: lang, country: gg.country }))
      else bad(tr('fp.langCountry'), tr('fp.langCountryBad', { lang: lang, country: gg.country }))
    }
    if (point) okFlag(tr('fp.geo'), tr('fp.geoOk', { lat: point.latitude.toFixed(3), lon: point.longitude.toFixed(3) }))
    else info(tr('fp.geo'), tr('fp.geoNone'))
  }

  // 5. WebRTC
  if (pp.hideWebrtc) okFlag('WebRTC', tr('fp.rtcHidden'))
  else bad('WebRTC', tr('fp.rtcVisible'))

  return { ok: !ss.some((x) => x.status === 'warn'), lines: ss }
}
