// Global browser settings: one JSON in userData. Profile data lives in profiles.ts,
// here only what is common to all profiles: the search engine, the start page background and SHARED values for new profiles.
// A profile takes the shared values for itself at creation and keeps them from then on, so an edit here does not change past profiles.
import { app, nativeTheme } from 'electron'
import { join, isAbsolute } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { SilasSettings, NewProfileDefaults, BackupSettings } from '../shared/ipc'
import { SEARCH_ENGINES, DEFAULT_SEARCH } from '../shared/search'
import { tr, isLanguage } from '../shared/i18n'
import { initialThemeName } from '../shared/theme'
import { renameLegacyKeys } from '../shared/legacy-keys'
import { featureEnabled, mergeFeatures, type FeatureSettings, type OptionalFeature } from '../shared/features'
import { sanitizeProfileSettings } from './profile-settings'

const NEW: NewProfileDefaults = { mode: 'privacy', syncZone: true, syncLanguage: true, geoByCountry: true, hideWebrtc: true, clientHints: true }
// tabMinutes: 30 is the same as the profile sleep, and just as deliberate. More aggressive is not allowed: sleep loses an unfilled
// form and page state, and a user whose typed text vanished at the tenth minute will not trust this setting any more.
const SLEEP = { minutes: 30, ceiling: 8, cacheCleaning: true, tabMinutes: 30 }
const DEFAULT: SilasSettings = { slowDownBackground: false, searchEngine: DEFAULT_SEARCH, newProfile: { ...NEW }, sleep: { ...SLEEP }, theme: 'Steel', pageTheme: 'light' }

/** Native website appearance preference. The saved choice is applied by Chromium, not site-specific code. */
export const applyPageTheme = (mode: 'light' | 'dark' | 'system' | undefined): void => { nativeTheme.themeSource = mode === 'dark' ? 'dark' : mode === 'system' ? 'system' : 'light' }

export class Settings {
  onFeaturesChanged: ((features: FeatureSettings) => void) | null = null
  onPageThemeChanged: (() => void) | null = null
  private file = join(app.getPath('userData'), 'settings.json')
  private data: SilasSettings = { ...DEFAULT, newProfile: { ...NEW }, sleep: { ...SLEEP } }
  // The layout used to live here (field `look`), now it is part of the theme. We read the old field once, Themes carries it into the theme and asks to delete it.
  private old: unknown = undefined

  constructor(systemDark = nativeTheme.shouldUseDarkColors) {
    try {
      if (existsSync(this.file)) {
        const j = renameLegacyKeys(JSON.parse(readFileSync(this.file, 'utf8')))
        this.data = { ...DEFAULT, ...j, newProfile: { ...NEW, ...(j?.newProfile ?? {}) }, sleep: { ...SLEEP, ...(j?.sleep ?? {}) }, ...(j?.themeEdits && typeof j.themeEdits === 'object' ? { themeEdits: j.themeEdits } : {}) }
        // LANGUAGE MIGRATION. The settings file exists but has no language: so it is an old install, from the time when the interface was
        // Russian and there was no choice: we keep Russian, otherwise after an update everything would suddenly turn English for the user
        // (that is what happened on 2026-12-03). A fresh install gets English below, in the "no file" branch.
        if (j && typeof j === 'object' && j.language === undefined) this.data.language = 'ru'
        this.old = j?.kind
        delete (this.data as { kind?: unknown }).kind
        // We check extension paths like everything else from the file: a planted path is foreign code loaded into a profile
        this.data.extensions = goodPaths(j?.extensions)
      } else {
        this.data.language = 'en'
        this.data.theme = initialThemeName(systemDark)
        this.data.pageTheme = 'light' // website preference only; the interface theme still follows the OS
      }
    } catch {
      // A broken file must not crash startup: we roll back to the default.
    }
    if (this.data.pageTheme !== 'light' && this.data.pageTheme !== 'dark' && this.data.pageTheme !== 'system') this.data.pageTheme = 'light'
    delete this.data.pageThemeOverride
    this.data.features = mergeFeatures(undefined, this.data.features)
    if (!this.data.translation) this.data.translation = { server: 'https://translate.google.com', language: this.data.language ?? 'en' }
  }

  get(): SilasSettings { return this.data }
  enabled(feature: OptionalFeature): boolean { return featureEnabled(this.data.features, feature) }
  oldLook(): unknown { return this.old }
  removeOldLook(): void { this.old = undefined; writeFileSync(this.file, JSON.stringify(this.data, null, 2)) } // the file is rewritten already without the `look` field

  // The page sends a partial object; we accept only known fields of the right type and discard the rest.
  set(pp: Partial<SilasSettings>): void {
    let featuresChanged = false
    const previousPageTheme = this.data.pageTheme
    if (pp && 'features' in pp) {
      const next = mergeFeatures(this.data.features, pp.features)
      if (JSON.stringify(next) !== JSON.stringify(this.data.features)) {
        this.data.features = next
        featuresChanged = true
      }
    }
    if (pp && 'extensions' in pp) this.data.extensions = goodPaths(pp.extensions)
    const ai = pp?.aiPanel
    if (ai && typeof ai === 'object' && (ai.service === 'claude' || ai.service === 'gpt' || ai.service === 'agent') && Number.isInteger(ai.widthPx) && ai.widthPx >= 200 && ai.widthPx <= 1200) this.data.aiPanel = { service: ai.service, widthPx: ai.widthPx }
    if (typeof pp?.passwords === 'boolean') this.data.passwords = pp.passwords
    if (typeof pp?.agentScreenshot === 'boolean') this.data.agentScreenshot = pp.agentScreenshot
    if (pp?.agentModel === 'claude-sonnet-5-5' || pp?.agentModel === 'claude-haiku-5-5') this.data.agentModel = pp.agentModel
    if (typeof pp?.searchTips === 'boolean') this.data.searchTips = pp.searchTips
    if (typeof pp?.history === 'boolean') this.data.history = pp.history
    if (typeof pp?.updates === 'boolean') this.data.updates = pp.updates
    // Local API: the port within sane bounds, the token only what we ourselves issued (base64url)
    const aa = pp?.api
    if (aa && typeof aa === 'object' && Number.isInteger(aa.port) && aa.port > 1024 && aa.port < 65536 && typeof aa.token === 'string' && /^[A-Za-z0-9_-]{0,64}$/.test(aa.token)) {
      this.data.api = { turnOn: aa.turnOn === true, port: aa.port, token: aa.token }
    }
    // PIN: what arrives here is an already computed salted hash (main/pin.ts): the PIN itself is never stored in settings.
    // null means remove the PIN; so we check for the key's presence, not the value's truthiness.
    if (pp && 'pin' in pp) {
      const zz = pp.pin
      if (zz && typeof zz === 'object' && /^[0-9a-f]{8,64}$/.test(String(zz.salt)) && /^[0-9a-f]{64}$/.test(String(zz.hash2))) this.data.pin = { salt: zz.salt, hash2: zz.hash2 }
      else delete this.data.pin
    }
    if (typeof pp?.slowDownBackground === 'boolean') this.data.slowDownBackground = pp.slowDownBackground
    if (pp?.pageTheme === 'system' || pp?.pageTheme === 'light' || pp?.pageTheme === 'dark') { this.data.pageTheme = pp.pageTheme; applyPageTheme(pp.pageTheme) }
    if (typeof pp?.searchEngine === 'string' && pp.searchEngine in SEARCH_ENGINES) this.data.searchEngine = pp.searchEngine
    if (pp && 'themeEdits' in pp) { if (pp.themeEdits && typeof pp.themeEdits === 'object') this.data.themeEdits = pp.themeEdits; else delete this.data.themeEdits }
    const kk = pp?.backups as Partial<BackupSettings> | undefined
    if (kk && typeof kk === 'object') {
      const tt = this.data.backups ?? { auto: true, keep: 7 }
      if (typeof kk.auto === 'boolean') tt.auto = kk.auto
      if (Number.isInteger(kk.keep) && kk.keep! >= 1 && kk.keep! <= 60) tt.keep = kk.keep!
      if (typeof kk.folder === 'string' && kk.folder.length <= 260 && (isAbsolute(kk.folder) || /^[A-Za-z]:[\\/]/.test(kk.folder))) tt.folder = kk.folder
      if (typeof kk.lastOne === 'number' && Number.isFinite(kk.lastOne)) tt.lastOne = kk.lastOne
      this.data.backups = tt
    }
    if (typeof pp?.theme === 'string' && pp.theme.length > 0 && pp.theme.length <= 40) this.data.theme = pp.theme
    // Interface language. This list is a WHITELIST: a field not in it is silently not saved. We already got burned by this
    // twice (the language and the translation server "saved" and vanished after a restart): the test bench caught it.
    if (isLanguage(pp?.language)) this.data.language = pp.language
    // Page translation: an empty address is allowed (it is the way to turn translation off), a garbage one is not
    const per = pp?.translation
    if (per && typeof per === 'object') {
      const server = String(per.server ?? '').trim().slice(0, 300)
      let valid = !server
      if (server) { try { const u = new URL(server); valid = u.protocol === 'https:' || u.protocol === 'http:' } catch { valid = false } }
      if (valid) {
        this.data.translation = {
          server,
          key: String(per.key ?? '').slice(0, 200),
          language: /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(String(per.language ?? '')) ? String(per.language) : 'ru',
        }
      }
    }
    const ss = pp?.sleep
    if (ss && typeof ss === 'object') {
      if (typeof ss.minutes === 'number' && ss.minutes >= 0 && ss.minutes <= 1440) this.data.sleep.minutes = ss.minutes
      if (Number.isInteger(ss.ceiling) && ss.ceiling >= 1 && ss.ceiling <= 100) this.data.sleep.ceiling = ss.ceiling
      if (typeof ss.cacheCleaning === 'boolean') this.data.sleep.cacheCleaning = ss.cacheCleaning
      if (typeof ss.tabMinutes === 'number' && ss.tabMinutes >= 0 && ss.tabMinutes <= 1440) this.data.sleep.tabMinutes = ss.tabMinutes
    }
    const nn = pp?.newProfile as Partial<NewProfileDefaults> | undefined
    if (nn && typeof nn === 'object') {
      const dd = this.data.newProfile
      if (nn.mode === 'privacy' || nn.mode === 'profiles') dd.mode = nn.mode
      for (const kk of ['syncZone', 'syncLanguage', 'geoByCountry', 'hideWebrtc', 'clientHints'] as const) if (typeof nn[kk] === 'boolean') dd[kk] = nn[kk]
      if ('fp' in nn) {
        const next = sanitizeProfileSettings(nn.fp)
        if (next) dd.fp = next; else delete dd.fp
      }
      if ('proxyLibraryId' in nn) { if (Number.isInteger(nn.proxyLibraryId)) dd.proxyLibraryId = nn.proxyLibraryId; else delete dd.proxyLibraryId }
    }
    writeFileSync(this.file, JSON.stringify(this.data, null, 2))
    if (featuresChanged) this.onFeaturesChanged?.(this.data.features!)
    if (previousPageTheme !== this.data.pageTheme) this.onPageThemeChanged?.()
  }
}

// Extension folder paths: only absolute with a drive letter, no longer than 300 characters, no more than twenty and without repeats.
// This is foreign code that will be loaded into a profile, so "looks like a path" is not enough here.
function goodPaths(vv: unknown): string[] | undefined {
  if (!Array.isArray(vv)) return undefined
  const own = [...new Set(vv.filter((pp): pp is string => typeof pp === 'string' && pp.length <= 300 && isAbsolute(pp)))]
  return own.length ? own.slice(0, 20) : undefined
}
