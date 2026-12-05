// Chrome extensions in profiles. Needed for wallets: MetaMask, Phantom and others are extensions, and we do not write a wallet of our own
// (keeping other people's seeds is a different level of responsibility than hiding a fingerprint).
//
// WHAT WAS CHECKED BY EXPERIMENT (Electron 45.3.2, our own probe on a manifest v3, 2026-11-20), not from the docs:
//   works: service worker as background, chrome.runtime (sendMessage, LONG-lived ports connect/onConnect), chrome.storage.local
//   and .session, chrome.tabs.query/sendMessage, chrome.action.setBadgeText, injection into the page's MAIN world (world: MAIN),
//   the extension's own pages (chrome-extension://.../popup.html) with their own chrome.* and a port to the worker;
//   does NOT work: chrome.windows.create, chrome.alarms, chrome.notifications, chrome.idle, chrome.scripting,
//   chrome.webRequest, chrome.offscreen.
// Hence the honest limit for wallets: they can embed into the page and keep the vault, but cannot open THEIR OWN confirmation window,
// because chrome.windows.create opens it. So the confirmation window must be opened by us (with a panel), otherwise the transaction
// signature would hang. While there is no panel, the settings screen says so directly.
//
// Two Electron gotchas, both checked: it takes unpacked folders, not .crx; it must be loaded on EVERY start (extensions are not
// remembered) and only into a persistent partition (in memory it is an error). Our profiles are persistent.
import { app, dialog, session, type BaseWindow, type Session } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Settings } from './settings'
import { tr } from '../shared/i18n'

/** An extension loaded into a partition, and the address of its own page (empty means it has no page of its own). */
export interface ExtensionPage { uid: string; nameText: string; address: string; icon: string; barrier: string }

/**
 * WHAT AN EXTENSION CANNOT DO IN THIS ENGINE: checked live on Phantom 26.42 (2026-11-27), and first on BARE
 * Electron, without a single line of Silas, so as not to fix someone else's problem in our code.
 *
 *  1. A service worker as an ES MODULE ("background": { "type": "module" }) does not register at all:
 *     "Service worker registration failed. Status code: 15". The same manifest with an ORDINARY worker comes up and
 *     answers messages, so the problem is exactly the module. Phantom's worker is a module, 57 static imports in
 *     chunks; we cannot and will not rewrite it for them: it is a wallet, not our toy.
 *  2. Permissions Electron does not know, it does not grant: on load it honestly says "Permission 'identity' is unknown".
 *     Phantom calls chrome.identity.getRedirectURL() on startup: the exception kills the UI build, and the popup
 *     stays an empty rectangle. We add the simplest part of identity ourselves (preload/page.ts), but all of the
 *     wallet's brains still live in the worker from item 1.
 *
 * So: we do not pretend to open such extensions. The browser says exactly what is missing: this is
 * the project rule ("it doesn't work: say so directly"), and the user at once understands there is nothing to fix.
 */
const ELECTRON_RIGHTS = new Set([
  'activeTab', 'alarms', 'clipboardRead', 'clipboardWrite', 'contextMenus', 'cookies', 'declarativeNetRequest',
  'declarativeNetRequestFeedback', 'declarativeNetRequestWithHostAccess', 'management', 'scripting', 'storage',
  'tabs', 'unlimitedStorage', 'webNavigation', 'webRequest', 'webRequestBlocking',
])

export interface ExtensionRecord {
  pathName: string
  nameText: string
  version: string
  /** An empty string means it loaded; otherwise the text of why not (no folder, broken manifest, Electron refused). */
  trouble: string
  /** Chrome no longer accepts manifest v2, and with us it is more junk than an extension too. */
  manifest: number
  /** What this extension will lack in this engine (a dictionary key, after `|` the details). Empty means it has everything. */
  barrier: string
}

export class Extensions {
  private loaded = new WeakSet<Session>()
  private state = new Map<string, ExtensionRecord>() // path -> what about it
  onChange: (() => void) | null = null

  constructor(private settings: Settings) {}

  /** Paths the user added. Stored in the shared settings, not next to a profile: an extension is installed on the browser. */
  paths(): string[] { return this.settings.get().extensions ?? [] }

  /**
   * What is ACTUALLY loaded into this partition and which page to open for it in the panel (main/ext-panel.ts).
   * The page search order is as in Chrome: the button's popup, then the options page. If neither exists,
   * there is nothing to open, and we say it directly instead of showing emptiness.
   */
  pages(ses: Session): ExtensionPage[] {
    let list: Electron.Extension[] = []
    try { list = ses.extensions.getAllExtensions() } catch { return [] }
    return list.map((rr) => {
      const mm = (rr.manifest ?? {}) as { action?: { default_popup?: string }; browser_action?: { default_popup?: string }; options_ui?: { page?: string }; options_page?: string }
      const str = mm.action?.default_popup ?? mm.browser_action?.default_popup ?? mm.options_ui?.page ?? mm.options_page ?? ''
      return {
        uid: rr.id, nameText: rr.name || rr.id.slice(0, 8),
        address: str ? `chrome-extension://${rr.id}/${str.replace(/^\//, '')}` : '',
        icon: this.icon(rr), barrier: barrierByManifest(rr.manifest as Record<string, unknown>),
      }
    })
  }

  // --- Extension icon for the header ---
  // We take the REAL icon from the manifest, as in Chrome: one placeholder for all extensions would turn the row of buttons into a row of
  // identical squares in which nothing can be found. We read the file once per extension and hold it as a data URL:
  // the header is a separate process, we cannot give it a disk path, and it cannot go to chrome-extension://.
  private icons = new Map<string, string>()
  private icon(rr: Electron.Extension): string {
    const ready = this.icons.get(rr.id)
    if (ready !== undefined) return ready
    let result = ''
    try {
      const mm = (rr.manifest ?? {}) as { icons?: Record<string, string>; action?: { default_icon?: string | Record<string, string> }; browser_action?: { default_icon?: string | Record<string, string> } }
      const di = mm.action?.default_icon ?? mm.browser_action?.default_icon
      const set2: Record<string, string> = { ...(mm.icons ?? {}), ...(typeof di === 'object' ? di : {}), ...(typeof di === 'string' ? { 32: di } : {}) }
      // Closest to 32: smaller gets blurry on a scaled screen, bigger is pointless to drag into a data URL
      const sizes = Object.keys(set2).map(Number).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => Math.abs(a - 32) - Math.abs(b - 32))
      const file = sizes.length ? set2[String(sizes[0])] : ''
      if (file) {
        const pathName = join(rr.path, file.replace(/^\//, ''))
        if (existsSync(pathName)) {
          const type = pathName.endsWith('.svg') ? 'image/svg+xml' : pathName.endsWith('.webp') ? 'image/webp' : pathName.endsWith('.jpg') || pathName.endsWith('.jpeg') ? 'image/jpeg' : 'image/png'
          result = `data:${type};base64,${readFileSync(pathName).toString('base64')}`
        }
      }
    } catch { /* no icon: the header will draw the first letter of the name */ }
    this.icons.set(rr.id, result)
    return result
  }

  /** Read name and version from the manifest without loading the extension (for the settings screen, when loading is not needed yet). */
  private fromManifest(pathName: string): ExtensionRecord {
    const mm = join(pathName, 'manifest.json')
    if (!existsSync(mm)) return { pathName, nameText: pathName.split(/[\\/]/).pop() ?? pathName, version: '', trouble: tr('m.extensions.noManifestJson'), manifest: 0, barrier: '' }
    try {
      const j = JSON.parse(readFileSync(mm, 'utf8')) as { name?: string; version?: string; manifest_version?: number }
      return {
        pathName, nameText: String(j.name ?? '').slice(0, 60) || (pathName.split(/[\\/]/).pop() ?? pathName),
        version: String(j.version ?? '').slice(0, 20), trouble: '', manifest: Number(j.manifest_version) || 0,
        barrier: barrierByManifest(j as Record<string, unknown>),
      }
    } catch {
      return { pathName, nameText: pathName.split(/[\\/]/).pop() ?? pathName, version: '', trouble: tr('m.extensions.manifestTRead'), manifest: 0, barrier: '' }
    }
  }

  list(): ExtensionRecord[] {
    return this.paths().map((pp) => this.state.get(pp) ?? this.fromManifest(pp))
  }

  /**
   * Load all extensions into the profile session. Called when the profile's first tab comes up, like the blocker.
   * One extension's error does not hinder the others and does not hinder the tab from opening: a browser without an extension works, and
   * without a tab it does not.
   */
  connect(ses: Session, profile = 0): void {
    if (this.loaded.has(ses)) return
    const off = profile ? this.disabledInProfile(profile) : []
    const paths = this.paths().filter((pp) => !off.some((vv) => normPath(vv) === normPath(pp)))
    if (!paths.length) return
    this.loaded.add(ses)
    void (async () => {
      for (const pathName of paths) {
        const req = this.fromManifest(pathName)
        if (req.trouble) { this.state.set(pathName, req); continue }
        try {
          this.unloadByPath(ses, pathName)
          const rr = await ses.extensions.loadExtension(pathName)
          this.state.set(pathName, { ...req, nameText: rr.name || req.nameText, version: rr.version || req.version, manifest: Number((rr.manifest as { manifest_version?: number })?.manifest_version) || req.manifest, trouble: '' })
        } catch (e) {
          const text = e instanceof Error ? e.message : tr('m.extensions.failedLoad')
          console.error('[extensions] failed to load:', pathName, text)
          this.state.set(pathName, { ...req, trouble: text.slice(0, 160) })
        }
      }
      this.onChange?.()
    })()
  }

  /** Add an unpacked folder. A window is needed for the dialog: without it the dialog opens not over the browser. */
  async add(win?: BaseWindow): Promise<ExtensionRecord | { error: string }> {
    const rr = await (win ? dialog.showOpenDialog(win, { properties: ['openDirectory'], title: tr('m.extensions.unpackedExtensionFolder') }) : dialog.showOpenDialog({ properties: ['openDirectory'] }))
    if (rr.canceled || !rr.filePaths[0]) return { error: 'cancel' }
    const pathName = rr.filePaths[0]
    const req = this.fromManifest(pathName)
    if (req.trouble) return { error: req.trouble }
    // Chrome no longer accepts manifest v2, and Electron supports it just as badly: better to say so at once
    // than to leave the user with "installed, but does not work".
    if (req.manifest !== 3) return { error: tr('m.extensions.manifestVV3Required', { v: String(req.manifest || '?') }) }
    const was = this.paths()
    if (was.includes(pathName)) return { error: tr('m.extensions.alreadyAdded') }
    if (was.length >= 20) return { error: tr('m.extensions.noMoreThanTwenty') }
    this.settings.set({ extensions: [...was, pathName] })
    this.state.set(pathName, req)
    this.onChange?.()
    return req
  }

  /**
   * Remove an extension. From ALREADY running sessions we remove it at once, so as not to wait for a restart: an extension sees everything that
   * happens in the profile, and "I'll remove it when it restarts" is a bad answer for it.
   */
  remove(pathName: string): void {
    this.settings.set({ extensions: this.paths().filter((pp) => pp !== pathName) })
    this.state.delete(pathName)
    for (const p of this.profilesWithPartitions()) {
      const ses = session.fromPartition(`persist:profile-${p}`)
      for (const rr of ses.extensions.getAllExtensions()) {
        // We match by install path: the name and id may coincide in two copies of one folder
        if ((rr as { path?: string }).path && normPath((rr as { path?: string }).path as string) === normPath(pathName)) {
          try { ses.extensions.removeExtension(rr.id) } catch { /* the session is already closed */ }
        }
      }
    }
    this.onChange?.()
  }

  /**
   * Enable or disable an extension IN ONE profile. No profile restart required: it is verified in Electron that
   * removeExtension and loadExtension work on a live session, we use them to remove an extension on deletion too.
   * Otherwise all the profile's tabs would have to reload because of one checkbox.
   */
  // loadExtension for an already loaded extension throws (re-enabling, reload after a code edit),
  // so we unload the old copy with the same path beforehand
  private unloadByPath(ses: Electron.Session, pathName: string): void {
    for (const rr of ses.extensions.getAllExtensions()) {
      const pp = (rr as { path?: string }).path
      if (pp && normPath(pp) === normPath(pathName)) { try { ses.extensions.removeExtension(rr.id) } catch { /* already unloaded */ } }
    }
  }
  async inProfile(profile: number, pathName: string, enable: boolean): Promise<void> {
    if (!profile || !this.paths().some((pp) => normPath(pp) === normPath(pathName))) return
    const was = this.disabledInProfile(profile).filter((pp) => normPath(pp) !== normPath(pathName))
    this.setDisabled(profile, enable ? was : [...was, pathName])
    const ses = session.fromPartition(`persist:profile-${profile}`)
    if (enable) {
      // It is too early to load into a session that has not brought extensions up yet: attach() will do it on the first tab
      if (!this.loaded.has(ses)) return
      try { this.unloadByPath(ses, pathName); await ses.extensions.loadExtension(pathName) } catch (e) { console.error('[extensions] failed to enable in the profile:', pathName, e instanceof Error ? e.message : e) }
    } else {
      for (const rr of ses.extensions.getAllExtensions()) {
        const pp = (rr as { path?: string }).path
        if (pp && normPath(pp) === normPath(pathName)) { try { ses.extensions.removeExtension(rr.id) } catch { /* the session is already closed */ } }
      }
    }
    this.onChange?.()
  }

  // Which partitions may already have brought up extensions. We do not take them from profile settings, the one who created us does, so
  // the profile list comes from outside: supplied in index.ts.
  profilesWithPartitions: () => number[] = () => []
  // Paths disabled in a profile live in the profile itself (profiles.json), not in the shared settings: it is a property of the profile.
  // Access to the profile list is also supplied from outside: here we do not want to know about their storage.
  disabledInProfile: (profile: number) => string[] = () => []
  setDisabled: (profile: number, paths: string[]) => void = () => {}
}

const normPath = (pp: string) => pp.replace(/[\\/]+$/, '').toLowerCase()

/**
 * What this extension will lack here. Empty means no obstacles. A string is a dictionary key and, after `|`, details.
 * We compute from the manifest, not from "broke or not": saying it in advance is more honest than showing an empty window.
 */
export function barrierByManifest(mm: Record<string, unknown> | undefined): string {
  if (!mm) return ''
  const background = mm.background as { service_worker?: string; type?: string } | undefined
  if (background?.service_worker && background.type === 'module') return 'ext.trouble.swModule'
  const rights = Array.isArray(mm.permissions) ? (mm.permissions as unknown[]).map(String) : []
  const foreigners = rights.filter((pp) => !ELECTRON_RIGHTS.has(pp))
  // A missing permission does not break every extension: many check for the API and cope. So this is
  // a warning with a list, not a verdict, and the user decides whether to use it.
  return foreigners.length ? 'ext.trouble.prava|' + foreigners.slice(0, 6).join(', ') : ''
}
export const extensionsFolder = (): string => join(app.getPath('userData'), 'extensions')
