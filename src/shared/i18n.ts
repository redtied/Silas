// Interface dictionaries (plan.md 8a). English is the reference: a missing key is taken from it rather than shown empty.
//
// THE USER CHOOSES THE LANGUAGE (settings -> Appearance). Before, it was a constant in this file, and it could be switched
// only by rebuilding. Now it is a variable, and every process sets it itself:
//   - main: at startup, from settings.json (index.ts);
//   - preload: a synchronous request to main (CHANNEL.languageSync), before the page's first frame;
//   - pages: from the bridge (window.silas.language / window.silasStart.language) before the first drawing.
// Why so and not "ask main asynchronously": half of the labels are computed at module load (the settings
// section titles, for example), and by the time the answer came they would already be built in the old language.
//
// A language change on the fly reloads our pages (main/index.ts): translating an already built DOM piece by piece
// guarantees "islands" of the old language, while reloading an internal page costs milliseconds.
//
// The interface language does NOT touch the fingerprint (navigator.language and Accept-Language come from the profile and the proxy country).
import en from './locales/en.json'
import ru from './locales/ru.json'

// Adding a language = put locales/<code>.json, import it here and add the code to LANGUAGES.
const DICTIONARIES: Record<string, Record<string, string>> = { en, ru }
export const LANGUAGES = ['en', 'ru'] as const // for now two languages: the others were postponed by the owner (2026-12-04), the infrastructure for them is ready
export type Language = (typeof LANGUAGES)[number]

// The default is ENGLISH: the build is downloaded from all over the world, and a friend had a Russian interface on first launch (2026-12-03).
export const isLanguage = (ya: unknown): ya is Language => (LANGUAGES as readonly unknown[]).includes(ya)
const valid2 = (ya: unknown): Language => (isLanguage(ya) ? ya : 'en')

// A page may have put the language into a global variable before this module loaded (startpage loads i18n.js first)
let language: Language = valid2((globalThis as unknown as { __silasLanguage?: string }).__silasLanguage)

export const UI_LANGUAGE = (): Language => language
export function setLanguage(ya: unknown): void { language = valid2(ya) }

// On a Mac the shortcut captions in the text ("Ctrl+T", "Ctrl+Shift+A") must read as a Mac user knows them: Cmd is the primary key there (see main/hotkeys.ts),
// so Ctrl+ becomes the command sign, Alt+ the option sign and Shift+ the shift sign. Ctrl+Tab and Ctrl+PgUp/PgDn stay Ctrl on a Mac (the control sign).
const ON_MAC = (typeof process !== 'undefined' && process.platform === 'darwin') || (typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform))
const macKeys = (ss: string): string => ss
  .replace(/Ctrl\+(Shift\+)?(Tab|PgUp|PgDn)/g, (_m, sh: string | undefined, k: string) => '⌃' + (sh ? '⇧' : '') + k)
  .replace(/Ctrl\+Shift\+/g, '⇧⌘')
  .replace(/Ctrl\+/g, '⌘')
  .replace(/Alt\+/g, '⌥')
  .replace(/Shift\+/g, '⇧')

export function tr(key: string, sgn?: Record<string, string | number>): string {
  const raw = DICTIONARIES[language]?.[key] ?? DICTIONARIES.en[key] ?? key
  const ss = ON_MAC ? macKeys(raw) : raw
  // Substitutions use \p{L}, not \w: \w in JS is Latin only, and a key like {name} silently stayed in the text as is
  // (exactly what the test bench caught on country templates). Our captions were Russian, so Russian substitution names were unavoidable.
  return sgn ? ss.replace(/\{([\p{L}\p{N}_]+)\}/gu, (_m, kk: string) => String(sgn[kk] ?? '')) : ss
}
