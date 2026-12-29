import { isTrustedStartSender, isTrustedRendererSender, isTrustedStartURL, isTrustedRendererURL } from './internal-page'
﻿import { app, BaseWindow, ipcMain, Menu, dialog, session, webContents, type IpcMainEvent, type IpcMainInvokeEvent, nativeTheme } from 'electron'
import { enablePortable, portableRefusal } from './portable'
import { markForDeletion, eraseOneTime, pendingDeletionIds, completeOneTime, pendingExplicitDeletions, completeExplicitDeletions, invalidDeletionMarkers } from './one-time'
import { Pin } from './pin'
import { Vpn } from './vpn'
import { applyKnownProfileRtc, applyStrictNavigationGuard, strictProfileEnabled } from './proxy-routing'
import { Update } from './updater'
import { Scripts, executeScript } from './scripts'
import { Recorder } from './recorder'
import { LocalApi } from './api'
import { Chat } from './chat'
import { Translation } from './translation'
import { Devices } from './devices'
import { Wallet } from './wallet'
import { WalletStore } from './wallet-store'
import { setLanguage, UI_LANGUAGE, isLanguage } from '../shared/i18n'
import { tr } from '../shared/i18n'
import { SessionObj } from './session-store'
import { readBounded } from './read-bounded'
import { configureProcessIsolation } from './process-isolation'
import { appendFileSync } from 'node:fs'
import { CH, type FingerprintMode } from '../shared/ipc'
import { fingerprintOptions, systemDesktopFingerprint } from '../fingerprint'
import { Profiles } from './profiles'
import { Settings, applyPageTheme } from './settings'
import { Secrets } from './secrets'
import { openVault } from './vault'
import { cookieProtectionMarker, cookieStartupDecision, existingBrowserData, nativeCookieEncryption, reserveCookieProtection } from './cookie-protection'
import { SilasAccount } from './silas-account'
import { attachSilasAccount } from './bridge-silas'
import { License } from './license'
import { Purchase } from './pay-order'
import { attachPro } from './bridge-pro'
import { Library } from './proxies'
import { attachBridge } from './bridge'
import { Windows, type SilasWindow } from './windows'
import { rememberCertificate, NO_PROFILE } from './tabs'
import { CertificateExceptions, certificateDigest, hostForException } from './cert-exceptions'
import { registerAsBrowser } from './default-browser'
import { localHtmlAddress, systemAddress } from './system-address'
import { join } from 'node:path'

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
  const vaultReady = await openVault()
  const data = app.getPath('sessionData')
  const marker = cookieProtectionMarker(data)
  const encrypted = await nativeCookieEncryption(app.getPath('exe'),process.platform)
  const decision = cookieStartupDecision(app.isPackaged, encrypted, vaultReady, marker, existingBrowserData(data))
  const ru=app.getLocale().toLowerCase().startsWith('ru')
  if(decision==='block'){
    dialog.showErrorBox('Silas',ru?'Невозможно безопасно открыть cookies: требуется сборка с системным шифрованием и доступное защищённое хранилище. Данные не открывались.':'Cannot safely open cookies: a build with native cookie encryption and available secure storage is required. Profile data was not opened.')
    app.quit();return
  }
  if(decision==='confirm'){
    const reply=await dialog.showMessageBox({type:'warning',title:'Silas',
      message:ru?'Включить системное шифрование cookies для существующих профилей?':'Enable native cookie encryption for existing profiles?',
      detail:ru?'Ранее сохранённые cookies будут шифроваться при перезаписи. Сделай резервную копию перед продолжением и не открывай эту папку в старых сборках без шифрования.':'Existing cookies are encrypted when rewritten. Back up your data before continuing, and do not open this data folder in older builds without cookie encryption.',
      buttons:ru?['Отмена','Продолжить']:['Cancel','Continue'],defaultId:0,cancelId:0,noLink:true})
    if(reply.response!==1){app.quit();return}
  }
  if(decision==='confirm'||decision==='mark'){
    try{reserveCookieProtection(data)}catch{
      dialog.showErrorBox('Silas',ru?'Не удалось сохранить защитную отметку. Профили не открывались.':'Could not save the cookie-encryption marker. Profile data was not opened.')
      app.quit();return
    }
  }

  // We did not create Electron's default menu (File/Edit/View/Window) and do not want it. We remove it BEFORE creating the window.
  // Copy-paste in the address bar was checked after this (Windows: Ctrl+C/V/A live in Blink, not on menu roles).
  // Windows/Linux: no menu bar at all. macOS cannot work without a menu (Cmd+C/V/A/Q/H live there), so it gets only the application and edit menus:
  // no File menu, and a Window menu WITHOUT the standard close item (Cmd+W is closing a tab here): Cmd+M minimize, zoom, bring all to front.
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { label: 'Window', submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'togglefullscreen' }, { type: 'separator' }, { role: 'front' }] }]) : null)

  // Capture the system appearance before applying the saved website preference.
  const systemDark = nativeTheme.shouldUseDarkColors
  // Default contexts use the app's fallback UA. Use the same host platform as a Privacy profile.
  app.userAgentFallback = systemDesktopFingerprint(process.versions.chrome).userAgent

  // Windows recognizes an installed app by this identifier; the installer writes the same one into shortcuts.
  // BUT it must not be set in development: there is no shortcut with this identifier in the system, Windows stops taking the icon
  // from the window and draws a foreign (Electron's) one in the taskbar. That is exactly what looked like "a browser without an avatar".
  if (app.isPackaged) app.setAppUserModelId('com.silas.browser')

  // Restore from a backup prepared on the last run: carried over BEFORE anything read profiles and opened partitions
  applyDeferredRestore()
  // A crash skips before-quit. Recover tickets and any legacy one-time flags
  // before a partition is opened. Do not erase an ordinary profile with a
  // conflicting legacy marker; it could predate the monotonic ID allocator.
  const profiles = new Profiles()
  const pendingTemporary = [...new Set([...pendingDeletionIds(), ...profiles.oneTimers()])]
  const temporary = pendingTemporary.filter(id => !profiles.find(id) || profiles.find(id)?.oneTime === true)
  const explicitTickets=pendingExplicitDeletions()
  const explicit=explicitTickets.filter(ticket=>!profiles.find(ticket.id)||profiles.find(ticket.id)?.seed===ticket.seed).map(ticket=>ticket.id)
  const cleanupIds=[...new Set([...temporary,...explicit])]
  let cleanupWarning = invalidDeletionMarkers() || pendingTemporary.length !== temporary.length || explicitTickets.length!==explicit.length
  if (pendingTemporary.length !== temporary.length) console.error('[one-time] conflicting cleanup ticket retained; ordinary profile preserved')
  if (temporary.length && !markForDeletion(temporary)) { dialog.showErrorBox('Silas', tr('m.one-time.cleanupNotReserved')); throw new Error('Temporary profile cleanup marker could not be preserved') }
  const diskPurged=eraseOneTime(cleanupIds)
  cleanupWarning ||= diskPurged.length!==cleanupIds.length
  const sess = new SessionObj()
  const pr = sess.windowOnStart() // window size and position from last time (and "maximized")
  // Temporary/deleted profiles must not leave the browser's remembered tab URLs behind.
  sess.shouldKeep = id => { const p = profiles.find(id); return !!p && !p.oneTime }
  sess.pruneProfiles()
  const secrets = new Secrets()
  const library = new Library()
  const settings = new Settings(systemDark)
  // Fresh website preference is light; the interface retains its independently chosen theme.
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
  let walletStorageWarning = false
  if (WalletStore.hasLegacy()) { try { await WalletStore.open() } catch { walletStorageWarning = true; console.error('[wallet] legacy storage could not be migrated') } }
  // Password manager: the storage is decrypted right here, before the first window, otherwise the first page would ask "what to fill in"
  // before the file is read and would get "nothing"
  const passwords = new Passwords()
  // WireGuard configs (Pro): stored under the vault like passwords, the private key is inside (vpn.ts)
  const vpn = new Vpn()
  // P2P chat on Nostr (Pro): the private key and correspondence are also under the vault (chat.ts)
  const chat = new Chat()
  const devices = new Devices(() => silasAccount.numberForDisplay())
  // History and bookmarks are also under the vault: the list of visited pages is exactly what is bought from a privacy browser
  const history = new History()
  history.shouldKeep = (id) => {
    const p = profiles.find(id)
    return settings.get().history !== false && !!p && !p.withoutHistory && !p.oneTime
  }
  // One-time profiles: none must remain on exit. We do only the synchronous part: a mark to erase folders and deletion
  // of the profiles themselves with secrets; the folders are erased by the next launch (one-time.ts: why exactly so).
  // Called by both a normal exit and by panic: panic exits via app.exit, which does not let before-quit happen at all,
  // and a one-time profile must be removed in a panic all the more.
  const removeOneTime = (): void => {
    const ids = profiles.oneTimers()
    if (!ids.length) return
    if (!markForDeletion(ids)) { console.error('[one-time] cleanup ticket not written; retaining profiles for recovery'); return }
    for (const id of ids) {
      try { secrets.removeAll(id) } catch { /* there may have been no secrets */ }
      try { history.removeProfile(id) } catch { /* there may have been no history */ }
      try { passwords.removeProfile(id) } catch { /* there may have been no saved passwords */ }
      sess.forgetProfile(id)
      profiles.deleteOnExit(id) // on exit we delete even the last one: the "do not touch the last" ban is needed only by a running browser
    }
    void history.onExit() // normal quit also waits for the history queue below
    sess.writeNow()
    console.log('[one-time] profiles removed on exit:', ids.length)
  }
  app.on('before-quit', removeOneTime)
  await Promise.all([secrets.load(), library.load(), silasAccount.load(), passwords.load(), history.load(), vpn.load(), chat.load()])
  // Proxy passwords from the plain JSON of the previous version move to secrets.bin
  try{await profiles.migratePasswords(secrets,cleanupIds)}catch(e){dialog.showErrorBox('Silas',tr('m.profiles.legacyCredentialRecovery'));throw e}
  // Retire profile records only after all retained legacy credentials made it
  // into protected storage; no profile metadata is rewritten before migration.
  for(const id of cleanupIds)if(profiles.find(id)?.oneTime||explicit.includes(id))profiles.deleteOnExit(id)
  // Restore installs its validated data before exposing any profile or page.
  await applySecretsAndCookies(secrets, library)
  // Durable tickets are kept until all three encrypted stores and on-disk
  // directories are clean. A failed operation is retried at the next launch.
  const rules = new SiteRules()
  if (cleanupIds.length) {
    const restored = await Promise.allSettled([secrets.purgeProfiles(cleanupIds), passwords.purgeProfiles(cleanupIds), history.purgeProfiles(cleanupIds)])
    const rulesDone = rules.purgeProfiles(cleanupIds)
    if (restored.every(result => result.status === 'fulfilled' && result.value) && rulesDone) {
      const tempDone=completeOneTime(diskPurged.filter(id=>temporary.includes(id)))
      const explicitDone=completeExplicitDeletions(diskPurged.filter(id=>explicit.includes(id)))
      if(!tempDone||!explicitDone)cleanupWarning=true
    }
    else { cleanupWarning = true; console.error('[one-time] encrypted cleanup incomplete; ticket kept') }
  }
  const backups = new Backups(profiles, settings, secrets, library)
  // Themes: import dialogs need a window, we take the focused one
  const themes = new Themes(settings, () => windows.focused()?.win ?? null)
  const exceptions = new CertificateExceptions()
  const permissions = new Permissions(profiles)
  const downloads = new Downloads(profiles)
  const downloadsReady = await downloads.initialize()
  downloads.access = () => silasAccount.signedIn()
  let storageFlushed = false, storageFlushStarted = false
  app.on('before-quit', e => {
    if (storageFlushed) return
    e.preventDefault()
    if (storageFlushStarted) return
    storageFlushStarted = true
    // Encryption is async; preserve the final metadata snapshot without keeping
    // the browser open indefinitely if the operating system keyring is stuck.
    void Promise.race([Promise.allSettled([downloads.onExit(), history.onExit()]), new Promise<void>(resolve => setTimeout(resolve, 3000))]).finally(() => { storageFlushed = true; app.quit() })
  })
  // Chrome extensions (wallets): paths live in the shared settings, loading goes into each profile's partition on its first tab
  const extensions = new Extensions(settings)
  extensions.profilesWithPartitions = () => profiles.all().map((p) => p.id)
  // Extensions disabled in a profile live in the profile itself: an extension is installed on the browser, but not every profile needs it
  extensions.disabledInProfile = (id) => profiles.disabledExtensions(id)
  extensions.setDisabled = (id, paths) => profiles.setDisabledExtensions(id, paths)
  // Wallet via WalletConnect: sites see window.ethereum, the phone signs (main/wallet.ts has the same place for
  // why not extensions). Enabled per profile separately and off by default.
  const wallet = new Wallet()
  wallet.allowed = id => { const p = profiles.find(id); return !!p?.wallet && (!p.proxy || p.proxy.type === 'net') }
  const windows: Windows = new Windows({ downloads, profiles, secrets, library, settings, sess, themes, account: silasAccount, exceptions, permissions, rules, extensions, passwords, history, beforePanic: removeOneTime, vpn, wallet })
  downloads.onPersistenceWarning = () => windows.focused()?.say(tr('m.downloads.metadataUnavailable'))
  downloads.onDestinationWarning = () => windows.focused()?.say(tr('m.downloads.foldersOverlap'))
  // The profile tunnel fell on its own: the user must learn at once, otherwise they just see "the page does not open"
  vpn.onGaveUp = (profile) => { for (const oo of windows.list) oo.tabList.rotateVpnNow(profile) }
  vpn.onRestarted = (profile) => { for (const oo of windows.list) void oo.tabList.proxyChecked(profile) }
  vpn.onFailure = (profile, text) => { for (const oo of windows.list) if (oo.tabList.activeProfileId() === profile) oo.say(text, profile) }
  app.on('before-quit', () => vpn.stopAll()) // helpers must not outlive the browser
  // A profile was created, deleted or changed: tell ALL our pages: the start page in every window, the profile menu,
  // the manager, the profile panel. Only ours (file:): sites have nothing to know about profiles and no reason to.
  profiles.onChange = () => {
    wallet.enforceRouting()
    for (const wc of webContents.getAllWebContents()) {
      if (!wc.isDestroyed() && wc.getURL().startsWith('file:')) wc.send(CH.profilesChanged)
    }
  }
  // A secret did not reach the disk: the user must see it, not find it in the log. Refusals (no encryption, file did not decrypt)
  // already arrive as an error right in the form; only a write failure lands here, which happens after "Save".
  secrets.onWriteFailure = (text) => windows.focused()?.say(text)
  // The permission question is shown by the window where the asking tab lives; the text is built here (main does not know the page language: it sends keys)
  permissions.ask = (wc, id, kk) => {
    const oo = windows.bySender(wc)
    return oo?.askPermission(id, JSON.stringify({ origin: kk.origin, p: kk.permission, m: kk.media ?? [] })) ? oo.ui.webContents : null
  }
  // Read-only, from the profile's actual session policy; never expose a page bridge.
  ipcMain.on(CH.privacyStrictState, (e) => { e.returnValue = strictProfileEnabled(e.sender.session) })
  ipcMain.on(CH.permissionsState, (e) => { const pp = windows.profileByWc(e.sender); e.returnValue = pp !== undefined && pp > 0 ? permissions.states(pp, e.senderFrame?.origin ?? '', e.sender) : {} })
  ipcMain.on(CH.permissionReply, (e, id: unknown, ok: unknown) => {
    if (Number.isInteger(id)) permissions.reply2(id as number, ok === true, true, e.sender)
  })
  // Links from the system: a single instance, a second launch with an address arrives here
  const linkFromArguments = (args: string[]) => args.map(systemAddress).find(Boolean)
  ipcMain.handle(CH.linkChosenInfo, (e, url: unknown, id: unknown, remember: unknown) => {
    if (!isTrustedStartSender(e, ['choose.html']) || !silasAccount.signedIn() || typeof url !== 'string' || !Number.isInteger(id) || !profiles.find(id as number)) return false
    const hh = hostFrom(url); if (!hh && !localHtmlAddress(url)) return false
    if (hh && remember === true) rules.set(hh, id as number)
    const oo = windows.bySender(e.sender) ?? windows.focused()
    oo.tabList.selectProfile(id as number); oo.tabList.createInProfile(id as number, url)
    return true
  })
  void registerAsBrowser().catch(() => console.warn('[default-browser] registration failed'))
  app.on('second-instance', (_e, argv2) => { const u = linkFromArguments(argv2); windows.focused()?.show(); if (u) windows.linkFromSystem(u, rules) })
  { const u = linkFromArguments(process.argv); if (u) setTimeout(() => windows.linkFromSystem(u, rules), 1500) }
  const onSettingsPage = (e: IpcMainInvokeEvent) => isTrustedStartSender(e, ['settings.html']) && silasAccount.signedIn()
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
  const invalidateBackupSelection = attachBackups(backups, settings, () => silasAccount.signedIn(), (wc) => windows.bySender(wc)?.win)
  backups.scheduledRun()
  attachSilasAccount(silasAccount, { windowBy: (wc) => windows.bySender(wc)?.win, onExit: () => { invalidateBackupSelection(); chat.turnOff(); devices.stop(); windows.showSignIn(); void windows.stopEverything() }, onEntry: (wc) => { invalidateBackupSelection(); chat.turnOff(); devices.stop(); windows.closeSignInExcept(wc); offerSession(); const u = windows.pendingLink; if (u) { windows.pendingLink = null; windows.linkFromSystem(u, rules) } } })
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
  license.onChange2 = () => { if (!license.hasPro2()) { chat.turnOff(); try { api.disable() } catch { /* not running */ } }; for (const oo of windows.list) { oo.tabList.refreshState(); oo.extensionsPanel.refreshChat() } }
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
  chat.enabled = () => settings.enabled('chat') && silasAccount.signedIn() && license.hasPro2()
  attachPro(license, purchase, () => silasAccount.signedIn(), (wc) => windows.bySender(wc)?.tabList.activeProfileId() ?? -1, vpn, scripts, api, chat, runScript, () => settings.enabled('chat'))
  // Page translation: the user enters the server (BYO, like WireGuard and the AI key), see translation.ts for why not Google
  const translation = new Translation(settings)
  // Account devices: the list lives on Nostr relays and is keyed by the account number (devices.ts, which also says why
  // it is accounting, not a lock). We supply the number as a function: on "Sign out" it disappears, and the list with it
  app.on('before-quit', () => devices.stop())
  const placeSpot = new Place()
  attachThemes(themes, settings, () => { if (process.platform === 'darwin') return; const oo = windows.focused(); oo.settingsOverlay.close(); oo.ui.webContents.send(CH.headerEditNow) }, (ee) => windows.openSettings('kind', ee), () => {
    const wc = windows.startActive()
    if (!wc) return false // the active one is not a start page: nowhere to turn the mode on, settings will tell the user
    windows.focused().settingsOverlay.close(); wc.send(CH.startEdit, true); wc.focus()
    return true
  })
  // The theme on the window buttons (titleBarOverlay) and backdrop changes with the palette, otherwise a rectangle of the old color remains on the right, in all windows
  themes.onChange2 = (tt) => windows.paint(tt)
  const sleep = new Sleep(windows, profiles, placeSpot, () => settings.get().sleep)
  attachPasswords(passwords, windows, settings, pin, profiles)
  attachSearchTips(settings, wc => windows.bySender(wc)?.tabList.searchSession(wc))
  const agent = new Agent(windows, settings)
  new Warmup(windows)
  const synchronizer = new Synchronizer(windows, settings)
  // Native Chromium media-query changes never require a page reload or site script.
  const refreshPageTheme = () => { for (const oo of windows.list) oo.tabList.refreshState() }
  settings.onPageThemeChanged = refreshPageTheme
  nativeTheme.on('updated', refreshPageTheme)
  app.once('will-quit', () => nativeTheme.removeListener('updated', refreshPageTheme))
  settings.onFeaturesChanged = () => {
    agent.featuresChanged()
    synchronizer.featuresChanged()
    translation.featuresChanged()
    if (!settings.enabled('chat')) chat.turnOff()
    for (const oo of windows.list) {
      oo.aiPanel.featuresChanged()
      oo.extensionsPanel.featuresChanged()
      oo.menu.close()
      oo.tabList.refreshState()
    }
  }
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
    // Login popups and other same-partition renderers must inherit the
    // profile's WebRTC policy before their first navigation.
    applyKnownProfileRtc(wc)
    applyStrictNavigationGuard(wc)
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
  const fromOurs = (e: IpcMainEvent | IpcMainInvokeEvent) => isTrustedStartSender(e) || isTrustedRendererSender(e)
  ipcMain.handle(CH.startSettings, (e) => (fromOurs(e) ? settings.get() : null))
  ipcMain.on(CH.startSettingsSet, (e, pp) => { if (fromOurs(e)) settings.set(pp) })
  ipcMain.handle(CH.startOptions, (e) => (fromOurs(e) ? (() => { const oo = fingerprintOptions(); return license.hasPro2() ? oo : { ...oo, templates: [] } })() : null)) // country templates are Pro
  // Authorization on the profile proxy. SOCKS5 with a login is not supported by Chromium: this is an engine limitation, not ours.
  app.on('login', (e, wc, _d, authInfo, cb) => {
    if (!authInfo.isProxy) return
    const uu = windows.proxyCredentials(wc, authInfo)
    if (uu) { e.preventDefault(); cb(uu.user, uu.pass) }
  })
  ipcMain.on(CH.startSearch, (e, request: unknown) => { if (fromOurs(e) && silasAccount.signedIn() && typeof request === 'string' && request.trim()) windows.tabsFor(e.sender).navigate(request.trim().slice(0, 2000)) })
  ipcMain.handle(CH.startProfiles, (e) => fromOurs(e) ? ({ profiles: profiles.all(), activeId: windows.tabsFor(e.sender).activeProfileId(), avatarsUrl: profiles.avatarsUrl(), nextMark: profiles.nextLabel() }) : null)
  // Choosing a profile picture: main opens the dialog (the page has no file access), gives the bytes, and the page itself shrinks
  // to 128x128, which works with webp too, which nativeImage does not read. We will not keep the source, a ready PNG goes to userData.
  ipcMain.handle(CH.startPicture, async (e) => {
    if (!fromOurs(e) || !silasAccount.signedIn()) return null
    const parent = windows.bySender(e.sender)?.win ?? windows.focused().win
    const rr = await dialog.showOpenDialog(parent, { properties: ['openFile'], filters: [{ name: tr('m.index.images'), extensions: ['png', 'jpg', 'jpeg', 'webp'] }] })
    const pathName = rr.filePaths[0]
    if (rr.canceled || !pathName) return null
    try { return new Uint8Array(await readBounded(pathName, 25 * 1024 * 1024)) } catch { return null }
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
  // Change Chromium's website color preference, not the site's own theme or saved data.
  ipcMain.on(CH.togglePageTheme, (e) => {
    if (!silasAccount.signedIn() || !windows.bySender(e.sender)) return
    const dark = !nativeTheme.shouldUseDarkColors
    settings.set({ pageTheme: dark ? 'dark' : 'light' })
  })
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
    if (!profile || !profiles.find(profile)?.wallet || e.senderFrame?.parent) return { error: { code: 4100, message: 'Wallet is unavailable for this request' } }
    let origin = ''
    try {
      const page = new URL(e.senderFrame?.url ?? '')
      if (page.protocol !== 'https:' && !(page.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(page.hostname))) return { error: { code: 4100, message: 'Wallet access requires a secure site' } }
      if (new URL(e.sender.getURL()).origin !== page.origin) return { error: { code: 4100, message: 'Invalid requesting frame' } }
      origin = page.origin
    } catch { return { error: { code: 4100, message: 'Invalid origin' } } }
    return wallet.request(profile, origin, method, Array.isArray(par) ? par : [], e.sender.session, () => permissions.requestWalletConsent(profile, origin, e.sender))
  })
  // The site asked for an account and the wallet is not linked: we open the wallet panel ourselves, otherwise the user sees "the button does not work"
  wallet.onLinkRequest = (profile) => { for (const oo of windows.list) if (oo.tabList.activeProfileId() === profile) void oo.tabList.toggleWallet?.(true) }
  wallet.onChange = (profile, previousSites) => {
    const ss = wallet.state(profile)
    for (const wc of webContents.getAllWebContents()) {
      if (wc.isDestroyed()) continue
      const u = wc.getURL(), owner = windows.bySender(wc)
      if (owner?.tabList.activeProfileId() === profile && isTrustedStartURL(u) && u.split('?')[0].endsWith('/wallet.html')) wc.send(CH.walletEventChannel, 'state', ss)
    }
    for (const oo of windows.list) oo.tabList.profilePages(profile).forEach((wc) => {
      if (wc.isDestroyed()) return
      let origin = ''; try { origin = new URL(wc.getURL()).origin } catch { return }
      const approved = wallet.approvedOrigin(profile, origin)
      if (!approved && !previousSites?.has(origin)) return
      wc.send(CH.walletEventChannel, 'accountsChanged', approved && ss.address ? [ss.address] : [], origin)
      wc.send(CH.walletEventChannel, 'chainChanged', approved ? ss.networkId : '0x1', origin)
      wc.send(CH.walletEventChannel, 'solChanged', approved ? ss.solAddress : '', origin)
    })
  }
  ipcMain.handle(CH.walletState, (e) => {
    if (!isTrustedStartSender(e, ['wallet.html'])) return null
    const oo = windows.bySender(e.sender)
    return wallet.state(oo?.tabList.activeProfileId() ?? 0)
  })
  ipcMain.handle(CH.walletLink, async (e) => {
    if (!isTrustedStartSender(e, ['wallet.html'])) return { error: 'source' }
    const oo = windows.bySender(e.sender)
    const profile = oo?.tabList.activeProfileId() ?? 0
    if (profile <= 0) return { error: tr('wc.noProfile') }
    return wallet.link4(profile)
  })
  // Network choice in the wallet panel: chainChanged goes to the profile's sites, as with wallet_switchEthereumChain
  ipcMain.handle(CH.walletChain, (e, networkId: unknown) => {
    if (!isTrustedStartSender(e, ['wallet.html']) || typeof networkId !== 'string') return false
    const oo = windows.bySender(e.sender)
    return wallet.selectNetwork(oo?.tabList.activeProfileId() ?? 0, networkId)
  })
  ipcMain.handle(CH.walletUnlink, async (e) => {
    if (!isTrustedStartSender(e, ['wallet.html'])) return
    const oo = windows.bySender(e.sender)
    await wallet.unlink(oo?.tabList.activeProfileId() ?? 0)
  })
  // Translation starts only from the user's action and uses the selected provider through the profile session.
  const translateFor = (oo: SilasWindow): void => {
    if (!silasAccount.signedIn()) return
    const wc = oo.tabList.currentForPanel()
    if (!wc || !/^https?:/i.test(wc.getURL())) { oo.say(tr('tr.noPage')); return }
    oo.say(tr('tr.working'))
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
  ipcMain.handle(CH.devicesList, (e, refresh: unknown) => {
    if (!fromOurs(e) || !silasAccount.signedIn()) return null
    if (refresh === true) devices.refreshInBackground()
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
      invalidateBackupSelection()
      devices.stop()
      chat.turnOff()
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
      if (isTrustedStartURL(u) || isTrustedRendererURL(u)) wc.reload()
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
  ipcMain.on(CH.errorRefresh, (e) => { if (isTrustedStartSender(e, ['error.html'])) vv(e).refreshAfterError(e.sender) })
  ipcMain.handle(CH.errorExternal, (e) => isTrustedStartSender(e, ['error.html']) && silasAccount.signedIn() ? vv(e).openHttpErrorExternally(e.sender) : false)
  ipcMain.on(CH.proxyErrorMsg, (e) => vv(e).openProfilePanel(undefined, false, 'set'))
  // Reject unknown certificates. An explicit exception is limited to the exact endpoint,
  // certificate and nonfatal error; Privacy mode does not offer overrides.
  app.on('certificate-error', (e, wc, url, err, certificate, cb) => {
    e.preventDefault()
    const pp = windows.profileByWc(wc), hostName = hostForException(url)
    const digest = certificateDigest(certificate.data)
    const profile = pp === undefined ? undefined : profiles.find(pp)
    const allowed = !!profile && profile.mode !== 'privacy' && !!hostName && exceptions.has(pp!, hostName, digest, err)
    if (!allowed) try { rememberCertificate(wc.id, url, err, digest, certificate) } catch { /* without details */ }
    cb(allowed)
  })
  ipcMain.on(CH.errorException, (e) => { if (isTrustedStartSender(e, ['error.html'])) vv(e).allowCertificate(e.sender) })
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
  if (!vaultReady) setTimeout(() => windows.focused()?.say(tr('m.vault.unavailable')), 2200)
  if (walletStorageWarning) setTimeout(() => windows.focused()?.say(tr('wc.storageMigration')), 1900)
  if (cleanupWarning) setTimeout(() => windows.focused()?.say(tr('m.one-time.cleanupPending')), 1600)
  if (!downloadsReady || !vaultReady) setTimeout(() => windows.focused()?.say(tr('m.downloads.metadataUnavailable')), 2100)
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

// Keep Chromium site isolation instead of imposing a reduced renderer process ceiling.
configureProcessIsolation(app)
// Disk cache: we have 40 GB in total, while "as many profiles as you like" is promised. 150 MB per partition is a ceiling after which
// Chromium evicts the old by itself instead of growing until space runs out.
app.commandLine.appendSwitch('disk-cache-size', String(150 * 1024 * 1024))

// One instance: a second launch (including with an address from a messenger) is passed to the first
if (portableRefusal()) {
  dialog.showErrorBox('Silas', 'Portable data cannot be opened. Silas stopped without starting a normal profile.\n\n' + portableRefusal())
  app.exit(1)
} else if (!app.requestSingleInstanceLock()) { console.log("[start] Silas is already running with this data folder: the first window was asked to come forward"); app.quit() }
else void app.whenReady().then(launch).catch((e) => { console.error('[start] failed to start:', e instanceof Error ? e.message : tr('m.index.unknownError')); app.quit() })
app.on('window-all-closed', () => app.quit())
