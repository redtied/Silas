// Fingerprint templates by country (Pro). One click instead of five fields: pick a country and the profile gets the language, time
// zone and screen that are the most ordinary for a person in that country.
//
// WHAT THIS DOES NOT DO, and that matters more than what it does. A template does NOT "turn" the profile into a local: the IP stays
// yours (the proxy sets it), and the fingerprint is made of a dozen values, most of which don't depend on the country.
// The template closes exactly one hole: the mismatch "IP in Germany, Moscow time zone, Russian language", the one
// visible without any JS. That's why the field list is short: language, time zone, screen.
//
// WHY ZONES ARE WRITTEN IN, NOT COMPUTED. A country often has several zones (Russia, USA), and the "main" one is a decision, not
// a calculation: we take where most people live. It can't be checked against the system: the user's machine has its own zone, and it is
// irrelevant here.
//
// WHY ONE SCREEN FOR ALL. The most common resolutions in the world are the same (1920x1080, then 1366x768): the country
// barely affects them, the device type does. So in the template the screen is simply "the most ordinary", not "country-specific":
// inventing a difference where there is none gives the profile a tell instead of a disguise.
import { COUNTRY_LANGUAGES } from './languages'

export interface Template {
  country: string // ISO code, as in the proxy geo
  nameText: string // how to show it to the user
  timezone: string // IANA
  languages: string[]
  screen: { width: number; height: number }
}

// Zone is where most people live. Countries missing here are not offered a template: inventing data is worse than having none.
const COUNTRY_TIMEZONE: Record<string, string> = {
  RU: 'Europe/Moscow', BY: 'Europe/Minsk', UA: 'Europe/Kyiv', KZ: 'Asia/Almaty',
  DE: 'Europe/Berlin', AT: 'Europe/Vienna', CH: 'Europe/Zurich', FR: 'Europe/Paris', ES: 'Europe/Madrid',
  IT: 'Europe/Rome', PL: 'Europe/Warsaw', CZ: 'Europe/Prague', NL: 'Europe/Amsterdam', TR: 'Europe/Istanbul',
  PT: 'Europe/Lisbon', BR: 'America/Sao_Paulo', JP: 'Asia/Tokyo', GB: 'Europe/London', US: 'America/New_York',
  CA: 'America/Toronto', AU: 'Australia/Sydney', IE: 'Europe/Dublin', SE: 'Europe/Stockholm', NO: 'Europe/Oslo',
  FI: 'Europe/Helsinki', DK: 'Europe/Copenhagen', RO: 'Europe/Bucharest', BG: 'Europe/Sofia', GR: 'Europe/Athens',
  HU: 'Europe/Budapest', AE: 'Asia/Dubai', IN: 'Asia/Kolkata', MX: 'America/Mexico_City', AR: 'America/Argentina/Buenos_Aires',
  GE: 'Asia/Tbilisi', AM: 'Asia/Yerevan', SG: 'Asia/Singapore', TH: 'Asia/Bangkok', VN: 'Asia/Ho_Chi_Minh',
}

const COUNTRY_NAME: Record<string, string> = {
  RU: 'Russia', BY: 'Belarus', UA: 'Ukraine', KZ: 'Kazakhstan', DE: 'Germany', AT: 'Austria', CH: 'Switzerland',
  FR: 'France', ES: 'Spain', IT: 'Italy', PL: 'Poland', CZ: 'Czechia', NL: 'Netherlands', TR: 'Turkey',
  PT: 'Portugal', BR: 'Brazil', JP: 'Japan', GB: 'United Kingdom', US: 'United States', CA: 'Canada', AU: 'Australia',
  IE: 'Ireland', SE: 'Sweden', NO: 'Norway', FI: 'Finland', DK: 'Denmark', RO: 'Romania', BG: 'Bulgaria',
  GR: 'Greece', HU: 'Hungary', AE: 'UAE', IN: 'India', MX: 'Mexico', AR: 'Argentina', GE: 'Georgia', AM: 'Armenia',
  SG: 'Singapore', TH: 'Thailand', VN: 'Vietnam',
}

// The most ordinary resolution. The second (1366x768) is left in the code on purpose: if a "laptop" template is needed,
// change it here, don't scatter numbers across the interface.
const SCREEN_USUAL = { width: 1920, height: 1080 }

/** All templates: only countries with both a language and a zone. Sorted by name, as people read them. */
export function templates(): Template[] {
  return Object.keys(COUNTRY_TIMEZONE)
    .filter((kk) => COUNTRY_LANGUAGES[kk] && COUNTRY_NAME[kk])
    .map((kk) => ({ country: kk, nameText: COUNTRY_NAME[kk], timezone: COUNTRY_TIMEZONE[kk], languages: [...COUNTRY_LANGUAGES[kk]], screen: { ...SCREEN_USUAL } }))
    .sort((a, b) => a.nameText.localeCompare(b.nameText, 'ru'))
}

/** One country's template (to apply by code from the proxy geo). */
export function template(code: string | undefined): Template | undefined {
  const kk = String(code ?? '').toUpperCase()
  return templates().find((sh) => sh.country === kk)
}
