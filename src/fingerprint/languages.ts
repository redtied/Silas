// Language for the proxy country. This is one of the most visible anti-detect mismatches: IP in Germany, but the browser asks for pages
// in Russian: the mismatch is visible WITHOUT any JS, right in the Accept-Language header of every request.
//
// One list per profile goes to both places at once: navigator.languages (via the preload spoof) and Accept-Language
// (via ses.setUserAgent in tabs.ts). So they need no syncing with each other, they come from one place.
//
// WHY TWO MAPS, NOT ONE:
//  - COUNTRY_LANGUAGES: what WE SET: the country's main language with region plus English as a tail, exactly how
//    a real browser in that country looks (in Germany it's "de-DE,de,en-US,en", not just "de");
//  - ALLOWED_LANGUAGES: what we CONSIDER NORMAL when the language is picked by hand (the check in consistency.ts). English is
//    almost nowhere here: "en-US" on a Russian IP is exactly the mismatch we must warn about, and if we
//    derived the allowed set from the first map, English would be legal everywhere and the check would stop working.
// Countries missing from the map we don't judge and set no language for: inventing data is worse than having none.

export const COUNTRY_LANGUAGES: Record<string, string[]> = {
  RU: ['ru-RU', 'ru', 'en-US', 'en'],
  BY: ['ru-RU', 'ru', 'be-BY', 'en-US', 'en'],
  UA: ['uk-UA', 'uk', 'ru', 'en-US', 'en'],
  KZ: ['ru-RU', 'ru', 'kk-KZ', 'en-US', 'en'],
  DE: ['de-DE', 'de', 'en-US', 'en'],
  AT: ['de-AT', 'de', 'en-US', 'en'],
  CH: ['de-CH', 'de', 'fr-CH', 'en-US', 'en'],
  FR: ['fr-FR', 'fr', 'en-US', 'en'],
  ES: ['es-ES', 'es', 'en-US', 'en'],
  IT: ['it-IT', 'it', 'en-US', 'en'],
  PL: ['pl-PL', 'pl', 'en-US', 'en'],
  CZ: ['cs-CZ', 'cs', 'en-US', 'en'],
  NL: ['nl-NL', 'nl', 'en-US', 'en'],
  TR: ['tr-TR', 'tr', 'en-US', 'en'],
  PT: ['pt-PT', 'pt', 'en-US', 'en'],
  BR: ['pt-BR', 'pt', 'en-US', 'en'],
  JP: ['ja-JP', 'ja', 'en-US', 'en'],
  GB: ['en-GB', 'en-US', 'en'],
  US: ['en-US', 'en'],
  CA: ['en-CA', 'en', 'fr-CA', 'fr'],
  AU: ['en-AU', 'en-US', 'en'],
  IE: ['en-IE', 'en-GB', 'en'],
  SE: ['sv-SE', 'sv', 'en-US', 'en'],
  NO: ['nb-NO', 'nb', 'no', 'en-US', 'en'],
  FI: ['fi-FI', 'fi', 'en-US', 'en'],
  DK: ['da-DK', 'da', 'en-US', 'en'],
  RO: ['ro-RO', 'ro', 'en-US', 'en'],
  BG: ['bg-BG', 'bg', 'en-US', 'en'],
  GR: ['el-GR', 'el', 'en-US', 'en'],
  HU: ['hu-HU', 'hu', 'en-US', 'en'],
  AE: ['ar-AE', 'ar', 'en-US', 'en'],
  IN: ['en-IN', 'en', 'hi-IN', 'hi'],
  MX: ['es-MX', 'es', 'en-US', 'en'],
  AR: ['es-AR', 'es', 'en-US', 'en'],
  GE: ['ka-GE', 'ka', 'ru', 'en-US', 'en'],
  AM: ['hy-AM', 'hy', 'ru', 'en-US', 'en'],
  SG: ['en-SG', 'en', 'zh-CN', 'zh'],
  TH: ['th-TH', 'th', 'en-US', 'en'],
  VN: ['vi-VN', 'vi', 'en-US', 'en'],
  CN: ['zh-CN', 'zh', 'en-US', 'en'],
  TW: ['zh-TW', 'zh', 'en-US', 'en'],
  HK: ['zh-HK', 'zh', 'en-HK', 'en'],
  KR: ['ko-KR', 'ko', 'en-US', 'en'],
  ID: ['id-ID', 'id', 'en-US', 'en'],
  MY: ['ms-MY', 'ms', 'en-MY', 'en'],
  IL: ['he-IL', 'he', 'en-US', 'en'],
  SA: ['ar-SA', 'ar', 'en-US', 'en'],
  LT: ['lt-LT', 'lt', 'en-US', 'en'],
  LV: ['lv-LV', 'lv', 'en-US', 'en'],
  EE: ['et-EE', 'et', 'en-US', 'en'],
  SK: ['sk-SK', 'sk', 'en-US', 'en'],
}

/** Which MAIN languages are plausible for a person in this country (for checking, not for setting). */
export const ALLOWED_LANGUAGES: Record<string, string[]> = {
  RU: ['ru'], BY: ['ru', 'be'], UA: ['uk', 'ru'], KZ: ['ru', 'kk'], DE: ['de'], AT: ['de'], CH: ['de', 'fr', 'it'],
  FR: ['fr'], ES: ['es'], IT: ['it'], PL: ['pl'], CZ: ['cs'], NL: ['nl', 'en'], TR: ['tr'], PT: ['pt'], BR: ['pt'],
  JP: ['ja'], GB: ['en'], US: ['en'], CA: ['en', 'fr'], AU: ['en'], IE: ['en'], SE: ['sv', 'en'], NO: ['nb', 'no', 'en'],
  FI: ['fi', 'en'], DK: ['da', 'en'], RO: ['ro'], BG: ['bg'], GR: ['el'], HU: ['hu'], AE: ['ar', 'en'], IN: ['en', 'hi'],
  MX: ['es'], AR: ['es'], GE: ['ka', 'ru'], AM: ['hy', 'ru'], SG: ['en', 'zh'], TH: ['th', 'en'], VN: ['vi', 'en'],
  CN: ['zh'], TW: ['zh'], HK: ['zh', 'en'], KR: ['ko'], ID: ['id'], MY: ['ms', 'en', 'zh', 'ta'],
  IL: ['he', 'ar', 'en'], SA: ['ar'], LT: ['lt'], LV: ['lv'], EE: ['et'], SK: ['sk'],
}

/** Language list for the proxy country. undefined - the country isn't in the map, nothing to set. */
export function languagesByCountry(code: string | undefined): string[] | undefined {
  if (!code) return undefined
  const ss = COUNTRY_LANGUAGES[code.toUpperCase()]
  return ss ? [...ss] : undefined
}
