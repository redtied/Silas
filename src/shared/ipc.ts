import type { Theme, PageBackground, Surface } from './theme'
import type { Look } from './look'
// Contracts between main and the UI. If you change the exchange, change it here and not in the implementation.

export type FingerprintMode = 'privacy' | 'profiles'

// The AI panel: the user signs in on the sites themselves, as in Chrome. No API keys: we do not front tokens.
export type AiService = 'claude' | 'gpt' | 'agent' // agent is our agent on an API key (main/agent.ts), not a site
// links are addresses found in the AI answer: the header shows them as buttons, opened only on the user's click
export interface AiPanelState { service: AiService; services?: AiService[]; widthPx: number; address: string; links2?: string[] }
// The extension panel: which is shown, which others exist in this profile and whether they have a page of their own
// The side panel on the right: the "Chat" and "Extensions" tabs (main/side-panel.ts). The chat tab exists only with live Pro:
// without it the tab strip is not drawn at all, and the panel looks like the former extension panel.
export type PanelTab = 'chat' | 'ext' | 'wallet'
export interface ExtensionPanelState {
  uid: string
  widthPx: number
  bookmark: PanelTab
  chat: boolean // show the chat tab (Pro is in place)
  wallet: boolean // show the wallet tab (it is on for this profile)
  unread: number // the dot on the chat tab
  extensions: Array<{ uid: string; nameText: string; hasPage: boolean; pinned: boolean }>
}

export interface Tab {
  id: number
  url: string
  title: string
  loading: boolean
  /** The tab is asleep: its page is closed and takes no memory, the address and title remain. Pressing the tab brings it back. */
  sleeping?: boolean
  /** The site icon (a data URL up to ~2 KB). Downloaded by main via the PROFILE session, i.e. through its proxy; the header does not go to the network. */
  icon?: string
}

// 'net' means no proxy; 'vpn' is a WireGuard tunnel brought up INSIDE the profile and given out as a local SOCKS5 (main/vpn.ts).
// The VPN stands in this same list deliberately: for a profile it is the same "what I go through", and it is chosen in the same place with one
// dropdown. There must not be two different places for one idea.
export type ProxyType = 'net' | 'http' | 'socks5' | 'vpn'

// The profile proxy. There is NO password here and cannot be: it lies encrypted (safeStorage): for a profile in secrets.bin,
// for a library proxy in proxies.json. libraryId is a reference to a library entry (the password is taken from it too).
export interface Proxy {
  type: ProxyType
  host: string
  port: number
  login?: string
  libraryId?: number
  /** For type='vpn': the WireGuard config name. Host and port are service ones: the real port is given by the tunnel at bring-up. */
  vpn?: string
}

// The proxy check result: external IP, country, city, latency and the time zone of this country.
export interface Geo {
  ip: string
  country: string
  countryCode: string
  city: string
  tz: string
  lat?: number // the city/region center by proxy IP; geolocation is built from it (with a spread by the profile seed)
  lon?: number
  ms: number
  at: number // when it was checked (ms since epoch)
}

// Manual fingerprint edits. A field not set = taken from the profile seed. They work only in "Anti-detect" mode.
export interface FingerprintSettings {
  languages?: string[]
  systemLanguage?: boolean
  systemHardware?: boolean
  cores?: number
  memory?: number
  screen?: { width: number; height: number }
  gpu?: number // an index in the GPU pool (fingerprint/index.ts)
  baza?: string // a device database row (fingerprint/device-db.ts): a consistent screen+GPU+cores+memory set for a Windows profile
  device?: 'win' | 'mac' | 'android' | 'ios' // device type: a MacBook replaces the platform, UA, Client Hints, screen and GPU entirely (fingerprint/index.ts)
  timezone?: string // IANA, by hand; otherwise by proxy country (syncZone) or the system one
}

// Account data in a profile. The password and 2FA secret are NOT put HERE: they go through safeStorage into secrets.bin.
// fields are arbitrary pairs (every service has its own), stored openly: no secrets may be kept in them.
export interface Account {
  email?: string
  login?: string
  fields?: { nameText: string; value: string }[]
}
// The Silas account: a 16-digit number is the only key (no email, no password). It lies in userData/account.bin under safeStorage, NOT in profiles.
// State for the screens: creation is the first launch on clean data (the number is not yet created), signin means the number must be entered, ok means signed in.
export interface AccountState {
  mode: 'create' | 'signIn' | 'ok'
  hasNumber: boolean // on this machine a number is stored (on the sign-in screen: check the entered one rather than accept any)
  proUntil: number | null // ms; null means free
  wait2: number // seconds until the next sign-in attempt; 0 means allowed
}
// Error codes: the page takes the text from the dictionary by them (acc.err.*), main sends nothing human
export type AccountError = 'format' | 'typo' | 'wrong' | 'wait' | 'pause' | 'last4' | 'nostore' | 'nopending' | 'source'
export type AccountResult = { ok: true } | { error: AccountError; wait2?: number }
// Shared values for NEW profiles (settings.json). A profile takes them for itself at creation and keeps them from then on.
export interface NewProfileDefaults {
  mode: FingerprintMode
  syncZone: boolean
  syncLanguage: boolean // language by proxy country
  geoByCountry: boolean // spoof geolocation by proxy country
  hideWebrtc: boolean
  clientHints: boolean // rewrite Client Hints; it is better not to turn off: the headers would diverge from navigator.userAgentData
  proxyLibraryId?: number // the default proxy from the library
  fp?: FingerprintSettings // default fingerprint values; empty means each new profile takes them from its seed. They work in "Anti-detect" mode
}
export type LabelType = 'solid' | 'metal' | 'gradient' | 'glass'

// The profile mark is the only colored place of the interface. Exactly what the user entered is stored;
// the edge and glow are raised by visible() (shared/color.ts), this is not reflected in the profile.
export interface Label {
  color: string // hex '#4ea3ff'
  type: LabelType
  alpha?: number // 0.05..1, only for 'glass'
}

export interface Profile {
  id: number
  name: string
  mode: FingerprintMode
  seed: number // the profile fingerprint seed: fixed at creation so the profile does not "change device"
  proxy?: Proxy
  proxyGeo?: Geo // the last proxy check: the time zone is filled in from it
  syncZone: boolean // time zone by proxy country, true by default
  // Language (navigator.languages and Accept-Language) by proxy country, true by default. No field means we consider it on:
  // a profile may have been created before the setting appeared, and an IP in Germany with Russian language is a mismatch visible without JS.
  syncLanguage?: boolean
  hideWebrtc: boolean // do not give sites local addresses via WebRTC, true by default
  geoByCountry: boolean // geolocation by proxy country
  clientHints: boolean // rewrite the Sec-CH-UA-* headers
  // The wallet (WalletConnect) in THIS profile's pages: sites see window.ethereum, the phone signs.
  // Off by default: the presence of a wallet is itself a sign, it must not be hung on all silently (main/wallet.ts).
  wallet?: boolean
  // Which shared values the user touched in the profile ("own"); the rest are "from Silas settings". No field means an old profile, no labels.
  own?: string[]
  downloadFolder?: string // the profile's own downloads folder; if none, a subfolder "Silas/<profile name>" in the system "Downloads"
  downloadAsk?: boolean // "always ask where to save"; off by default
  zoom?: Record<string, number> // page zoom per domain FOR THIS profile (host -> percent); 100 is not stored
  // Change the proxy to the next one from the library on every profile sign-in (when it has no live tabs).
  // The point is that a site does not see the same address for the profile day after day.
  proxyRotation?: boolean
  // One-time profile: on app exit (or on "close one-time") it is deleted entirely: profile, partition,
  // secrets, history. Needed for one visit to a site after which nothing must remain.
  oneTime?: boolean
  strictIsolation?: boolean // optional same-origin resource boundary (Privacy only)
  blockSharedWorker?: boolean // optional native denial in Privacy, also enforced by strict isolation
  withoutHistory?: boolean // keep no history in this profile (the main switch is the shared "history" setting)
  // Extensions disabled in exactly THIS profile (paths). An extension is installed on the browser, but not every profile needs a wallet:
  // an extra extension both eats memory and sees everything happening in the profile. No field means all are on.
  extOff?: string[]
  // Extensions pinned in the header (their ids, not paths). Also a PROFILE property: in a work profile a wallet is needed at hand,
  // in a personal one a blocker, and keeping one shared row of icons for all profiles would be inconvenient and would hint at too much.
  extPin?: string[]
  group?: string // group for the "All profiles" manager (a string)
  lastSignIn?: number // ms; set when the profile is chosen
  accId?: number // OBSOLETE: a reference to the account library, which no longer exists in the interface. It lies in the file untouched, unused
  account?: Account // OBSOLETE: account data before the library; lives only until migration to accounts.json
  fp?: FingerprintSettings
  notes?: string
  mark: Label
  avatar?: string // the picture file name in userData/avatars (without a path); we do NOT store the picture in the profile JSON
}

// What the profile form sends. No id means we create a new one. Secrets go in SEPARATE fields and do not get into profiles.json:
// undefined means do not change, '' means delete, a string means write (encrypted by safeStorage into secrets.bin).
export type ProfileInput = Omit<Profile, 'id' | 'seed' | 'avatar' | 'proxyGeo' | 'lastSignIn'> & {
  id?: number
  seed?: number // the seed from "Generate a new fingerprint": the fields were already shown before saving, saving only fixes
  proxyGeo?: Geo
  avatarPng?: Uint8Array // already shrunk by the page to a 128x128 PNG; main puts it into userData/avatars itself
  removeAvatar?: boolean
  proxyPassword?: string
}

export interface BackupSettings { auto: boolean; keep: number; folder?: string; lastOne?: number }
export type SearchEngine = 'google' | 'duckduckgo' | 'startpage'
// Global browser settings (settings.json in userData), not tied to a profile.
export interface SilasSettings {
  features?: import('./features').FeatureSettings
  slowDownBackground: boolean // the start page logo field: slower and rarer frames (laptop, battery)
  pageTheme?: 'light' | 'dark' | 'system' // the colour scheme websites see: light, dark, or system; applied natively
  pageThemeOverride?: boolean // legacy setting removed on load
  searchEngine: SearchEngine // search from the address bar; addresses are in shared/search.ts
  newProfile: NewProfileDefaults // shared values: they change only FUTURE profiles
  sleep: SleepSettings
  theme: string // the name of the chosen theme (userData/settings.json)
  backups?: BackupSettings // backups: the small copy schedule and the folder
  // Folders of unpacked Chrome extensions (wallets and the like). We store PATHS, not copies: the user updates the folder themselves,
  // and our copy would silently go stale. Loaded into each profile when its first tab comes up (main/extensions.ts).
  extensions?: string[]
  aiPanel?: { service: AiService; widthPx: number } // the Claude/GPT panel: what to open and what width (main/ai-panel.ts)
  extensionsPanel?: { widthPx: number } // the side panel width: chat and extensions (main/side-panel.ts)
  // Page translation (main/translation.ts). The user enters the server: the page goes THERE, and choosing that for them is not allowed.
  // Empty means the translate button honestly says there is nowhere to translate and leads to settings.
  translation?: { server: string; key?: string; language: string }
  // Interface language: a code from LANGUAGES (shared/i18n.ts). Empty means Russian. It does not affect the fingerprint (there the language comes from the profile and proxy country)
  language?: string
  // Update check (main/updater.ts): on by default. We only ASK whether there is a new version,
  // and show a link; downloading and installing are by hand (without code signing auto-update would be a hole)
  updates?: boolean
  // Local API (Pro): whether on, the port and token (main/api.ts). The token lies here, in settings: it is not a password-level
  // secret but a key to a local port, and the user must be able to read it and put it into their script
  api?: { turnOn: boolean; port: number; token: string }
  // PIN for secrets: salt and hash (main/pin.ts). The PIN itself is not stored; null in set() removes the PIN
  pin?: { salt: string; hash2: string } | null
  // Visit history: kept by default. false means write in no profile (a profile also has its own noHistory)
  history?: boolean
  agentScreenshot?: boolean // the agent also sends the model a page frame (on by default; a model with images is needed)
  agentModel?: string // the agent model: claude-sonnet-5-5 or claude-haiku-5-5 (cheaper)
  searchTips?: boolean // query suggestions from the search engine under the start page search field. OFF by default: every letter goes to the search engine
  passwords?: boolean // the password manager: offer to save and fill in. On by default; false means do not ask and do not fill in
  themeEdits?: ThemeEdits // what the user dialed in on top of the chosen theme in the editor (tokens, motif); "Reset" clears it
  // the header and start page layout is part of the theme (Theme.layout), it is no longer here
}

// Edits on top of the chosen theme. Applied as is and pass the same check as an imported theme.
export interface ThemeEdits {
  tokens?: Record<string, string | null> // null means "back to factory": the key is removed
  motif?: string
  settingsMotif?: Record<string, number | string | boolean | null>
  backgroundPage?: Partial<PageBackground> | null // null means remove the background file
  surfaces?: Record<string, Partial<Surface> | null> // per element; null means return the factory surface
  spot?: Record<string, Record<string, string | null> | null> // per-element colors: element -> { text|background|edge|glow }; null means return to the shared one
  params?: Record<string, number | string | boolean | null>
}

// Profile sleep (Electron cannot "discard": sleep = close the WebContents, the partition and cookies stay on disk)
export interface SleepSettings {
  minutes: number // auto-sleep on idleness, 0 means never
  ceiling: number // how many profiles are live at once; when exceeded, the least recently used falls asleep
  cacheCleaning: boolean // clear the cache of a profile that sleeps longer than a day
  // Sleep of INDIVIDUAL tabs inside a live profile, minutes of idleness; 0 means never. This is the main memory win:
  // the profile stays on screen and online, while its background tabs hold no memory. The active one is never put to sleep.
  tabMinutes: number
}

// A row of the "All profiles" manager
export interface ManagerRow {
  id: number
  name: string
  mode: FingerprintMode
  mark: Label
  avatar?: string
  proxy: string // "DE . host" or empty
  tabs: number
  state: 'active' | 'live' | 'sleeping'
  group: string
  notes: string
  lastSignIn: number
}
export interface ManagerData { lines: ManagerRow[]; avatarsUrl: string; liveCount: number; ceiling: number }

export interface FingerprintOptions {
  screens: Array<{ width: number; height: number }>
  gpus: string[]
  base2?: Array<{ id: string; nameText: string }>
  languages: string[][]
  cores: number[]
  memory: number[]
  timezones: string[]
  // Fingerprint templates by country (Pro): language, zone and screen in one choice (fingerprint/templates.ts)
  templates?: Array<{ country: string; nameText: string; timezone: string; languages: string[]; screen: { width: number; height: number } }>
}

// What the profile settings window shows: REAL values from the seed, not the word "Auto".
export interface FingerprintValues {
  seedHex: string
  languages: string
  screen: string
  cores: string
  memory: string
  gpu: string
  timezone: string // effective zone: by hand / by proxy / system
  timezoneSource: 'manual' | 'by proxy' | 'system'
  languagesSource: 'manual' | 'by proxy' | 'from seed' | 'system' // where the language list came from
  summary: ConsistencySummary
}

// "One machine in one country": check rows and the result. warn is a mismatch a site may catch.
export interface ConsistencySummary {
  ok: boolean
  lines: { nameText: string; value: string; status: 'ok' | 'warn' | 'info' }[]
}

export interface ProfileSettings {
  profile: Profile
  proxyPassword: boolean // a secret exists (the value itself does not reach the UI until the user presses "show")
  avatarsUrl: string
  profiles: { id: number; name: string }[]
}

// A proxy library entry for the table (we do not give the password, only the fact that it exists)
export interface ProxyLibEntry {
  id: number
  name: string
  type: ProxyType
  host: string
  port: number
  login?: string
  password: boolean
  geo?: Geo
  ok?: boolean | null // null/undefined means not checked
  profiles: number // how many profiles use it
}

export type DirectDiagnostic = 'ip-only' | 'with-dnsbl'
export type ProfileDiagnosticInput =
  | { intent: 'saved-profile'; profileId: number; expectedProxy: Proxy | null; direct?: 'ip-only' }
  | { intent: 'draft'; profileId: number; expectedProxy: Proxy | null; proxy: Proxy | null; pass?: string; direct?: DirectDiagnostic }
export type ProxyCheckInput = { all: true } | { libraryId: number } | ProfileDiagnosticInput

/** Display-only report, intentionally distinct from the profile's legacy Geo settings. */
export interface ExitDiagnostic {
  ip: string
  ms: number
  at: number
  location?: { countryCode: string; country: string; source: 'DB-IP Lite'; release: string }
  dnsbl?: { lists: string[]; queried: number; answered: number }
}
export interface CheckResult {
  ok: boolean
  /** A service's TLS-authenticated response is not proof of every browser request's route. */
  verified?: false
  diagnostic?: ExitDiagnostic
  error?: string
}

// The blocking state for the active tab's site (null means not http(s), for example the start page).
export interface BlockingSite {
  host: string
  blocked: number // how many requests were blocked on this page
  exempt: boolean // blocking is turned off by the user for the domain
}

export interface TabsState {
  features?: import('./features').FeatureSettings
  tabs: Tab[] // only tabs of the active profile
  activeId: number | null
  profiles: Profile[]
  activeProfileId: number
  avatarsUrl: string // file:// of the directory with profile pictures, with a slash at the end
  site: BlockingSite | null
  live?: number // how many profiles are live now (with open tabs)
  pageTheme?: 'light' | 'dark' // effective native appearance (including system mode)
  workerRestartRequired?: boolean // saved SharedWorker setting differs from active Blink preference
  windowProfiles?: number[] // profiles open in other windows
  downloads?: { total: number; going: number; waitingList: number; newOnes?: boolean } // downloads of the active profile: a header button
  zoom?: number // zoom of the active page, % (the header shows an icon when not 100)
  ceiling?: number // live ceiling
  proxyError?: string | null // the active profile's proxy did not come up or did not accept the password: a plate in the header
  extensions?: HeaderExtension[] // loaded in the active profile: the puzzle button and pinned icons
  chat?: { unread: number } // the chat button in the header: exists only with live Pro, the dot is unread messages
  record?: boolean // action recording is running in this window's page: a red "stop" button in the header (main/recorder.ts)
  wallet?: boolean // the wallet is on for the active profile: its icon appears in the header (main/wallet.ts)
}

/** An extension through the header's eyes: icon, name and whether it is pinned for THIS profile (a wallet for the work one, a blocker for the personal one). */
export interface HeaderExtension { uid: string; nameText: string; icon: string; pinned: boolean; hasPage: boolean }

// UI -> main
export const CH = {
  newTab: 'tab:new',
  close: 'tab:close',
  select: 'tab:select',
  navigate: 'tab:navigate',
  back: 'tab:back',
  forward: 'tab:forward',
  refresh: 'tab:reload',
  selectProfile: 'profile:select',
  createProfile: 'profile:create',
  deleteProfile: 'profile:delete',
  uiHeight: 'ui:height',
  siteBlocking: 'blocker:site',
  networkSettings: 'ui:net-settings', // the button of the "Proxy not working" plate
  // The profile menu is a separate transparent WebContentsView over the tab (the header cannot hold a dropdown)
  openMenu: 'menu:open',
  // The puzzle button and pinned extension icons in the header (as in Chrome)
  extFromHeader: 'ext:from-header', extPin: 'ext:pin',
  underCursor: 'window:under-cursor', // tab drag: which window of ours is under the cursor now
  menuClose: 'menu:close',
  menuAction: 'menu:action',
  menuState: 'menu:state',
  // start page -> main (invoke): the profile list + which is active
  startProfiles: 'start:profiles',
  startOptions: 'start:options',
  startSave: 'start:save',
  startPicture: 'start:pick-avatar',
  startSearch: 'start:search',
  // the settings window (settings.html)
  profileInfo: 'set:profile',
  secretInfo: 'set:secret',
  previewInfo: 'set:fp-preview',
  seedInfo: 'set:seed',
  newProfileInfo: 'set:new-profile',
  proxyList: 'set:px-list',
  proxyImport: 'set:px-import',
  proxyDelete: 'set:px-delete',
  proxyCheck: 'set:px-check',
  lookSync: 'view:sync',
  kind: 'view:apply', // main -> windows: the layout changed
  setLook: 'view:set',
  headerEditNow: 'view:edit-header', // main -> header: enter the "Customize header" mode
  headerEdit: 'view:start-edit',
  headerReady: 'view:header-done', // header -> main: editing finished (Done/Cancel), return to settings // settings -> main: close the overlay and turn on the header edit mode
  themeEdit: 'theme:patch',
  themeReset: 'theme:reset',
  themeCreate: 'theme:create',
  themeDuplicate: 'theme:duplicate',
  themeRename: 'theme:rename',
  themeDelete: 'theme:delete',
  lookGive: 'view:get',
  themeSync: 'theme:sync', // preload takes the theme synchronously, before the first frame: without a flash of the old palette
  theme: 'theme:apply', // main -> windows: the theme changed
  themesList: 'theme:list',
  themePick: 'theme:select',
  themesImport: 'theme:import',
  themeExport: 'theme:export',
  themesFolder: 'theme:folder',
  startEditBegin: 'view:start-layout-begin', // settings -> main: turn on arrangement on the visible start page (invoke -> false if the start page is not open)
  startEdit: 'view:start-layout-mode', // main -> start page: arrangement mode on/off
  startEditEnd: 'view:start-layout-end', // start page -> main: Done/Cancel: return to settings
  downloadsState: 'dl:state', // main -> downloads panel
  downloadsAction: 'dl:action', // panel -> main
  tabReorder: 'tab:reorder', // header -> main: tab id is now at index (in the active profile's tab order)
  tabMoveOut: 'tab:detach', // header -> main: a tab was pulled out of the strip: open it in its own window (the same profile, the same cookies)
  pinReply: 'pin:answer', // header -> main: the answer to the plate "the site is pinned to another profile"
  privacyStrictState: 'privacy:strict-state', // preload only: read actual profile session policy
  permissionsState: 'perm:state', // page preload (sync) -> main: what is actually allowed to this origin in this profile
  permissionReply: 'perm:answer', // header -> main: the answer to a site permission question
  layerLeave2: 'layer:leave', // main -> layer: play the exit
  layerLeft: 'layer:gone', // layer -> main: the exit is played, can be removed
  layerEntry: 'layer:enter', // main -> layer: opened again while it was leaving
  layerReady: 'layer:ready', // layer -> main: the state is received and drawn; without this report within 3 s the layer is removed (main/layer.ts, the watchdog)
  layerFailed: 'layer:fail', // layer -> main: the drawing failed: remove me at once, do not wait for the deadline
  plateText: 'plate:text', // main -> link address plate: what to show
  plateSize: 'plate:size', // plate -> main: how much space the text took (the layer shrinks exactly to it)
  toggleDownloads: 'dl:toggle', // header -> main: open/close the panel
  folderInfo: 'profile:pick-folder', // profile page -> main: choose a downloads folder (only main knows the path)
  errorExternal: 'err:external-http', // trusted empty HTTP error page, main confirms and owns the URL
  errorRefresh: 'err:reload', // error page -> main: load the original address again
  proxyErrorMsg: 'err:proxy', // error page -> main: open the profile proxy check
  errorException: 'err:cert-allow', // error page -> main: the second confirmation is passed, an exception for the host (main takes the address, not the page)
  resetZoom: 'tab:zoom-reset', // the zoom icon in the address bar: return 100%
  findState: 'find:state', // main -> find plate: the text, "3 / 17", whether focus is needed
  findEvent: 'find:event', // plate -> main: input, next/back, close
  ctxState: 'ctx:state', // main -> context menu layer: what to show and where
  tabsMenuInfo: 'tab:menu', // right click on a tab in the strip: header -> main, the menu is drawn by the same layer as the context one
  ctxAction:'ctx:action', // layer -> main: an item is chosen
  ctxClose: 'ctx:close',
  toast: 'ui:toast', // main -> header: a short message with a button (a link opened in another profile)
  focusAddress: 'ui:focus-address', // main -> header: Ctrl+L / F6 / Alt+D: focus into the address bar with everything selected
  lookPicture: 'view:pick-image', // settings -> main: choose a picture for your own start page block
  themeBackground: 'theme:bg-pick',
  themePictureTurn: 'theme:surface-image', // settings -> main: a picture for an element's surface
  dotChannel: 'view:open-colors', // header/settings -> main: open settings on the element's per-element colors (right click in edit mode)
  dotsOpen: 'view:colors-select', // main -> settings: choose an element // settings -> main: choose a background file (copied into userData/themes/media)
  themeBytes: 'theme:media-bytes', // the page asks for the background file bytes: needed by the shader, and WebGL does not take file:// pictures (a dangerous source)
  themeMedia: 'theme:media-url', // page preload: the base file:// URL of the media folder (sync)
  windowActive: 'win:active', // main -> pages: whether the window is in focus (the video background pauses)
  managerData: 'mgr:data',
  managerPlace: 'mgr:size',
  managerSleep: 'mgr:sleep',
  managerSleepAll: 'mgr:sleep-all',
  managerCache: 'mgr:cache',
  managerCacheSleeping: 'mgr:cache-sleeping',
  managerSelect: 'mgr:select',
  managerOpen: 'mgr:open',
  linkChosenInfo: 'link:chosen', rulesList: 'rules:list', ruleSet: 'rules:set', ruleRemove: 'rules:remove', cloneInfo: 'profile:clone',
  cookiesImport: 'cookies:import', // page -> main: entries ALREADY parsed by shared/cookies-parse.ts; main parses and checks again and pours into the profile session
  profilesChanged: 'profiles:changed', // main -> all internal pages: a profile was created, deleted or changed: re-read the list (main sends, see the request to main)
  diskInfo: 'disk:profile', cacheClear: 'disk:clear-cache',
  // Hotkeys: the table lives in main (hotkeys.ts), the user's own combinations in userData/hotkeys.json
  hotkeysList: 'keys:list', hotkeySet: 'keys:set', hotkeysReset: 'keys:reset',
  permissionsList: 'perm:list', permissionRevoke: 'perm:revoke',
  // Chrome extensions: the list, add an unpacked folder, remove
  extensionsList: 'ext:list', extensionAdd: 'ext:add', extensionRemove: 'ext:remove', extensionInProfile: 'ext:in-profile',
  // The AI panel (Claude and GPT): the panel header -> main and the state back
  aiClose: 'ai:close', aiService: 'ai:service', aiRefresh: 'ai:reload', aiWider: 'ai:width', aiToTab: 'ai:to-tab', aiState: 'ai:state',
  // The AI panel's link with the browser: give the chat the page address and selection, collect links from the answer, open the chosen one
  aiAgentSnapshot: 'ai:agent-snap', aiAgentPerform: 'ai:agent-run', // semi-automatic via chat (main/agent.ts)
  aiFromPage: 'ai:from-page', aiLinks: 'ai:links', aiOpen: 'ai:open', aiSay: 'ai:say',
  aiHeight: 'ai:height', // the header page computes its own height: main expands the view for the second row
  // The side panel: the "Extensions" tab (its own page, for a wallet the one where it asks for confirmation)
  // and the "Chat" tab (Pro). main/side-panel.ts
  extPanelClose: 'ext-panel:close', extPanelSelect: 'ext-panel:pick', extPanelRefresh: 'ext-panel:reload',
  extPanelWider: 'ext-panel:width', extPanelState: 'ext-panel:state', extPanelOpen: 'ext-panel:open',
  extPanelTab: 'ext-panel:tab', // panel header -> main: the user switched the tab
  // The extension popup under its header icon, as in Chrome (main/extension-popup.ts). The header sends the icon's place,
  // because only it knows the button's screen coordinates.
  extPopup: 'ext:popup',
  toggleChat: 'chat:panel', // the chat button in the header: the side panel on the "Chat" tab
  // Panels pinned in the header: Claude, GPT and the wallet, like extension icons, so that they open with one press
  aiFromHeader: 'ai:from-header', walletFromHeader: 'wc:from-header',
  // A download started: main -> header, from where the file "flew" to the downloads button. A one-time event, not state:
  // in state it would replay on every header redraw.
  downloadFlight: 'dl:fly',
  // Page translation (main/translation.ts): a header button translates the active tab or returns the original
  translatePage: 'tr:page', translationSettings: 'tr:settings', translationSet: 'tr:set', translationLanguagesInfo: 'tr:langs',
  // Interface language: preload asks for it SYNCHRONOUSLY before the first frame, settings change it (main reloads our pages)
  languageSync: 'lang:sync', languageSet: 'lang:set',
  // Wallet via WalletConnect (main/wallet.ts). walletRequest is EIP-1193 from a site page; the rest is the wallet panel
  walletRequest: 'wc:rpc', walletEventChannel: 'wc:event', walletState: 'wc:state', walletLink: 'wc:link', recStart: 'rec:start', recStop: 'rec:stop', recStep: 'rec:step', recAsk: 'rec:ask', recState: 'rec:state', walletChain: 'wc:chain', walletUnlink: 'wc:unlink', walletOpenInfo: 'wc:open',
  // Passwords. The first two come from the TAB's preload (the page does not see them): "here is the entered pair" and "what to fill in here".
  // In both cases main takes the host from the sender's address, not from what was sent.
  // Address bar suggestions (main/address-suggestions.ts): the header sends what was typed, main draws the list with its own layer
  addressInput: 'addr:input', addressHide: 'addr:hide', addressStep: 'addr:step', addressChosen: 'addr:picked', addressState: 'addr:state', addressChoice: 'addr:choose', addressReady: 'addr:ready',
  searchTipsInfo: 'search:suggest',
  // AI agent (main/agent.ts): the API key, starting a task, stop, an answer to a confirmation, events into the panel
  openBookmarks: 'view:bookmarks', // the header sidebar button (Mac layout): the bookmarks and history panel
  togglePageTheme: 'view:page-theme', // the header sun/moon button: websites see light <-> dark
  toggleSync: 'sync:toggle', // window synchronizer (main/window-sync.ts, Pro): the icon in the header
  warmupStart: 'warm:start', warmupStop: 'warm:stop', warmupState: 'warm:state', // Profile warm-up (main/warmup.ts, Pro)
  agentKey: 'agent:key', agentStart: 'agent:start', agentStop: 'agent:stop', agentReply: 'agent:answer', agentState: 'agent:state', // the start page asks for suggestions; main asks the search engine via its profile's session
  passwordOffer: 'pwd:offer', passwordForPage: 'pwd:for-page',
  passwordReply: 'pwd:answer', // header -> main: the user answered the question "save the password?"
  // There are several saved logins on the host: we do not choose ourselves, we ask with a plate. main -> header -> main -> PAGE
  passwordChoiceInfo: 'pwd:pick-ask', passwordChosen: 'pwd:picked', passwordFillChannel: 'pwd:fill', passwordAskChoice: 'pwd:pick-want',
  passwordNeverList: 'pwd:never-list', passwordNever: 'pwd:never-set',
  // Autofill (main/autofill.ts): a dropdown under the field with OUR layer over the tab, not in the site's DOM
  autofillFocus: 'fill:focus', autofillHide: 'fill:hide', autofillPage: 'fill:page', autofillReply: 'fill:ack',
  autofillState: 'fill:state', autofillChoice: 'fill:pick', autofillOver: 'fill:over', autofillReady: 'fill:ready',
  // The shared vault in settings: all passwords of all profiles and personal data (email, nickname, phone)
  passwordsAll: 'pwd:all', personalList: 'ident:list', personalAdd: 'ident:add', personalRemove: 'ident:remove',
  // Profile history and bookmarks (main/history.ts). main writes by navigations, pages only read and delete
  // Manager bulk operations: selected rows at once (sleep, group, proxy from the library, delete)
  managerCheckIp: 'man:check-ip', // "are the profiles stuck together": the external IP of the selected ones
  managerSleepBatch: 'man:sleep-many', managerGroupBatch: 'man:group-many', managerProxyBatch: 'man:proxy-many', managerDeleteBatch: 'man:delete-many',
  // Importing profiles from other anti-detect browsers: first parse and show, then create (main/bridge-import.ts)
  importPick: 'imp:pick', importText: 'imp:text', importCreate: 'imp:create',
  // PIN for secrets (main/pin.ts): state, unlock for this run, set/change, remove
  // VPN: own WireGuard configs (Pro). The tunnel is brought up by an installed client, not by us (main/vpn.ts)
  // Automation scenarios and the local API (Pro): main/scripts.ts, main/api.ts
  scriptsList: 'scr:list', scriptSave: 'scr:save', scriptRemove: 'scr:remove', scriptRun: 'scr:run',
  apiState: 'api:state', apiEnable: 'api:toggle', apiToken: 'api:token',
  // P2P chat on Nostr (main/chat.ts): key, relays, contacts, messages
  chatState: 'chat:state', chatKey: 'chat:key', chatKeyEnter: 'chat:key-in', chatKeyCopy: 'chat:key-copy',
  chatRelays: 'chat:relays', chatPeer: 'chat:peer', chatSend: 'chat:send', chatClear: 'chat:clear', chatNew: 'chat:new',
  // The contact list: add by npub, sign with your own name, remove, open the conversation
  chatAdd: 'chat:add', chatName: 'chat:name', chatRemove: 'chat:drop', chatSelect: 'chat:open',
  chatNpub: 'chat:npub-copy', // your own npub to the clipboard: main writes to the clipboard, we give pages no access to it anywhere
  // VPN: configs and which profiles go through them now. "Enable/disable" is gone: the tunnel comes up
  // together with the profile that chose it (main/vpn.ts), and goes down with its last tab.
  vpnList: 'vpn:list', vpnAdd: 'vpn:add', vpnRemove: 'vpn:remove', vpnLive: 'vpn:live',
  // The previous session: how many windows await restoring and the "restore" button itself
  updateInfo: 'upd:check', // whether there is a new version: only a check and a link, downloading by hand
  sessionGive: 'session:prev', sessionRestore: 'session:restore', sessionFromHeader: 'session:restore-hdr',
  portableInfo: 'portable:state', // the portable mode state and the path for the marker file
  pinState: 'pin:state', pinRelease: 'pin:unlock', pinSet: 'pin:set', pinRemove: 'pin:remove',
  checkOpen: 'selfcheck:open', // "what you give out" as a tab in the active profile
  openInTab: 'page:open-tab', // a link from history or bookmarks: a new tab in the profile of THE window where it was clicked
  historyList: 'hist:list', historyRemove: 'hist:remove', historyClear: 'hist:clear',
  bookmarksList: 'bm:list', bookmarkRemove: 'bm:remove', bookmarkToggleInfo: 'bm:toggle', bookmarkIsCurrentInfo: 'bm:is', bookmarkStateInfo: 'bm:state',
  passwordsList:'pwd:list', passwordRemove: 'pwd:remove', passwordCopy: 'pwd:copy', // the profile settings screen
  backupsData: 'bk:data', backupsSet: 'bk:set', backupsFolder: 'bk:folder', backupsLight: 'bk:light', backupsFull: 'bk:full', backupsPick: 'bk:pick', backupsRestore: 'bk:restore',
  // Account devices (main/devices.ts): the list, kick out, sign this device with your own name
  devicesList: 'devs:list', deviceKick: 'devs:kick', deviceName: 'devs:name',
  devicesUpdated: 'devs:changed', // a fresh list came from the relays: the "Account" section will redraw itself
  silasState: 'silas:state',
  silasNumber: 'silas:number', // only to the settings/welcome pages and only while signed in
  silasCreate: 'silas:create', // main generates the number itself and holds it "pending" until the last four digits are confirmed
  silasConfirm: 'silas:confirm',
  silasSignIn: 'silas:login',
  silasCopy: 'silas:copy', // main puts it on the clipboard: the page does not write the number to the clipboard itself
  silasFile: 'silas:file', // "save to a file": the dialog and the write are done by main
  silasSignOut: 'silas:out',
  // Pro: license and purchase (bridge-pro.ts, contracts in shared/pro.ts). Only to the settings window and only after sign-in
  proLicense: 'pro:license', proKey: 'pro:key', proPaste: 'pro:paste',
  proPurchase: 'pro:order', proMenu: 'pro:menu', proCreate: 'pro:create', proCheck: 'pro:poll', proForget: 'pro:forget', proCopy: 'pro:copy',
  exceptionsInfo: 'set:exceptions',
  exceptionRelease: 'set:exception-remove',
  // the settings overlay: open (from the start page), close, to the start page; main -> overlay: state and a request to close (Esc)
  openProfileInfo: 'set:open-profile',
  openAppInfo: 'set:open-app',
  closeInfo: 'set:close',
  startPageInfo: 'set:open-start',
  stateInfo: 'set:state',
  settingsStateSubscribed: 'set:subscribed', // trusted overlay -> main: recipient has installed its state listener
  closeRequestInfo: 'set:close-request',
  startSettings: 'start:settings',
  startSettingsSet: 'start:settings-set',
  // main -> UI
  state: 'tabs:state',
} as const

// What main tells the settings overlay on every opening. profileId null means only app settings.
export interface SettingsState {
  profileNumber: number | null
  section: string
  fresh?: boolean // the profile panel: the profile was just created
  element?: string // "Appearance": which element to highlight in per-element colors (right click on a header element in edit mode)
}

// A narrow bridge for internal pages (window.silasStart): the start page and settings window. The pages have nothing else.
export interface StartApi {
  profiles(): Promise<{ profiles: Profile[]; activeId: number; avatarsUrl: string; nextMark: Label }>
  pickPicture(): Promise<Uint8Array | null> // the dialog is in main, the page shrinks the file
  pickFolder(): Promise<string | null> // the profile downloads folder: the dialog is in main, the page gets only the path
  searchTips(request: string): Promise<string[]>
  agentKey(action: 'present' | 'set' | 'configure' | 'remove', value?: string | { address: string; model: string; key: string }): Promise<{ ok: boolean; error?: string; provider?: string; address?: string; model?: string }>
  agentStart(task: string): void
  warmupStart(id: number, sites: string[], options?: { days: number; perDay: number; minutes: number; hourFrom: number; hourTo: number }): Promise<{ ok?: true; error?: string }>
  warmupStop(id: number): Promise<{ ok: boolean }>
  warmupState(id: number): Promise<{ running: boolean; done2: number; total: number; now: string; plan: { day: number; days: number; done: number; total: number; nextAt: number } | null }>
  agentStop(): void
  agentReply(id: number, reply: boolean | string): void
  onAgent(cb: (ss: { t: string; kind?: string; text?: string; id?: number }) => void): void
  onAddressTips(cb: (ss: { items: string[]; chosen: number }) => void): void // the address bar suggestions layer
  addressTipChoice(i: number): void
  find2(request: string): void // address or search: parsed by main (tabs.ts -> navigate), the search engine from settings
  options(): Promise<FingerprintOptions>
  select(id: number): void
  save(data: ProfileInput): Promise<string | null> // null = ok, otherwise the error text
  deleteIt(id: number): void
  settings(): Promise<SilasSettings>
  setSettings(pp: Partial<SilasSettings>): void
  // --- settings overlay ---
  profileSettings(id: number): void // from the start page: open the overlay on a profile
  appSettings(section?: string): void
  closeSettings(): void // from the overlay itself, after the exit animation
  openStart(): void // from the overlay: close it and open the start page
  onSettingsState(cb: (ss: SettingsState) => void): void
  onCloseRequest(cb: () => void): void // Esc in the overlay: the page decides (there may be an unsaved draft)
  layerReady(): void // the overlay is drawn: main stops waiting (main/layer.ts, Watchdog)
  layerFailed(text: string): void // showing failed: main will remove the layer at once
  // --- settings window ---
  profile(id: number): Promise<ProfileSettings | { error: 'source' } | { error: 'net-profile'; id: number }>
  // --- themes ---
  themesListCall(): Promise<{ themes: Theme[]; current: string; effective?: Theme; builtIn?: string[] }> // effective = chosen + editor edits
  themePickCall(nameText: string): Promise<void>
  themesImportCall(): Promise<{ ok: true; nameText: string } | { errors: string[] } | { cancel: true }>
  themeExportCall(): Promise<boolean>
  themesFolderCall(): Promise<void>
  startConfigure(): Promise<boolean> // turn on block arrangement by mouse on an open start page
  themePictureTurnCall(element: string): Promise<{ ok: true; file: string } | { errors: string[] } | { cancel: true }>
  lookPictureCall(): Promise<{ ok: true; file: string } | { errors: string[] } | { cancel: true }>
  themeBackgroundCall(): Promise<{ ok: true; file: string; byte: number } | { errors: string[] } | { cancel: true }> // choose a picture/video for the page background
  themeEditCall(pp: ThemeEdits): Promise<{ ok: true } | { errors: string[] }> // change the current theme (a token color, the motif, motif settings)
  themeResetCall(): Promise<void> // to factory: remove edits and return "Steel"
  themeCreateCall(nameText: string, base: 'factory' | 'current'): Promise<{ ok: true; nameText: string } | { errors: string[] }>
  themeDuplicateCall(): Promise<{ ok: true; nameText: string } | { errors: string[] }>
  themeRenameCall(nameText: string): Promise<{ ok: true; nameText: string } | { errors: string[] }>
  themeDeleteCall(): Promise<{ ok: true } | { errors: string[] }>
  lookGiveCall(): Promise<Look>
  setLook(vv: Look): Promise<void>
  headerConfigure(): void // close settings and turn on the "Customize header" mode
  // --- "All profiles" manager ---
  openManager(): void
  managerDataCall(): Promise<ManagerData>
  managerPlaceCall(ids: number[]): Promise<Record<number, number>> // bytes per profile (cached in main)
  managerSleepCall(id: number): Promise<boolean>
  managerSleepAllCall(): Promise<number>
  // Bulk operations on selected rows. The proxy is a reference to a library entry (0 means remove)
  managerSleepBatchCall(ids: number[]): Promise<number>
  // External IP check of the selected ones: the comparison (linking) is done by the page
  managerCheckIpCall(ids: number[], directIds: number[]): Promise<Record<number, { ok: boolean; ip: string; country: string; error: string; noProxy: boolean; verified?: boolean }>>
  managerGroupBatchCall(ids: number[], group: string): Promise<number>
  managerProxyBatchCall(ids: number[], libraryId: number): Promise<{ howMany: number; liveCount: number }>
  managerDeleteBatchCall(ids: number[]): Promise<{ deleted: number; skipped: number }>
  managerCacheCall(id: number): Promise<void>
  managerCacheSleepingCall(): Promise<number>
  managerSelectCall(id: number): void
  // --- Silas account (a number instead of email and password) ---
  linkChosen(url: string, id: number, remember: boolean): Promise<boolean>
  rulesListCall(): Promise<Array<{ domainName: string; profileNumber: number }>>
  ruleSetCall(domainName: string, id: number): Promise<boolean>
  ruleRemoveCall(domainName: string): Promise<void>
  clone(id: number): Promise<number | null>
  onProfiles(cb: () => void): void // main reports that the profile list changed
  cookiesImportCall(id: number, records: unknown[]): Promise<{ poured: number; skipped: number; errors: string[] }>
  // Hotkeys. '' means remove the combination entirely, null means return the factory one.
  hotkeysCall(): Promise<Array<{ uid: string; group: string; nameText: string; shortcut: string; factory: string; ownThing: boolean; fix: boolean }>> // group is a dictionary key; fixed means not subject to reassignment
  hotkeySetCall(uid: string, shortcut: string | null): Promise<{ ok: true } | { error: 'taken'; byWhom: string } | { error: 'forbidden' }>
  hotkeysResetCall(): Promise<void>
  profileDisk(id: number): Promise<{ partition: number; cache: number } | null>
  cacheClearCall(id: number): Promise<{ partition: number; cache: number } | null>
  permissionsListCall(id: number): Promise<Array<{ origin: string; permission: string; decision: 'allow' | 'deny' }>>
  permissionRevokeCall(id: number, origin: string, permission: string): Promise<void>
  // The AI panel: the panel header (startpage/ai.html). The site itself lives in the neighbor view and does not know the bridge.
  aiCloseCall(): void
  aiServiceCall(ss: AiService): void
  aiRefreshCall(): void
  aiWiderCall(): void
  aiToTabCall(): void
  onAiState(cb: (ss: AiPanelState) => void): void
  // The panel's link with the browser: the user always decides: we give the chat what they ask for and open what they pressed
  aiFromPageCall(): void
  aiAgentSnapshotCall(): void
  aiAgentPerformCall(): void
  aiLinksCall(): void
  openAi(url: string): void
  onAiSay(cb: (key: string) => void): void
  aiHeightCall(px: number): void
  // The extension panel: the panel header (startpage/ext.html) and the "Open" button in the "Extensions" section
  extPanelCloseCall(): void
  extPanelSelectCall(uid: string): void
  extPanelRefreshCall(): void
  extPanelWiderCall(): void
  extPanelOpenCall(uid: string): void
  extPanelTabCall(zz: PanelTab): void // the "Chat" / "Extensions" tabs in the panel header
  pinExtension(uid: string, pinIt: boolean): void // pin: the extension icon in this profile's header
  onExtPanelState(cb: (ss: ExtensionPanelState) => void): void
  // Profile passwords: the list WITHOUT passwords; main puts the password on the clipboard itself, it does not go to the page
  // The shared vault: all passwords of all profiles (WITHOUT passwords) and personal data for autofill
  passwordsAllCall(): Promise<Array<{ profile: number; profileName: string; host: string; login: string; updated: number; originBound: boolean }>>
  personalCall(): Promise<Array<{ id: string; kind: string; value: string; label: string; profile?: number }>>
  personalAddCall(kind: string, value: string, label: string, profile: number): Promise<{ ok?: true; error?: string }>
  personalRemoveCall(id: string): Promise<void>
  // The autofill dropdown (page autofill.html): main sends the items, the page returns the chosen one
  onAutofill(cb: (items: Array<{ id: string; text: string; under: string; mark: string }>) => void): void
  autofillChoiceCall(id: string): void
  autofillOverCall(above: boolean): void
  passwords(profileNumber: number): Promise<Array<{ host: string; login: string; updated: number; originBound: boolean }>>
  passwordRemoveCall(profileNumber: number, host: string, login: string): Promise<void>
  passwordCopyCall(profileNumber: number, host: string, login: string): Promise<boolean>
  // Chrome extensions: taken as an unpacked folder (Electron cannot do .crx), loaded into every profile
  // disabledInProfile means disabled in the ACTIVE profile of the window the question came from (an extension is installed on the browser, but
  // not every profile needs it: an extra one both eats memory and sees everything happening in the profile)
  // obstacle is what this extension will lack in THIS engine (a dictionary key, details after `|`); empty means it has everything
  extensions(): Promise<Array<{ pathName: string; nameText: string; version: string; trouble: string; manifest: number; barrier: string; offInProfile?: boolean }>>
  extensionInProfileCall(pathName: string, enable: boolean): Promise<void>
  // Sites where the user said "never ask": the list and cancelling the decision
  passwordNeverListCall(profile: number): Promise<string[]>
  passwordNeverCall(profile: number, host: string, enable: boolean): Promise<void>
  // Profile history and bookmarks
  history(profile: number, search?: string): Promise<Array<{ url: string; title: string; when: number }>>
  removeHistoryCall(profile: number, url: string): Promise<void>
  clearHistoryCall(profile: number): Promise<void>
  bookmarks(profile: number): Promise<Array<{ url: string; title: string; when: number }>>
  removeBookmarkCall(profile: number, url: string): Promise<void>
  openInTab2(url: string): void // a link from history or bookmarks opens as a new tab in this window's profile
  openCheck(): void // "what you give out" opens as a tab in the active profile
  // Importing profiles from another anti-detect browser: choose a file and look at the parse, then create the chosen ones
  importPickCall(): Promise<{ error?: string; source?: string; pathName?: string; errors?: string[]; profiles?: Array<{ name: string; proxy?: { type: string; host: string; port: number; login?: string }; hasPassword: boolean; cookies: number; understood: string[]; notUnderstood: string[]; notPortable: string[] }> }>
  portable(): Promise<{ enabled: boolean; label: string; refusal: string; windowsBuild: boolean }>
  // The previous session: restore ONLY by this button, the browser itself does not bring up windows
  // Updates: "enabled" is false also when the update address is not set in the build
  update(forced?: boolean): Promise<{ isEnabled: boolean; version: string; has: { version: string; address: string; notes: string } | null } | null>
  giveSession(): Promise<{ windowCount: number; profiles: string[] }>
  restoreSession(): Promise<number>
  // VPN (Pro): the config list WITHOUT private keys, add, delete, bring up and take down a tunnel
  vpnListCall(): Promise<{ pro: boolean; client: string; list: Array<{ nameText: string; node: string; address: string; dns: string; isAdded: number; enabled: boolean }> }>
  vpnLiveCall(): Promise<Array<{ profile: number; nameText: string; port: number }>>
  vpnAddCall(nameText: string, config: string): Promise<{ ok?: true; error?: string }>
  vpnRemoveCall(nameText: string): Promise<void>
  // Scenarios (Pro): running is in the active page of the window whose settings were used
  scripts(): Promise<Array<{ nameText: string; code: string; edited: number }>>
  saveScript(nameText: string, code: string): Promise<{ ok?: true; error?: string }>
  removeScript(nameText: string): Promise<void>
  runScriptCall(nameText: string): Promise<{ ok?: true; reply?: string; error?: string }>
  startRecording(): Promise<{ ok?: true; error?: string }>
  // The local API (Pro): this is NOT CDP: our own small server on 127.0.0.1 with a token
  apiStateCall(): Promise<{ enabled: boolean; port: number; token: string }>
  apiEnableCall(turnOn: boolean, port?: number): Promise<{ ok?: true; port?: number; token?: string; error?: string }>
  apiTokenCall(): Promise<{ token?: string; error?: string }>
  // P2P chat (Pro): the private key does not come here: only the npub, relays, the contact list and the conversation with the active one
  chatStateCall(): Promise<{
    has: boolean; npub: string; relays: Array<{ address: string; connected: boolean }>; peer: string
    contacts: Array<{ npub: string; nameText: string; unread: number; lastThing: string; when: number }>
    messages: Array<{ uid: string; fromWhom: string; to: string; text: string; when: number; mine: boolean }>
  } | null>
  chatKeyCall(): Promise<{ ok?: true; error?: string }>
  chatKeyEnterCall(nsec: string): Promise<{ ok?: true; error?: string }>
  chatKeyCopyCall(): Promise<boolean>
  chatRelaysCall(list: string[]): Promise<void>
  chatPeerCall(npub: string): Promise<{ ok?: true; error?: string }>
  chatSendCall(text: string, to?: string): Promise<{ ok?: true; error?: string }>
  chatClearCall(): Promise<void>
  // The wallet (WalletConnect, main/wallet.ts): the panel shows the QR and state, there are no keys here
  walletStateCall(): Promise<{ configured: boolean; linked: boolean; address: string; networkId: string; solAddress: string; link: string; qr: string[]; waiting: boolean; sites: string[]; trouble: string } | null>
  linkWallet(): Promise<{ link?: string; error?: string }>
  switchWalletChain(networkId: string): Promise<boolean>
  unlinkWallet(): Promise<void>
  onWallet(cb: () => void): void
  // Interface language: read synchronously (labels are built at module load), changing it reloads our pages
  language(): string
  setLanguageCall(ya: string): Promise<boolean>
  // Account devices: up to five, any can be kicked out (a kicked one does not return for a day). This is accounting, not a lock:
  // there is no verification server, and the screen says so directly (main/devices.ts)
  // It answers AT ONCE with what is known: `running` means the list is being re-read from relays now, it will arrive by the onDevices event
  devices(): Promise<{ list: Array<{ uid: string; nameText: string; os: string; signedIn: number; seen: number; this2: boolean }>; limit: number; link3: boolean; debounce: number; running: boolean } | null>
  onDevices(cb: () => void): void
  kickDevice(uid: string): Promise<{ ok?: true; error?: string }>
  setDeviceName(nameText: string): Promise<void>
  // Page translation: where the text goes is decided by the user (main/translation.ts). Empty means translation is off
  translationSettingsCall(): Promise<{ server: string; key?: string; language: string } | null>
  translationSetCall(pp: { server: string; key: string; language: string }): Promise<boolean>
  chatNpubCopyCall(): Promise<boolean>
  chatAddCall(npub: string, nameText: string): Promise<{ ok?: true; error?: string }>
  chatNameCall(npub: string, nameText: string): Promise<void>
  chatRemoveCall(npub: string): Promise<void>
  chatSelectCall(npub: string): Promise<void>
  onChatNew(cb: () => void): void
  // PIN for secrets: while it is set and not entered in this run, main does not give out "show/copy" passwords
  pinStateCall(): Promise<{ has: boolean; detached: boolean }>
  pinReleaseCall(pin: string): Promise<boolean>
  pinSetCall(old: string, fresh: string): Promise<{ ok?: true; error?: string }>
  pinRemoveCall(old: string): Promise<{ ok?: true; error?: string }>
  importTextCall(text: string): Promise<{ error?: string; source?: string; errors?: string[]; profiles?: Array<{ name: string; proxy?: { type: string; host: string; port: number; login?: string }; hasPassword: boolean; cookies: number; understood: string[]; notUnderstood: string[]; notPortable: string[] }> }>
  importCreateCall(indices: number[]): Promise<{ createdOnes: number; withCookies?: number; errors: string[] }>
  extensionAddCall(): Promise<{ nameText: string } | { error: string }>
  extensionRemoveCall(pathName: string): Promise<void>
  backupsDataCall(): Promise<{ estimate: { settings: { byte: number }; full: { byte: number; profilesCount: number } }; backups: BackupSettings; folder: string }>
  backupsSetCall(pp: Partial<BackupSettings>): Promise<void>
  backupsFolderCall(): Promise<string | null>
  backupsLightCall(): Promise<{ pathName: string; byte: number; skipped: number } | { error: string }>
  backupsFullCall(password: string): Promise<{ pathName: string; byte: number; skipped: number } | { error: string }>
  backupsPickCall(): Promise<{ pathName: string; type: 'settings' | 'full'; created: number; profilesCount: number; withData: boolean; encrypted: boolean; filesCount: number; byte: number } | { error: string } | null>
  backupsRestoreCall(pathName: string, password?: string): Promise<{ ok: true } | { error: string; passwordNeeded?: boolean }>
  silasStateCall(): Promise<AccountState>
  silasNumberCall(): Promise<string | null> // 16 digits; null if not signed in
  silasCreateCall(): Promise<string> // a new number "pending": saved only after silasConfirm
  silasConfirmCall(lastFour: string): Promise<AccountResult>
  silasSignInCall(number: string): Promise<AccountResult>
  silasCopyCall(what: 'current' | 'new'): Promise<boolean>
  silasToFile(what: 'current' | 'new'): Promise<'ok' | 'cancel' | 'error'>
  silasSignOutCall(): Promise<void>
  // --- Pro: the license is checked in main, the page gets the conclusion; the purchase talks only to our Worker (shared/pro.ts)
  proLicenseCall(): Promise<import('./pro').LicenseState>
  proKeyCall(key: string): Promise<import('./pro').KeyInputResult>
  proPasteCall(): Promise<string> // the clipboard content if it looks like a key by shape; otherwise empty
  proPurchaseCall(): Promise<import('./pro').PurchaseState>
  proMenuCall(): Promise<{ ok: import('./pro').PurchaseMenu } | { error: import('./pro').PurchaseError }>
  proCreateCall(asset: string, network: string, plan: string): Promise<import('./pro').PurchaseState>
  proCheckCall(): Promise<import('./pro').PurchaseState>
  proForgetCall(): Promise<import('./pro').PurchaseState>
  proCopyCall(what: 'address' | 'summa' | 'kluch'): Promise<boolean>
  secret(id: number, nameText: 'proxyPassword'): Promise<string | null> // the plain value only on an explicit "show/copy"
  preview(pp: { id: number; mode: FingerprintMode; seed: number; fp?: FingerprintSettings; proxy?: Proxy; proxyGeo?: Geo; syncZone: boolean; syncLanguage?: boolean; hideWebrtc?: boolean }): Promise<FingerprintValues>
  newSeed(): Promise<number>
  newProfile(): Promise<void>
  proxyListCall(): Promise<ProxyLibEntry[]>
  proxyImportCall(text: string): Promise<{ added: number; errors: string[] }>
  proxyDeleteCall(id: number, force?: boolean): Promise<{ ok: boolean; using: string[] }> // used by profiles: we do not delete without force, we name them
  proxyCheckCall(pp: ProxyCheckInput): Promise<CheckResult | { results: Record<number, CheckResult> }>
  exceptions(): Promise<string[]>
  removeException(domainName: string): Promise<void>
}
// The profile menu: what we show and what can be chosen.
export interface MenuState {
  features?: import('./features').FeatureSettings
  profiles: Profile[]
  activeId: number
  avatarsUrl: string
  tabs: Record<number, number> // profile -> how many tabs it has open (0 for an inactive one = "sleeping")
  elsewhere: number[] // profiles open in ANOTHER window: the row is marked, pressing leads to that window
}
export type MenuAction =
  | { type: 'switch'; id: number }
  | { type: 'new-window'; id: number } // "open the profile in a new window" (if busy, it shows the window where it is open)
  | { type: 'profile-settings' }
  | { type: 'new-profile' }
  | { type: 'all-profiles' }
  | { type: 'silas-settings' }
  | { type: 'ai-panel' } // the Claude and GPT panel to the right of the page (sign-in on the sites themselves, in the profile partition)
  | { type: 'one-off' } // a one-time profile: disappears with all its data when it is closed

// The page context menu: the item set is computed by main from the params of the context-menu event, the layer only draws and reports the chosen id
export interface ContextItem { id: string; text: string; enabled: boolean; separator?: boolean; submenu?: boolean }
export interface ProfileInSubmenu { id: number; name: string; mark: Profile['mark']; inOtherWindow: boolean }
export interface ContextState { x: number; y: number; items: ContextItem[]; profiles: ProfileInSubmenu[] }
export interface ContextApi {
  onState(cb: (s: ContextState) => void): void
  action(id: string, profile?: number): void
  close(): void
}
// The find-in-page plate: each tab has its own state, the plate draws the active one's state
export interface SearchState { text: string; total: number; number: number; focus2: boolean }
export type SearchEvent = { type: 'input'; text: string } | { type: 'next'; forward: boolean } | { type: 'close' }
export interface FindApi { onState(cb: (s: SearchState) => void): void; event(e: SearchEvent): void }
// Downloads. "program" is an executable: a warning before saving, the file lies in quarantine (userData) until the user confirms
export type DownloadState = 'running' | 'paused' | 'confirm' | 'done' | 'cancelled' | 'interrupted'
export interface Download { id: number; profileId: number; nameText: string; url: string; pathName: string; size: number; received: number; speed: number; state: DownloadState; program: boolean; finished: boolean }
export interface DownloadScope { profileId: number; generation: number }
export interface DownloadsState extends DownloadScope { list: Download[]; folder: string; cleaning: boolean } // clear is "clear the list on exit" (a profile field)
export type DownloadAction = { type: 'paused' | 'resume' | 'cancel' | 'show' | 'open' | 'confirm' | 'again' | 'clear'; id: number } | { type: 'close' } | { type: 'cleanupOnExit'; value: boolean }
export interface DownloadsApi { onState(cb: (s: DownloadsState) => void): void; action(a: DownloadAction, scope: DownloadScope): void }
// The address of the link under the cursor, already parsed in main: the host (punycode) is shown whole, the page truncates the path itself
export interface PlateText { scheme: string; hostName: string; pathName: string; loginName: boolean; raw: string }
export interface Toast { text: string; profileNumber?: number; question?: number; pinned?: { url: string; profileNumber: number }; password?: { id: number; host: string; login: string; refresh: boolean }; passwordChoice?: { id: number; host: string; logins: string[] }
  // The previous session: an offer to restore windows. The browser does not bring them up itself, only by this button
  session2?: { windowCount: number; profiles: string[] } } // question is the permission request number; the text is then JSON {origin, p, m} for the header dictionary; password means "save the password for the site?"

// The profile menu page bridge (window.silasMenu)
export interface MenuApi {
  onState(cb: (s: MenuState) => void): void
  close(): void
  action(a: MenuAction): void
}

// What preload puts into window.silas for the UI
export interface SilasAPI {
  newTab(url?: string): void
  close(id: number): void
  select(id: number): void
  navigate(url: string): void
  back(): void
  forward(): void
  refresh(): void
  selectProfile(id: number): void
  createProfile(name: string, mode: FingerprintMode): void
  deleteProfile(id: number): void
  heightPx(px: number): void
  openMenu(): void
  extensionOpenCall(uid: string): void // show the extension page in the panel (empty means whichever was / the first)
  pinExtension(uid: string, pinIt: boolean): void // the icon in the header of the current profile
  // The extension popup under its icon, as in Chrome. Only the header knows the icon's place, so it sends
  // the button rectangle in its own coordinates, and main converts it to screen ones.
  extensionPopupCall(uid: string, placeSpot: { x: number; y: number; w: number; h: number }): void
  toggleChat(): void // the side panel on the "Chat" tab (Pro)
  openBookmarks(): void
  togglePageTheme(): void
  toggleSync(): void
  openAi(service: 'claude' | 'gpt' | 'agent'): void // the Claude or GPT icon in the header: the panel goes right to the needed service
  stopRecordingCall(): void // the red button in the header: stop recording and save the scenario
  openWalletCall(): void // the wallet icon in the header: the side panel on the "Wallet" tab
  translatePage(): void // translate the active page / return the original
  // A download started: the point from which the header launches a file to the downloads button (in window coordinates)
  onDownloadFlight(cb: (tt: { x: number; y: number }) => void): void
  blockingForSite(turnOff: boolean): void // the domain is taken by main from the active tab, not from the renderer
  networkSettings(): void // the active profile's panel on the "Network and proxy" tab
  kind(): Look // layout (synchronous, before the first frame)
  onLook(cb: (vv: Look) => void): void
  setLookValue(vv: Look): void
  onHeaderEdit(cb: () => void): void
  headerReady(): void
  onAddressFocus(cb: () => void): void
  addressInput(text: string, x: number, y: number, w: number): void // header: the user is typing in the address bar
  addressHide(): void
  addressStep(d: number): void // arrows up/down through the suggestion list
  addressChosen(): Promise<string> // Enter: what was chosen with the arrows ('' means nothing)
  permissionReply(id: number, ok: boolean): void
  pinReply(url: string, how: 'tam' | 'here'): void
  reorderTab(id: number, index: number): void // tab order by dragging; main keeps it and writes it to the session
  moveTabOut(id: number): void // a tab was pulled out of the strip: it will open in its own window, in the same profile
  // The profile name of the window under the cursor (empty means no window): by it the header says whether the tab goes to a new window or into that one
  windowUnderCursor(): Promise<string | null>
  tabsMenu(id: number, x: number, y: number): void // right click on a tab: the menu is drawn by main
  restoreSession(): void // "restore the previous session" from the plate in the header
  // The answer to "save the password for the site?". 'never' means "never for this site": the decision is remembered by host
  passwordReplyCall(id: number, ok: boolean | 'never'): void
  passwordChosenCall(id: number, loginName: string): void // chose which of several logins to fill in

  onToast(cb: (tt: Toast) => void): void
  resetZoom(): void
  toggleDownloads(): void
  selectProfileCall(id: number): void // the toast button "Go to profile": switching only on the user's explicit press
  dotColors(id: string): void // right click on an element in edit mode: settings on its per-element colors // after "Done" or "Cancel" return to the "Appearance" settings
  onState(cb: (s: TabsState) => void): void
}
