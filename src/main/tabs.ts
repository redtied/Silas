import { INTERNAL_PAGE_ARG } from './internal-page'
import { popupPrivacyPreferences, workerPrivacyPreferences, workerPrivacyRestartRequired } from './worker-privacy'
import { EMPTY_HTTP_BODY, externalHttpAddress, isHttpErrorStatus } from './http-error'
import { popupWindowSize } from './popup-size'
import { classifyExternalLink, ExternalAppConsent, handleExternalWindowOpen, guardAuxiliaryExternalNavigation, handleAuxiliaryWindowOpen } from './external-app'
import { setPrivacyResponsePolicy, attachPrivacyRequestFilter, isHighEntropyUAHeader, stripHighEntropyUAHeaders } from './privacy-policy'
// Tabs = WebContentsView over the UI window. Profile = session partition
// `persist:profile-N`: every tab has its profile's partition, cookies/storage do not cross.
// The UI sees only the tabs of the active profile; others keep living in the background, but not in the window.
import { app, BaseWindow, WebContentsView, webContents, session, shell, dialog, nativeImage, nativeTheme, type Session, type WebContents, type BrowserWindow } from 'electron'
import { join } from 'node:path'
import { ProfileViewEpochs, reloadAddress } from './profile-view-boundary'
import { pathToFileURL } from 'node:url'
import { HEADER_HEIGHT } from '../shared/tokens'
import { SEARCH_ENGINES } from '../shared/search'
import type { TabsState, FingerprintMode, SettingsState, HeaderExtension } from '../shared/ipc'
import { reinjectForSpa, enableBlocking, subscribeToBlocks, blocksCount, resetCount, domainName, siteDisabled, toggleForSite } from '../blocker'
import type { Profiles } from './profiles'
import { applyProfileNavigator } from './device-navigator'
import { needsServiceWorkerRefresh, refreshServiceWorkerProfile, updateServiceWorkerProfile } from './service-worker-profile'
import { endpointRule, configureProfileRoute, matchingProxyAuth, rememberProfileRtc, applyKnownProfileRtc, profileTrafficReady } from './proxy-routing'
import { profilePhone, fingerprintForProfile, applySessionFingerprint, screenMetrics, effectiveTimezone, clientHintHeaders, geoPoint, HintsMemory } from '../fingerprint'
// What sites asked via Accept-CH: one memory per profile partition (the header handler is reinstalled on every tab)
const HINTS_MEMORY = new WeakMap<Electron.Session, HintsMemory>()
const BASE_HINTS = new Set(['Sec-CH-UA', 'Sec-CH-UA-Mobile', 'Sec-CH-UA-Platform'])
// Chromium otherwise bypasses the profile proxy for localhost and link-local
// addresses, even without an explicit DIRECT fallback.
const BLOCKED_RULE = 'socks5://127.0.0.1:1'
const SESSION_PROXY = new WeakMap<Electron.Session, { key: string; ready: Promise<void>; failed: boolean }>()
const OPENED_PROFILE_SESSIONS = new Set<number>()

function prepareSessionProxy(ses: Electron.Session, proxy: Profile['proxy']) {
  const key = JSON.stringify(proxy ?? null)
  const active = SESSION_PROXY.get(ses)
  if (active?.key === key && !active.failed) return active
  // A persistent partition starts with the application's network settings. Gate it before
  // bringing up tabs or extensions, and close sockets opened under the previous policy.
  const next = { key, ready: Promise.resolve(), failed: false }
  SESSION_PROXY.set(ses, next)
  const proxied = !!(proxy && proxy.type !== 'net')
  next.ready = configureProfileRoute(ses, proxied ? BLOCKED_RULE : null, !proxied, next, () => SESSION_PROXY.get(ses) === next)
  void next.ready.catch(() => { next.failed = true })
  return next
}
import type { Secrets } from './secrets'
import type { Library } from './proxies'
import type { Settings } from './settings'
import { Relay, ProxyError } from './socks-relay'
import type { SessionObj } from './session-store'
import type { Sleep } from './sleep'
import type { Profile } from '../shared/ipc'
import { CH } from '../shared/ipc'
import { handleKey, type KeyActions } from './hotkeys'
import { nextZoom, allowedZoom } from '../shared/zoom'
import type { Downloads } from './downloads'
import type { Permissions } from './permissions'
import { hostFrom, type SiteRules } from './site-rules'
import { certificateErrorName, eligibleCertificateException, hostForException, type CertificateExceptions } from './cert-exceptions'
import { tr } from '../shared/i18n'
import { readScroll, stableSleepSnapshot, snapshotStillCurrent } from './sleep-snapshot'
import { readBoundedResponse } from './read-bounded-response'

// SLEEPING TAB. Electron has no Chrome "discard", so tab sleep is a closed WebContents with a live record:
// id, profile and place in the strip remain, and the tab takes no memory (the renderer process goes away entirely). Return is a new
// view at the same address with the scroll restored, exactly like a profile's return from sleep (sleep.ts), but one tab at a time.
// THE SAME HONEST LIMIT: an unfilled form, an unplayed video and state the page kept in memory are lost.
// So the default term is long, a sleeping tab is shown dim in the strip, and the active one is never put to sleep.
interface Entry { id: number; profileId: number; view: WebContentsView | null; asleep: SleepingTab | null
  /** Where this tab SHOULD have been opened but it failed (the proxy or VPN did not come up). Until the page loads, the tab
   *  remembers the address both in the session snapshot and on screen: before, an empty tab overwrote the saved address, and tabs vanished
   *  irretrievably (complaint 2026-12-03: "all the tabs close and everything"). */
  waits?: string
  vpnPreparing?: boolean
  privacyWorkerBlocked?: boolean
  privacyWorkerPending?: boolean
  /** Site icon: a data URL downloaded via the profile session (tabs.ts -> downloadIcon). In memory, not written to disk. */
  icon?: string }
// No profile chosen: the browser opens on the start page, and no profile partition comes up until the user has signed in.
// Auto-bring-up would mean the browser itself opens a work account and itself goes to the network with its IP.
export const NO_PROFILE = 0

const START = pathToFileURL(join(__dirname, '../startpage/index.html')).href
// In the address bar the start page is empty, as in Chrome on a new tab, not file:///...
const isStart = (u: string) => u.split('#')[0] === START
// The self-check page is a TAB, not an overlay: the fingerprint spoof lives only in profile tabs, and in an overlay
// the check would show the real machine instead of what a site sees.
const CHECK = pathToFileURL(join(__dirname, '../startpage/check.html')).href
// Our own load-error page (startpage/error.html): data is in the address parameters. In the address bar we show the original address instead of it.
const ERROR_PAGE = pathToFileURL(join(__dirname, '../startpage/error.html')).href
// Certificate details from the certificate-error event: the error page needs them to say WHAT exactly is wrong
const certificates = new Map<number, { url: string; error: string; digest: string; display: { issuer: string; subject: string; from: string; to: string } }>()
export const rememberCertificate = (wcId: number, url: string, error: string, digest: string, ss: { issuerName: string; subjectName: string; validStart: number; validExpiry: number }): void => {
  const dd = (s_: number) => new Date(s_ * 1000).toLocaleDateString('ru-RU')
  certificates.set(wcId, { url, error: certificateErrorName(error), digest, display: { issuer: ss.issuerName, subject: ss.subjectName, from: dd(ss.validStart), to: dd(ss.validExpiry) } })
}
const PROXY_ERRORS = new Set(['ERR_PROXY_CONNECTION_FAILED', 'ERR_TUNNEL_CONNECTION_FAILED', 'ERR_SOCKS_CONNECTION_FAILED', 'ERR_PROXY_AUTH_UNSUPPORTED'])
const LOOKS_LIKE_PROXY = new Set(['ERR_CONNECTION_TIMED_OUT', 'ERR_TIMED_OUT', 'ERR_CONNECTION_RESET', 'ERR_CONNECTION_REFUSED', 'ERR_CONNECTION_CLOSED', 'ERR_EMPTY_RESPONSE'])
const forAddress = (u: string) => (isStart(u) ? '' : u)

// Parameters of the window where the tabs live. A profile is open in strictly one window: busy() says the profile is already in another, and then
// instead of switching, focus goes there (two windows for one profile are two tabs of one session racing for cookies).
export interface WindowOptions { main: () => boolean; startProfile?: number; busyInOther?: (id: number) => boolean; busy2?: (id: number) => boolean; downloads?: Downloads; permissions?: Permissions; exceptions?: CertificateExceptions; access?: () => boolean; rules?: SiteRules; askRule?: (url: string, profileNumber: number, domainName: string) => void
  /** Whether this profile has live tabs in OTHER windows. Needed by the SOCKS5 relay: it is shared per profile, and shutting it down
   *  while another window works through it would leave that window with a rule to a dead port, i.e. with no internet. */
  liveTabsOutside?: (profileNumber: number) => boolean
  /** Remember the tabs of ALL windows: session memory is keyed by profile, and a window writing only its own would overwrite the tabs of another window of the same profile. */
  rememberAll?: () => void
  /** Move a tab into its own window (windows are created by Windows, not Tabs). */
  moveOut?: (profileNumber: number, url: string, scroll: { x: number; y: number }) => boolean
  /** Chrome extensions: loaded into the profile partition when its first tab comes up (main/extensions.ts). */
  extensions?: { connect(ses: Electron.Session, profile?: number): void }
  /** Site passwords: needed here for exactly one thing: erasing them together with a deleted profile. */
  passwords?: { removeProfile(profileNumber: number): void }
  /** History and bookmarks: the tab is the only place that knows about a navigation (main/history.ts). */
  history?: { visit(profileNumber: number, url: string, title: string): void; removeProfile(profileNumber: number): void }
  /** What to do before panic: app.exit does not let before-quit happen, and one-time profiles must be removed all the more. */
  beforePanic?: () => void
  /** Whether ANOTHER window of ours under the cursor is ready to accept a tab of THIS profile: it decides whether this is moving out or moving over there (windows.ts). */
  hasWindowUnderCursor?: (profile: number) => boolean
  /** Profile VPN (main/vpn.ts): brings up the tunnel in its own process and gives it out as a local SOCKS5 port. */
  vpn?: { profilePort(nameText: string, profile: number): Promise<number>; halt(profile: number): void }
  vpnExitWait?: (profile: number) => Promise<void> // resolves when the VPN's exit country is known (the time zone and geolocation follow it)
  vpnNames?: () => string[] // the names of the saved VPN configs, for rotation to the next one when the tunnel is dead
  /** Profile wallet (main/wallet.ts): what the page starts with if the wallet is on for the profile. */
  wallet?: { state(profile: number): { linked: boolean; address: string; networkId: string } } }

export interface SleepingTab { url: string; title: string; x: number; y: number }
export interface SleepingTabs { tabList: SleepingTab[]; active: number; sleptAt: number }

const partition =(id: number) => `persist:profile-${id}`

// SOCKS5 relays: one per profile for the whole app (see the comment at the getter in the class)
const RELAYERS = new Map<number, Promise<Relay>>()

export class Tabs {
  private profileEpochs=new ProfileViewEpochs()
  onProfileBoundary:((id:number)=>void)|null=null
  private profilePopups=new Map<number,Set<BrowserWindow>>()
  private closeProfilePopups(id:number):void {
    const popups=this.profilePopups.get(id);this.profilePopups.delete(id)
    for(const popup of popups??[])if(!popup.isDestroyed())try{popup.destroy()}catch{}
  }
  private list: Entry[] = []
  private active: number | null = null
  private counter = 0
  private activeProfile: number
  private headerHeight = HEADER_HEIGHT
  // The profile menu subscribes: any tab/profile choice closes it.
  onSelect: (() => void) | null = null
  private countTimer: ReturnType<typeof setTimeout> | undefined
  // The window is closed. Everything that can fire LATER (the counter timer, a network answer, a view event that arrived) must
  // stay silent: the header is gone, and an attempt to send into it crashed the whole app.
  private destroyed = false
  private unsubscribeFromBlocks: (() => void) | null = null
  // A stack of closed tabs (Ctrl+Shift+T): address, title and PROFILE: it must be restored to the same place it was closed from
  // its OWN stack per profile: Ctrl+Shift+T returns only what was closed in the CURRENT profile and never switches the profile for the user
  private closedOnes = new Map<number, Array<{ url: string; title: string }>>()
  private header: Electron.WebContents | null = null
  // SOCKS5 with a login: one relay per profile (socks-relay.ts). A promise is stored: two simultaneous tab starts will not bring up two ports.
  // The map is SHARED across the app, not per window: the proxy rule is set on the profile partition, and the partition is one for all windows. Two windows
  // with one profile would bring up two ports, and closing one window would leave the other with a rule to a dead port, i.e.
  // with no internet (more right than a leak, but still a breakage). So the port is one, and it goes down when no live tabs of the profile remain anywhere.
  private get relays2(): Map<number, Promise<Relay>> { return RELAYERS }
  // Why the profile proxy does not work (text for the header plate); empty means all is well
  private proxyErrors = new Map<number, string>()

  constructor(
    private win: BaseWindow,
    private profiles: Profiles,
    private secrets: Secrets,
    private library: Library,
    private settings: Settings,
    private sess: SessionObj,
    private onChanged: (s: TabsState) => void,
    private options: WindowOptions = { main: () => true },
  ) {
    // The profile that was active last time (if it was not deleted), otherwise the first
    // We do NOT restore the profile "as last time": the window starts without a profile. An explicitly requested profile (new window) yes.
    this.activeProfile = options.startProfile !== undefined && profiles.find(options.startProfile) ? options.startProfile : NO_PROFILE
    // The block counter grows by dozens per second: we send to the UI no more than once per 300 ms.
    this.unsubscribeFromBlocks = subscribeToBlocks(() => {
      if (this.countTimer || this.destroyed) return
      this.countTimer = setTimeout(() => { this.countTimer = undefined; this.notify() }, 300)
    })
  }

  // The "disable blocking for the site" plate: the domain is taken from the active tab URL here in main, and we do not
  // trust the renderer. After the rule changes we reload the page: otherwise what was already blocked would not come back.
  async blockingForSite(turnOff: boolean): Promise<void> {
    const wc = this.current()
    const dd = wc && domainName(wc.getURL())
    if (!wc || !dd) return
    await toggleForSite(dd, turnOff)
    wc.reload()
    this.notify()
  }

  // A tab without a profile: only our start page, in an unnamed in-memory partition. The network is cut off entirely for it (onBeforeRequest), no proxy.
  private createNeutral(): number {
    const z: Entry = { id: ++this.counter, profileId: NO_PROFILE, view: null, asleep: null }
    this.list.push(z)
    this.raiseNeutral(z)
    this.select(z.id)
    return z.id
  }
  private raiseNeutral(z: Entry): void {
    const ses = session.fromPartition('silas-start')
    if (!this.neutralReady) {
      this.neutralReady = true
      void ses.setProxy({ mode: 'direct' })
      ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*', 'ftp://*/*'] }, (_d, cb) => cb({ cancel: true }))
      ses.setPermissionRequestHandler((_wc, _p, cb) => cb(false))
    }
    const view = new WebContentsView({ webPreferences: { session: ses, preload: join(__dirname, '../preload/page.js'), additionalArguments: [INTERNAL_PAGE_ARG], sandbox: true, contextIsolation: true } })
    z.view = view
    const wc = view.webContents
    for (const ev of ['did-navigate', 'page-title-updated', 'did-start-loading', 'did-stop-loading'] as const) wc.on(ev as 'did-navigate', () => this.notify())
    wc.on('will-navigate', (e, u) => { if (!isStart(u)) e.preventDefault() }) // there is nowhere to go from the start page without a profile
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('context-menu', (_e, p) => this.onContext?.(wc, p)) // the search field of the neutral start page
    this.listenKeys(wc)
    void wc.loadURL(START)
  }
  private neutralReady = false
  private iconsCache = new Map<string, string>() // icon address -> data URL; only in memory (icons on disk would give away the history)
  private async downloadIcon(z: Entry, wc: Electron.WebContents, ses: Session, icons: string[]): Promise<void> {
    const url = icons.find((u) => /^https?:\/\//i.test(u))
    if (!url) return
    const cacheKey=z.profileId+'\0'+url
    if(z.view?.webContents!==wc||wc.isDestroyed())return
    const documentUrl = wc.getURL()
    const ready = this.iconsCache.get(cacheKey)
    if (ready) { this.iconsCache.delete(cacheKey); this.iconsCache.set(cacheKey, ready); z.icon = ready; this.notify(); return }
    try {
      const oo = await ses.fetch(url, { credentials: 'omit', cache: 'default', signal: AbortSignal.timeout(8000) })
      if (!oo.ok || !/^image\//i.test(oo.headers.get('content-type') ?? '')) { await oo.body?.cancel().catch(() => {}); return }
      const bytes = await readBoundedResponse(oo, 262_144)
      if (!bytes?.length) return
      let data = ''
      // We reduce to a 32x32 PNG: so an icon weighs a couple of kilobytes, and the header does not have to drag hundreds of KB on every update
      const picture = nativeImage.createFromBuffer(bytes)
      if (!picture.isEmpty()) data = picture.resize({ width: 32, height: 32, quality: 'best' }).toDataURL()
      else if (bytes.length <= 8192 && /svg|png|gif|jpeg|webp/i.test(oo.headers.get('content-type') ?? '')) data = 'data:' + (oo.headers.get('content-type') ?? 'image/png').split(';')[0] + ';base64,' + bytes.toString('base64')
      if (!data || data.length > 12_000 || wc.isDestroyed() || z.view?.webContents!==wc || wc.getURL() !== documentUrl) return
      // Evict the oldest entry, rather than dropping the whole cache and redownloading icons.
      this.iconsCache.delete(cacheKey)
      while (this.iconsCache.size >= 300) {
        const oldest = this.iconsCache.keys().next().value
        if (oldest === undefined) break
        this.iconsCache.delete(oldest)
      }
      this.iconsCache.set(cacheKey, data)
      z.icon = data
      this.notify()
    } catch { /* the icon did not download: the tab is simply without it */ }
  }
  private externalSelectionEpoch = 0
  private externalApps = new ExternalAppConsent(async link => {
    const result = await dialog.showMessageBox(this.win, { type: 'warning', title: 'Silas',
      message: tr('err.externalAppConfirm', { scheme: link.scheme, destination: link.destination }),
      detail: tr('err.externalAppWarning'), buttons: [tr('err.externalCancel'), tr('err.externalAppOpen')],
      defaultId: 0, cancelId: 0, noLink: true })
    return result.response === 1
  }, url => shell.openExternal(url))

  private openInApp(z: Entry, wc: Electron.WebContents, url: string, currentView: () => boolean, documentUnchanged: () => boolean): boolean {
    if (classifyExternalLink(url).kind === 'browser') return false
    const profileId = z.profileId, selection = this.externalSelectionEpoch
    const source = wc.isDestroyed() ? '' : wc.getURL()
    const route = wc.isDestroyed() ? undefined : SESSION_PROXY.get(wc.session)
    const current = () => !this.destroyed && !this.win.isDestroyed() && this.win.isFocused() &&
      this.active === z.id && this.current() === wc && this.activeProfile === profileId && selection === this.externalSelectionEpoch &&
      !!source && currentView() && documentUnchanged() && wc.getURL() === source &&
      !(this.options.access && !this.options.access()) && !!this.profiles.find(profileId) && !this.profiles.editing(profileId) &&
      !z.vpnPreparing && !z.privacyWorkerPending && !z.privacyWorkerBlocked && !this.proxyErrors.has(profileId) &&
      !!route && !route.failed && SESSION_PROXY.get(wc.session) === route && profileTrafficReady(wc.session, route)
    return this.externalApps.handle(z.id, url, current)
  }
  private tabParents = new Map<number, number>() // tab -> which one it was opened from (the "next to the parent" order)

  // profile is the tab's explicit profile (the "in another profile" link, tabs of the returned profile); show=false means create in the background without selecting
  create(url = START, explicitProfile?: number, show = true, scroll?: { x: number; y: number }, openedTab?: number): number {
    if (explicitProfile === undefined && this.activeProfile === NO_PROFILE) return this.createNeutral()
    if(this.profiles.editing(explicitProfile??this.activeProfile))return 0
    if (url !== START && this.violates(explicitProfile ?? this.activeProfile, url)) return 0 // a site pinned to another profile: a question instead of a tab
    if (this.options.access && !this.options.access()) return 0 // number not entered: the profile's partition, proxy and network do not come up by any path (hotkey, link, restore)
    const profileId = explicitProfile ?? this.activeProfile
    const z: Entry = { id: ++this.counter, profileId, view: null, asleep: null }
    // A TAB FROM A LINK STANDS NEXT TO THE ONE IT WAS OPENED FROM, not at the end of the strip (complaint 2026-12-03: a video from a
    // link opened "in the last tab"). As in Chrome: following tabs of the same parent go one after another.
    const parent = openedTab !== undefined ? this.list.findIndex((v) => v.id === openedTab && v.profileId === profileId) : -1
    if (parent >= 0) {
      let where = parent + 1
      while (where < this.list.length && this.tabParents.get(this.list[where].id) === openedTab) where++
      this.list.splice(where, 0, z)
      this.tabParents.set(z.id, openedTab!)
    } else this.list.push(z)
    this.raise(z, url, scroll)
    this.usedAt.set(z.id, Date.now())
    if (show && profileId === this.activeProfile) this.select(z.id)
    else this.notify()
    return z.id
  }

  // Bring up a view for an ALREADY existing record: both on tab creation and when it returns from sleep. By one code deliberately:
  // the fingerprint, Client Hints, proxy, time zone and geolocation must be set on a woken tab exactly as on a new one,
  // otherwise a tab back from sleep would go to the network with other settings (or even bypass the proxy).
  private raise(z: Entry, url: string, scroll?: { x: number; y: number }): void {
    if (z.profileId === NO_PROFILE) { this.raiseNeutral(z); return }
    const id = z.id
    const profileId = z.profileId
    if(this.profiles.editing(profileId))return
    const epoch=this.profileEpochs.current(profileId)
    const ses = session.fromPartition(partition(profileId))
    OPENED_PROFILE_SESSIONS.add(profileId)
    const profile = this.profiles.find(profileId)!
    const p = profile.proxy
    rememberProfileRtc(ses, profile.hideWebrtc, p)
    const proxySetup = prepareSessionProxy(ses, p)
    const currentProxy = () => !this.profiles.editing(profileId) && this.profileEpochs.matches(profileId,epoch) && SESSION_PROXY.get(ses) === proxySetup &&
      JSON.stringify(this.profiles.find(profileId)?.proxy ?? null) === proxySetup.key
    setPrivacyResponsePolicy(ses, profile.mode === 'privacy',profile.strictIsolation===true)
    const blockingReady = enableBlocking(ses)
    // Extensions (wallets) go into the profile partition at its first tab. Electron does not remember loaded extensions
    // between launches, so this is done every time, and only for a persistent partition (it does not take them into memory).
    this.options.downloads?.connect(ses, profileId) // will-download on THIS profile's partition
    this.options.permissions?.connect(ses, profileId) // site permissions: each profile has its own (permissions.ts)
    const fingerprint = fingerprintForProfile(profile, process.versions.chrome)
    const workerProfileReady=updateServiceWorkerProfile(ses, fingerprint)
    z.privacyWorkerBlocked=fingerprint.nativePlatform&&!workerProfileReady
    z.privacyWorkerPending=fingerprint.nativePlatform&&needsServiceWorkerRefresh(ses)
    // HTTP headers (User-Agent, Accept-Language) must match what JS sees, otherwise a site catches the mismatch.
    applySessionFingerprint(ses, fingerprint, app.getLocale(), app.getPreferredSystemLanguages())
    // Client Hints: the Sec-CH-UA-* headers come from the same object as navigator.userAgentData (fingerprint/clienthints.ts),
    // otherwise the real Chromium ones go out and diverge from JS. High-entropy ones are replaced only if Chromium has already
    // added them (a site asked via Accept-CH): sending them unrequested is itself a sign of spoofing.
    // The "rewrite Client Hints" switch is in the profile; there is one handler per partition, so on switching off we remove it
    // A fix from the leak pass (see clienthints.ts): we write a hint only if Chromium has already put it into the request (so over
    // https) or the site asked for it via Accept-CH. We keep the header name as Chromium has it and add in lowercase: over HTTP/1.1
    // the case is visible to the site, and Chrome sends "sec-ch-ua", not "Sec-CH-UA".
    let memory = HINTS_MEMORY.get(ses)
    if (!memory) { memory = new HintsMemory(); HINTS_MEMORY.set(ses, memory) }
    const mem = memory
    // onResponseStarted, not onHeadersReceived: that slot on a session is single and taken by the blocker
    ses.webRequest.onResponseStarted(profile.clientHints === false ? null : (d) => {
      if (d.resourceType !== 'mainFrame' || !d.responseHeaders) return
      const nameText = Object.keys(d.responseHeaders).find((k) => k.toLowerCase() === 'accept-ch')
      if (nameText) mem.remember(d.url, d.responseHeaders[nameText].join(','))
    })
    attachPrivacyRequestFilter(ses, profile.clientHints === false && profile.mode !== 'privacy' ? null : (d, cb) => {
      const h = d.requestHeaders
      if (profile.mode === 'privacy') stripHighEntropyUAHeaders(h)
      if (profile.clientHints === false) { cb({ requestHeaders: h }); return }
      const keys = new Map(Object.keys(h).map((k) => [k.toLowerCase(), k]))
      // Checked with a live request: Electron sends Client Hints NOT AT ALL, not even the three basic ones (it lacks that part of Chrome). So
      // over https we add the basic ones always, Chrome sends them to every https site, and over http we send nothing, as it does.
      const https = d.url.startsWith('https:') || d.url.startsWith('wss:')
      const newOnes = clientHintHeaders(fingerprint, (nameText) => (profile.mode !== 'privacy' || !isHighEntropyUAHeader(nameText)) && (keys.has(nameText.toLowerCase()) || (https && (BASE_HINTS.has(nameText) || mem.asked2(d.url, nameText)))))
      for (const [nameText, sgn] of Object.entries(newOnes)) h[keys.get(nameText.toLowerCase()) ?? nameText.toLowerCase()] = sgn
      cb({ requestHeaders: h })
    })
    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        preload: join(__dirname, '../preload/page.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegrationInSubFrames: true,
        ...workerPrivacyPreferences(profile), // preload in iframes too, otherwise the spoof is bypassed by one frame
        // Built-in PDF viewer. It is built as an internal Chromium extension, and without plugins a link to an invoice or
        // a bill was simply downloaded as a file, which for a browser is a hole in the most ordinary scenario.
        // The fingerprint does not suffer: navigator.plugins is spoofed to the real Chrome set anyway (inject.ts).
        plugins: true,
        additionalArguments: [
          INTERNAL_PAGE_ARG,
          `--silas-fp=${encodeURIComponent(JSON.stringify(fingerprint))}`,
          // The wallet is baked into the tab arguments, not asked over IPC: window.ethereum must exist
          // BEFORE the site's first script, otherwise a dApp manages to decide there is no wallet and shows "install the extension".
          ...(profile.wallet && (!profile.proxy || profile.proxy.type === 'net') ? [`--silas-wallet=${encodeURIComponent(JSON.stringify({ networkId: '0x1', address: '', solAddress: '' }))}`] : []),
        ],
      },
    })
    z.view = view
    const wc = view.webContents
    const currentView=()=>!wc.isDestroyed()&&z.view?.webContents===wc&&this.profileEpochs.matches(profileId,epoch)
    wc.on('did-create-window',popup=>{
      if(!currentView()){popup.destroy();return}
      guardAuxiliaryExternalNavigation(popup.webContents)
      let set=this.profilePopups.get(profileId);if(!set){set=new Set();this.profilePopups.set(profileId,set)}
      set.add(popup);popup.once('closed',()=>set?.delete(popup))
    })
    // A tab has five listeners of its own, but every unfinished loadURL hangs its own internal ones on the same WebContents
    // (Electron waits for did-stop-loading to resolve the promise). Fast successive navigations and Node complains "possible leak,
    // 11 listeners with a limit of 10". There is no leak here, our listeners live exactly until the tab closes, so we raise the ceiling
    // rather than hide the warning globally: it will still catch a real leak elsewhere.
    wc.setMaxListeners(40)
    for (const ev of ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-start-loading', 'did-stop-loading'] as const) {
      wc.on(ev as 'did-navigate', () => this.notify())
    }
    wc.on('did-navigate-in-page', () => { void reinjectForSpa(wc) })
    // History: we write on did-navigate (the navigation happened) and on the title arriving: it comes later than the navigation, and in the list
    // the user searches by site name, not by address. We do not write history of frames and in-page navigations.
    const toHistory = () => { if (currentView()) this.options.history?.visit(profileId, wc.getURL(), wc.getTitle()) }
    wc.on('did-navigate', toHistory)
    let navigationEpoch = 0
    let externalNavigationEpoch = 0
    const handleExternal = (url: string) => {
      const requestEpoch = externalNavigationEpoch
      return this.openInApp(z, wc, url, currentView, () => requestEpoch === externalNavigationEpoch)
    }
    let httpFailure: { url: string; status: number; epoch: number } | null = null
    wc.on('did-navigate', (_e, u, status) => {
      if (!currentView()) return
      if (u.startsWith(ERROR_PAGE)) {
        const issued = this.issuedHttpErrors.get(wc)?.get(u)
        if (issued) { this.tabErrors.set(id, issued); this.notify() }
        else if (this.tabErrors.get(id)?.http) this.tabErrors.delete(id)
        return
      }
      if (!/^https?:/i.test(u)) return
      if (isHttpErrorStatus(status)) httpFailure = { url: u, status, epoch: navigationEpoch }
      else if (status >= 200 && status < 400) this.lastGoodAddress.set(id, u)
    })
    wc.on('did-stop-loading', () => {
      const failure = httpFailure
      httpFailure = null
      if (!failure || !currentView() || wc.getURL() !== failure.url) return
      // A stale probe must never replace a new navigation, even to the same URL.
      void wc.executeJavaScriptInIsolatedWorld(1002, [{ code: EMPTY_HTTP_BODY }]).then(empty => {
        if (empty === true && currentView() && failure.epoch === navigationEpoch && wc.getURL() === failure.url && !wc.isLoadingMainFrame()) {
          this.showHttpError(id, wc, failure.url, failure.status)
        }
      }).catch(() => {})
    })
    wc.on('page-title-updated', toHistory)
    // ONE navigation listener per tab instead of four. So many had piled up that the listener ceiling had to be raised
    // to 40, and the firing order became unclear; their conditions differ, and are now inside.
    wc.on('did-start-navigation', (e) => {
      if (!currentView() || !e.isMainFrame) return
      externalNavigationEpoch++
      this.onTarget?.('', true) // left the page: remove the link hint at the bottom
      if (e.isSameDocument) return
      navigationEpoch++; httpFailure = null
      resetCount(wc.id) // a new page: the blocked count starts from zero, otherwise the shield would show a sum for the whole session
      this.onTabNavigation?.(id)
      if (!e.url.startsWith(ERROR_PAGE)) { this.tabErrors.delete(id); certificates.delete(wc.id) }
      this.applyZoom(wc, profileId, e.url) // per-domain zoom: before the first frame
    })
    // A link to another app (t.me "open in Telegram" leads to tg://). Chromium does not know such schemes, and the button
    // silently did nothing (complaint 2026-12-03). We hand it to the system, but ONLY from a whitelist of schemes and no more than once per 3 seconds,
    // and only from the active tab: a background page must not launch programs on the machine.
    wc.on('will-navigate', (e, u) => {
      if(!currentView() || ((z.privacyWorkerBlocked||z.privacyWorkerPending)&&!isStart(u))){e.preventDefault();return}
      if (handleExternal(u)) { e.preventDefault(); return }
      if (z.vpnPreparing || this.violates(profileId, u)) e.preventDefault()
    })
    wc.on('will-frame-navigate', e => {
      if (!e.isMainFrame && classifyExternalLink(e.url).kind !== 'browser') e.preventDefault()
    })
    wc.on('will-redirect', (e, u) => {
      if (!currentView() || z.privacyWorkerBlocked || z.privacyWorkerPending) { e.preventDefault(); return }
      if (classifyExternalLink(u).kind !== 'browser') {
        // Never dispatch from a child frame; only a main-frame redirect can request consent.
        if (e.isMainFrame) handleExternal(u)
        e.preventDefault(); return
      }
      if (this.violates(profileId, u)) e.preventDefault()
    })
    // FULLSCREEN FROM THE PAGE (the player's "fullscreen" button). Without this the video stretched only to the size of
    // its own view, i.e. under the header and next to the panel, and the user could not watch a film (the owner's complaint
    // 2026-11-28). The header and panels are removed by the window (windows.ts), the tab view takes the whole window content.
    wc.on('enter-html-full-screen', () => { this.fullscreen = true; this.onFullscreen?.(true) })
    wc.on('leave-html-full-screen', () => { this.fullscreen = false; this.onFullscreen?.(false) })
    // Site icon. We download it OURSELVES and with the profile session: the link to it is a foreign address, and if the header loaded it
    // directly, the request would bypass the profile proxy and show the site the real IP. The icon does not change the page.
    wc.on('page-favicon-updated', (_e, icons) => { void this.downloadIcon(z, wc, ses, icons) })
    wc.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument && z.icon) { z.icon = undefined; this.notify() } })
    wc.on('found-in-page', (_e, r) => this.onFound?.(id, r))
    wc.on('update-target-url', (_e, u) => this.onTarget?.(u, wc === this.current()))
    // Load error: only the main frame and NOT ERR_ABORTED (-3: an ordinary cancel on a normal navigation: no error page may be shown for it)
    const certificateWcId=wc.id
    wc.once('destroyed', () => { certificates.delete(certificateWcId); resetCount(certificateWcId) })
    wc.on('did-fail-load', (_e, code, description, url, mainOne) => { if(currentView()) this.onLoadError(id, wc, profileId, code, description, url, mainOne) })
    // Per-domain zoom is also set after navigation finishes; Ctrl+wheel arrives as a zoom-changed event
    wc.on('did-navigate', () => this.applyZoom(wc, profileId, wc.getURL()))
    wc.on('zoom-changed', (_e, dir) => this.changeZoom(wc, profileId, dir === 'in' ? 1 : -1))
    this.listenKeys(wc)
    wc.setWindowOpenHandler(({ url, disposition, features }) => {
      if(!currentView() || z.privacyWorkerBlocked || z.privacyWorkerPending)return {action:'deny'}
      if (handleExternalWindowOpen(url, disposition, handleExternal)) return { action: 'deny' }
      // SIGN-IN POPUP WINDOW (Google, Discord, Steam...). Before, we turned it into an ordinary tab, but a tab has no
      // window.opener, and the sign-in page could not tell the site "signed in", the window hung (complaint 2026-12-03: "sign-in
      // opens in another window and does not come back"). A window with sizes (window.open with features) we allow as a real
      // child window: it uses the parent's partition and proxy and can close itself after sign-in.
      if (disposition === 'new-window' && /^https?:/i.test(url) && /(width|height)=/i.test(features ?? '')) {
        return { action: 'allow', overrideBrowserWindowOptions: { ...popupWindowSize(features), autoHideMenuBar: true, title: 'Silas', icon: join(__dirname, '../startpage/icon.png'), webPreferences: popupPrivacyPreferences(profile, join(__dirname, '../preload/privacy-popup.js')) } }
      }
      this.create(url, profileId, profileId === this.activeProfile, undefined, id) // a popup window stays in the profile of the tab that opened it
      return { action: 'deny' }
    })
    wc.on('context-menu', (_e, p) => this.onContext?.(wc, p))
    // Proxy on the partition: set BEFORE the first load, otherwise the first request goes directly and exposes the real IP.
    // If a proxy is set but did not apply, we do not load at all (an empty tab is better than an IP leak).
    // The time zone is a real engine spoof (CDP Emulation), not a JS edit: Intl, Date and the offset with daylight saving
    // are consistent by themselves. GOTCHA (verified): for a tab without a single page sendCommand does not answer at all, and
    // a spoof sent before loading does not apply. So we first load about:blank (instantly, no network),
    // then attach the debugger and wait for the answer (with a timeout so the tab does not hang), and only then go to the address.
    // The spoof lives on the tab and survives navigations. If it did not apply, the page loads with the system zone (to the log, without data).
    const timezone = effectiveTimezone(profile)
    const point = profile.geoByCountry === false ? undefined : geoPoint(profile)
    // WebRTC: Electron has its own tab setting for this (CDP has no such command). default_public_interface_only:
    // calls work, but local network addresses do not show in candidates. We set it before the first load and re-check.
    // Behind a proxy or VPN the UDP of WebRTC would go AROUND it (STUN reveals the real address), so such a profile gets the strict policy: only through the proxy.
    const rtcPolicy = 'disable_non_proxied_udp' // found by a live check: 'default_public_interface_only' still shows the local 192.168.x.x address
    if (profile.hideWebrtc || (profile.proxy && profile.proxy.type !== 'net')) {
      wc.setWebRTCIPHandlingPolicy(rtcPolicy)
      if (wc.getWebRTCIPHandlingPolicy() !== rtcPolicy) console.error('[webrtc] the policy was not applied')
    }
    const withDebugger = async (nameText: string, command: string, parameters: object): Promise<boolean> => {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          wc.debugger.sendCommand(command, parameters),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), 3000) }),
        ])
        return true
      } catch (error) {
        if (p?.type === 'vpn') throw error
        console.error(`[${nameText}] the setting was not applied`)
        return false
      } finally { clearTimeout(timer) }
    }
    z.vpnPreparing = p?.type === 'vpn'
    z.waits = url // BEFORE the proxy comes up: if it fails, the address must still stay with the tab
    void proxySetup.ready.then(() => currentProxy() ? this.proxyRule(profileId, p) : null)
      .then(async (rule) => {
        await blockingReady
        if (!currentView() || !currentProxy()) return
        if(fingerprint.nativePlatform&&!workerProfileReady)throw new Error(tr('m.tabs.workerPrivacyUnavailable'))
        await configureProfileRoute(ses, rule, true, proxySetup, currentProxy)
        if (!currentView() || !currentProxy()) return
        this.options.extensions?.connect(ses, profileId)
        let tz2 = timezone, pt2 = point
        if (p?.type === 'vpn') {
          await this.options.vpnExitWait?.(profileId)
          if (!currentView() || !currentProxy()) return
          const fresh = this.profiles.find(profileId)
          if (fresh) {
            tz2 = effectiveTimezone(fresh)
            pt2 = fresh.geoByCountry === false ? undefined : geoPoint(fresh)
            if ((fresh.syncZone && !tz2) || (fresh.geoByCountry !== false && !pt2)) throw new Error(tr('m.tabs.vpnExitUnavailable'))
            if (JSON.stringify(fingerprintForProfile(fresh, process.versions.chrome)) !== JSON.stringify(fingerprint)) {
              this.replacePreparingView(z, z.waits ?? url, scroll)
              return
            }
          }
        }
        // NOTE (tried 2026-12-05): aligning the Intl locale with the profile language through Emulation.setLocaleOverride made CreepJS flag Intl as tampered
        // (worse than the system locale), so we deliberately do NOT override it.
        if (tz2 || pt2 || !fingerprint.nativeRendering || !fingerprint.nativeLanguage || needsServiceWorkerRefresh(ses)) {
          try {
            await wc.loadURL('about:blank')
            wc.debugger.attach('1.3')
            if (tz2) await withDebugger('zone', 'Emulation.setTimezoneOverride', { timezoneId: tz2.tz })
            // We do NOT grant the geolocation permission: the spoof is only for when the user allowed the site themselves
            if (pt2 && await withDebugger('geolocation', 'Emulation.setGeolocationOverride', pt2)) this.options.permissions?.markGeoVerified(wc, profileId, pt2)
            if (!fingerprint.nativeRendering) await withDebugger('screen', 'Emulation.setDeviceMetricsOverride', screenMetrics(fingerprint))
            if (fingerprint.touch) await withDebugger('touch', 'Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: fingerprint.touch })
            if (!fingerprint.nativeWorkerValues || !fingerprint.nativeLanguage) await applyProfileNavigator(wc, fingerprint).catch(() => {})
            if (needsServiceWorkerRefresh(ses)) {
              try {await refreshServiceWorkerProfile(wc)}
              catch(e){if(fingerprint.nativePlatform){z.privacyWorkerBlocked=true;throw new Error(tr('m.tabs.workerPrivacyUnavailable'))}}
            }
          } catch (error) {
            if (p?.type === 'vpn'||(error instanceof Error&&error.message===tr('m.tabs.workerPrivacyUnavailable'))) throw error
            console.error('[debugger] did not attach, the zone and geolocation are not spoofed')
          }
        }
        if (!currentView() || !currentProxy()) return
        if(fingerprint.nativePlatform&&needsServiceWorkerRefresh(ses)){z.privacyWorkerBlocked=true;throw new Error(tr('m.tabs.workerPrivacyUnavailable'))}
        const destination = z.waits ?? url
        z.vpnPreparing = false;z.privacyWorkerPending=false
        await wc.loadURL(destination).catch(() => {})
      })
      .catch(async (e) => {
        if (!currentView() || !currentProxy()) return
        // Keep VPN tabs gated until a new view finishes preparation.
        // The proxy did not come up or did not accept the password: we do NOT load the tab at all (an empty one is better than an exposed IP). The rule stays
        // the provider's: without authorization it will not pass traffic, while "direct" would let it bypass the proxy. The user gets a plate in the header.
        if(z.privacyWorkerBlocked){z.privacyWorkerPending=false;this.proxyErrors.set(profileId,tr('m.tabs.workerPrivacyUnavailable'));this.notify()}
        else this.setProxyError(profileId, e instanceof Error && e.message === tr('m.tabs.vpnExitUnavailable') ? e.message : e instanceof ProxyError ? e.message : e instanceof Error && e.message === tr('m.bridge-pro.proFeature') ? tr('m.tabs.vpnNeedsPro') : tr('m.tabs.proxyDidNotStart'))
        // Our own start page is a local file: it never touches the network, so a dead proxy or a lapsed Pro must not leave the user with a BLACK tab and no way to the profile
        // settings (reported 2026-12-05: "the browser turned into a brick"). Only that page is loaded; every site address still waits for the proxy.
        if (isStart(url) && isStart(z.waits ?? url)) void wc.loadURL(url).catch(() => {})
      })
    // The first successful page load in the profile means the proxy works: we remove its plate
    wc.on('did-finish-load', () => { if(!currentView())return; if (!z.vpnPreparing && /^(https?|file):/.test(wc.getURL())) z.waits = undefined; if (/^https?:/.test(wc.getURL())) this.clearProxyError(profileId) })
    // Scroll is restored once, after loading: both on a tab's return from sleep and on restoring the profile's saved tabs
    if (scroll && (scroll.x || scroll.y)) {
      const { x, y } = scroll
      wc.once('did-finish-load', () => void wc.executeJavaScript(`scrollTo(${Math.round(x)}, ${Math.round(y)})`).catch(() => {}))
    }
    // We set the size at once: a tab woken in the background has not been touched by layout() yet, and without this its first frame would be drawn not to the window
    const { width, height } = this.win.getContentBounds()
    view.setBounds({ x: 0, y: this.headerHeight, width, height: Math.max(0, height - this.headerHeight) })
  }

  private replacePreparingView(entry: Entry, url: string, scroll?: { x: number; y: number }): void {
    const prior = entry.view
    const active = entry.id === this.active
    if (active && prior) this.win.contentView.removeChildView(prior)
    this.raise(entry, url, scroll)
    prior?.webContents.close()
    if (active) this.reattachActive()
    this.notify()
  }

  // --- sleep of individual tabs ---
  private sleepingNow = new Set<number>()
  private usedAt = new Map<number, number>() // tab -> when it was last looked at (for auto-sleep)
  /** Put a tab to sleep: close its WebContents, leaving the record, address, title and scroll. The active one is never put to sleep. */
  async sleepTab(id: number): Promise<boolean> {
    const z = this.list.find((v) => v.id === id)
    if (!z || !z.view || z.asleep || z.id === this.active || z.profileId === NO_PROFILE || this.sleepingNow.has(id)) return false
    const view = z.view, wc = view.webContents, lastUsed = this.usedAt.get(id)
    const owned = () => !this.destroyed && this.list.includes(z) && z.view === view && !z.asleep && this.active !== id && this.usedAt.get(id) === lastUsed
    this.sleepingNow.add(id)
    try {
      const ss = await stableSleepSnapshot(wc, owned, u => isStart(u) ? 'start' : /^https?:\/\//.test(u) ? u : null)
      if (!ss || !snapshotStillCurrent(wc, owned, ss.rawUrl)) return false
      z.asleep = { url: ss.url, title: ss.title, x: ss.x, y: ss.y }
      const wcId = wc.id
      try { this.win.contentView.removeChildView(view) } catch { /* was not in the window */ }
      z.view = null
      wc.close({ waitForBeforeUnload: false })
      this.tabErrors.delete(z.id)
      resetCount(wcId)
      if (!this.list.some(v => v.profileId === z.profileId && v.view)) this.releaseProxy(z.profileId)
      this.notify()
      return true
    } finally { this.sleepingNow.delete(id) }
  }
  /** Bring a tab back from sleep. Returns false only if there is nothing to bring back. */
  wakeTab(id: number): boolean {
    const z = this.list.find((v) => v.id === id)
    if (!z || !z.asleep || this.profiles.editing(z.profileId)) return false
    if (this.options.access && !this.options.access()) return false // number not entered: the profile's partition and proxy do not come up by any path
    const ss = z.asleep
    z.asleep = null
    this.raise(z, ss.url === 'start' ? START : ss.url, { x: ss.x, y: ss.y })
    this.usedAt.set(z.id, Date.now())
    return true
  }
  /** Auto-sleep: put to sleep this window's tabs not looked at for longer than given (0 means do not). Called by sleep.ts. */
  async sleepOld(minutes: number): Promise<number> {
    if (minutes <= 0) return 0
    const threshold = Date.now() - minutes * 60_000
    let n = 0
    for (const z of [...this.list]) {
      if (!z.view || z.asleep || z.id === this.active || z.profileId === NO_PROFILE) continue
      if ((this.usedAt.get(z.id) ?? 0) > threshold) continue
      if (await this.sleepTab(z.id)) n++
    }
    return n
  }
  /** How many of the window's tabs are asleep now (for the header counter and checks). */
  sleepingTabs(): number { return this.list.filter((v) => v.asleep).length }
  /** Whether the profile has a LIVE (not sleeping) tab in this window: for the shared proxy relay. */
  hasLiveTabs(profileNumber: number): boolean { return this.list.some((v) => v.profileId === profileNumber && !!v.view) }

  // --- moving a tab out into its own window ---
  // On moving out the page is OPENED ANEW at the same address, with the same scroll, in the same profile (so with the same cookies
  // and the same account sign-in). Moving a live WebContentsView between windows is technically possible, but all its listeners are tied
  // to the source window (header, search, address plate, hotkeys), and rehanging them is a second instance of the whole harness.
  // The honest limit, which must be known: an unsaved form and page state are lost on moving out, as on reload.
  moveTabOut(id: number): void {
    const z = this.list.find((v) => v.id === id)
    if (!z || z.profileId === NO_PROFILE) return
    const own = this.list.filter((v) => v.profileId === z.profileId)
    // We do NOT move out the profile's last tab into a new window: the old one would stay empty, and the new one the same.
    // But if it was released over ANOTHER window, this is a transfer and it makes sense: the tab goes there, and here
    // a clean start page remains. We do not close the window: background tabs of other profiles may live in it.
    const wrap = this.options.hasWindowUnderCursor?.(z.profileId) === true
    if (own.length < 2 && !wrap) return
    if (z.asleep) { if (!this.options.moveOut?.(z.profileId, z.asleep.url, { x: z.asleep.x, y: z.asleep.y })) return; this.close(id); return }
    const wc = z.view?.webContents
    if (!wc || wc.isDestroyed()) return
    const u = wc.getURL()
    const url = isStart(u) ? 'start' : /^https?:\/\//.test(u) ? u : null
    if (!url) return // a service page has nothing to move out: the new window would open not what the user sees
    void Promise.race([wc.executeJavaScript('[scrollX, scrollY]'), new Promise<null>((r) => setTimeout(() => r(null), 400))])
      .catch(() => null)
      .then((pp) => {
        const [x, y] = Array.isArray(pp) ? pp.map((n) => Math.round(Number(n) || 0)) : [0, 0]
        if (this.options.moveOut?.(z.profileId, url, { x, y })) this.close(id)
      })
  }

  // --- error page ---
  private tabErrors = new Map<number, { url: string; certificate?: {digest:string; error:string}; http?: { status: number; page: string } }>() // tab -> original address while the error page stands on it
  private issuedHttpErrors = new WeakMap<Electron.WebContents, Map<string, { url: string; http: { status: number; page: string } }>>()
  // Replace only the immediately preceding, exactly identified failed document entry.
  // Leave the browser's remaining history intact, including previous real pages.
  private removePreviousErrorEntry(wc: Electron.WebContents, priorIndex: number, prior: string, current: string): void {
    if (wc.isDestroyed() || wc.getURL() !== current) return
    try {
      const history = wc.navigationHistory
      if (history.getActiveIndex() === priorIndex + 1 && history.getEntryAtIndex(priorIndex)?.url === prior && history.getEntryAtIndex(priorIndex + 1)?.url === current) history.removeEntryAtIndex(priorIndex)
    } catch { /* an unexpected history change wins */ }
  }
  private showHttpError(id: number, wc: Electron.WebContents, url: string, status: number): void {
    if (!isHttpErrorStatus(status) || wc.isDestroyed()) return
    const q = new URLSearchParams({ c: String(status), d: `HTTP ${status}`, u: url, h: '1', ...(externalHttpAddress(url) ? { external: '1' } : {}) })
    const page = `${ERROR_PAGE}?${q.toString()}`
    const issued = { url, http: { status, page } }
    let records = this.issuedHttpErrors.get(wc)
    if (!records) { records = new Map(); this.issuedHttpErrors.set(wc, records) }
    records.set(page, issued)
    if (records.size > 64) records.delete(records.keys().next().value!)
    const priorIndex = wc.navigationHistory.getActiveIndex()
    this.tabErrors.set(id, issued)
    void wc.loadURL(page).then(() => {
      if (this.tabErrors.get(id) !== issued) return
      this.removePreviousErrorEntry(wc, priorIndex, url, page)
      // A retry that returned the same empty failure must not fill history with copies.
      if (!wc.isDestroyed() && wc.getURL() === page) {
        const i = wc.navigationHistory.getActiveIndex()
        this.removePreviousErrorEntry(wc, i - 1, page, page)
      }
    }).catch(() => {})
  }
  private externalHttpPending = new WeakSet<Electron.WebContents>()
  async openHttpErrorExternally(wc: Electron.WebContents): Promise<boolean> {
    const z = this.list.find(v => v.view?.webContents === wc)
    const eh = z && this.tabErrors.get(z.id)
    const allowed = () => !!z && !!eh?.http && !wc.isDestroyed() && this.current() === wc && this.tabErrors.get(z.id) === eh && wc.getURL() === eh.http.page
      && !z.privacyWorkerBlocked && !z.privacyWorkerPending && !this.profiles.editing(z.profileId)
    if (!allowed() || !this.win.isFocused() || this.externalHttpPending.has(wc)) return false
    const address = externalHttpAddress(eh!.url)
    if (!address) return false
    this.externalHttpPending.add(wc)
    try {
      const result = await dialog.showMessageBox({ type: 'warning', title: 'Silas', message: tr('err.externalConfirm', { host: new URL(address).host }), detail: tr('err.externalWarning'), buttons: [tr('err.externalCancel'), tr('err.externalOpen')], defaultId: 0, cancelId: 0, noLink: true })
      if (result.response !== 1 || !allowed()) return false
      await shell.openExternal(address)
      return true
    } catch { return false } finally { this.externalHttpPending.delete(wc) }
  }
  private onLoadError(id: number, wc: Electron.WebContents, profileId: number, code: number, description: string, url: string, mainOne: boolean): void {
    if (!mainOne || code === -3 || wc.isDestroyed() || url.startsWith('file:')) return
    const profileProxy = !!this.profiles.find(profileId)?.proxy && this.profiles.find(profileId)?.proxy?.type !== 'net'
    const pp = PROXY_ERRORS.has(description) ? 'error' : profileProxy && LOOKS_LIKE_PROXY.has(description) ? 'possible' : ''
    const pending = certificates.get(wc.id)
    certificates.delete(wc.id)
    const cert = code <= -200 && code >= -299 && pending?.url === url && pending.error === certificateErrorName(description) ? pending : undefined
    const profile = this.profiles.find(profileId)
    const can = !!cert && !!profile && profile.mode !== 'privacy' && eligibleCertificateException(cert.error, cert.digest) && !!hostForException(url) && !!this.options.exceptions
    const q = new URLSearchParams({ c: String(code), d: description, u: url, p: pp, n: profile?.name ?? '', ...(cert ? { i: JSON.stringify(cert.display) } : {}), ...(can ? { x: '1' } : {}) })
    this.tabErrors.set(id, { url, ...(can && cert ? { certificate: {digest:cert.digest, error:cert.error} } : {}) })
    void wc.loadURL(`${ERROR_PAGE}?${q.toString()}`)
  }
  // The second confirmation on the error page is passed: an exception for THIS host in THIS profile until restart. The address and profile are taken
  // from what we remembered ourselves at the error, not from the page: we do not trust it.
  allowCertificate(wc: Electron.WebContents): void {
    const z = this.list.find((v) => v.view?.webContents === wc)
    const eh = z && this.tabErrors.get(z.id)
    if (!z || !eh?.certificate || z.profileId === NO_PROFILE || z.privacyWorkerBlocked || this.profiles.find(z.profileId)?.mode === 'privacy') return
    const hostName = hostForException(eh.url)
    if (!hostName || !this.options.exceptions?.allow(z.profileId, hostName, eh.certificate.digest, eh.certificate.error)) return
    this.tabErrors.delete(z.id)
    void wc.loadURL(eh.url).catch(() => {})
  }
  // Which profile a tab belongs to (for certificate-error: the decision depends on the profile)
  tabProfile(wc: Electron.WebContents): number | undefined { return this.list.find((v) => v.view?.webContents === wc)?.profileId }
  // "Reload" on the error page loads the ORIGINAL address (we remembered it), not the error page itself
  refreshAfterError(wc: Electron.WebContents): void {
    const z = this.list.find((v) => v.view?.webContents === wc)
    const eh = z && this.tabErrors.get(z.id)
    if(eh&&z?.privacyWorkerBlocked){this.replacePreparingView(z,eh.url);return}
    if (eh?.http && wc.getURL() === eh.http.page) {
      const priorIndex = wc.navigationHistory.getActiveIndex()
      void wc.loadURL(eh.url).then(() => this.removePreviousErrorEntry(wc, priorIndex, eh.http!.page, eh.url)).catch(() => {})
      return
    }
    if (eh) void wc.loadURL(eh.url).catch(() => {})
  }
  // --- page zoom ---
  private hostFor(url: string): string { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.hostname : '' } catch { return '' } }
  private applyZoom(wc: Electron.WebContents, profileId: number, url: string): void {
    if (wc.isDestroyed()) return
    const hostName = this.hostFor(url)
    const wanted = (hostName && this.profiles.find(profileId)?.zoom?.[hostName]) || 100
    if (Math.round(wc.getZoomFactor() * 100) !== wanted) wc.setZoomFactor(wanted / 100)
    this.notify()
  }
  private changeZoom(wc: Electron.WebContents, profileId: number, dir: 1 | -1 | 0): void {
    if (wc.isDestroyed()) return
    const hostName = this.hostFor(wc.getURL())
    if (!hostName) return // we do not zoom our own pages
    const previous = Math.round(wc.getZoomFactor() * 100)
    const became2 = nextZoom(previous, dir)
    if (!allowedZoom(became2)) return
    wc.setZoomFactor(became2 / 100)
    this.profiles.setZoom(profileId, hostName, became2)
    this.notify()
  }
  activeZoom(direction: 1 | -1 | 0): void {
    const z = this.list.find((v) => v.id === this.active)
    if (z?.view && z.profileId !== NO_PROFILE) this.changeZoom(z.view.webContents, z.profileId, direction)
  }

  // The page context menu (context-menu.ts): we draw our own, the native one would give Electron away
  onContext: ((wc: Electron.WebContents, p: Electron.ContextMenuParams) => void) | null = null
  headerHeightNow(): number { return this.headerHeight }
  // Find in page (find-bar.ts): each tab has its own state, so tab events are needed
  toggleDownloads: (() => void) | null = null // Ctrl+J and the header button (downloads-panel.ts)
  onTarget: ((url: string, isActive: boolean) => void) | null = null // link under the cursor (update-target-url): the address plate at the bottom, link-plate.ts
  downloadsNew: ((profileNumber: number) => boolean) | null = null // there are downloads the user has not seen: the header button lights up
  refreshState(): void { this.notify() }
  featureSettings() { return this.settings.get().features }
  onFound: ((id: number, r: Electron.Result) => void) | null = null
  onTabNavigation: ((id: number) => void) | null = null
  onTabClose: ((id: number) => void) | null = null
  onTabChange: (() => void) | null = null
  onLayout: (() => void) | null = null
  findOpen: (() => void) | null = null
  findClose: (() => boolean) | null = null
  activeTab(): { id: number; wc: Electron.WebContents } | null {
    const z = this.list.find((v) => v.id === this.active)
    return z?.view && !z.view.webContents.isDestroyed() ? { id: z.id, wc: z.view.webContents } : null
  }
  // "Open in a new tab" in the background (as in Chrome): the page loads, the current one stays before the eyes
  openInBackground(url: string): void {
    const previous = this.active
    this.create(url)
    if (previous !== null && this.list.some((v) => v.id === previous)) this.select(previous)
  }
  // The "in another profile" link: a new tab IN THAT profile. We touch neither the current tab nor the active profile and do not switch the profile for
  // the user (the user always knows which profile they are in). If the profile has no live tabs, we first bring up its saved ones in the background,
  // otherwise the very first new one would overwrite them in the session memory.
  createInProfile(id: number, url: string): void {
    if (!this.profiles.find(id)) return
    if (id === this.activeProfile) { this.openInBackground(url); return }
    if (!this.list.some((v) => v.profileId === id)) this.restoreProfile(id, false)
    this.usedIn.set(id, Date.now())
    this.create(url, id, false)
    this.onProfileChange?.() // ceiling of live ones: the surplus profile falls asleep
    this.notify()
  }

  // Proxy login/password for the app 'login' event: we find the profile by the tab that sent the request. The password is taken from the protected
  // storage (secrets.bin for a profile, proxies.json for a library proxy) only at request time and does not go to logs.
  proxyCredentials(wc: Electron.WebContents | null, info: { isProxy: boolean; host: string; port: number }): { user: string; pass: string } | null {
    const z = this.list.find((v) => v.view?.webContents === wc)
    const p = z && this.profiles.find(z.profileId)?.proxy
    if (!z || this.profiles.editing(z.profileId) || !p?.login || !matchingProxyAuth(p, info)) return null
    const password = p.libraryId !== undefined ? this.library.passwordFor(p) : this.secrets.giveProxy(z.profileId, p)
    if (p.libraryId !== undefined ? this.library.credentialUnavailable(p) : this.secrets.has(z.profileId, 'proxyPassword') && password === null) return null
    return { user: p.login, pass: password ?? '' }
  }

  // IMPORTANT (recorded deliberately): the profile's proxyRules have NO "DIRECT" at the tail and must not (for example "http=host:port,direct://").
  // With it, on a dead proxy Chromium would silently go to the network directly and expose the real IP. The rule is always one: only the profile proxy;
  // if it does not answer, the page does not open, and our error page says "opened NOT directly" (did-fail-load -> onLoadError).
  // "direct" is acceptable only when the profile has no proxy at all ({ mode: 'direct' } in create()).
  // The profile proxy rule. SOCKS5 with a login goes through the local relay (the password is taken from storage at bring-up
  // and lives only in the relay's memory); an HTTP proxy with a password works its own way, via the app 'login'.
  // KNOWN GAP (2026-12-05): service workers and shared workers have their own navigator (real core count and language show in them). Electron's
  // ses.registerPreloadScript({ type: 'service-worker' }) was tried and fails to load the script ("Unable to load preload script"), so these two stay unspoofed;
  private async proxyRule(profileId: number, p: Profile['proxy']): Promise<string | null> {
    if (!p || p.type === 'net') return null
    // Profile VPN: the tunnel is brought up in its own process and given out as a local SOCKS5 (main/vpn.ts). For a tab this is
    // an ordinary proxy: all the rest of the harness (fail-closed, IP check, zone by country) works as it did.
    if (p.type === 'vpn') {
      // ProxyError accepts only its own list of kinds, and here the trouble is different, so an ordinary error with text:
      // above it is caught by reapplyProxy and shown to the user as "the proxy did not come up"
      if (!this.options.vpn) throw new Error(tr('m.vpn.noTunnelHelperVendorWireproxy'))
      return endpointRule('socks5', '127.0.0.1', await this.options.vpn.profilePort(p.vpn ?? '', profileId))
    }
    const rule = endpointRule(p.type, p.host, p.port)
    const password = p.libraryId !== undefined ? this.library.passwordFor(p) : this.secrets.giveProxy(profileId, p)
    if (p.libraryId !== undefined ? this.library.credentialUnavailable(p) : this.secrets.has(profileId, 'proxyPassword') && password === null) throw new Error(tr('m.profiles.proxyCredentialReentry'))
    if (p.type !== 'socks5' || !p.login) return rule
    let prom = this.relays2.get(profileId)
    if (!prom) {
      prom = Relay.launch({ host: p.host, port: p.port, login: p.login, password: password ?? '' }).then((rr) => {
        rr.onError = () => this.setProxyError(profileId, tr('m.tabs.proxyStoppedAcceptingConnections'))
        return rr
      })
      this.relays2.set(profileId, prom)
      prom.catch(() => { if (this.relays2.get(profileId) === prom) this.relays2.delete(profileId) }) // never delete a newer relay
    }
    return endpointRule('socks5', '127.0.0.1', (await prom).port)
  }
  // A LEAK found by a live check (the leak pass). The proxy is set on the partition at tab CREATION, and the start tab
  // is not recreated by a profile save. The result was: the user created a profile, entered a proxy, pressed "Save" and typed an address
  // in the same start page: the page opened DIRECTLY, from the home IP, with a proxy set in the profile. The same on a proxy
  // change: the partition lived on the old one until a new tab appeared.
  // Block requests and close old sockets while applying the new rule. A completed preparation
  // can only update the partition if it still matches the profile's latest proxy settings.
  private async reapplyProxy(profileId: number): Promise<boolean> {
    if(this.profiles.editing(profileId))return false
    const epoch=this.profileEpochs.current(profileId)
    const profile=this.profiles.find(profileId)
    if(!profile)return false
    const p=profile.proxy
    const ses = session.fromPartition(partition(profileId))
    setPrivacyResponsePolicy(ses,profile.mode==='privacy',profile.strictIsolation===true)
    const proxySetup = prepareSessionProxy(ses, p)
    const currentProxy = () => !this.profiles.editing(profileId) && this.profileEpochs.matches(profileId,epoch) && SESSION_PROXY.get(ses) === proxySetup &&
      JSON.stringify(this.profiles.find(profileId)?.proxy ?? null) === proxySetup.key
    // A VPN has no "provider rule": the tunnel is not up yet, and we do not know the real port. We set a deliberately
    // closed door on loopback, and this is the fail-closed: until the tunnel is up, nothing goes out.
    const proxied = p && p.type !== 'net'
    // Close the request gate synchronously, including when a previously
    // working route is being replaced with new credentials.
    const gated = proxied ? configureProfileRoute(ses, BLOCKED_RULE, false, proxySetup, currentProxy) : proxySetup.ready
    try {
      await gated
      if (!currentProxy()) return false
      if (proxied) {
        if (!currentProxy()) return false
        this.waitedForProxy.add(profileId)
      }
      // There are no profile tabs in this window, but the proxy needs a relay: there would be nobody to close it (it goes down with the last
      // tab). We keep the provider rule: the very first profile tab will bring up the relay and set its own.
      // "No profile tabs" means no LIVE ones: a sleeping view record does not hold it, and there would be nobody to close a relay brought up for it
      if (p && p.type === 'socks5' && p.login && !this.list.some((v) => v.profileId === profileId && v.view)) { await ses.closeAllConnections(); return false }
      // Three attempts with a growing pause, and only then an error. Right after launch (or waking from sleep) the network, the VPN tunnel
      // and the proxy itself often do not answer for a second or two, and the user saw "the proxy did not start" with a fully working
      // proxy (complaint 2026-12-04). Fail-closed does not suffer: until the rule is up, the closed door stands.
      let rule: string | null = null
      for (let attempt = 0; ; attempt++) {
        if (!currentProxy()) return false
        try { rule = await this.proxyRule(profileId, p); break } catch (e) {
          if (attempt >= 2 || this.destroyed) throw e
          await new Promise((okFlag) => setTimeout(okFlag, 2500 * (attempt + 1)))
        }
      }
      if (!currentProxy()) return false
      await configureProfileRoute(ses, rule, true, proxySetup, currentProxy)
      this.reloadAfterProxy(profileId)
      return true
    } catch (e) {
      // It did not come up: we stay on the provider rule, not on "direct": a closed door is better than an exposed IP
      if (!currentProxy()) return false
      if (proxied) await configureProfileRoute(ses, BLOCKED_RULE, false, proxySetup, currentProxy).catch(() => {})
      await ses.closeAllConnections().catch(() => {})
      // AUTO-REPLACEMENT OF A DEAD PROXY. The three attempts above are over, the proxy did not come up. If the profile has rotation on, we take the next
      // proxy from the library and try it (once per minute, so as not to loop through the whole library). The closed door
      // stays in place until success: nothing goes out from the real address.
      const noPro = e instanceof Error && e.message === tr('m.bridge-pro.proFeature')
      if (this.profiles.find(profileId)?.proxyRotation && !this.replaced.has(profileId) && !noPro && this.profiles.find(profileId)?.proxy?.type === 'vpn') {
        // A VPN profile with rotation on: the next saved config instead of the dead one
        const next = this.profiles.rotateVpn(profileId, this.options.vpnNames?.() ?? [])
        if (next) {
          this.replaced.add(profileId); setTimeout(() => this.replaced.delete(profileId), 60_000).unref?.()
          console.log('[vpn] auto-switching the dead tunnel of profile', profileId, 'to config', next)
          return this.reapplyProxy(profileId)
        }
      }
      if (this.profiles.find(profileId)?.proxyRotation && !this.replaced.has(profileId)) {
        const zz = this.profiles.nextProxy(profileId, this.library.all(() => 0))
        if (zz) {
          this.replaced.add(profileId); setTimeout(() => this.replaced.delete(profileId), 60_000).unref?.()
          console.log('[proxy] auto-replacing a dead proxy for profile', profileId, 'with entry', zz.id)
          return this.reapplyProxy(profileId)
        }
      }
      this.setProxyError(profileId, e instanceof ProxyError ? e.message : e instanceof Error && e.message === tr('m.bridge-pro.proFeature') ? tr('m.tabs.vpnNeedsPro') : tr('m.tabs.proxyDidNotStart'))
      return false
    }
  }
  /** The tunnel kept falling and did not come back (vpn.ts gave up): with rotation on, we move to the next saved config. */
  rotateVpnNow(profile: number): void {
    if (this.destroyed || !this.profiles.find(profile)?.proxyRotation || this.replaced.has(profile)) return
    const next = this.profiles.rotateVpn(profile, this.options.vpnNames?.() ?? [])
    if (!next) return
    this.replaced.add(profile); setTimeout(() => this.replaced.delete(profile), 60_000).unref?.()
    console.log('[vpn] the tunnel of profile', profile, 'did not come back: switching to config', next)
    void this.reapplyProxy(profile)
  }
  private replaced = new Set<number>() // profiles whose dead proxy was recently already replaced

  // A TAB WITHOUT INTERNET FOREVER (complaint 2026-12-04). While a proxy or VPN tunnel comes up, the session has the "closed door", and a tab
  // opened in those seconds does not load. Some sites (SoundCloud and others with a service worker) answer this with THEIR OWN page "Not available
  // while you're offline": for Chromium that is a successful load, did-fail-load does not come, the auto-retry on `waiting` does not fire, and the tab
  // stays dead although the others already work. So when the rule finally stands, we reload ALL the profile's live tabs, not only
  // those aware of their error. We do it once per waiting period (waitedForProxy), so that an ordinary profile save does not jerk the pages.
  private waitedForProxy = new Set<number>()
  private reloadAfterProxy(profileId: number): void {
    if (!this.waitedForProxy.delete(profileId)) return
    for (const z of this.list) {
      if (z.profileId !== profileId || !z.view || z.view.webContents.isDestroyed()) continue
      const address = this.tabErrors.get(z.id)?.url ?? z.waits ?? z.view.webContents.getURL()
      if (z.vpnPreparing || z.privacyWorkerBlocked || z.privacyWorkerPending) continue
      if (address && /^https?:/i.test(address)) z.view.webContents.loadURL(address).catch(() => {})
      else { const back = this.errorPageRecovery(z); if (back) z.view.webContents.loadURL(back).catch(() => {}) }
    }
  }

  // Shuts down the profile's relay: the last tab closed, the profile was deleted or the proxy was changed.
  // forced: a proxy or password change: then the old port must die even if the profile is open in another window,
  // otherwise that window would keep going through the proxy with the old credentials.
  private releaseProxy(profileId: number, forced = false): void {
    if (!forced && this.options.liveTabsOutside?.(profileId)) return // another window works through this same port
    const prom = this.relays2.get(profileId)
    this.relays2.delete(profileId)
    void prom?.then((rr) => rr.close()).catch(() => {})
    // The VPN tunnel is the same kind of profile resource as the relay: it lives while the profile has live tabs
    this.options.vpn?.halt(profileId)
  }
  private setProxyError(profileId: number, text: string): void { this.proxyErrors.set(profileId, text); this.notify(); this.scheduleRetry(profileId) }

  // AUTO-RETRY. The proxy or VPN did not come up (the network is not up yet after sleep, the provider blinked): we do NOT close the tabs and
  // do not wait for the user to press anything: we try ourselves, with a growing pause up to a minute, while the profile has tabs.
  // The pages in the meantime go nowhere except through the profile proxy (fail-closed): an empty tab is better than an IP.
  private retryTimers = new Map<number, NodeJS.Timeout>()
  private scheduleRetry(profile: number, attempt = 0): void {
    if (this.retryTimers.has(profile) || this.destroyed) return
    const tt = setTimeout(async () => {
      this.retryTimers.delete(profile)
      if (this.destroyed || !this.list.some((v) => v.profileId === profile && v.view)) return // the profile is gone: nobody to retry for
      if (!this.proxyErrors.has(profile)) return // it already recovered another way
      this.proxyErrors.delete(profile)
      await this.reapplyProxy(profile) // did not work: it will set the error itself and schedule the next attempt
      if (this.proxyErrors.has(profile)) { this.scheduleRetry(profile, attempt + 1); return }
      this.notify()
      // It came up: we load the tabs that never opened
      for (const z of this.list) {
        if (z.profileId === profile && z.view && !z.view.webContents.isDestroyed()) { const go = z.waits ?? this.errorPageRecovery(z); if (go) { if (z.vpnPreparing || z.privacyWorkerBlocked || z.privacyWorkerPending) this.replacePreparingView(z, go); else z.view.webContents.loadURL(go).catch(() => {}) } }
      }
    }, Math.min(60_000, 6_000 * (attempt + 1)))
    tt.unref?.()
    this.retryTimers.set(profile, tt)
  }
  /**
   * The user pressed "Check proxy" themselves and it answered: the profile tabs stuck on "Proxy not responding" no longer
   * wait for the next auto attempt (up to a minute): we reapply the rule and load them at once. Without this the error page hung
   * forever with a green check (complaint 2026-12-03).
   */
  async proxyChecked(profile: number): Promise<void> {
    if (this.destroyed) return
    const tt = this.retryTimers.get(profile); if (tt) { clearTimeout(tt); this.retryTimers.delete(profile) }
    this.proxyErrors.delete(profile)
    await this.reapplyProxy(profile)
    if (this.proxyErrors.has(profile)) return // the rule did not come up: the auto-retry is already scheduled
    this.notify()
    for (const z of this.list) {
      if (z.profileId !== profile || !z.view || z.view.webContents.isDestroyed()) continue
      const address = this.tabErrors.get(z.id)?.url ?? z.waits ?? this.errorPageRecovery(z)
      if (address) { if (z.vpnPreparing || z.privacyWorkerBlocked || z.privacyWorkerPending) this.replacePreparingView(z, address); else z.view.webContents.loadURL(address).catch(() => {}) }
    }
  }
  /** Apply a bulk-assigned route now, without leaving an open profile on its old connection. */
  async proxySettingsChanged(profileId: number, live = true): Promise<void> {
    if (this.destroyed) return
    const profile = this.profiles.find(profileId)
    if (!profile) return
    // A profile whose last tab slept can still have a live service worker.
    // Don't create partitions for profiles which have never been opened.
    if (!live && !OPENED_PROFILE_SESSIONS.has(profileId)) return
    const ses = session.fromPartition(partition(profileId))
    // Install the new gate before retiring a relay or allowing any new requests.
    const setup = prepareSessionProxy(ses, profile.proxy)
    rememberProfileRtc(ses, profile.hideWebrtc, profile.proxy)
    for (const wc of webContents.getAllWebContents()) {
      if (wc.isDestroyed() || wc.session !== ses) continue
      wc.stop()
      applyKnownProfileRtc(wc)
    }
    this.releaseProxy(profileId, true)
    try { await setup.ready } catch { /* reapplyProxy reports the failure and keeps the gate */ }
    if (!live) return
    await this.proxyChecked(profileId)
  }
  private clearProxyError(profileId: number): void { if (this.proxyErrors.delete(profileId)) this.notify() }

  // Overlays (settings-window.ts) hook themselves here. They no longer create settings tabs.
  showSettings: ((ss: SettingsState) => void) | null = null // app settings
  showProfilePanel: ((ss: SettingsState) => void) | null = null // profile panel
  overlays: { close(): void }[] = []
  toTop: (() => void)[] = [] // put overlays back on top of the tabs after a tab change
  // A layer did not draw and was removed by the watchdog (main/layer.ts): the window shows a message in the header. name is a dictionary key layer.<name>
  onLayerFailure: ((nameText: string) => void) | null = null
  // The AI panel of its window (ai-panel.ts): supplied by the window, called by a hotkey and the profile menu
  toggleAiPanel: (() => Promise<void>) | null = null
  // The side panel of its window (side-panel.ts): called by the profile menu and the button in the "Extensions" section
  toggleExtensionPanel: ((uid?: string) => Promise<void>) | null = null
  // The same panel but right on the "Chat" tab (Pro): a header button and a hotkey
  toggleChat: (() => Promise<void>) | null = null
  /** Chat for the header: undefined means no Pro, and no chat button in the header either. Supplied by the window (the license is one per app). */
  chatForHeader: (() => { unread: number } | undefined) | null = null
  /** Whether the wallet is on for the active profile: the wallet icon in the header depends on it. Supplied by the window. */
  record = false // action recording is running in this window's page (set by index.ts via Recorder); the header shows a red button
  /** Redraw the header: state that does not belong to the tabs (recording) changed from outside. */
  refreshHeader(): void { this.notify() }
  walletForHeader: (() => boolean) | null = null
  /** The AI panel right on the needed service (the AI service icon in the header). Supplied by the window. */
  openAiPanel: ((service: 'claude' | 'gpt' | 'agent') => Promise<void>) | null = null
  /** The active profile's extension list for the header (icons and pins). Supplied by the window: tabs do not know about profiles and partitions. */
  headerExtensions: ((profile: number) => HeaderExtension[]) | null = null
  // Bookmark the current page (Ctrl+D): the bookmark itself is put by the window, it has both history and the header to answer
  bookmarkOfCurrent: (() => void) | null = null

  showManager: ((ss: SettingsState) => void) | null = null // the "All profiles" manager
  openManager(): void { this.showManager?.({ profileNumber: null, section: '' }) }
  /** "What you give out": as a tab in the ACTIVE profile: the profile the user sits in is the one to check. */
  openCheck(): void { if (this.activeProfile > 0) this.create(CHECK) }
  // The page of the active tab, if it is our start page (for the block arrangement mode)
  startActive(): Electron.WebContents | null {
    const z = this.list.find((v) => v.id === this.active)
    return z?.view && !z.view.webContents.isDestroyed() && isStart(z.view.webContents.getURL()) ? z.view.webContents : null
  }
  openSettings(section = 'account', element?: string): void { this.showSettings?.({ profileNumber: null, section, ...(element ? { element } : {}) }) }
  // An explicit id is given as is: whether the profile was deleted is decided by the page ("Profile did not open" screen). Without an id we take the active one;
  // activeProfile is -1 during saving/deletion, so then the first existing one.
  openProfilePanel(id?: number, fresh = false, section = 'account'): void {
    const want = id ?? (this.profiles.find(this.activeProfile)?.id ?? this.profiles.all()[0].id)
    this.showProfilePanel?.({ profileNumber: want, section, fresh })
  }  // Saving the profile form. The fingerprint and proxy are baked into the tab at creation, so for an existing
  // profile after an edit we close its tabs and open a fresh one: otherwise the old ones would live with the old settings.
  // afterSave is the secrets write: it runs AFTER the form check but BEFORE the tabs restart (a new tab goes at once to the proxy
  // with the password from storage, which must already be fresh).
  // Close the profile's tabs and bring them up again: the fingerprint and proxy are baked into the tab at creation, so after a profile
  // edit the old tabs would live with the old settings. A separate method, because a profile can be open in two windows
  // (a moved-out tab), and an edit in the profile panel must reach both: otherwise one window would stay with the old proxy.
  quiesceProfile(id:number):void {
    if(!this.profiles.find(id))return
    this.profileEpochs.advance(id)
    this.onProfileBoundary?.(id)
    this.closeProfilePopups(id)
    // The start page is ALSO constructed with immutable profile bindings. Retire
    // every live view, including start, before any future external navigation.
    // Keep tab records/order/active identity instead of dropping background tabs.
    const affected=this.list.filter(z=>z.profileId===id)
    for(const z of affected) {
      const view=z.view
      if(!view)continue
      const wc=view.webContents
      const url=reloadAddress(this.tabAddress(z),z.waits,this.lastGoodAddress.get(z.id),this.tabErrors.get(z.id)?.url,isStart)
      const title=wc.isDestroyed()?'':wc.getTitle()
      z.asleep={url,title,x:0,y:0};z.view=null;z.waits=undefined;z.vpnPreparing=false;z.privacyWorkerBlocked=false;z.privacyWorkerPending=false;z.icon=undefined
      this.tabErrors.delete(z.id)
      try{this.win.contentView.removeChildView(view)}catch{}
      try{if(!wc.isDestroyed()){resetCount(wc.id);wc.close({waitForBeforeUnload:false})}}catch{}
    }
    for(const k of this.iconsCache.keys())if(k.startsWith(id+'\0'))this.iconsCache.delete(k)
    this.releaseProxy(id,true)
    if(this.activeProfile===id)this.active=null
    this.notify()
  }
  async gateProfileEdit(id:number):Promise<void>{
    if(!OPENED_PROFILE_SESSIONS.has(id))return
    const ses=session.fromPartition(partition(id))
    await configureProfileRoute(ses,BLOCKED_RULE,false,{},()=>this.profiles.editing(id))
  }
  restartProfile(id:number):void{
    if(!this.profiles.find(id)||this.profiles.editing(id))return
    const wasActive=this.active??this.activeInProfile.get(id)
    this.quiesceProfile(id)
    void this.reapplyProxy(id)
    const affected=this.list.filter(z=>z.profileId===id)
    if(this.activeProfile===id){
      this.active=null
      const selected=affected.find(z=>z.id===wasActive)??affected[0]
      if(selected)this.select(selected.id)
      else this.restoreProfile(id)
    }else this.notify()
  }

  /** For inspecting a "dead" window (windows.ts -> inspect): the active tab exists by record but is not among the window's views: we return it. true means we repaired. */
  reattachActive(): boolean {
    const z = this.active === null ? undefined : this.list.find((v) => v.id === this.active)
    if (!z?.view || z.view.webContents.isDestroyed()) return false
    if ((this.win.contentView.children as unknown[]).includes(z.view)) return false
    this.win.contentView.addChildView(z.view)
    this.layout()
    for (const nn of this.toTop) nn()
    return true
  }

  select(id: number): void {
    const z = this.list.find((v) => v.id === id)
    if (!z) return
    // A sleeping tab was chosen: it comes back. That is its "press to bring back": there is no separate button, because
    // the user must not think about whether a tab sleeps or not.
    if (z.asleep && !this.wakeTab(id)) return
    if (!z.view) return
    this.onSelect?.()
    if (this.active !== null) {
      const oldOne2 = this.list.find((v) => v.id === this.active)
      if (oldOne2?.view) this.win.contentView.removeChildView(oldOne2.view)
    }
    if (this.active !== id) this.externalSelectionEpoch++
    this.active = id
    this.usedIn.set(z.profileId, Date.now())
    this.usedAt.set(id, Date.now())
    this.activeInProfile.set(z.profileId, id)
    this.win.contentView.addChildView(z.view)
    // The start page draws the profile list once on load; without a reload on returning
    // to the tab it would show a stale list (a new profile "vanished").
    if (isStart(z.view.webContents.getURL())) void z.view.webContents.reload()
    this.layout()
    for (const nn of this.toTop) nn()
    this.notify()
    this.onTabChange?.()
  }

  // Tab drag in the header. The order in the strip is the order of THIS profile's records in the shared list: other profiles
  // stand in it interleaved, so we reorder only ours and put them back at the same places of the shared list.
  // The order is kept by main, not the header: Ctrl+1..9 depend on it, and what survives a restart (remember()).
  reorderTab(id: number, index: number): void {
    const z = this.list.find((v) => v.id === id)
    if (!z) return
    const own = this.list.filter((v) => v.profileId === z.profileId)
    if (own.length < 2) return
    const target = Math.max(0, Math.min(own.length - 1, Math.trunc(index)))
    const without = own.filter((v) => v !== z)
    without.splice(target, 0, z)
    let i = 0
    this.list = this.list.map((v) => (v.profileId === z.profileId ? without[i++] : v))
    this.notify() // right here remember(): the order goes into the session
  }

  private forgetTabState(id: number): void {
    this.usedAt.delete(id); this.tabErrors.delete(id); this.lastGoodAddress.delete(id); this.externalApps.forget(id)
    this.tabParents.delete(id)
    for (const [child, parent] of this.tabParents) if (parent === id) this.tabParents.delete(child)
    for (const [profile, tab] of this.activeInProfile) if (tab === id) this.activeInProfile.delete(profile)
  }

  close(id: number): void {
    const i = this.list.findIndex((v) => v.id === id)
    if (i < 0) return
    // Ctrl+W on the profile's LAST tab: an empty start page remains (the window and app do not close). If this tab already is
    // the start page, we do nothing, so as not to flicker closing and opening an identical one.
    const lastOne = this.list.filter((v) => v.profileId === this.list[i].profileId).length === 1
    const closingAddress = this.list[i].asleep?.url ?? this.tabAddress(this.list[i])
    if (lastOne && (closingAddress === 'start' || isStart(closingAddress))) return
    const [z] = this.list.splice(i, 1)
    this.rememberClosed(z)
    this.onTabClose?.(id)
    this.forgetTabState(id)
    if (z.view) {
      try { this.win.contentView.removeChildView(z.view) } catch { /* was not in the window */ }
      z.view.webContents.close()
    }
    if (this.active === id) {
      this.active = null
      // The neighbor only from the same profile, otherwise closing a tab would throw into another profile.
      const own = this.list.filter((v) => v.profileId === this.activeProfile)
      const neighbor = own[own.length - 1]
      if (neighbor) this.select(neighbor.id)
    }
    if (!this.list.some((v) => v.profileId === z.profileId)) this.releaseProxy(z.profileId) // the profile's last tab: we free the port
    if (!this.list.some((v) => v.profileId === this.activeProfile)) this.create()
    else this.notify()
  }

  /** A tab's address by its id: for the tab menu and "open in profile". For a sleeping one we take the remembered one. */
  addressById(id: number): string {
    const z = this.list.find((v) => v.id === id)
    if (!z) return ''
    return z.asleep?.url ?? this.tabAddress(z)
  }

  /** Duplicate a tab: the same address, the same profile. Scroll and history are not repeated: it is a new tab at the same address. */
  duplicate(id: number): void {
    const z = this.list.find((v) => v.id === id)
    const url = this.addressById(id)
    if (!z || !url) return
    this.create(url, z.profileId)
  }

  /**
   * Close others / close to the right. The boundaries are PER PROFILE: the strip shows the active profile's tabs, and "others"
   * for the user means what they see, not another profile's tabs in another window.
   * We go over a copy of the list: close() changes this.list at every step.
   */
  closeOthers(id: number): void {
    const z = this.list.find((v) => v.id === id)
    if (!z) return
    for (const dd of [...this.list]) if (dd.profileId === z.profileId && dd.id !== id) this.close(dd.id)
  }
  closeToRight(id: number): void {
    const own = this.list.filter((v) => v.profileId === this.list.find((x) => x.id === id)?.profileId)
    const i = own.findIndex((v) => v.id === id)
    if (i < 0) return
    for (const dd of own.slice(i + 1)) this.close(dd.id)
  }
  /** How many tabs are to the right of this one in its profile: the menu shows the item only if there is something to close. */
  rightOf(id: number): number {
    const z = this.list.find((v) => v.id === id)
    if (!z) return 0
    const own = this.list.filter((v) => v.profileId === z.profileId)
    return Math.max(0, own.length - 1 - own.findIndex((v) => v.id === id))
  }
  /** How many tabs in total are in this tab's profile (for the "close others" item). */
  inProfileOfTabs(id: number): number {
    const z = this.list.find((v) => v.id === id)
    return z ? this.list.filter((v) => v.profileId === z.profileId).length : 0
  }
  isAsleep(id: number): boolean { return !!this.list.find((v) => v.id === id)?.asleep }

  // --- hotkeys (hotkeys.ts) ---
  private rememberClosed(z: Entry): void {
    // A sleeping tab is brought back by Ctrl+Shift+T too: we have the address and title, no view: that is the whole difference
    const u = z.asleep ? (z.asleep.url === 'start' ? START : z.asleep.url) : z.view?.webContents.getURL() ?? ''
    if (!u || u === 'about:blank' || z.profileId === NO_PROFILE) return
    const stack = this.closedOnes.get(z.profileId) ?? []
    stack.push({ url: u, title: z.asleep?.title ?? z.view?.webContents.getTitle() ?? '' })
    if (stack.length > 10) stack.shift()
    this.closedOnes.set(z.profileId, stack)
  }
  private actions: KeyActions = {
    newOne: () => { this.create(); this.actions.focusAddress() }, // in the profile that is active now: create() takes this.activeProfile
    closeCurrent: () => { if (this.active !== null) this.close(this.active) },
    reopenClosed: () => {
      const zz = this.closedOnes.get(this.activeProfile)?.pop()
      if (zz) this.create(zz.url)
    },
    shift: (on) => {
      const own = this.list.filter((v) => v.profileId === this.activeProfile)
      const i = own.findIndex((v) => v.id === this.active)
      if (own.length > 1 && i >= 0) this.select(own[(i + on + own.length) % own.length].id)
    },
    byNumber: (n) => {
      const own = this.list.filter((v) => v.profileId === this.activeProfile)
      const z = n === 'last' ? own[own.length - 1] : own[n - 1]
      if (z) this.select(z.id)
    },
    focusAddress: () => { this.header?.focus(); this.header?.send(CH.focusAddress) },
    refresh: (bypassCache) => { const wc = this.current(); if (wc) { if (this.active !== null && this.tabErrors.has(this.active)) { this.refreshAfterError(wc); return } if (bypassCache) wc.reloadIgnoringCache(); else wc.reload() } },
    stopIfLoading: () => { const wc = this.current(); if (wc?.isLoading()) { wc.stop(); return true } return false },
    zoom: (dir) => this.activeZoom(dir),
    downloads: () => this.toggleDownloads?.(),
    find: () => this.findOpen?.(),
    closeSearch: () => this.findClose?.() ?? false,
    aiPanel: () => { void this.toggleAiPanel?.() },
    extensionsPanel: () => { void this.toggleExtensionPanel?.() },
    // Panic: first we forget the tabs on disk (otherwise they return at the next launch), then we exit WITHOUT
    // the usual closing: app.exit asks no windows and lets them write nothing more, and that is the point: instantly.
    panic: () => {
      try { this.sess.forgetAllTabs() } catch { /* it was not written: we exit anyway: delay is worse */ }
      try { this.options.beforePanic?.() } catch { /* the one-time profiles were not removed: we exit anyway */ }
      app.exit(0)
    },
    // Print: the Chromium system print dialog. We make no dialog of our own: it knows about printers, paper and the PDF printer
    print: () => { const wc = this.current(); if (!wc || wc.isDestroyed()) return false; wc.print({}, () => {}); return true },
    bookmark: () => this.bookmarkOfCurrent?.(),
    // History and bookmarks live in the PROFILE panel (the block "History and bookmarks" of its first page), not in the app settings: there is no 'history' section there (the Mac tester saw "Account" open)
    history: () => this.openProfilePanel(undefined, false, 'account'),
    back: () => { const h = this.current()?.navigationHistory; if (h?.canGoBack()) { h.goBack(); return true } return false },
    forward: () => { const h = this.current()?.navigationHistory; if (h?.canGoForward()) { h.goForward(); return true } return false },
  }
  private listenKeys(wc: Electron.WebContents): void {
    wc.on('before-input-event', (e, i) => { if (handleKey(i, this.actions)) e.preventDefault() })
  }
  // The header catches keys too: focus may be in the address bar, and Ctrl+T/W/Tab must work from there as well
  attachHeader(wc: Electron.WebContents): void { this.header = wc; this.listenKeys(wc) }

  activeProfileId(): number { return this.activeProfile }
  workerPrivacyForProfile(profileId:number): Pick<Electron.WebPreferences,'disableBlinkFeatures'> { return workerPrivacyPreferences(this.profiles.find(profileId)) }

  /** Suggestions may use only the selected live tab's already applied route, not a newly created partition. */
  searchSession(sender?: WebContents): Session | undefined {
    const z=this.list.find(v=>v.id===this.active)
    const wc=z?.view?.webContents
    if(!z || !wc || wc.isDestroyed() || (sender && wc!==sender) || z.profileId<=0 || z.profileId!==this.activeProfile ||
       z.vpnPreparing || z.privacyWorkerPending || z.privacyWorkerBlocked || this.profiles.editing(z.profileId)) return
    const profile=this.profiles.find(z.profileId)
    const setup=SESSION_PROXY.get(wc.session)
    if(!profile || (profile.mode==='privacy'&&profile.strictIsolation===true) || !setup || setup.failed || setup.key!==JSON.stringify(profile.proxy??null) || !profileTrafficReady(wc.session,setup)) return
    return wc.session
  }

  /** Live pages of the profile: the wallet sends them provider events (account or network changed), as Chrome does. */
  profilePages(profile: number): Electron.WebContents[] {
    return this.list
      .filter((v) => v.profileId === profile && v.view && !v.view.webContents.isDestroyed())
      .map((v) => v.view!.webContents)
  }

  /** Side panel on the "Wallet" tab. Supplied by the window (side-panel.ts). */
  toggleWallet: ((open?: boolean) => Promise<void>) | null = null
  /**
   * A tab moved with the mouse FROM ANOTHER WINDOW (windows.ts -> moveToWindow, when it was released over this window).
   * A separate entry, because the address arrives in the same form as in the session memory: 'start' means our start page,
   * not a site with that name.
   */
  createFromTransfer(url: string, profileNumber: number, scroll: { x: number; y: number }): number {
    return this.create(url === 'start' ? START : url, profileNumber, profileNumber === this.activeProfile, scroll)
  }

  /** The active page of THE SAME window: for the AI panel: it needs to hand the chat the address and selection of what the user is reading. */
  currentForPanel(): Electron.WebContents | null {
    const wc = this.current()
    return wc && !wc.isDestroyed() ? wc : null
  }
  /** A tab's address and title: for bookmarks (for a sleeping one we take the remembered ones: it has no live WebContents). */
  activeAddress(): string { return this.active === null ? '' : this.addressById(this.active) }
  activeId(): number | null { return this.active }
  activeTitle(): string { return this.active === null ? '' : this.tabTitle(this.active) }
  tabTitle(id: number): string {
    const z = this.list.find((v) => v.id === id)
    return z?.asleep?.title ?? (z?.view && !z.view.webContents.isDestroyed() ? z.view.webContents.getTitle() : '')
  }
  profileById(id: number): number { return this.list.find((v) => v.id === id)?.profileId ?? 0 }
  // Profiles whose tabs live in this window (active and background); when the window closes we free everything at once
  windowProfiles(): number[] { return [...new Set(this.list.map((v) => v.profileId))].filter((id) => id !== NO_PROFILE) }
  owns(wc: Electron.WebContents): boolean { return this.list.some((v) => v.view?.webContents === wc) }
  // The window is closing: close all WebContents and proxy relays (BaseWindow does not destroy views itself, tabs would stay alive without a window)
  destroy(): void {
    // First we go silent, then we shut down: otherwise events of closing views would reach notify() and a header that does not exist.
    this.destroyed = true
    if (this.countTimer) { clearTimeout(this.countTimer); this.countTimer = undefined }
    this.unsubscribeFromBlocks?.(); this.unsubscribeFromBlocks = null
    for(const id of this.profilePopups.keys())this.closeProfilePopups(id)
    for (const z of this.list) { try { z.view?.webContents.close() } catch { /* already closed */ } }
    for (const id of this.windowProfiles()) this.releaseProxy(id)
    this.list = []; this.active = null
  }
  tabCount(profileId: number): number { return this.list.filter((v) => v.profileId === profileId).length }
  focus(): void { this.current()?.focus() }
  // The start page in a new tab of the active profile; the hash tells it what to open (profile editor, Silas settings).
  openStart(hash2: string): void { this.create(START + hash2) }

  selectProfile(id: number, forced = false): void {
    if (!this.profiles.find(id) || id === this.activeProfile) return
    if (this.options.access && !this.options.access()) return // the Silas number is not entered: no profile (and with it partition and proxy) comes up
    if (!forced && this.options.busyInOther?.(id)) return // the profile is open in another window: we go there instead of making a second instance
    if (this.active !== null) {
      const oldOne2 = this.list.find((v) => v.id === this.active)
      if (oldOne2?.view) this.win.contentView.removeChildView(oldOne2.view)
      this.active = null
    }
    // Entered a profile from the "no profile" state: the neutral start page is no longer needed, we close it (otherwise a WebContents leak)
    for (const z of this.list.filter((v) => v.profileId === NO_PROFILE)) { if (!z.view) continue; try { this.win.contentView.removeChildView(z.view) } catch { /* was not in the window */ } z.view.webContents.close() }
    this.list = this.list.filter((v) => v.profileId !== NO_PROFILE)
    this.activeProfile = id
    this.usedIn.set(id, Date.now())
    this.profiles.markEntry(id)
    // Proxy rotation: we switch to the next one from the library ONLY when the profile really starts: it has no live tabs.
    // Otherwise already open tabs would stay on the previous address, and new ones would go from the new one: that very
    // "one person from two addresses" that rotation protects against.
    // Sleeping tabs do not hinder rotation: they will come up already on the new address, while live ones would stay on the old.
    if (this.profiles.find(id)?.proxyRotation && !this.list.some((v) => v.profileId === id && v.view)) {
      const zz = this.profiles.nextProxy(id, this.library.all(() => 0))
      if (zz) console.log('[proxy] profile rotation', id, tr('m.tabs.entry'), zz.id)
    }
    const remembered = this.activeInProfile.get(id)
    const ownOne = this.list.find((v) => v.profileId === id && v.id === remembered) ?? this.list.find((v) => v.profileId === id)
    if (ownOne) this.select(ownOne.id)
    else this.restoreProfile(id)
    this.onProfileChange?.() // ceiling of live ones: the surplus, the oldest, will fall asleep
  }

  // The profile's tabs from the last launch. Profiles that were not opened are not brought up in advance (RAM: a live tab is expensive):
  // their tabs return when the profile is entered. If nothing is saved, one start page.
  private restoring = false
  private activeInProfile = new Map<number, number>() // which tab was active in each profile (for inactive ones the "active" field is someone else's)
  private usedIn = new Map<number, number>() // when the profile was last used (for idle sleep and the ceiling)
  sleep: Sleep | null = null
  onProfileChange: (() => void) | null = null
  restoreProfile(id: number, showing = true): void {
    if (this.list.some((entry) => entry.profileId === id)) return
    // The profile slept in this run: return the tabs by address with scroll position; otherwise from the previous launch's memory
    const sleep = this.sleep?.collect(id)
    if (sleep && sleep.tabList.length) {
      this.restoring = true
      try {
        // We pass scroll straight into create(): bringUp() restores it: the same code as when a single tab returns from sleep
        const ids = sleep.tabList.map((vv) => this.create(vv.url === 'start' ? START : vv.url, id, false, { x: vv.x, y: vv.y }))
        if (showing) this.select(ids[Math.min(Math.max(sleep.active, 0), ids.length - 1)])
      } finally { this.restoring = false }
      this.notify()
      return
    }
    const ss = this.sess.profileTabsList(id)
    if (!ss || !ss.urls.length) { if (showing) this.create(START, id); return } // nothing to return: we do not spawn an empty start page in the background
    this.restoring = true
    try {
      // Tabs saved on window close/exit carry scroll too: we return them the same way as from sleep
      const ids = ss.urls.map((u, i) => {
        const pp = ss.sleep?.[i]
        return this.create(u === 'start' ? START : u, id, false, pp ? { x: pp.x, y: pp.y } : undefined)
      })
      if (showing) this.select(ids[Math.min(Math.max(ss.active, 0), ids.length - 1)])
    } finally { this.restoring = false }
    this.notify()
  }

  // What to remember: the tabs of each profile that has them live now (the others' saved ones are left alone).
  // Writing to disk from here is NOT allowed: session memory is keyed by profile, and a profile can be open in two windows (a moved-out
  // tab), and a window that wrote only its own tabs would overwrite the other window's tabs. So the window gives a snapshot, and
  // Windows (windows.ts) assembles them and writes once.
  tabsSnapshot(): Record<number, { urls: string[]; active: number; sleep?: { title: string; x: number; y: number }[] }> {
    if (this.restoring || this.activeProfile <= 0) return {}
    const profiles: Record<number, { urls: string[]; active: number; sleep?: { title: string; x: number; y: number }[] }> = {}
    for (const p of this.profiles.all()) {
      const own = this.list.filter((v) => v.profileId === p.id)
      if (!own.length) continue
      // The start page as a marker, the rest only http(s): service and error pages are not taken into memory.
      // For a sleeping tab we take the address from the sleep record: it is already checked and brought to the same form.
      const urls2 = own.map((v) => {
        if (v.asleep) return v.asleep.url
        let u = this.tabAddress(v) // safe: the view may have closed between the event and the snapshot
        // An error page is on the tab (the proxy had not come up at launch): we remember the address the user opened, not
        // file://...error.html, otherwise exactly this tab (always one, the one they sat on) vanished after a restart
        const crashed = this.tabErrors.get(v.id)?.url
        if (crashed) u = crashed
        // The page has not loaded yet (the proxy is down): we take the address the tab SHOULD open, not an empty one
        else if ((!u || u === 'about:blank' || !/^(https?:|file:)/.test(u)) && v.waits) u = v.waits
        // A tab that LOADED fine and later got an error page (the VPN or proxy fell): its address is not http any more and `waits` is already cleared, so such a tab
        // used to vanish from the saved session (found by the owner: "the VPN dropped, I restarted, the tab was gone"). We keep the last good address.
        if (isStart(u) || /^https?:\/\//.test(u)) this.lastGoodAddress.set(v.id, u)
        else { const prev = this.lastGoodAddress.get(v.id); if (prev) u = prev }
        return isStart(u) ? 'start' : /^https?:\/\//.test(u) ? u : null
      })
      const suitable = own.map((v, i) => ({ v, u: urls2[i] })).filter((x) => x.u !== null)
      if (!suitable.length) continue
      const act = Math.max(0, suitable.findIndex((x) => x.v.id === this.activeInProfile.get(p.id)))
      profiles[p.id] = { urls: suitable.map((x) => x.u as string), active: act }
    }
    // We no longer write the active profile to session.json: the browser always starts without a profile, tabs return when the user signs in themselves
    return profiles
  }

  // --- for sleep (sleep.ts) ---
  live(): number[] { return [...new Set(this.list.map((v) => v.profileId))].filter((id) => id !== NO_PROFILE) }
  used(id: number): number { return this.usedIn.get(id) ?? 0 }
  tabCount2(id: number): number { return this.list.filter((v) => v.profileId === id).length }

  // Closes ALL the profile's tabs, remembering the address, title and scroll of each. The active profile is never touched.
  // forced: closing the window: then we also take the active profile (for idle sleep it is still untouchable)
  async detachTabs(id: number, forced = false): Promise<SleepingTabs | null> {
    if (id === this.activeProfile && !forced) return null
    const own = this.list.filter(v => v.profileId === id)
    if (!own.length) return null
    const lastUsed = this.usedIn.get(id)
    const stillProfile = () => !this.destroyed && this.activeProfile !== id && this.usedIn.get(id) === lastUsed
    const valid: Array<() => boolean> = []
    const tabList: SleepingTab[] = []
    let active = 0
    for (const z of own) {
      if (z.asleep || !z.view) {
        const ss = z.asleep
        if (ss) {
          if (z.id === this.activeInProfile.get(id)) active = tabList.length
          tabList.push({ ...ss }); valid.push(() => this.list.includes(z) && z.asleep === ss && !z.view)
        } else if (!forced) return null
        continue
      }
      const view = z.view, wc = view.webContents
      const owned = () => stillProfile() && this.list.includes(z) && z.view === view && !z.asleep
      const normalise = (u: string) => isStart(u) ? 'start' : /^https?:\/\//.test(u) ? u : null
      if (!forced) {
        const ss = await stableSleepSnapshot(wc, owned, normalise)
        if (!ss) return null
        valid.push(() => snapshotStillCurrent(wc, owned, ss.rawUrl))
        if (z.id === this.activeInProfile.get(id)) active = tabList.length
        tabList.push({ url: ss.url, title: ss.title, x: ss.x, y: ss.y })
      } else {
        // Window exit is best-effort; do not throw on a renderer already closed.
        try {
          if (wc.isDestroyed()) continue
          const url = normalise(wc.getURL()); if (!url) continue
          const scroll = await readScroll(wc)
          if (wc.isDestroyed()) continue
          if (z.id === this.activeInProfile.get(id)) active = tabList.length
          tabList.push({ url, title: wc.getTitle(), ...scroll })
        } catch { /* closed while snapshotting */ }
      }
    }
    if (!forced) {
      const current = this.list.filter(v => v.profileId === id)
      if (!stillProfile() || current.length !== own.length || current.some((z,i) => z !== own[i]) || valid.some(test => !test())) return null
    }
    for (const z of own) {
      this.forgetTabState(z.id); this.onTabClose?.(z.id)
      if (!z.view) continue
      try { this.win.contentView.removeChildView(z.view) } catch { /* was not in the window */ }
      const wc=z.view.webContents;z.view=null
      try{if(!wc.isDestroyed())wc.close({waitForBeforeUnload:false})}catch{}
    }
    this.list = this.list.filter(v => v.profileId !== id)
    this.releaseProxy(id); this.proxyErrors.delete(id); this.activeInProfile.delete(id)
    this.notify()
    return { tabList, active, sleptAt: Date.now() }
  }

  // The "which site in which profile" rule (site-rules.ts): a pinned domain is not silently opened in another profile and the profile is not switched for the user:
  // a plate asks. Session restore is not interrupted by the rule: it is not a user action.
  private once2 = new Set<string>() // "open here anyway": profile|host, until the window closes
  private violates(profileId: number, url: string): boolean {
    const pp = this.options.rules; if (!pp || this.restoring || profileId === NO_PROFILE) return false
    const hh = hostFrom(url); if (!hh) return false
    const rr = pp.profileFor(hh)
    if (!rr || rr.profileNumber === profileId || !this.profiles.find(rr.profileNumber) || this.once2.has(`${profileId}|${hh}`)) return false
    this.options.askRule?.(url, rr.profileNumber, rr.domainName)
    return true
  }
  allowHere(url: string): void { const hh = hostFrom(url); if (!hh || this.activeProfile === NO_PROFILE) return; this.once2.add(`${this.activeProfile}|${hh}`); this.create(url) }

  // "Sign out": the window returns to the "no profile" state (one neutral start page without network): after the profiles are taken down
  toNeutral(): void {
    this.active = null; this.activeProfile = NO_PROFILE
    if (!this.list.some((v) => v.profileId === NO_PROFILE)) this.createNeutral()
    this.notify()
  }

  // Values are taken from the shared Silas settings at creation time; the default proxy (if set and still in the library) is copied
  createProfile(name: string, mode?: FingerprintMode, oneTime = false): number {
    const dd = { ...this.settings.get().newProfile }
    if (mode) dd.mode = mode
    const zz = dd.proxyLibraryId !== undefined ? this.library.find(dd.proxyLibraryId) : undefined
    const proxyCfg = zz ? { proxy: { type: zz.type, host: zz.host, port: zz.port, ...(zz.login ? { login: zz.login } : {}), libraryId: zz.id }, proxyGeo: zz.geo } : undefined
    const p = this.profiles.create(name, dd, proxyCfg, oneTime)
    this.selectProfile(p.id)
    return p.id
  }

  /**
   * One-time profile: one visit, after which nothing remains. We create an ordinary profile with the one-time mark:
   * on app exit it is deleted entirely (profile, partition, secrets, history), as if it never existed.
   * We give the name with the time: in the manager among forty profiles a "One-time" without time cannot be told from the previous one-time one.
   */
  createOneTime(): number {
    const nameText = tr('m.tabs.temporary', { time: new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) })
    try {
      const id = this.createProfile(nameText, undefined, true)
      if (id) this.sess.forgetProfile(id)
      return id
    } catch { dialog.showErrorBox('Silas', tr('m.one-time.cleanupNotReserved')); return 0 }
  }

  // Deletion also erases the partition data, otherwise the "deleted" account's cookies would stay on disk.
  async deleteProfile(id: number, closeOtherWindows: () => void = () => {}): Promise<boolean> {
    try { if(!this.profiles.deleteIt(id))return false }
    catch { dialog.showErrorBox('Silas',tr('m.profiles.deleteCleanupPending'));return false }
    // Close all live tabs before clearing the partition, so they cannot recreate its data.
    this.removeProfileTabs(id)
    closeOtherWindows()
    try { this.secrets.removeAll(id) } catch { console.error('[secrets] failed to erase the secrets of the deleted profile') }
    // The deleted profile's site passwords go there too: leaving them would mean keeping other people's passwords for accounts we no longer have
    try { this.options.passwords?.removeProfile(id) } catch { console.error('[passwords] failed to erase the passwords of the deleted profile') }
    // History and bookmarks are also a profile property: they have no right to remain after its deletion
    try { this.options.history?.removeProfile(id) } catch { console.error('[history] failed to erase the history of the deleted profile') }
    this.options.exceptions?.forgetProfile(id); this.options.permissions?.forgetProfile(id); this.options.rules?.removeProfile(id)
    this.sess.forgetProfile(id)
    this.sess.writeNow()
    await this.options.downloads?.forgetProfile(id)
    const removed = session.fromPartition(partition(id))
    try { await removed.closeAllConnections(); await removed.clearStorageData(); await removed.clearCache(); await removed.clearAuthCache() }
    catch { console.error('[profiles] deleted partition cleanup will retry at startup') }
    // Chromium can hold partition files until exit. The durable deletion ticket
    // is retired only after the next startup verifies disk and vault cleanup.
    return true
  }

  // Remove the deleted profile's tabs from THIS window. Separate from deletion because the profile may have been open in two windows
  // (a moved-out tab): the profile itself is deleted once, while the tabs must be closed in each window, otherwise the second would keep
  // live tabs of a profile that no longer exists (and its already erased partition would start filling again).
  removeProfileTabs(id: number): void {
    this.profileEpochs.advance(id);this.onProfileBoundary?.(id);this.closeProfilePopups(id)
    this.activeInProfile.delete(id);this.usedIn.delete(id)
    for(const k of this.iconsCache.keys())if(k.startsWith(id+'\0'))this.iconsCache.delete(k)
    for (const z of this.list.filter((v) => v.profileId === id)) {
      this.forgetTabState(z.id); this.onTabClose?.(z.id)
      if (!z.view) continue
      try { this.win.contentView.removeChildView(z.view) } catch { /* was not in the window */ }
      const wc=z.view.webContents;z.view=null
      try{if(!wc.isDestroyed())wc.close({waitForBeforeUnload:false})}catch{}
    }
    this.list = this.list.filter((v) => v.profileId !== id)
    this.releaseProxy(id, true); this.proxyErrors.delete(id)
    if (this.activeProfile === id) {
      this.active = null
      // a free profile: not open in another window (otherwise it would end up open in two windows at once)
      const all = this.profiles.all()
      const next = (all.find((p) => !this.options.busy2?.(p.id)) ?? all[0]).id
      this.activeProfile = -1
      this.selectProfile(next)
    } else this.notify()
  }

  navigate(url: string): void {
    const wc = this.current()
    if (!wc) return
    if (this.activeProfile === NO_PROFILE) return // without a profile there is nowhere to go: no page opens until the user has entered a profile themselves
    // Without a scheme: we treat it as an address if it looks like a domain, otherwise a search.
    const looksLikeDomain = /^[^\s]+\.[^\s]{2,}$/.test(url)
    const complete = /^[a-z]+:\/\//i.test(url) ? url : looksLikeDomain ? `https://${url}` : `${SEARCH_ENGINES[this.settings.get().searchEngine].url}${encodeURIComponent(url)}`
    if (this.violates(this.activeProfile, complete)) return // pinned to another profile: a plate instead of navigating
    const entry = this.list.find(tab => tab.id === this.active)
    if(entry?.privacyWorkerBlocked){this.replacePreparingView(entry,complete);return}
    if (entry?.vpnPreparing||entry?.privacyWorkerPending) { entry.waits = complete; return }
    void wc.loadURL(complete).catch(() => {})
  }

  back(): void { this.current()?.navigationHistory.goBack() }
  forward(): void { this.current()?.navigationHistory.goForward() }
  refresh(): void { const wc = this.current(); if (wc && this.active !== null && this.tabErrors.has(this.active)) this.refreshAfterError(wc); else wc?.reload() }

  // The header height changes (the expanded profile strip), so it comes as a parameter; we remember the last one,
  // so that new tabs and switches are laid out for the current header, not the base one.
  // The AI panel occupies the strip on the right: tabs must narrow rather than go under it. This is not cosmetics: otherwise the right edge
  // of a page (where "send" buttons, carts and sites' side menus live) is covered by the panel.
  private rightInset = 0
  setRightInset(px: number): void { this.rightInset = Math.max(0, Math.round(px)); this.layout() }

  /** The page went fullscreen (a player): there is no header or panel, the view takes the whole window. */
  fullscreen = false
  onFullscreen: ((turnOn: boolean) => void) | null = null

  layout(headerHeight = this.headerHeight): void {
    this.headerHeight = headerHeight
    this.onLayout?.()
    const { width, height } = this.win.getContentBounds()
    // In fullscreen neither the header nor the side panel takes space: otherwise a player's "fullscreen" would mean
    // "the whole rectangle under the header", which is not fullscreen but a mockery.
    const top = this.fullscreen ? 0 : headerHeight
    const w = this.fullscreen ? width : Math.max(200, width - this.rightInset) // the panel has no right to eat the page entirely
    for (const z of this.list) {
      // Phone profile: the page is shown as a phone-screen-wide column in the center, otherwise innerWidth would be wider than screen.width, which on a real
      // phone never happens, and the site sees the mismatch at once
      const pp = this.profiles.find(z.profileId)
      const os = pp?.fp?.device === 'ios' ? 'ios' : 'android'
      const phone = pp && pp.mode === 'profiles' && (pp.fp?.device === 'android' || pp.fp?.device === 'ios') ? profilePhone(pp.seed, os) : null
      const pw = phone ? Math.min(w, phone.w) : w
      z.view?.setBounds({ x: Math.round((w - pw) / 2), y: top, width: pw, height: Math.max(0, height - top) })
    }
  }

  /**
   * The view for the AI panel: the same profile partition (so the same cookies and the same sign-in on the site), the same fingerprint and the same
   * proxy as the tabs. Otherwise the AI site would see another browser and another IP than the profile's other pages,
   * and that is at best an extra reason to check the sign-in, at worst an exposed home address.
   */
  async viewForPanel(url: string): Promise<WebContentsView | null> {
    const profileId = this.activeProfile
    const epoch=this.profileEpochs.current(profileId)
    if (profileId === NO_PROFILE || !this.profiles.find(profileId) || this.profiles.editing(profileId)) return null
    if (this.options.access && !this.options.access()) return null
    const ses = session.fromPartition(partition(profileId))
    // Panels may open before the first normal tab; never rely on a tab's permission hook.
    this.options.permissions?.connect(ses, profileId)
    const initialProxy = this.profiles.find(profileId)?.proxy
    const proxySnapshot = JSON.stringify(initialProxy)
    if (initialProxy && initialProxy.type !== 'net' && !await this.reapplyProxy(profileId)) return null
    if (initialProxy?.type === 'vpn') await this.options.vpnExitWait?.(profileId)
    setPrivacyResponsePolicy(ses, this.profiles.find(profileId)?.mode === 'privacy',this.profiles.find(profileId)?.strictIsolation===true)
    await enableBlocking(ses)
    const profile = this.profiles.find(profileId)
    const stillCurrent = () => !this.destroyed && !this.profiles.editing(profileId) && this.activeProfile === profileId && this.profileEpochs.matches(profileId,epoch) &&
      this.options.access?.() !== false && JSON.stringify(this.profiles.find(profileId)?.proxy) === proxySnapshot
    if (!profile || !stillCurrent()) return null
    rememberProfileRtc(ses, profile.hideWebrtc, profile.proxy)
    const timezone = effectiveTimezone(profile)
    const point = profile.geoByCountry === false ? undefined : geoPoint(profile)
    if (profile.proxy?.type === 'vpn' && ((profile.syncZone && !timezone) || (profile.geoByCountry !== false && !point))) {
      this.setProxyError(profileId, tr('m.tabs.vpnExitUnavailable'))
      return null
    }
    this.options.extensions?.connect(ses, profileId)
    const fingerprint = fingerprintForProfile(profile, process.versions.chrome)
    const workerProfileReady=updateServiceWorkerProfile(ses, fingerprint)
    if(fingerprint.nativePlatform&&!workerProfileReady){this.proxyErrors.set(profileId,tr('m.tabs.workerPrivacyUnavailable'));this.notify();return null}
    applySessionFingerprint(ses, fingerprint, app.getLocale(), app.getPreferredSystemLanguages())
    const view = new WebContentsView({
      webPreferences: {
        session: ses,
        preload: join(__dirname, '../preload/page.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegrationInSubFrames: true,
        ...workerPrivacyPreferences(profile),
        additionalArguments: [INTERNAL_PAGE_ARG, `--silas-fp=${encodeURIComponent(JSON.stringify(fingerprint))}`],
      },
    })
    const wc = view.webContents
    guardAuxiliaryExternalNavigation(wc)
    wc.setMaxListeners(40)
    if (profile.hideWebrtc || (profile.proxy && profile.proxy.type !== 'net')) wc.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    // The panel has a separate renderer, so apply the profile's location and screen before its first request.
    if (timezone || point || !fingerprint.nativeRendering || !fingerprint.nativeLanguage || needsServiceWorkerRefresh(ses)) {
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await Promise.race([
          (async () => {
            await wc.loadURL('about:blank')
            wc.debugger.attach('1.3')
            if (timezone) await wc.debugger.sendCommand('Emulation.setTimezoneOverride', { timezoneId: timezone.tz })
            if (point) await wc.debugger.sendCommand('Emulation.setGeolocationOverride', point)
            if (!fingerprint.nativeRendering) await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', screenMetrics(fingerprint))
            if (fingerprint.touch) await wc.debugger.sendCommand('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: fingerprint.touch })
          })(),
          new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('Profile settings timed out')), 3000) }),
        ])
      } catch {
        if (!wc.isDestroyed()) wc.close()
        return null
      } finally { clearTimeout(timer) }
      if (!wc.isDestroyed() && stillCurrent()) {
        if (point) this.options.permissions?.markGeoVerified(wc, profileId, point)
        if (!fingerprint.nativeWorkerValues || !fingerprint.nativeLanguage) await applyProfileNavigator(wc, fingerprint).catch(() => {})
        if(needsServiceWorkerRefresh(ses)){
          try {await refreshServiceWorkerProfile(wc)}
          catch {if(fingerprint.nativePlatform){this.proxyErrors.set(profileId,tr('m.tabs.workerPrivacyUnavailable'));this.notify();if(!wc.isDestroyed())wc.close();return null}}
        }
      }
    }
    if (!stillCurrent()) { wc.close(); return null }
    if(fingerprint.nativePlatform&&needsServiceWorkerRefresh(ses)){this.proxyErrors.set(profileId,tr('m.tabs.workerPrivacyUnavailable'));this.notify();wc.close();return null}
    this.listenKeys(wc)
    wc.on('context-menu', (_e, p) => this.onContext?.(wc, p))
    // Links from the panel ("open in a new tab" in the AI panel) go out as a TAB of this same profile, not as a second panel window
    wc.setWindowOpenHandler(({ url: u }) => handleAuxiliaryWindowOpen(u, target => { if(stillCurrent())this.create(target, profileId, true) }))
    await wc.loadURL(url).catch(() => {}) // a network error is the panel's concern, not a reason to crash
    if (!stillCurrent() || wc.isDestroyed()) { if (!wc.isDestroyed()) wc.close(); return null }
    return view
  }
  /** The profile the panel brought its view up for: if it changed, the panel recreates it (a view's partition cannot be changed). */
  profileForPanel(): number { return this.activeProfile }
  /** A tab's page by id (profile warm-up flips through background tabs). */
  pageById(id: number): Electron.WebContents | undefined { const wc = this.list.find((v) => v.id === id)?.view?.webContents; return wc && !wc.isDestroyed() ? wc : undefined }
  /** The active tab's page for the AI agent (main/agent.ts): it reads and clicks it, so we give only a live one. */
  agentPage(): Electron.WebContents | undefined { return this.current() }
  private current() {
    const wc = this.list.find((v) => v.id === this.active)?.view?.webContents
    return wc && !wc.isDestroyed() ? wc : undefined
  }

  private activeSite() {
    const wc = this.current()
    const dd = wc && domainName(wc.getURL())
    return wc && dd ? { host: dd, blocked: blocksCount(wc.id), exempt: siteDisabled(dd) } : null
  }

  /** A tab's address, safely: for a closed or crashed WebContents calling getURL() throws. */
  private lastGoodAddress = new Map<number, string>()
  /** A tab that was fine and then showed an error page (the VPN fell) has no `waits` and no http address of its own: we reload it at the last good address. Only tabs that really are on a broken page. */
  private errorPageRecovery(z: Entry): string | undefined {
    try {
      const now = z.view && !z.view.webContents.isDestroyed() ? z.view.webContents.getURL() : ''
      const broken = now.startsWith(ERROR_PAGE) || now.startsWith('chrome-error:')
      const back = this.lastGoodAddress.get(z.id)
      return broken && back && /^https?:/i.test(back) ? back : undefined
    } catch { return undefined }
  }
  private tabAddress(z: Entry): string {
    if (z.asleep) return z.asleep.url
    try { return z.view && !z.view.webContents.isDestroyed() ? z.view.webContents.getURL() : '' } catch { return '' }
  }

  private notify(): void {
    if (this.destroyed) return // the window is closed: nowhere to send, and an attempt crashes the process
    // SESSION MEMORY HAS NO RIGHT TO BREAK THE INTERFACE. It used to be: the tab snapshot was computed BEFORE sending the state to the header,
    // and any slip in it (it reads view addresses that may have already closed) cut notify() off before sending.
    // From outside it looked wild: the tab is closed in main, but hangs in the strip, and the strip was not updated afterwards at all.
    // Caught by the tab-sleep test bench on 2026-11-20: closing a sleeping tab worked "every other time".
    // All windows remember at once (windows.ts): otherwise a window with a moved-out tab would overwrite the tabs of the profile's owner window.
    try {
      if (this.options.rememberAll) this.options.rememberAll()
      else this.sess.rememberTabs(this.tabsSnapshot())
    } catch (e) {
      console.error('[tabs] the session snapshot was not assembled:', e instanceof Error ? e.message : e)
    }
    this.onChanged({
      features: this.settings.get().features,
      activeId: this.active,
      profiles: this.profiles.all(),
      activeProfileId: this.activeProfile,
      site: this.activeSite(),
      proxyError: this.proxyErrors.get(this.activeProfile) ?? null,
      // The list is light: extension names and icons are cached in extensions.ts, the file is read from disk once per extension
      extensions: this.activeProfile > 0 ? (this.headerExtensions?.(this.activeProfile) ?? []) : [],
      chat: this.chatForHeader?.() ?? undefined,
      record: this.record,
      wallet: this.walletForHeader?.() ?? false,
      live: this.live().length,
      pageTheme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
      workerRestartRequired: workerPrivacyRestartRequired(this.profiles.find(this.activeProfile)),
      downloads: this.options.downloads ? { ...this.options.downloads.digest(this.activeProfile), newOnes: this.downloadsNew?.(this.activeProfile) ?? false } : undefined,
      zoom: (() => { const wc = this.current(); return wc && !wc.isDestroyed() && this.hostFor(wc.getURL()) ? Math.round(wc.getZoomFactor() * 100) : 100 })(),
      ceiling: this.settings.get().sleep.ceiling,
      avatarsUrl: this.profiles.avatarsUrl(),
      // A sleeping tab stays in the strip at its place: the address and title come from the sleep record, and the header draws it dim.
      // It must not be hidden: the user must see the tab did not go anywhere, and not look for it among closed ones.
      tabs: this.list.filter((z) => z.profileId === this.activeProfile).map((z) => ({
        id: z.id,
        url: z.asleep ? forAddress(z.asleep.url === 'start' ? START : z.asleep.url) : this.tabErrors.get(z.id)?.url ?? forAddress(((u) => ((!u || u === 'about:blank') && z.waits ? z.waits : u))(z.view?.webContents.getURL() ?? '')), // on the error page: the original address, not the path to our file
        ...(z.icon ? { icon: z.icon } : {}),
        title: (z.asleep ? z.asleep.title : z.view?.webContents.getTitle()) || tr('tab.new'),
        loading: !z.asleep && !!z.view?.webContents.isLoading(),
        ...(z.asleep ? { sleeping: true as const } : {}),
      })),
    })
  }
}
