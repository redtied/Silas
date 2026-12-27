// Ad blocker: the ready-made @ghostery/adblocker, we don't write our own engine. Blocking is FULL (network + cosmetic) in both
// fingerprint modes: "load scripts but hide ads" was rejected, trackers keep working that way.
// One engine for the whole app, enabled per session (profile) separately: building filters from the lists
// is heavy on RAM/CPU, repeating it for every profile on an 8 GB machine is silly.
// Limitation: since there is one engine, a site exception applies to all profiles at once.
import { app, ipcMain, type Session } from 'electron'
import { ElectronBlocker } from '@ghostery/adblocker-electron'
import { fullLists } from '@ghostery/adblocker'
import { parse } from 'tldts-experimental'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { Exceptions, normDomain, domainRules } from './exceptions'
import { fetchFilters, UPSTREAM_FILTERS, RUSSIAN_FILTERS } from './filter-lists'
import { attachGuardedFilter } from '../main/proxy-routing'
import { attachPrivacyResponseFilter } from '../main/privacy-policy'
import { readBounded } from '../main/read-bounded'

let engine: Promise<ElectronBlocker> | null = null
const enabledOnes = new WeakSet<Session>()
const pendingSessions = new WeakMap<Session, Promise<void>>()
let activeEngine: ElectronBlocker | null = null
let documentStartRegistered = false
const bill = new Map<number, number>() // webContents.id -> how many requests were blocked on the current page
const subscribers = new Set<() => void>()
// One window failed in its handler, the others must still get theirs: the shield counter is no reason to lose the header.
const notifySubscribers = (): void => { for (const cb of [...subscribers]) { try { cb() } catch { /* the window is already gone */ } } }
let exceptions: Exceptions | null = null
const exceptionsList = () => (exceptions ??= new Exceptions())

function buildEngine(): Promise<ElectronBlocker> {
  // Engine cache on disk: without it every start downloads and parses the lists again (seconds and traffic).
  // Full lists: EasyList + EasyPrivacy + uBlock Origin (filters 2020-2024, quick-fixes, badware, resource-abuse, privacy) + unbreak + annoyances
  // (cookie banners and other junk) + uBO resources.json, the scriptlets that YouTube rules depend on. It used to be "ads and tracking":
  // without quick-fixes and scriptlets YouTube ads were not blocked. A cache of another engine must not be fed to this one, hence a different file name;
  // the old cache is deleted. Lists are live, not eternal: a cache older than a day is not read, we rebuild from fresh lists.
  // RUSSIAN LISTS. The library's ready-made set is EasyList and uBO, i.e. western networks. On Russian sites
  // (exactly what the owner uses) ads come from local networks, and a casino was playing in a movie player with
  // blocking "on" (2026-11-28). RU AdList covers exactly those; cntblock covers Russian counters.

  // The cache name changes together with the list set: the old cache was built without the Russian lists and the engine would come up the old way
  const cache = join(app.getPath('userData'), 'adblock-engine-v3.bin')
  for (const old of ['adblock-engine.bin', 'adblock-engine-full.bin']) void fs.rm(join(app.getPath('userData'), old), { force: true })
  const DAY = 24 * 3600_000
  const read = (pathName: string) => readBounded(pathName, 128 * 1024 * 1024, { noLinks: true, maxAgeMs: DAY })
  let fromCache = false
  const readWithMark = async (pathName: string) => { const bb = await read(pathName); fromCache = true; return bb }
  // fromLists instead of fromPrebuiltFull: the same full set plus Russian lists. Engine settings are the same as in
  // the "full" one (cosmetics and scriptlets must stay, otherwise YouTube ads are not blocked).
  const lists = fullLists.map((url) => url.replace(
    'https://raw.githubusercontent.com/ghostery/adblocker/master/packages/adblocker/assets/ublock-origin/',
    UPSTREAM_FILTERS,
  ))
  return ElectronBlocker.fromLists(fetchFilters, [...lists, ...RUSSIAN_FILTERS], {
    enableCompression: true,
    loadCosmeticFilters: true,
    loadGenericCosmeticsFilters: true,
    loadNetworkFilters: true,
    loadPreprocessors: true,
  }, { path: cache, read: readWithMark, write: fs.writeFile }).then((bb) => {
    bb.updateEnv(new Map([
      ['env_chromium', true], ['env_firefox', false], ['env_mv3', false],
      ['cap_html_filtering', false], ['cap_user_stylesheet', true],
    ]))
    // One line at startup: without it "ads aren't blocked" is indistinguishable from "lists failed to build". Cosmetic (hiding
    // rules) and network blocking are enabled separately in the engine, and their state must be visible right away.
    console.log(`[blocker] engine ${fromCache ? 'from cache' : 'downloaded'}: cosmetics ${bb.config.loadCosmeticFilters ? 'present' : 'MISSING'}, generic ${bb.config.loadGenericCosmeticsFilters ? 'present' : 'MISSING'}`)
    bb.on('request-blocked', (r) => { bill.set(r.tabId, (bill.get(r.tabId) ?? 0) + 1); notifySubscribers() })
    // Exceptions are applied after EVERY engine load: it comes up from the cache without them.
    try {
      // GOOGLE SIGN-IN. On the "Couldn't sign you in / This browser or app may not be secure" page the header showed a block counter ("5"):
      // the blocker was cutting the sign-in page's requests. Some of them are Google's check script (BotGuard, www.google.com/js/bg, frame
      // accounts.google.com/_/bscframe): without it Google considers the browser unsafe. The fingerprint itself is clean (sannysoft, JA3/HTTP2 like
      // Chrome, 2026-12-04), so this is the most likely cause. Google sign-in domains are always allowed, no user action needed.
      const input = ['accounts.google.com', 'accounts.youtube.com', 'myaccount.google.com'].flatMap(domainRules)
        .concat(['@@||accounts.google.com^', '@@||accounts.youtube.com^', '@@||google.com/js/bg/', '@@||apis.google.com/js/', '@@||ssl.gstatic.com/accounts/'])
      // PLAYERS THAT WAIT FOR THE AD SDK. Kick (and others) start the stream only after Google's ad SDK answers; with the script simply cut, the player spins forever
      // (reported 2026-12-06). uBlock answers with a stand-in script instead of a cut: the same here, from the engine's own resources.
      const stands = ['||imasdk.googleapis.com/js/sdkloader/ima3.js$script,redirect=google-ima.js', '||imasdk.googleapis.com/pal/sdkloader/pal.js$script,redirect=noop.js']
      const added = [...input, ...stands, ...exceptionsList().all().flatMap(domainRules)]
      if (added.length) bb.updateFromDiff({ added })
    } catch (e) {
      console.error('[blocker] exceptions were not applied:', e)
    }
    return bb
  })
}

// Session enabling goes strictly one by one. The library keeps a context per session, but registers the cosmetic IPC handlers
// GLOBALLY, so a second registration (second profile) throws an Error. Before every enabling
// we remove the handlers, and the queue keeps two enablings from interleaving between removal and registration.
let queue: Promise<void> = Promise.resolve()

// Chromium rejects data: redirects from webRequest. Block those requests without
// exposing a browser-specific protocol to web pages.
const patched = new WeakSet<ElectronBlocker>()
function patchRedirects(blocker: ElectronBlocker): void {
  if (patched.has(blocker)) return
  patched.add(blocker)
  const original = blocker.onBeforeRequest.bind(blocker)
  blocker.onBeforeRequest = (details, callback) => original(details, response => {
    callback(response.redirectURL?.startsWith('data:') ? { cancel: true } : response)
  })
}

export function enableBlocking(ses: Session): Promise<void> {
  registerDocumentStart()
  if (process.env.SILAS_NO_BLOCKER === '1') return Promise.resolve()
  const pending = pendingSessions.get(ses)
  if (pending) return pending
  if (enabledOnes.has(ses)) return Promise.resolve()
  enabledOnes.add(ses)
  // Tabs await this promise so that the first document receives both network and document-start filtering.
  engine ??= buildEngine()
  const ready = engine
  const enabling = queue.then(async () => {
    let bb: ElectronBlocker
    try {
      bb = await ready
    } catch (e) {
      // Filter BUILD failed: reset the engine, the next profile will try again.
      enabledOnes.delete(ses)
      if (engine === ready) engine = null
      console.error('[blocker] filters failed to build:', e)
      return
    }
    try {
      ipcMain.removeHandler('@ghostery/adblocker/inject-cosmetic-filters')
      ipcMain.removeHandler('@ghostery/adblocker/is-mutation-observer-enabled')
      patchRedirects(bb)
      bb.enableBlockingInSession(ses)
      attachGuardedFilter(ses, bb.onBeforeRequest.bind(bb))
      attachPrivacyResponseFilter(ses, bb.onHeadersReceived.bind(bb))
      activeEngine = bb
      takeCosmeticInjection(bb)
    } catch (e) {
      // ENABLING in a session failed: the engine is intact, leave it alone, otherwise every profile would rebuild the lists.
      enabledOnes.delete(ses)
      console.error('[blocker] failed to enable in the session:', e)
    }
  })
  pendingSessions.set(ses, enabling)
  queue = enabling
  void enabling.finally(() => pendingSessions.delete(ses))
  return enabling
}

function registerDocumentStart(): void {
  if (documentStartRegistered) return
  documentStartRegistered = true
  ipcMain.on('silas:blocker-document-start', (event) => {
    let scripts: string[] = []
    try {
      if (!activeEngine || !enabledOnes.has(event.sender.session)) return
      const url = event.senderFrame?.url ?? ''
      if (!/^https?:\/\//.test(url)) return
      if (siteDisabled(domainName(url) ?? '')) return
      const rr = parse(url)
      const result = activeEngine.getCosmeticsFilters({
        domain: rr.domain || '', hostname: rr.hostname || '', url,
        getBaseRules: false, getInjectionRules: true, getExtendedRules: false,
        getRulesFromHostname: true, getRulesFromDOM: false,
        callerContext: { frameId: event.frameId, processId: event.processId },
      })
      if (result.active !== false) scripts = result.scripts
      stats.scriptlets += scripts.length
    } catch (error) {
      console.error('[blocker] document-start failed:', error instanceof Error ? error.message : error)
    } finally {
      event.returnValue = scripts
    }
  })
}

// Scriptlets arrive synchronously through the page preload. The library's async handler still supplies CSS and DOM updates.
let stats = { pagesCount: 0, withStyles: 0, scriptlets: 0 }
let report = 0
function takeCosmeticInjection(bb: ElectronBlocker): void {
  ipcMain.removeHandler('@ghostery/adblocker/inject-cosmetic-filters')
  ipcMain.handle('@ghostery/adblocker/inject-cosmetic-filters', async (event, url: string, message?: { classes?: string[]; hrefs?: string[]; ids?: string[]; lifecycle?: string }) => {
    try {
      if (siteDisabled(domainName(url) ?? '')) return
      const rr = parse(url)
      const first2 = message === undefined // first call from the page; later updates arrive with DOM data
      const { active, styles } = bb.getCosmeticsFilters({
        domain: rr.domain || '',
        hostname: rr.hostname || '',
        url,
        classes: message?.classes,
        hrefs: message?.hrefs,
        ids: message?.ids,
        getBaseRules: first2,
        getInjectionRules: false,
        getExtendedRules: false,
        getRulesFromHostname: first2,
        getRulesFromDOM: !first2,
        callerContext: { frameId: event.frameId, processId: event.processId, lifecycle: message?.lifecycle },
      })
      if (active === false) return
      stats.pagesCount++
      if (styles.length > 0) {
        stats.withStyles++
        // cssOrigin: 'user' - user styles beat site styles, otherwise a rule with its own !important would win over ours
        void event.sender.insertCSS(styles, { cssOrigin: 'user' }).catch(() => {})
      }
    } catch (e) {
      console.error('[blocker] cosmetics failed to build:', e instanceof Error ? e.message : e)
    }
    const now = Date.now()
    if (now - report > 60_000) {
      report = now
      const ss = stats
      console.log(`[blocker] cosmetics: pages ${ss.pagesCount}, with styles ${ss.withStyles}, document-start scriptlets ${ss.scriptlets}`)
      stats = { pagesCount: 0, withStyles: 0, scriptlets: 0 }
    }
  })
}

// --- Blocked counter (for the shield in the header) ---
// A SINGLE subscriber for the whole app was a mistake, and an expensive one. Every window subscribes, and the assignment overwrote
// the previous one: in the first window the shield stopped counting once the second opened. Worse, the subscription
// of a CLOSED window stayed alive, and the first blocked request fired into destroyed views:
// "Cannot read properties of undefined (reading 'isDestroyed')" and the whole app crashed with all tabs.
// The owner hit it constantly after session restore (two windows). Hence a set of subscribers and unsubscribe on close.
export const subscribeToBlocks = (cb: () => void): (() => void) => { subscribers.add(cb); return () => { subscribers.delete(cb) } }
export const blocksCount = (wcId: number): number => bill.get(wcId) ?? 0
export const resetCount = (wcId: number): void => { bill.delete(wcId) }

// --- Per-domain exceptions ---
export const domainName = (url: string): string | null => {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:' ? normDomain(u.hostname) : null
  } catch { return null }
}
export const siteDisabled = (dd: string): boolean => exceptionsList().has(dd)

export async function toggleForSite(dd: string, turnOff: boolean): Promise<void> {
  const sp = exceptionsList()
  if (turnOff) sp.add(dd); else sp.remove(dd)
  // On a running engine the rule is applied at once; if it isn't ready or failed, it is picked up at build time.
  try {
    const bb = engine ? await engine : null
    const rules = domainRules(dd)
    if (bb) bb.updateFromDiff(turnOff ? { added: rules } : { removed: rules })
  } catch (e) {
    console.error('[blocker] the rule was not applied:', e)
  }
}
export const exceptionsListing = (): string[] => exceptionsList().all()
export const removeException = (dd: string): Promise<void> => toggleForSite(dd, false)

// Document-start hooks survive SPA navigation. Reinstalling them would stack wrappers around fetch and JSON.parse.
export async function reinjectForSpa(wc: import('electron').WebContents): Promise<void> {
  try {
    if (wc.isDestroyed() || !engine) return
    const url = wc.getURL(), rr = parse(url)
    if (!/(^|\.)youtube\.com$/.test(rr.hostname || '') || siteDisabled(domainName(url) ?? '')) return
    const bb = await engine
    const { active, styles } = bb.getCosmeticsFilters({ domain: rr.domain || '', hostname: rr.hostname || '', url, getBaseRules: false, getInjectionRules: false, getExtendedRules: false, getRulesFromHostname: true, getRulesFromDOM: false })
    if (active === false) return
    if (styles.length > 0) void wc.insertCSS(styles, { cssOrigin: 'user' }).catch(() => {})
  } catch { /* an ad-blocker helper must never break navigation */ }
}
