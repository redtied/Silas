import { START_PAGES, isTrustedFilePage } from '../shared/trusted-page'
﻿// Preload for EVERY tab. The fingerprint spoof is woven into the page here.
// The spoof is JS-level only (we do not touch the engine): what cannot be overridden here we do not promise the user.
import { contextBridge, ipcRenderer, webFrame } from 'electron'
import { CH, type StartApi } from '../shared/ipc'
import type { Fingerprint } from '../shared/fingerprint'
import { spoof } from '../fingerprint/inject'
import { restrictPageUaMetadata } from './privacy-ua'
import { restrictDocumentReferrer } from './privacy-referrer'
import { toJs } from '../shared/vjs'
import { attachPasswords } from './passwords'
import type { Theme } from '../shared/theme'
import { applyTheme } from '../shared/theme-apply'
import { setLanguage } from '../shared/i18n'
import { walletProvider } from './eip1193'
import { solanaProvider } from './solana'
import { attachRecorder } from './recorder'
import { attachBlocker } from './blocker'

attachBlocker()

const internalRootArg = process.argv.find(a => a.startsWith('--silas-internal-root='))
let internalRoot = ''
try { if (internalRootArg) internalRoot = decodeURIComponent(internalRootArg.slice('--silas-internal-root='.length)) } catch {}
const onInternalPage = (names: readonly string[] = START_PAGES) => window === window.top && !!internalRoot && isTrustedFilePage(location.href, internalRoot, names)

// main puts the profile fingerprint into the process arguments (sync, no IPC race before the site's scripts).
const arg = process.argv.find((a) => a.startsWith('--silas-fp='))
if (arg) {
  const fp: Fingerprint = JSON.parse(decodeURIComponent(arg.slice('--silas-fp='.length)))
  if (fp.nativePlatform && !onInternalPage()) { restrictPageUaMetadata(); restrictDocumentReferrer(ipcRenderer.sendSync(CH.privacyStrictState) === true) }
  // A one-time bridge "which permission was really granted" for the permissions.query spoof (inject.ts takes it and removes the name from window)
  const bridge = '__' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
  // The spoof's answers to the page's questions "what is allowed": events with random names on window, the answer is preventDefault (no property in window, no function)
  // A synchronous request to main blocks the page while main is busy (a file write and so on), while a site may ask for permissions in a queue. The answer changes no
  // more often than the user presses in the panel, so we hold it for a second: the page asks as often as it likes, and main no more than once a second.
  let permissionsCache: { on2: number; value: Record<string, string> } | null = null
  const states = (): Record<string, string> => {
    const now = Date.now()
    if (!permissionsCache || now - permissionsCache.on2 > 1000) permissionsCache = { on2: now, value: ipcRenderer.sendSync(CH.permissionsState) }
    return permissionsCache.value
  }
  window.addEventListener(bridge + 'g', (e) => { if (states()[(e as CustomEvent).detail] === 'granted') e.preventDefault() })
  window.addEventListener(bridge + 'd', (e) => { if (states()[(e as CustomEvent).detail] === 'denied') e.preventDefault() })
  // .catch is needed: in a sandboxed iframe (sandbox without allow-scripts) executeJavaScript is rejected, and without a handler
  // that is an unhandled promise rejection for each such frame. There is nothing to spoof there anyway: scripts do not run in the frame.
  // A bench switch (never set for people): tells "the spoof breaks this site" from "the site does not work here for another reason"
  if (process.env.SILAS_NO_SPOOF !== '1') webFrame.executeJavaScript(`(${spoof.toString()})(${toJs({ ...fp, permissionsBridge: bridge })})`).catch(() => {})
  // The password manager only in profile tabs (the fingerprint in arguments exists only for them) and only in the MAIN frame:
  // sign-in fields in a nested frame of a foreign domain do not belong to us, and the profile's password must not be filled there.
  if (window === window.top) attachPasswords(ipcRenderer, CH.passwordOffer, CH.passwordForPage, CH.passwordFillChannel, CH.passwordAskChoice, { focus2: CH.autofillFocus, hide: CH.autofillHide, page: CH.autofillPage, reply: CH.autofillReply })

  // ACTION RECORDING (Pro, main/recorder.ts): only in the top frame of a site tab. Listeners are set only when main says "we are recording".
  if (window === window.top && /^https?:$/.test(location.protocol)) attachRecorder(ipcRenderer, { ask: CH.recAsk, step: CH.recStep, state: CH.recState })

  // WALLET. Enabled per profile and off by default (main/wallet.ts: the presence of window.ethereum is a noticeable
  // sign, it must not be hung on all silently). The main world does not talk to ipcRenderer, so between the provider and
  // the bridge there are events with random names, as in the permission spoof.
  const wal = process.argv.find((a) => a.startsWith('--silas-wallet='))
  if (wal && window === window.top && /^https?:$/.test(location.protocol)) {
    const begin = JSON.parse(decodeURIComponent(wal.slice('--silas-wallet='.length))) as { networkId: string; address: string; solAddress?: string }
    const bridgeName = '__' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)
    window.addEventListener(bridgeName + 'req', (e) => {
      let zz: { uid?: string; method?: string; par?: unknown[] } = {}
      try { zz = JSON.parse(String((e as CustomEvent).detail ?? '{}')) } catch { return }
      if (!zz.uid || !zz.method) return
      void ipcRenderer.invoke(CH.walletRequest, zz.method, zz.par ?? [])
        .then((rr: unknown) => window.dispatchEvent(new CustomEvent(bridgeName + zz.uid, { detail: JSON.stringify(rr ?? { error: { code: -32603, message: 'no answer' } }) })))
        .catch((oo: Error) => window.dispatchEvent(new CustomEvent(bridgeName + zz.uid, { detail: JSON.stringify({ error: { code: -32603, message: String(oo?.message ?? oo).slice(0, 200) } }) })))
    })
    // Events from the wallet (the account or network changed, the user unlinked the phone): the page must learn at once
    ipcRenderer.on(CH.walletEventChannel, (_e, nameText: string, data: unknown, origin: unknown) => {
      if (typeof origin !== 'string' || location.origin !== origin) return
      window.dispatchEvent(new CustomEvent(bridgeName + 'event', { detail: JSON.stringify({ nameText, data }) }))
    })
    webFrame.executeJavaScript(`(${walletProvider.toString()})(${toJs(bridgeName)}, ${toJs(begin.networkId || '0x1')}, ${toJs(begin.address || '')})`).catch(() => {})
    // Solana: Wallet Standard and window.solana (preload/solana.ts). The same bridge and the same events as the EVM provider
    webFrame.executeJavaScript(`(${solanaProvider.toString()})(${toJs(bridgeName)}, ${toJs(begin.solAddress || '')})`).catch(() => {})
  }
}

// The interface language for OUR pages, before they start building labels (the settings section titles
// are computed right at module load). We put nothing here for sites: an extra variable in window is a sign
// by which the browser is recognized.
if (onInternalPage()) {
  const ya: string = ipcRenderer.sendSync(CH.languageSync)
  setLanguage(ya)
  webFrame.executeJavaScript(`window.__silasLanguage = ${JSON.stringify(ya)}`).catch(() => {})
}

// --- Extension pages: we add the chrome.* that Electron lacks ---
//
// FOUND LIVE ON PHANTOM (2026-11-27). The wallet popup opened as an empty rectangle. In the page console:
// "Uncaught TypeError: Cannot read properties of undefined (reading 'getRedirectURL')": Phantom at startup calls
// chrome.identity.getRedirectURL(), and Electron has no chrome.identity object at all. The exception kills the whole UI
// build, and the user sees emptiness. This is not a Phantom quirk: a good half of wallets and
// extensions with sign-in ask for identity.
//
// What can be done honestly: getRedirectURL is pure arithmetic over the extension id, we repeat it exactly.
// launchWebAuthFlow (the sign-in window) we do not fake: instead of quiet lying we answer with an error so the extension
// shows its fallback path rather than wait for an answer forever.
//
// We patch only chrome-extension://: this never reaches sites: touching window on a site would mean
// adding a sign by which we are recognized.
if (location.protocol === 'chrome-extension:') {
  const supplement = function (): void {
    const w = window as unknown as { chrome?: Record<string, unknown> }
    const place = (c?: Record<string, unknown>): void => {
      const runtime = c?.runtime as { id?: string } | undefined
      if (!c || !runtime?.id) return
      const uid = runtime.id
      const i = (c.identity ?? (c.identity = {})) as Record<string, unknown>
      if (typeof i.getRedirectURL !== 'function') {
        i.getRedirectURL = (pathName?: string) => `https://${uid}.chromiumapp.org/${String(pathName ?? '').replace(/^\//, '')}`
      }
      if (typeof i.launchWebAuthFlow !== 'function') {
        i.launchWebAuthFlow = (_o: unknown, cb?: (u?: string) => void) => {
          if (typeof cb === 'function') { cb(undefined); return undefined }
          return Promise.reject(new Error('launchWebAuthFlow is not supported'))
        }
      }
      if (typeof i.getProfileUserInfo !== 'function') {
        i.getProfileUserInfo = (cb?: (rr: { email: string; id: string }) => void) => {
          const rr = { email: '', id: '' }
          if (typeof cb === 'function') { cb(rr); return undefined }
          return Promise.resolve(rr)
        }
      }
    }
    place(w.chrome)
    // chrome may not have appeared yet: we catch the assignment and finish with several attempts: the order of extension
    // initialization in Electron is not promised
    if (!w.chrome?.runtime) {
      let stored = w.chrome
      try {
        Object.defineProperty(w, 'chrome', { configurable: true, get: () => stored, set: (v) => { stored = v as Record<string, unknown>; place(stored) } })
      } catch { /* it did not work: attempts by timer remain */ }
      for (const tt of [0, 1, 5, 20, 100]) setTimeout(() => place((window as unknown as { chrome?: Record<string, unknown> }).chrome), tt)
    }
  }
  webFrame.executeJavaScript(`(${supplement.toString()})()`).catch(() => {})
}

// The bridge goes ONLY to our internal pages (the start page and settings window). Ordinary sites are https, they cannot
// navigate to file://, so a check by protocol and path is enough; we give sites no IPC.
if (onInternalPage(START_PAGES.filter(name => name !== 'error.html'))) {
  const api: StartApi = {
    profileSettings: (id) => ipcRenderer.send(CH.openProfileInfo, id),
    appSettings: (section) => ipcRenderer.send(CH.openAppInfo, section),
    closeSettings: () => ipcRenderer.send(CH.closeInfo),
    openStart: () => ipcRenderer.send(CH.startPageInfo),
    openInTab2: (url) => ipcRenderer.send(CH.openInTab, url),
    openCheck: () => ipcRenderer.send(CH.checkOpen),
    importPickCall: () => ipcRenderer.invoke(CH.importPick),
    portable: () => ipcRenderer.invoke(CH.portableInfo),
    update: (forced) => ipcRenderer.invoke(CH.updateInfo, forced === true),
    giveSession: () => ipcRenderer.invoke(CH.sessionGive),
    restoreSession: () => ipcRenderer.invoke(CH.sessionRestore),
    vpnListCall: () => ipcRenderer.invoke(CH.vpnList),
    vpnAddCall: (nameText, config) => ipcRenderer.invoke(CH.vpnAdd, nameText, config),
    vpnRemoveCall: (nameText) => ipcRenderer.invoke(CH.vpnRemove, nameText),
    vpnLiveCall: () => ipcRenderer.invoke(CH.vpnLive),
    scripts: () => ipcRenderer.invoke(CH.scriptsList),
    saveScript: (nameText, code) => ipcRenderer.invoke(CH.scriptSave, nameText, code),
    removeScript: (nameText) => ipcRenderer.invoke(CH.scriptRemove, nameText),
    runScriptCall: (nameText) => ipcRenderer.invoke(CH.scriptRun, nameText),
    apiStateCall: () => ipcRenderer.invoke(CH.apiState),
    apiEnableCall: (turnOn, port) => ipcRenderer.invoke(CH.apiEnable, turnOn, port),
    apiTokenCall: () => ipcRenderer.invoke(CH.apiToken),
    chatStateCall: () => ipcRenderer.invoke(CH.chatState),
    chatKeyCall: () => ipcRenderer.invoke(CH.chatKey),
    chatKeyEnterCall: (nsec) => ipcRenderer.invoke(CH.chatKeyEnter, nsec),
    chatKeyCopyCall: () => ipcRenderer.invoke(CH.chatKeyCopy),
    chatRelaysCall: (list) => ipcRenderer.invoke(CH.chatRelays, list),
    chatPeerCall: (npub) => ipcRenderer.invoke(CH.chatPeer, npub),
    chatSendCall: (text, to) => ipcRenderer.invoke(CH.chatSend, text, to),
    chatClearCall: () => ipcRenderer.invoke(CH.chatClear),
    chatNpubCopyCall: () => ipcRenderer.invoke(CH.chatNpub),
    walletStateCall: () => ipcRenderer.invoke(CH.walletState),
    linkWallet: () => ipcRenderer.invoke(CH.walletLink),
    switchWalletChain: (networkId) => ipcRenderer.invoke(CH.walletChain, networkId),
    startRecording: () => ipcRenderer.invoke(CH.recStart),
    unlinkWallet: () => ipcRenderer.invoke(CH.walletUnlink),
    onWallet: (cb) => { ipcRenderer.on(CH.walletEventChannel, () => cb()) },
    language: () => ipcRenderer.sendSync(CH.languageSync),
    setLanguageCall: (ya) => ipcRenderer.invoke(CH.languageSet, ya),
    devices: (refresh = false) => ipcRenderer.invoke(CH.devicesList, refresh === true),
    onDevices: (cb) => { ipcRenderer.on(CH.devicesUpdated, () => cb()) },
    kickDevice: (uid) => ipcRenderer.invoke(CH.deviceKick, uid),
    setDeviceName: (nameText) => ipcRenderer.invoke(CH.deviceName, nameText),
    translationSettingsCall: () => ipcRenderer.invoke(CH.translationSettings),
    translationSetCall: (pp) => ipcRenderer.invoke(CH.translationSet, pp),
    chatAddCall: (npub, nameText) => ipcRenderer.invoke(CH.chatAdd, npub, nameText),
    chatNameCall: (npub, nameText) => ipcRenderer.invoke(CH.chatName, npub, nameText),
    chatRemoveCall: (npub) => ipcRenderer.invoke(CH.chatRemove, npub),
    chatSelectCall: (npub) => ipcRenderer.invoke(CH.chatSelect, npub),
    onChatNew: (cb) => { ipcRenderer.on(CH.chatNew, () => cb()) },
    pinStateCall: () => ipcRenderer.invoke(CH.pinState),
    pinReleaseCall: (pin) => ipcRenderer.invoke(CH.pinRelease, pin),
    pinSetCall: (old, fresh) => ipcRenderer.invoke(CH.pinSet, old, fresh),
    pinRemoveCall: (old) => ipcRenderer.invoke(CH.pinRemove, old),
    importTextCall: (text) => ipcRenderer.invoke(CH.importText, text),
    importCreateCall: (indices) => ipcRenderer.invoke(CH.importCreate, indices),
    onSettingsState: (cb) => {
      ipcRenderer.on(CH.stateInfo, (_e, ss) => cb(ss))
      // Acknowledge only after installing the listener; main may now deliver initial state.
      ipcRenderer.send(CH.settingsStateSubscribed)
    },
    onCloseRequest: (cb) => { ipcRenderer.on(CH.closeRequestInfo, () => cb()) },
    layerReady: () => ipcRenderer.send(CH.layerReady),
    layerFailed: (text) => ipcRenderer.send(CH.layerFailed, String(text).slice(0, 300)),
    themesListCall: () => ipcRenderer.invoke(CH.themesList),
    themePickCall: (nameText) => ipcRenderer.invoke(CH.themePick, nameText),
    themesImportCall: () => ipcRenderer.invoke(CH.themesImport),
    themeExportCall: () => ipcRenderer.invoke(CH.themeExport),
    themesFolderCall: () => ipcRenderer.invoke(CH.themesFolder),
    pickFolder: () => ipcRenderer.invoke(CH.folderInfo),
    startConfigure: () => ipcRenderer.invoke(CH.startEditBegin),
    themePictureTurnCall: (ee) => ipcRenderer.invoke(CH.themePictureTurn, ee),
    lookPictureCall: () => ipcRenderer.invoke(CH.lookPicture),
    themeBackgroundCall: () => ipcRenderer.invoke(CH.themeBackground),
    themeEditCall: (pp) => ipcRenderer.invoke(CH.themeEdit, pp),
    themeResetCall: () => ipcRenderer.invoke(CH.themeReset),
    themeCreateCall: (nameText, base) => ipcRenderer.invoke(CH.themeCreate, nameText, base),
    themeDuplicateCall: () => ipcRenderer.invoke(CH.themeDuplicate),
    themeRenameCall: (nameText) => ipcRenderer.invoke(CH.themeRename, nameText),
    themeDeleteCall: () => ipcRenderer.invoke(CH.themeDelete),
    lookGiveCall: () => ipcRenderer.invoke(CH.lookGive),
    setLook: async (vv) => { ipcRenderer.send(CH.setLook, vv) },
    headerConfigure: () => ipcRenderer.send(CH.headerEdit),
    openManager: () => ipcRenderer.send(CH.managerOpen),
    managerDataCall: () => ipcRenderer.invoke(CH.managerData),
    managerPlaceCall: (ids) => ipcRenderer.invoke(CH.managerPlace, ids),
    managerSleepCall: (id) => ipcRenderer.invoke(CH.managerSleep, id),
    managerSleepAllCall: () => ipcRenderer.invoke(CH.managerSleepAll),
    managerSleepBatchCall: (ids) => ipcRenderer.invoke(CH.managerSleepBatch, ids),
    managerCheckIpCall: (ids) => ipcRenderer.invoke(CH.managerCheckIp, ids),
    managerGroupBatchCall: (ids, group) => ipcRenderer.invoke(CH.managerGroupBatch, ids, group),
    managerProxyBatchCall: (ids, libraryId) => ipcRenderer.invoke(CH.managerProxyBatch, ids, libraryId),
    managerDeleteBatchCall: (ids) => ipcRenderer.invoke(CH.managerDeleteBatch, ids),
    managerCacheCall: (id) => ipcRenderer.invoke(CH.managerCache, id),
    managerCacheSleepingCall: () => ipcRenderer.invoke(CH.managerCacheSleeping),
    managerSelectCall: (id) => ipcRenderer.send(CH.managerSelect, id),
    onProfiles: (cb) => { ipcRenderer.on(CH.profilesChanged, () => cb()) },
    cookiesImportCall: (id, records) => ipcRenderer.invoke(CH.cookiesImport, id, records),
    hotkeysCall: () => ipcRenderer.invoke(CH.hotkeysList),
    hotkeySetCall: (uid, shortcut) => ipcRenderer.invoke(CH.hotkeySet, uid, shortcut),
    hotkeysResetCall: () => ipcRenderer.invoke(CH.hotkeysReset),
    profileDisk: (id) => ipcRenderer.invoke(CH.diskInfo, id), cacheClearCall: (id) => ipcRenderer.invoke(CH.cacheClear, id),
    permissionsListCall: (id) => ipcRenderer.invoke(CH.permissionsList, id), permissionRevokeCall: (id, oo, rr) => ipcRenderer.invoke(CH.permissionRevoke, id, oo, rr),
    // The AI panel: its header is our page ai.html, so the bridge is the same as for other internal pages
    aiCloseCall: () => ipcRenderer.send(CH.aiClose),
    aiServiceCall: (ss) => ipcRenderer.send(CH.aiService, ss),
    aiRefreshCall: () => ipcRenderer.send(CH.aiRefresh),
    aiWiderCall: () => ipcRenderer.send(CH.aiWider),
    aiToTabCall: () => ipcRenderer.send(CH.aiToTab),
    onAiState: (cb) => { ipcRenderer.on(CH.aiState, (_e, ss) => cb(ss)) },
    aiFromPageCall: () => ipcRenderer.send(CH.aiFromPage),
    aiAgentSnapshotCall: () => ipcRenderer.send(CH.aiAgentSnapshot),
    aiAgentPerformCall: () => ipcRenderer.send(CH.aiAgentPerform),
    aiLinksCall: () => ipcRenderer.send(CH.aiLinks),
    openAi: (url) => ipcRenderer.send(CH.aiOpen, url),
    onAiSay: (cb) => { ipcRenderer.on(CH.aiSay, (_e, kk) => cb(kk)) },
    aiHeightCall: (px) => ipcRenderer.send(CH.aiHeight, px),
    extPanelCloseCall: () => ipcRenderer.send(CH.extPanelClose),
    extPanelSelectCall: (uid) => ipcRenderer.send(CH.extPanelSelect, uid),
    extPanelRefreshCall: () => ipcRenderer.send(CH.extPanelRefresh),
    extPanelWiderCall: () => ipcRenderer.send(CH.extPanelWider),
    extPanelOpenCall: (uid) => ipcRenderer.send(CH.extPanelOpen, uid),
    extPanelTabCall: (zz) => ipcRenderer.send(CH.extPanelTab, zz),
    pinExtension: (uid, pinIt) => ipcRenderer.send(CH.extPin, uid, pinIt),
    onExtPanelState: (cb) => { ipcRenderer.on(CH.extPanelState, (_e, ss) => cb(ss)) },
    passwordsAllCall: () => ipcRenderer.invoke(CH.passwordsAll),
    personalCall: () => ipcRenderer.invoke(CH.personalList),
    personalAddCall: (kind, value, label, profile) => ipcRenderer.invoke(CH.personalAdd, kind, value, label, profile),
    personalRemoveCall: (id) => ipcRenderer.invoke(CH.personalRemove, id),
    onAutofill: (cb) => { ipcRenderer.on(CH.autofillState, (_e, pp) => cb(pp)); ipcRenderer.send(CH.autofillReady) },
    autofillChoiceCall: (id) => ipcRenderer.send(CH.autofillChoice, id),
    autofillOverCall: (above) => ipcRenderer.send(CH.autofillOver, above),
    passwords: (id) => ipcRenderer.invoke(CH.passwordsList, id),
    passwordRemoveCall: (id, host, login) => ipcRenderer.invoke(CH.passwordRemove, id, host, login),
    passwordCopyCall: (id, host, login) => ipcRenderer.invoke(CH.passwordCopy, id, host, login),
    extensions: () => ipcRenderer.invoke(CH.extensionsList),
    extensionAddCall: () => ipcRenderer.invoke(CH.extensionAdd),
    extensionRemoveCall: (pathName) => ipcRenderer.invoke(CH.extensionRemove, pathName),
    extensionInProfileCall: (pathName, enable) => ipcRenderer.invoke(CH.extensionInProfile, pathName, enable),
    history: (profile, search) => ipcRenderer.invoke(CH.historyList, profile, search ?? ''),
    removeHistoryCall: (profile, url) => ipcRenderer.invoke(CH.historyRemove, profile, url),
    clearHistoryCall: (profile) => ipcRenderer.invoke(CH.historyClear, profile),
    bookmarks: (profile) => ipcRenderer.invoke(CH.bookmarksList, profile),
    removeBookmarkCall: (profile, url) => ipcRenderer.invoke(CH.bookmarkRemove, profile, url),
    passwordNeverListCall: (profile) => ipcRenderer.invoke(CH.passwordNeverList, profile),
    passwordNeverCall: (profile, host, enable) => ipcRenderer.invoke(CH.passwordNever, profile, host, enable),
    backupsDataCall: () => ipcRenderer.invoke(CH.backupsData), backupsSetCall: (pp) => ipcRenderer.invoke(CH.backupsSet, pp), backupsFolderCall: () => ipcRenderer.invoke(CH.backupsFolder),
    backupsLightCall: () => ipcRenderer.invoke(CH.backupsLight), backupsFullCall: (pp) => ipcRenderer.invoke(CH.backupsFull, pp), backupsPickCall: () => ipcRenderer.invoke(CH.backupsPick), backupsRestoreCall: (pp, kk) => ipcRenderer.invoke(CH.backupsRestore, pp, kk),
    linkChosen: (url, id, remember) => ipcRenderer.invoke(CH.linkChosenInfo, url, id, remember),
    rulesListCall: () => ipcRenderer.invoke(CH.rulesList), ruleSetCall: (dd, id) => ipcRenderer.invoke(CH.ruleSet, dd, id), ruleRemoveCall: (dd) => ipcRenderer.invoke(CH.ruleRemove, dd),
    clone: (id) => ipcRenderer.invoke(CH.cloneInfo, id),
    // Silas account: main gives the methods only to the settings/welcome pages (bridge-silas.ts). The number does not get into the fingerprint, additionalArguments or sites.
    silasStateCall: () => ipcRenderer.invoke(CH.silasState),
    silasNumberCall: () => ipcRenderer.invoke(CH.silasNumber),
    silasCreateCall: () => ipcRenderer.invoke(CH.silasCreate),
    silasConfirmCall: (ch) => ipcRenderer.invoke(CH.silasConfirm, ch),
    silasSignInCall: (nn) => ipcRenderer.invoke(CH.silasSignIn, nn),
    silasCopyCall: (what) => ipcRenderer.invoke(CH.silasCopy, what),
    silasToFile: (what) => ipcRenderer.invoke(CH.silasFile, what),
    silasSignOutCall: () => ipcRenderer.invoke(CH.silasSignOut),
    // Pro: main answers only the settings window (bridge-pro.ts)
    proLicenseCall: () => ipcRenderer.invoke(CH.proLicense), proKeyCall: (kk) => ipcRenderer.invoke(CH.proKey, kk), proPasteCall: () => ipcRenderer.invoke(CH.proPaste),
    proPurchaseCall: () => ipcRenderer.invoke(CH.proPurchase), proMenuCall: () => ipcRenderer.invoke(CH.proMenu), proCreateCall: (a, n, tt) => ipcRenderer.invoke(CH.proCreate, a, n, tt),
    proCheckCall: () => ipcRenderer.invoke(CH.proCheck), proForgetCall: () => ipcRenderer.invoke(CH.proForget), proCopyCall: (what) => ipcRenderer.invoke(CH.proCopy, what),
    profiles: () => ipcRenderer.invoke(CH.startProfiles),
    options: () => ipcRenderer.invoke(CH.startOptions),
    pickPicture: () => ipcRenderer.invoke(CH.startPicture),
    find2: (request) => ipcRenderer.send(CH.startSearch, request),
    onAddressTips: (cb) => { ipcRenderer.on(CH.addressState, (_e, ss) => cb(ss)); ipcRenderer.send(CH.addressReady) },
    addressTipChoice: (i) => ipcRenderer.send(CH.addressChoice, i),
    agentKey: (action, value) => ipcRenderer.invoke(CH.agentKey, action, value),
    warmupStart: (id, sites, options) => ipcRenderer.invoke(CH.warmupStart, id, sites, options),
    warmupStop: (id) => ipcRenderer.invoke(CH.warmupStop, id),
    warmupState: (id) => ipcRenderer.invoke(CH.warmupState, id),
    agentStart: (task) => ipcRenderer.send(CH.agentStart, task),
    agentStop: () => ipcRenderer.send(CH.agentStop),
    agentReply: (id, reply) => ipcRenderer.send(CH.agentReply, id, reply),
    onAgent: (cb) => { ipcRenderer.on(CH.agentState, (_e, ss) => cb(ss)) },
    searchTips: (request) => ipcRenderer.invoke(CH.searchTipsInfo, request),
    select: (id) => ipcRenderer.send(CH.selectProfile, id),
    save: (data) => ipcRenderer.invoke(CH.startSave, data),
    deleteIt: (id) => ipcRenderer.send(CH.deleteProfile, id),
    settings: () => ipcRenderer.invoke(CH.startSettings),
    setSettings: (pp) => ipcRenderer.send(CH.startSettingsSet, pp),
    profile: (id) => ipcRenderer.invoke(CH.profileInfo, id),
    secret: (id, nameText) => ipcRenderer.invoke(CH.secretInfo, id, nameText),
    preview: (pp) => ipcRenderer.invoke(CH.previewInfo, pp),
    newSeed: () => ipcRenderer.invoke(CH.seedInfo),
    newProfile: () => ipcRenderer.invoke(CH.newProfileInfo),
    proxyListCall: () => ipcRenderer.invoke(CH.proxyList),
    proxyImportCall: (text) => ipcRenderer.invoke(CH.proxyImport, text),
    proxyDeleteCall: (id, force) => ipcRenderer.invoke(CH.proxyDelete, id, force),
    proxyCheckCall: (pp) => ipcRenderer.invoke(CH.proxyCheck, pp),
    exceptions: () => ipcRenderer.invoke(CH.exceptionsInfo),
    removeException: (dd) => ipcRenderer.invoke(CH.exceptionRelease, dd),
  }
  contextBridge.exposeInMainWorld('silasStart', api)
}

// The load error page: two buttons, it has nothing else
if (onInternalPage(['error.html'])) {
  contextBridge.exposeInMainWorld('silasErr', { openExternal: () => ipcRenderer.invoke(CH.errorExternal), refresh: () => ipcRenderer.send(CH.errorRefresh), checkProxy: () => ipcRenderer.send(CH.proxyErrorMsg), exception: () => ipcRenderer.send(CH.errorException) })
}

// The theme is only for internal pages (not sites): we set variables on :root before the first frame and listen for changes.
// The page reads the background motif via window.silasTheme (the start page and theme card previews in settings).
if (onInternalPage()) {
  let theme: Theme = ipcRenderer.sendSync(CH.themeSync)
  const mediaBase: string = ipcRenderer.sendSync(CH.themeMedia)
  const listeners: Array<(tt: Theme) => void> = []
  const place = () => { if (document.documentElement) applyTheme(theme, document.documentElement, mediaBase) }
  place()
  document.addEventListener('DOMContentLoaded', place)
  ipcRenderer.on(CH.theme, (_e, tt: Theme) => { theme = tt; place(); for (const ss of listeners) ss(tt) })
  // The media folder and "window in focus" are needed by the start page's video background: main builds the path, the page glues it with the already checked file name
  const media = mediaBase
  const activity: Array<(aa: boolean) => void> = []
  ipcRenderer.on(CH.windowActive, (_e, aa: boolean) => { for (const ss of activity) ss(!!aa) })
  contextBridge.exposeInMainWorld('silasTheme', {
    current: () => theme, onChangeCall: (cb: (tt: Theme) => void) => { listeners.push(cb) },
    bytes: (file: string): Promise<Uint8Array | null> => (/^[A-Za-z0-9_-]{1,60}\.(jpg|jpeg|png|webp)$/i.test(file) ? ipcRenderer.invoke(CH.themeBytes, file) : Promise.resolve(null)),
    media: (file: string) => (/^[A-Za-z0-9_-]{1,60}\.[A-Za-z0-9]{2,4}$/.test(file) ? media + file : ''), onActivity: (cb: (aa: boolean) => void) => { activity.push(cb) },
  })
}
// The look (start page layout and the like) goes to internal pages: synchronously before the first frame and a subscription to changes
if (onInternalPage()) {
  let kind = ipcRenderer.sendSync(CH.lookSync)
  const sl: Array<(vv: unknown) => void> = []
  ipcRenderer.on(CH.kind, (_e, vv) => { kind = vv; for (const ss of sl) ss(vv) })
  const toEdit: Array<(turnOn: boolean) => void> = []
  ipcRenderer.on(CH.startEdit, (_e, turnOn: boolean) => { for (const ss of toEdit) ss(!!turnOn) })
  contextBridge.exposeInMainWorld('silasKind', {
    currentOne: () => kind, onChangeCall: (cb: (vv: unknown) => void) => { sl.push(cb) },
    // start page block arrangement right on the page: writing the layout, entering/leaving the mode, going to an element's colors
    set: (vv: unknown) => ipcRenderer.send(CH.setLook, vv),
    toEdit: (cb: (turnOn: boolean) => void) => { toEdit.push(cb) },
    finish2: () => ipcRenderer.send(CH.startEditEnd),
    colors: (id: string) => ipcRenderer.send(CH.dotChannel, id),
  })
}
