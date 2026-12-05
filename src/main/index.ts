import { app, BaseWindow, ipcMain, Menu, dialog, session, webContents, type IpcMainEvent, type IpcMainInvokeEvent, nativeTheme, protocol, net } from 'electron'
import { enablePortable, portableEnabled, markPath } from './portable'
import { markForDeletion, eraseOneTime } from './one-time'
import { Pin } from './pin'
import { Vpn } from './vpn'
import { Update } from './updater'
import { Scripts, executeScript } from './scripts'
import { Recorder } from './recorder'
import { LocalApi } from './api'
import { Chat } from './chat'
import { Translation } from './translation'
import { Devices } from './devices'
import { Wallet } from './wallet'
import { setLanguage, UI_LANGUAGE, isLanguage } from '../shared/i18n'
import { tr } from '../shared/i18n'
import { SessionObj } from './session-store'
import { readFile, stat } from 'node:fs/promises'
import { totalmem } from 'node:os'
import { appendFileSync } from 'node:fs'
import { CH, type FingerprintMode } from '../shared/ipc'
import { fingerprintOptions } from '../fingerprint'
import { Profiles } from './profiles'
import { Settings, applyPageTheme } from './settings'
import { Secrets } from './secrets'
import { openVault } from './vault'
import { SilasAccount } from './silas-account'
import { attachSilasAccount } from './bridge-silas'
import { License } from './license'
import { Purchase } from './pay-order'
import { attachPro } from './bridge-pro'
import { Library } from './proxies'
import { attachBridge } from './bridge'
import { Windows, type SilasWindow } from './windows'
import { rememberCertificate, NO_PROFILE } from './tabs'
import { CertificateExceptions, hostForException } from './cert-exceptions'
import { pathToFileURL } from 'node:url'
import { registerAsBrowser } from './default-browser'
import { serveStubs } from '../blocker'
import { join } from 'node:path'

// Only our error page may request a certificate exception
const ERROR_PAGE_URL = pathToFileURL(join(__dirname, '../startpage/error.html')).href
import { Sleep } from './sleep'
import { SiteRules, hostFrom } from './site-rules'
import { Extensions } from './extensions'
import { Passwords } from './passwords'
import { History } from './history'
import { attachHistory } from './bridge-history'
import { attachImport } from './bridge-import'
import { attachPasswords } from './bridge-passwords'
import { attachSearchTips } from './search-suggestions'
import { Agent } from './agent'
import { Warmup } from './warmup'
import { Synchronizer } from './window-sync'
import { Permissions, LABELS } from './permissions'
import { Backups, applyDeferredRestore, applySecretsAndCookies } from './backup'
import { attachBackups } from './bridge-backups'
import { Themes } from './themes'
import { attachThemes } from './bridge-themes'
import { Place } from './disk'
import { Downloads } from './downloads'
import { attachManager } from './bridge-manager'
import { loadHotkeys, attachHotkeys } from './bridge-hotkeys'

// The blocker inserts cosmetics via executeJavaScript and does NOT attach .catch (@ghostery/adblocker-electron,
// dist/commonjs/index.js:176). We have just killed the ad frame, it dies before the insertion, and the log fills with
// dozens of "Script failed to execute". The app does not crash from it, but in such a stream a real
// error cannot be seen, so we suppress EXACTLY this case, count it and print the count once a minute. Everything else is printed as before:
// a silently swallowed failure is a bug that nobody will ever find.
// Portable mode goes BEFORE app.whenReady and before creating any storage. Two deadlines, both hard: Chromium's sessionData
// is honored only until the app is "ready", and profiles, settings and the vault take the userData path in their
// constructors. Imported modules read nothing at file level (paths are computed by functions), so the line
// here is the earliest moment we have. Why it is a marker file and not a setting: see portable.ts.
enablePortable()

let deadFrames = 0
let lastReport = 0
process.on('unhandledRejection', (reason) => {
  const text = reason instanceof Error ? reason.message : String(reason)
  if (/Script failed to execute|Render frame was disposed|has been (closed|destroyed)|Object has been destroyed/i.test(text)) {
    deadFrames++
    if (Date.now() - lastReport > 60_000) { lastReport = Date.now(); console.error(`[blocker] cosmetics were not inserted into a closed frame, total ${deadFrames}`) }
    return
  }
  console.error('[unhandled rejection]', reason)
})

// Window = BaseWindow: inside is a separate view for the UI (header) and a view per tab. There can be several windows (windows.ts): each has its own
// header, tabs and menu, while a profile lives strictly in one. IPC handlers are shared, so each finds "its" window by the sender.
async function launch(): Promise<void> {
  // Serves the Windows-font substitutes. Only plain file names of our own folder: no path can leave it.
  // Every profile has its own session (a partition), and a protocol handler is per session: so it is set on each one as it is created.
  const serveFonts = (s: Electron.Session): void => s.protocol.handle('silas-font', async (req) => {
    const name = new URL(req.url).pathname.replace(/^\//, '')
    if (!/^[a-z0-9-]+\.woff2$/.test(name)) return new Response('not found', { status: 404 })
    try {
      const res = await net.fetch(pathToFileURL(join(app.getAppPath(), 'assets', 'fonts', name)).toString())
      return new Response(await res.arrayBuffer(), { headers: { 'content-type': 'font/woff2', 'access-control-allow-origin': '*', 'cache-control': 'max-age=86400' } })
    } catch { return new Response('not found', { status: 404 }) }
  })
  serveFonts(session.defaultSession)
  app.on('session-created', serveFonts)
  serveStubs(session.defaultSession)
  app.on('session-created', serveStubs)
  // We did not create Electron's default menu (File/Edit/View/Window) and do not want it. We remove it BEFORE creating the window.
  // Copy-paste in the address bar was checked after this (Windows: Ctrl+C/V/A live in Blink, not on menu roles).
  // Windows/Linux: no menu bar at all. macOS cannot work without a menu (Cmd+C/V/A/Q/H live there), so it gets only the application and edit menus:
  // no File menu, and a Window menu WITHOUT the standard close item (Cmd+W is closing a tab here): Cmd+M minimize, zoom, bring all to front.
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'togglefullscreen' }, { type: 'separator' }, { role: 'front' }] }]) : null)

  // Websites see ONE colour scheme: light, like most people (and a privacy browser should not leak the system theme). It also ends a loop found with YouTube: on a dark
  // Windows YouTube draws its default light page, its script sees prefers-color-scheme: dark and reloads the page ("&themeRefresh=1"), over and over after a Google sign-in.
  // Silas's own windows do not depend on this: they use their own theme colours.
  nativeTheme.themeSource = 'light'
  // Service workers and other default contexts take the app's default user agent, which names Silas and Electron (found on a Mac with CreepJS). The default is a plain Chrome string.
  app.userAgentFallback = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome.split('.')[0]}.0.0.0 Safari/537.36`

  // Windows recognizes an installed app by this identifier; the installer writes the same one into shortcuts.
  // BUT it must not be set in development: there is no shortcut with this identifier in the system, Windows stops taking the icon
  // from the window and draws a foreign (Electron's) one in the taskbar. That is exactly what looked like "a browser without an avatar".
  if (app.isPackaged) app.setAppUserModelId('com.silas.browser')

  // Restore from a backup prepared on the last run: carried over BEFORE anything read profiles and opened partitions
  applyDeferredRestore()
  // Data of one-time profiles marked at the last exit: erased right here, before partitions are opened (one-time.ts)
  eraseOneTime()
  const sess = new SessionObj()
  const pr = sess.windowOnStart() // window size and position from last time (and "maximized")
  const profiles = new Profiles()
  const secrets = new Secrets()
  const library = new Library()
  const settings = new Settings()
  // The colour scheme sites see: light by default; "as in the system" gives dark sites on a dark system, but on YouTube it can bring back the page-reload loop (the site's own theme refresh).
  applyPageTheme(settings.get().pageTheme)
  // We set the interface language FIRST: further down the file menus and labels are already built, and changing it afterwards
  // is too late. Pages get it as a synchronous reply from their preload (CHANNEL.languageSync).
  setLanguage(settings.get().language)
  ipcMain.on(CH.languageSync, (e) => { e.returnValue = UI_LANGUAGE() })
  const silasAccount = new SilasAccount()
  // PIN for secrets: a lock on "show/copy password" (pin.ts, which also says what it does NOT promise)
  const pin = new Pin(settings)
  // Update check: we only ask whether there is a new version (updater.ts: why not auto-update)
  const update = new Update(settings)
  // Everything under safeStorage is decrypted HERE, before the first window and the first handler (vault.ts): decryption is now
  // asynchronous, while the storages further on answer synchronously from memory. A window opened earlier would see "no number" and "no passwords".
  await openVault()
  // Password manager: the storage is decrypted right here, before the first window, otherwise the first page would ask "what to fill in"
  // before the file is read and would get "nothing"
  const passwords = new Passwords()
  // WireGuard configs (Pro): stored under the vault like passwords, the private key is inside (vpn.ts)
  const vpn = new Vpn()
  // P2P chat on Nostr (Pro): the private key and correspondence are also under the vault (chat.ts)
  const chat = new Chat()
  // History and bookmarks are also under the vault: the list of visited pages is exactly what is bought from a privacy browser
  const history = new History()
  history.shouldKeep = (id) => settings.get().history !== false && !profiles.find(id)?.withoutHistory
  app.on('before-quit', () => history.onExit()) // unwritten to disk: otherwise the history of the last seconds is lost
  // One-time profiles: none must remain on exit. We do only the synchronous part: a mark to erase folders and deletion
  // of the profiles themselves with secrets; the folders are erased by the next launch (one-time.ts: why exactly so).
  // Called by both a normal exit and by panic: panic exits via app.exit, which does not let before-quit happen at all,
  // and a one-time profile must be removed in a panic all the more.
  const removeOneTime = (): void => {
    const ids = profiles.oneTimers()
    if (!ids.length) return
    markForDeletion(ids)
    for (const id of ids) {
      try { secrets.removeAll(id) } catch { /* there may have been no secrets */ }
      try { history.removeProfile(id) } catch { /* there may have been no history */ }
      profiles.deleteOnExit(id) // on exit we delete even the last one: the "do not touch the last" ban is needed only by a running browser
    }
    history.onExit() // the history deletion must also be flushed to disk
    console.log('[one-time] profiles removed on exit:', ids.length)
  }
  app.on('before-quit', removeOneTime)
  await Promise.all([secrets.load(), library.load(), silasAccount.load(), passwords.load(), history.load(), vpn.load(), chat.load()])
  // Proxy passwords from the plain JSON of the previous version move to secrets.bin
  profiles.migratePasswords(secrets)
  void applySecretsAndCookies(secrets, library)
  const backups = new Backups(profiles, settings, secrets, library)
  // Themes: import dialogs need a window, we take the focused one
  const themes = new Themes(settings, () => windows.focused()?.win ?? null)
  const exceptions = new CertificateExceptions()
  const permissions = new Permissions(profiles)
  const rules = new SiteRules()
  const downloads = new Downloads(profiles)
  downloads.access = () => silasAccount.signedIn()
  app.on('before-quit', () => downloads.onExit()) // lists with the "clear on exit" box checked, and quarantines
  // Chrome extensions (wallets): paths live in the shared settings, loading goes into each profile's partition on its first tab
  const extensions = new Extensions(settings)
  extensions.profilesWithPartitions = () => profiles.all().map((p) => p.id)
  // Extensions disabled in a profile live in the profile itself: an extension is installed on the browser, but not every profile needs it
  extensions.disabledInProfile = (id) => profiles.disabledExtensions(id)
  extensions.setDisabled = (id, paths) => profiles.setDisabledExtensions(id, paths)
  // Wallet via WalletConnect: sites see window.ethereum, the phone signs (main/wallet.ts has the same place for
  // why not extensions). Enabled per profile separately and off by default.
  const wallet = new Wallet()
  const windows: Windows = new Windows({ downloads, profiles, secrets, library, settings, sess, themes, account: silasAccount, exceptions, permissions, rules, extensions, passwords, history, beforePanic: removeOneTime, vpn, wallet })
  // The profile tunnel fell on its own: the user must learn at once, otherwise they just see "the page does not open"
  vpn.onGaveUp = (profile) => { for (const oo of windows.list) oo.tabList.rotateVpnNow(profile) }
  vpn.onRestarted = (profile) => { for (const oo of windows.list) void oo.tabList.proxyChecked(profile) }
  vpn.onFailure = (profile, text) => { for (const oo of windows.list) if (oo.tabList.activeProfileId() === profile) oo.say(text, profile) }
  app.on('before-quit', () => vpn.stopAll()) // helpers must not outlive the browser
  // A profile was created, deleted or changed: tell ALL our pages: the start page in every window, the profile menu,
  // the manager, the profile panel. Only ours (file:): sites have nothing to know about profiles and no reason to.
  profiles.onChange = () => {
    for (const wc of webContents.getAllWebContents()) {
      if (!wc.isDestroyed() && wc.getURL().startsWith('file:')) wc.send(CH.profilesChanged)
    }
  }
  // A secret did not reach the disk: the user must see it, not find it in the log. Refusals (no encryption, file did not decrypt)
  // already arrive as an error right in the form; only a write failure lands here, which happens after "Save".
  secrets.onWriteFailure = (text) => windows.focused()?.say(text)
  // The permission question is shown by the window where the asking tab lives; the text is built here (main does not know the page language: it sends keys)
  permissions.ask = (wc, id, kk) => { const oo = windows.bySender(wc); return !!oo && oo.askPermission(id, JSON.stringify({ origin: kk.origin, p: kk.permission, m: kk.media ?? [] })) }
  ipcMain.on(CH.permissionsState, (e) => { const pp = windows.profileByWc(e.sender); e.returnValue = pp !== undefined && pp > 0 ? permissions.states(pp, e.senderFrame?.origin ?? '') : {} })
  ipcMain.on(CH.permissionReply, (e, id: unknown, ok: unknown) => { if (windows.bySender(e.sender) && Number.isInteger(id)) permissions.reply2(id as number, ok === true) })
  // Links from the system: a single instance, a second launch with an address arrives here
  const linkFromArguments = (argv2: string[]) => argv2.find((a) => /^https?:\/\//i.test(a))
  ipcMain.handle(CH.linkChosenInfo, (e, url: unknown, id: unknown, remember: unknown) => {
    if (!(e.senderFrame?.url ?? '').includes('/startpage/choose.html') || !silasAccount.signedIn() || typeof url !== 'string' || !Number.isInteger(id) || !profiles.find(id as number)) return false
    const hh = hostFrom(url); if (!hh) return false
    if (remember === true) rules.set(hh, id as number)
    const oo = windows.bySender(e.sender) ?? windows.focused()
    oo.tabList.selectProfile(id as number); oo.tabList.createInProfile(id as number, url)
    return true
  })
  void registerAsBrowser().catch(() => {})
  app.on('second-instance', (_e, argv2) => { const u = linkFromArguments(argv2); windows.focused()?.show(); if (u) windows.linkFromSystem(u, rules) })
  { const u = linkFromArguments(process.argv); if (u) setTimeout(() => windows.linkFromSystem(u, rules), 1500) }
  const onSettingsPage = (e: IpcMainInvokeEvent) => (e.senderFrame?.url ?? '').includes('/startpage/settings.html') && silasAccount.signedIn()
  // We read custom hotkeys BEFORE the first window: otherwise the first tab would manage to attach a handler with the factory ones
  loadHotkeys()
  attachHotkeys(onSettingsPage)
  ipcMain.handle(CH.rulesList, (e) => (onSettingsPage(e) ? rules.list() : []))
  ipcMain.handle(CH.ruleSet, (e, dd: unknown, id: unknown) => (onSettingsPage(e) && typeof dd === 'string' && Number.isInteger(id) && !!profiles.find(id as number) ? rules.set(dd, id as number) : false))
  ipcMain.handle(CH.ruleRemove, (e, dd: unknown) => { if (onSettingsPage(e) && typeof dd === 'string') rules.remove(dd) })
  ipcMain.on(CH.pinReply, (e, url: unknown, how: unknown) => {
    const oo = windows.bySender(e.sender); const hh = typeof url === 'string' ? hostFrom(url) : ''
    if (!oo || !silasAccount.signedIn() || !hh || typeof url !== 'string') return
    const rr = rules.profileFor(hh) // we take the profile from OUR table, not from what the page sent
    if (how === 'tam' && rr) windows.openLinkInProfile(rr.profileNumber, url, oo); else if (how === 'here') oo.tabList.allowHere(url)
  })
  attachBackups(backups, settings, () => silasAccount.signedIn(), (wc) => windows.bySender(wc)?.win)
  backups.scheduledRun()
  attachSilasAccount(silasAccount, { windowBy: (wc) => windows.bySender(wc)?.win, onExit: () => { windows.showSignIn(); void windows.stopEverything() }, onEntry: (wc) => { windows.closeSignInExcept(wc); offerSession(); const u = windows.pendingLink; if (u) { windows.pendingLink = null; windows.linkFromSystem(u, rules) } } })
  // Pro: license (offline, by signature) and purchase (our Worker). The bridge is bridge-pro.ts
  const license = new License(silasAccount)
  const purchase = new Purchase(license, profiles)
  await purchase.load()
  // Scenarios and the local API (Pro). A scenario runs in the active page of THE window whose settings were used:
  // a "current page" exists only for a window, the bridge has none.
  const scripts = new Scripts()
  const runScript = async (from: Electron.WebContents, nameText: string) => {
    // We look for the window by sender, and if not found we take the focused one: the settings page lives as an overlay and at the moment of
    // the click may already be removed from the window, and a user pressing "Run" means the window they are looking at.
    const oo = windows.bySender(from) ?? windows.focused()
    const ss = scripts.find(nameText)
    if (!oo) return { error: tr('m.index.windowNotFound') }
    if (!ss) return { error: tr('m.index.scriptNotFound') }
    const wc = oo.tabList.currentForPanel()
    if (!wc) return { error: tr('m.index.noOpenPage') }
    return executeScript(wc, ss.code)
  }
  // Action recording (Pro): turn on from the "Scenarios" section, stop with the red button in the header. Details are in main/recorder.ts
  const recorder = new Recorder(scripts)
  recorder.onChange = () => {
    const wc = recorder.owner2()
    for (const oo of windows.list) { oo.tabList.record = !!wc && oo.belongsTo(wc); oo.tabList.refreshHeader() }
  }
  ipcMain.handle(CH.recStart, async (e) => {
    if (!fromOurs(e)) return { error: 'source' }
    if ((await license.state()).status !== 'pro') return { error: tr('m.bridge-pro.proFeature') }
    const oo = windows.bySender(e.sender) ?? windows.focused()
    const wc = oo?.tabList.currentForPanel()
    if (!oo || !wc) return { error: tr('m.index.noOpenPage') }
    const rr = recorder.start(wc, oo.tabList.activeProfileId())
    if ('ok' in rr) { oo.settingsOverlay.close(); oo.say(tr('rec.started')) }
    return rr
  })
  ipcMain.on(CH.recStop, (e) => {
    if (!fromOurs(e)) return
    const oo = windows.bySender(e.sender) ?? windows.focused()
    const rr = recorder.stopFn()
    oo?.say('names' in rr ? tr('rec.saved', { names: rr.names.join(', ') }) : rr.error)
  })
  ipcMain.on(CH.recStep, (e, step: unknown) => recorder.step(e.sender, step))
  ipcMain.handle(CH.recAsk, (e) => recorder.isRecording(e.sender))
  const api = new LocalApi(settings)
  api.connect({
    profiles: () => { const live = new Set(windows.live()); return profiles.all().map((p) => ({ id: p.id, name: p.name, mode: p.mode, alive2: live.has(p.id) })) },
    select: (id) => { if (!profiles.find(id)) return false; windows.focused().tabList.selectProfile(id); return true },
    tab: (id, url) => { if (!profiles.find(id)) return false; windows.focused().tabList.create(url, id, id === windows.focused().tabList.activeProfileId()); return true },
    putToSleep: async (id) => (profiles.find(id) ? sleep.sleepNow(id) : false),
    scripts: () => scripts.all().map((ss) => ss.nameText),
    launch: async (profile, nameText) => {
      const ss = scripts.find(nameText)
      if (!ss) return { error: tr('m.index.scriptNotFound') }
      const oo = windows.profileOwner(profile) ?? windows.focused()
      if (oo.tabList.activeProfileId() !== profile) return { error: tr('m.index.profileNotOpenWindowFirst') }
      const wc = oo.tabList.currentForPanel()
      if (!wc) return { error: tr('m.index.noOpenPage') }
      return executeScript(wc, ss.code)
    },
    state: () => ({ version: app.getVersion(), profilesCount: profiles.all().length, activeOne: windows.focused().tabList.activeProfileId() }),
  })
  void api.onStart()
  app.on('before-quit', () => api.disable())
  // The side panel and header need a live license and the unread count. We supply them after both license and chat are created:
  // the windows were created before them, and ask for this only during operation.
  // isPro() is a synchronous answer by the last check, with the expiry re-checked on every call. The header and panel need exactly
  // that: they ask on every redraw, and there is nothing to wait for there. So once we warm up the check at start,
  // otherwise until settings are first opened Pro would look absent.
  windows.proReady = license.state()
  windows.hasPro = () => license.hasPro2()
  // The plan changed (a key was entered, a key expired, signed out): the headers and side panels of all windows must learn
  // at once, not at the next random update: otherwise a purchased Pro "does not turn on" until a restart
  license.onChange2 = () => { if (!license.hasPro2()) { try { api.disable() } catch { /* not running */ } }; for (const oo of windows.list) { oo.tabList.refreshState(); oo.extensionsPanel.refreshChat() } }
  windows.chatUnread = () => chat.unreadTotal()
  // P2P chat on Nostr: a new message: tell the settings page and the chat page in the panel so they redraw
  // the conversation themselves; also update the unread dot in the header and on the panel tab in every window.
  chat.onChange = () => {
    for (const wc of webContents.getAllWebContents()) {
      if (wc.isDestroyed()) continue
      const u = wc.getURL()
      if (u.includes('/startpage/settings.html') || u.includes('/startpage/chat.html')) wc.send(CH.chatNew)
    }
    for (const oo of windows.list) { oo.tabList.refreshState(); oo.extensionsPanel.refreshChat() }
  }
  app.on('before-quit', () => chat.turnOff())
  attachPro(license, purchase, () => silasAccount.signedIn(), (wc) => windows.bySender(wc)?.tabList.activeProfileId() ?? 0, vpn, scripts, api, chat, runScript)
  // Page translation: the user enters the server (BYO, like WireGuard and the AI key), see translation.ts for why not Google
  const translation = new Translation(settings)
  // Account devices: the list lives on Nostr relays and is keyed by the account number (devices.ts, which also says why
  // it is accounting, not a lock). We supply the number as a function: on "Sign out" it disappears, and the list with it
  const devices = new Devices(() => silasAccount.numberForDisplay())
  const placeSpot = new Place()
  attachThemes(themes, settings, () => { const oo = windows.focused(); oo.settingsOverlay.close(); oo.ui.webContents.send(CH.headerEditNow) }, (ee) => windows.openSettings('kind', ee), () => {
    const wc = windows.startActive()
    if (!wc) return false // the active one is not a start page: nowhere to turn the mode on, settings will tell the user
    windows.focused().settingsOverlay.close(); wc.send(CH.startEdit, true); wc.focus()
    return true
  })
  // The theme on the window buttons (titleBarOverlay) and backdrop changes with the palette, otherwise a rectangle of the old color remains on the right, in all windows
  themes.onChange2 = (tt) => windows.paint(tt)
  const sleep = new Sleep(windows, profiles, placeSpot, () => settings.get().sleep)
  attachPasswords(passwords, windows, settings, pin, profiles)
  attachSearchTips(settings)
  new Agent(windows, settings)
  new Warmup(windows)
  new Synchronizer(windows)
  attachHistory(history, windows)
  attachImport({ profiles, secrets, settings, windows })
  passwords.onWriteFailure = (text) => windows.focused()?.say(text)
  history.onWriteFailure = (text) => windows.focused()?.say(text)
  attachBridge({ profiles, tabList: windows, secrets, library, placeSpot, sleep: () => sleep, pin, update })
  attachManager({ profiles, tabList: windows, settings, sleep, placeSpot, library, secrets })

  // --- ISOLATION PASS (2026-11-20). Three bans by default, for the whole process ---
  // 1. window.open from ANY page is forbidden by default. Tabs set their own handler over this (there a popup
  //    window turns into a tab of the same profile), and everything else (header, menu, overlays, panel) has no reason to open windows:
  //    a window opened bypassing us gets neither the profile partition, nor the fingerprint, nor the proxy.
  // 2. <webview> is forbidden. We have the tag nowhere, but it is one of the most convenient ways to bypass isolation if a page is tampered with.
  // 3. Permissions (camera, microphone, geolocation, notifications) in the session are DENIED BY DEFAULT. Only our
  //    internal pages live in it, they need no permissions at all. Important: profiles have their own session and their own handler (permissions.ts),
  //    this ban does not touch them. Without it Electron would silently answer "yes" to the internal pages' requests.
  app.on('web-contents-created', (_e, wc) => {
    wc.setWindowOpenHandler(() => ({ action: 'deny' }))
    wc.on('will-attach-webview', (ev) => ev.preventDefault())
    // THE "DEAD" WINDOW (complaint 2026-12-04): the window minimizes and restores (the buttons are the system's), but inside it is empty and nothing responds.
    // This is how a window looks whose header or tab page process died: Electron draws nothing and reports nothing. Before, we
    // did not notice this at all (we only watched the overlay layers). Now the cause is written to diag.log and the page reloads itself,
    // no more than once per 10 seconds, so that a crashing page does not loop.
    let lastReload = 0
    wc.on('render-process-gone', (_ev, dd) => {
      try { appendFileSync(join(app.getPath('userData'), 'diag.log'), new Date().toISOString() + ' page process: ' + dd.reason + ' code ' + String(dd.exitCode) + '\n') } catch { /* diagnostics must not crash the app */ }
      if (dd.reason === 'clean-exit' || Date.now() - lastReload < 10_000) return
      lastReload = Date.now()
      setTimeout(() => { try { if (!wc.isDestroyed()) wc.reload() } catch { /* closing */ } }, 300)
    })
    wc.on('unresponsive', () => { try { appendFileSync(join(app.getPath('userData'), 'diag.log'), new Date().toISOString() + ' the page does not respond\n') } catch { /* see above */ } })
  })
  session.defaultSession.setPermissionRequestHandler((_wc, _p, cb) => cb(false))
  session.defaultSession.setPermissionCheckHandler(() => false)

  // SENDER CHECK (isolation pass 2026-11-20). Page bridges are given only to our file:// pages anyway
  // (preload/page.ts looks at the path), so a site cannot call these channels. But "cannot today" is not the same
  // as "will not be able to": one new bridge on a page where a site lives and everything opens. So actions that change
  // settings or delete data check themselves that they came from OUR page, and do not trust that two layers away.
  const OUR_PAGES_URL = pathToFileURL(join(__dirname, '../startpage')).href + '/'
  const RENDERER_URL = pathToFileURL(join(__dirname, '../renderer')).href + '/'
  const fromOurs = (e: IpcMainEvent | IpcMainInvokeEvent) => {
    const u = e.senderFrame?.url ?? ''
    return u.startsWith(OUR_PAGES_URL) || u.startsWith(RENDERER_URL)
  }
  ipcMain.handle(CH.startSettings, (e) => (fromOurs(e) ? settings.get() : null))
  ipcMain.on(CH.startSettingsSet, (e, pp) => { if (fromOurs(e)) settings.set(pp) })
  ipcMain.handle(CH.startOptions, (e) => (fromOurs(e) ? (() => { const oo = fingerprintOptions(); return license.hasPro2() ? oo : { ...oo, templates: [] } })() : null)) // country templates are Pro
  // Authorization on the profile proxy. SOCKS5 with a login is not supported by Chromium: this is an engine limitation, not ours.
  app.on('login', (e, wc, _d, authInfo, cb) => {
    if (!authInfo.isProxy) return
    const uu = windows.proxyCredentials(wc)
    if (uu) { e.preventDefault(); cb(uu.user, uu.pass) }
  })
  ipcMain.on(CH.startSearch, (e, request: unknown) => { if (silasAccount.signedIn() && typeof request === 'string' && request.trim()) windows.tabsFor(e.sender).navigate(request.trim().slice(0, 2000)) })
  ipcMain.handle(CH.startProfiles, (e) => ({ profiles: profiles.all(), activeId: windows.tabsFor(e.sender).activeProfileId(), avatarsUrl: profiles.avatarsUrl(), nextMark: profiles.nextLabel() }))
  // Choosing a profile picture: main opens the dialog (the page has no file access), gives the bytes, and the page itself shrinks
  // to 128x128, which works with webp too, which nativeImage does not read. We will not keep the source, a ready PNG goes to userData.
  ipcMain.handle(CH.startPicture, async (e) => {
    const parent = windows.bySender(e.sender)?.win ?? windows.focused().win
    const rr = await dialog.showOpenDialog(parent, { properties: ['openFile'], filters: [{ name: tr('m.index.images'), extensions: ['png', 'jpg', 'jpeg', 'webp'] }] })
    const pathName = rr.filePaths[0]
    if (rr.canceled || !pathName) return null
    if ((await stat(pathName)).size > 25 * 1024 * 1024) return null // a phone photo can be 6-10 MB; more than 25 is certainly not an avatar
    return new Uint8Array(await readFile(pathName))
  })

  const vv = (e: IpcMainEvent | IpcMainInvokeEvent) => windows.tabsFor(e.sender)
  ipcMain.on(CH.selectProfile, (e, id: number) => { if (fromOurs(e)) vv(e).selectProfile(id) })
  ipcMain.on(CH.createProfile, (e, name: string, mode?: FingerprintMode) => { if (fromOurs(e) && silasAccount.signedIn()) vv(e).createProfile(name, mode) })
  // Deleting a profile erases the partition: the check is mandatory here, and before, the sender was not looked at at all
  ipcMain.on(CH.deleteProfile, (e, id: number) => { if (fromOurs(e) && silasAccount.signedIn()) void windows.deleteProfile(id) })
  ipcMain.on(CH.uiHeight, (e, px: number) => windows.bySender(e.sender)?.setHeight(px))
  ipcMain.on(CH.networkSettings, (e) => silasAccount.signedIn() && vv(e).openProfilePanel(undefined, false, 'set'))
  // The puzzle button in the header opens a side panel with the list of extensions (side-panel.ts): an extension cannot open
  // its own window: Electron does not implement chrome.windows.create, so we show its pages.
  // And a pinned icon opens the popup UNDER ITSELF, as in Chrome (extension-popup.ts).
  ipcMain.on(CH.extPopup, (e, uid: unknown, placeSpot: unknown) => {
    const oo = windows.bySender(e.sender)
    if (!silasAccount.signedIn() || !oo || typeof uid !== 'string' || !uid || !placeSpot || typeof placeSpot !== 'object') return
    const mm = placeSpot as { x?: unknown; y?: unknown; w?: unknown; h?: unknown }
    const numberVal = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : 0)
    void oo.extensionPopup.toggle(uid, { x: numberVal(mm.x), y: numberVal(mm.y), w: numberVal(mm.w), h: numberVal(mm.h) })
  })
  // The chat button in the header: the side panel on the "Chat" tab. Without Pro there is no button in the header at all, but the panel checks too
  // The header sun/moon button: what websites see flips between light and dark at once (settings keep it)
  ipcMain.on(CH.togglePageTheme, (e) => { if (!silasAccount.signedIn() || !windows.bySender(e.sender)) return; settings.set({ pageTheme: settings.get().pageTheme === 'dark' ? 'light' : 'dark' }); for (const oo of windows.list) oo.tabList.refreshState() })
  ipcMain.on(CH.openBookmarks, (e) => { if (silasAccount.signedIn()) windows.bySender(e.sender)?.tabList.openProfilePanel(undefined, false, 'account') })
  ipcMain.on(CH.toggleChat, (e) => { if (silasAccount.signedIn()) void windows.bySender(e.sender)?.tabList.toggleChat?.() })
  // AI panel and wallet icons in the header are the same pinned buttons as for extensions
  ipcMain.on(CH.aiFromHeader, (e, service: unknown) => {
    if (!silasAccount.signedIn() || !license.hasPro2() || (service !== 'claude' && service !== 'gpt' && service !== 'agent')) return // the AI panel is Pro
    void windows.bySender(e.sender)?.tabList.openAiPanel?.(service)
  })
  ipcMain.on(CH.walletFromHeader, (e) => { if (silasAccount.signedIn()) void windows.bySender(e.sender)?.tabList.toggleWallet?.() })

  // --- Wallet (main/wallet.ts) ---
  // EIP-1193 requests come from the TAB's preload, not from our page: the profile and session are taken from the sender,
  // we trust the page only about which method it asks for.
  ipcMain.handle(CH.walletRequest, async (e, method: unknown, par: unknown) => {
    if (typeof method !== 'string') return { error: { code: -32602, message: 'bad method' } }
    const oo = windows.bySender(e.sender)
    const profile = oo?.tabList.tabProfile(e.sender) ?? 0
    if (!profile || !profiles.find(profile)?.wallet) return { error: { code: 4100, message: 'Wallet is off for this profile' } }
    const origin = (() => { try { return new URL(e.senderFrame?.url ?? '').origin } catch { return '' } })()
    return wallet.request(profile, origin, method, Array.isArray(par) ? par : [], e.sender.session)
  })
  // The site asked for an account and the wallet is not linked: we open the wallet panel ourselves, otherwise the user sees "the button does not work"
  wallet.onLinkRequest = (profile) => { for (const oo of windows.list) if (oo.tabList.activeProfileId() === profile) void oo.tabList.toggleWallet?.(true) }
  wallet.onChange = (profile) => {
    const ss = wallet.state(profile)
    for (const wc of webContents.getAllWebContents()) {
      if (wc.isDestroyed()) continue
      const u = wc.getURL()
      if (u.includes('/startpage/wallet.html')) wc.send(CH.walletEventChannel, 'state', ss)
    }
    // To the profile's sites: provider events, as any wallet does
    for (const oo of windows.list) oo.tabList.profilePages(profile).forEach((wc) => {
      if (wc.isDestroyed()) return
      wc.send(CH.walletEventChannel, 'accountsChanged', ss.address ? [ss.address] : [])
      wc.send(CH.walletEventChannel, 'chainChanged', ss.networkId)
      wc.send(CH.walletEventChannel, 'solChanged', ss.solAddress)
    })
  }
  ipcMain.handle(CH.walletState, (e) => {
    if (!fromOurs(e)) return null
    const oo = windows.bySender(e.sender) ?? windows.focused()
    return wallet.state(oo?.tabList.activeProfileId() ?? 0)
  })
  ipcMain.handle(CH.walletLink, async (e) => {
    if (!fromOurs(e)) return { error: 'source' }
    const oo = windows.bySender(e.sender) ?? windows.focused()
    const profile = oo?.tabList.activeProfileId() ?? 0
    if (profile <= 0) return { error: tr('wc.noProfile') }
    return wallet.link4(profile)
  })
  // Network choice in the wallet panel: chainChanged goes to the profile's sites, as with wallet_switchEthereumChain
  ipcMain.handle(CH.walletChain, (e, networkId: unknown) => {
    if (!fromOurs(e) || typeof networkId !== 'string') return false
    const oo = windows.bySender(e.sender) ?? windows.focused()
    return wallet.selectNetwork(oo?.tabList.activeProfileId() ?? 0, networkId)
  })
  ipcMain.handle(CH.walletUnlink, async (e) => {
    if (!fromOurs(e)) return
    const oo = windows.bySender(e.sender) ?? windows.focused()
    await wallet.unlink(oo?.tabList.activeProfileId() ?? 0)
  })
  // Page translation: a second press returns the original. If no server is entered we send NOTHING, but explain and
  // open settings: sending a page "somewhere" on the user's behalf is not ours to do (main/translation.ts).
  const translateFor = (oo: SilasWindow): void => {
    if (!silasAccount.signedIn()) return
    const wc = oo.tabList.currentForPanel()
    if (!wc || !/^https?:/i.test(wc.getURL())) { oo.say(tr('tr.noPage')); return }
    void translation.toggle(wc, wc.session).then((rr) => {
      if ('configure' in rr) { oo.say(tr('tr.setup')); windows.openSettings('privacy'); return }
      if ('error' in rr) { oo.say(tr(rr.error)); return }
      oo.say(tr(rr.returned ? 'tr.back' : 'tr.done'))
    })
  }
  windows.onTranslate = translateFor
  ipcMain.on(CH.translatePage, (e) => { const oo = windows.bySender(e.sender); if (oo) translateFor(oo) })
  // --- Account devices (main/devices.ts) ---
  // We were kicked out from another device: we sign out the same way as the "Sign out" button: the sign-in screen in all
  // windows, everything stopped. We do this ONLY when the list was really read from relays: kicking
  // a user out of their own browser because of network silence would be wild.
  // The network waits for no one here: we give what is known at once and update in the background. Waiting for relays in this reply once
  // killed the whole settings window: its layer is removed by the watchdog after 3 seconds (devices.ts, state()).
  ipcMain.handle(CH.devicesList, (e) => {
    if (!fromOurs(e) || !silasAccount.signedIn()) return null
    devices.refreshInBackground()
    return devices.state()
  })
  devices.onUpdate = () => {
    for (const wc of webContents.getAllWebContents()) {
      if (!wc.isDestroyed() && wc.getURL().includes('/startpage/settings.html')) wc.send(CH.devicesUpdated)
    }
    // We were kicked out from another device: we sign out the same way as the "Sign out" button. Only when
    // the list was really read: kicking a user out of their own browser because of network silence would be wild.
    if (devices.kickedUs() > 0) {
      windows.focused()?.say(tr('devs.kickedUs'))
      silasAccount.signOut()
      windows.showSignIn()
      void windows.stopEverything()
    }
  }
  ipcMain.handle(CH.deviceKick, async (e, uid: unknown) => (fromOurs(e) && silasAccount.signedIn() ? devices.kick(uid) : { error: 'source' }))
  ipcMain.handle(CH.deviceName, (e, nameText: unknown) => { if (fromOurs(e)) devices.setName(nameText) })
  // Interface language change. We do not translate the already built DOM piece by piece: that guarantees islands of the old
  // language; instead we reload OUR pages (they are internal, a reload costs milliseconds). We do not touch sites and
  // the user's tabs at all.
  ipcMain.handle(CH.languageSet, (e, ya: unknown) => {
    if (!fromOurs(e) || !isLanguage(ya)) return false
    if (UI_LANGUAGE() === ya) return true
    settings.set({ language: ya })
    setLanguage(ya)
    for (const wc of webContents.getAllWebContents()) {
      if (wc.isDestroyed()) continue
      const u = wc.getURL()
      if (u.startsWith(OUR_PAGES_URL) || u.startsWith(RENDERER_URL)) wc.reload()
    }
    return true
  })
  ipcMain.handle(CH.translationSettings, (e) => (fromOurs(e) ? { ...(settings.get().translation ?? { server: '', key: '', language: 'ru' }) } : null))
  ipcMain.handle(CH.translationSet, (e, pp: unknown) => {
    if (!fromOurs(e) || !pp || typeof pp !== 'object') return false
    const oo = pp as { server?: unknown; key?: unknown; language?: unknown }
    const server = String(oo.server ?? '').trim().slice(0, 300)
    // An empty address is allowed: that is the way to turn translation off entirely. An address with garbage is not, otherwise the page would go nowhere
    if (server) { try { const u = new URL(server); if (u.protocol !== 'https:' && u.protocol !== 'http:') return false } catch { return false } }
    settings.set({ translation: { server, key: String(oo.key ?? '').slice(0, 200), language: /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(String(oo.language ?? '')) ? String(oo.language) : 'ru' } })
    return true
  })
  // Tab drag: the header asks whether there is another window of ours under the cursor, and changes the hint
  ipcMain.handle(CH.underCursor, (e) => { const oo = windows.bySender(e.sender); return oo ? windows.windowNameUnder(oo, oo.tabList.activeProfileId()) : null })
  ipcMain.on(CH.extFromHeader, (e, uid: unknown) => {
    if (!silasAccount.signedIn()) return
    void windows.bySender(e.sender)?.tabList.toggleExtensionPanel?.(typeof uid === 'string' && uid ? uid : undefined)
  })
  ipcMain.on(CH.extPin, (e, uid: unknown, pinIt: unknown) => {
    const oo = windows.bySender(e.sender)
    const profile = oo?.tabList.profileForPanel() ?? 0
    if (!silasAccount.signedIn() || !oo || profile <= 0 || typeof uid !== 'string') return
    const was = profiles.pinnedExtensions(profile).filter((ii) => ii !== uid)
    profiles.setPinnedExtensions(profile, pinIt === true ? [...was, uid] : was)
    oo.tabList.refreshState() // the header will redraw the icon row at once, without re-entering the profile
  })
  ipcMain.on(CH.siteBlocking, (e, turnOff: unknown) => void vv(e).blockingForSite(turnOff === true))
  ipcMain.on(CH.newTab, (e, url?: string) => vv(e).create(url))
  ipcMain.on(CH.close, (e, id: number) => vv(e).close(id))
  ipcMain.on(CH.select, (e, id: number) => vv(e).select(id))
  // Tab drag in the header: main keeps the order, otherwise it would survive neither a restart nor a profile switch,
  // and Ctrl+1..9 would count by the old order.
  ipcMain.on(CH.tabReorder, (e, id: unknown, index: unknown) => {
    if (Number.isInteger(id) && Number.isInteger(index)) vv(e).reorderTab(id as number, index as number)
  })
  ipcMain.on(CH.tabMoveOut, (e, id: unknown) => { if (Number.isInteger(id)) vv(e).moveTabOut(id as number) })
  ipcMain.on(CH.navigate, (e, url: string) => vv(e).navigate(url))
  ipcMain.on(CH.back, (e) => vv(e).back())
  ipcMain.on(CH.forward, (e) => vv(e).forward())
  ipcMain.on(CH.refresh, (e) => vv(e).refresh())
  ipcMain.on(CH.toggleDownloads, (e) => windows.bySender(e.sender)?.downloadsPanel.toggle())
  ipcMain.on(CH.errorRefresh, (e) => vv(e).refreshAfterError(e.sender))
  ipcMain.on(CH.proxyErrorMsg, (e) => vv(e).openProfilePanel(undefined, false, 'set'))
  // Certificate error: we remember details for the error page and REFUSE, except for one case: the user in "Details"
  // twice confirmed the risk for THIS host in THIS profile (cert-exceptions.ts, in memory only until restart).
  app.on('certificate-error', (e, wc, url, _err, certificate, cb) => {
    try { rememberCertificate(wc.id, certificate) } catch { /* without details */ }
    e.preventDefault()
    const pp = windows.profileByWc(wc), hostName = hostForException(url)
    cb(pp !== undefined && pp !== NO_PROFILE && !!hostName && exceptions.has(pp, hostName))
  })
  ipcMain.on(CH.errorException, (e) => { if (e.senderFrame?.url.startsWith(ERROR_PAGE_URL)) vv(e).allowCertificate(e.sender) })
  ipcMain.on(CH.resetZoom, (e) => vv(e).activeZoom(0))

  // The "restore the previous session" plate: once, when the user has already signed in and the header is ready to listen
  let offered = false
  const offerSession = (): void => {
    if (offered) return
    offered = true
    setTimeout(() => {
      const pp = windows.pastSession()
      if (!pp.windowCount) return
      const oo = windows.focused()
      if (!oo.ui.webContents.isDestroyed()) oo.ui.webContents.send(CH.toast, { text: '', session2: pp })
    }, 1500)
  }

  // "Restore the previous session" is only by the button in the header plate (plan.md, decided 2026-11-14). The browser does not bring up the windows of
  // last time by itself: that would mean it went to the network with all profiles at once at startup.
  ipcMain.on(CH.sessionFromHeader, (e) => {
    if (!silasAccount.signedIn() || !windows.list.some((oo) => oo.ui.webContents === e.sender)) return
    windows.restoreSessionNow()
  })

  windows.create({ bounds: { x: pr.x, y: pr.y, width: pr.width, height: pr.height }, maximized: pr.maximized })
  sess.rememberWindow(windows.focused().win) // at once, without waiting for the first window movement
  // The offer to restore a session comes AFTER sign-in by number, not at startup: before sign-in profiles do not
  // come up anyway, and the plate would fade while the user types the number (exactly what the test bench caught).
  if (silasAccount.signedIn()) offerSession()
}

// GOTCHA (caught by net-log in the leak pass). Every new Chromium session is born with "system proxy settings", and in
// Windows auto-detect is on by default. Result: at every start and for every new partition the browser broadcast a lookup of the host "wpad" to
// the local network, before our code could call setProxy. That is both a "a browser runs here" mark for
// the whole LAN and a hole: whoever answers wpad (a Wi-Fi neighbor in a cafe) assigns a proxy to a session that has not yet got its own.
// The switch forbids the system and automatic proxy for the whole app.
//
// ALREADY TRIED (2026-11-15): replacing the switch with session.defaultSession.setProxy({ mode: 'direct' }) before the first window. The idea was
// right: do not keep a global "go direct" next to the rule "profile proxy died: the page does NOT open". But the net-log
// showed two real "wpad" lookups (DHCP and DNS): the first in the same millisecond Chromium creates the network context, i.e.
// BEFORE any code of ours can call anything (setProxy applied after 3 ms, too late); the second before creating the profile
// partition. The first can be closed only by a command-line switch, so the switch stays. Do not "simplify" back to setProxy.
//
// What the switch does NOT do, and this was verified AFTER it, with a live bench (a site at a LAN address, a proxy on loopback, killed with
// tabs open): it does not let a profile with a proxy go out directly. The profile proxy is set by an explicit session.setProxy({ proxyRules }) without DIRECT
// in the tail, and it is stronger than the switch: while the proxy is alive all requests go through it; when it died, NOT ONE request reached the site, neither
// from the page, nor from a service worker, nor from prefetch/preload/preconnect, nor from sendBeacon, nor from a new tab, nor after a refresh,
// in two windows at once. The switch determines only what a session is born with; do not rely on it as a "permission to go direct".
app.commandLine.appendSwitch('no-proxy-server')

// A WINDOW COVERED BY ANOTHER STAYED "DEAD". The user opened a second profile in a new window over the first: the first window then
// showed only the background (a blue field without header and page) and did not come back to life. The cause is Chromium's window occlusion detection under
// Windows: it declares the window covered and stops drawing it, and on reopening the frame does not come back (a known
// Electron problem with several windows and WebContentsView). We turn this detection off: the price is a covered window does not save CPU,
// which is acceptable, unlike a window you have to close.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')

// DIAGNOSTICS OF THE "DEAD" WINDOW. The user saw a window that became empty after opening a second profile and did not revive, and the cause was not
// determined (suspicion: the video process: two windows with an animated background on weak integrated graphics). If a process died we write a line to
// diag.log next to the data (without addresses and page content: only the kind of process and the reason) and ask all windows to redraw: after
// a video process restart Chromium often leaves windows empty until you force them to draw again.
app.on('child-process-gone', (_e, dd) => {
  try { appendFileSync(join(app.getPath('userData'), 'diag.log'), new Date().toISOString() + ' ' + dd.type + ' ' + dd.reason + ' code ' + d_code(dd) + '\n') } catch { /* diagnostics must not crash the app */ }
  if (dd.type === 'GPU') setTimeout(() => { for (const oo of BaseWindow.getAllWindows()) for (const vv of oo.contentView.children) { try { (vv as unknown as { webContents?: Electron.WebContents }).webContents?.invalidate() } catch { /* the window is closing */ } } }, 700)
})
const d_code = (dd: { exitCode?: number }) => String(dd.exitCode ?? '')

// --- Memory. The machine we write for is 8 GB and four threads, and there every live tab is a separate Chromium
// process with its own chunk of memory. A renderer process ceiling makes Chromium REUSE them instead of
// spawning new ones: this is exactly how Chrome behaves on weak devices.
// What is lost, honestly: inside ONE profile two different sites may end up in one process, i.e. site isolation weakens
// (protection from reading another tab via vulnerabilities like Spectre). PROFILE isolation does not suffer at all:
// Chromium never reuses a process between different partitions, and a profile with us is a partition. Cookies and storage of
// profiles do not mix at any ceiling.
const gb = Math.round(totalmem() / 1073741824)
const processCeiling = gb <= 4 ? 4 : gb <= 8 ? 8 : gb <= 16 ? 14 : 24
app.commandLine.appendSwitch('renderer-process-limit', String(processCeiling))
// Disk cache: we have 40 GB in total, while "as many profiles as you like" is promised. 150 MB per partition is a ceiling after which
// Chromium evicts the old by itself instead of growing until space runs out.
app.commandLine.appendSwitch('disk-cache-size', String(150 * 1024 * 1024))

// One instance: a second launch (including with an address from a messenger) is passed to the first
// The scheme for the Windows-font substitutes (see fingerprint/inject.ts): it must ignore the page's CSP and allow CORS, otherwise a strict font-src blocks the font.
protocol.registerSchemesAsPrivileged([
  { scheme: 'silas-font', privileges: { standard: true, secure: true, bypassCSP: true, corsEnabled: true, supportFetchAPI: true } },
  // The blocker's stand-ins for blocked scripts (see blocker/index.ts): a redirect to a data: URL is refused by Chromium (ERR_UNSAFE_REDIRECT), a redirect to this scheme is not.
  { scheme: 'silas-stub', privileges: { standard: true, secure: true, bypassCSP: true, corsEnabled: true, supportFetchAPI: true } },
])
if (!app.requestSingleInstanceLock()) { console.log("[start] Silas is already running with this data folder: the first window was asked to come forward"); app.quit() }
else void app.whenReady().then(launch).catch((e) => { console.error('[start] failed to start:', e instanceof Error ? e.message : tr('m.index.unknownError')); app.quit() })
app.on('window-all-closed', () => app.quit())
