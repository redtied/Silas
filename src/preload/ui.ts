// Bridge for the browser interface (the header). Site pages do not get here.
import { contextBridge, ipcRenderer, webFrame } from 'electron'
import { CH, type SilasAPI, type TabsState } from '../shared/ipc'
import { setLanguage } from '../shared/i18n'

// The interface language BEFORE the first frame and the page scripts. We ask synchronously (like the theme): half of the header
// labels are computed at module load, and an asynchronous answer would be late. We put it into the page's main world too:
// the header bundle has its own copy of the dictionary, and it reads this variable at startup (shared/i18n.ts).
const language = ipcRenderer.sendSync(CH.languageSync) === 'ru' ? 'ru' : 'en'
setLanguage(language)
webFrame.executeJavaScript(`window.__silasLanguage = ${JSON.stringify(language)}`).catch(() => {})
// Only the internal header document; match its accessible language to the UI.
const placeLanguage = () => { if (document.documentElement) document.documentElement.lang = language }
placeLanguage()
document.addEventListener('DOMContentLoaded', placeLanguage, { once: true })

const api: SilasAPI = {
  newTab: (url) => ipcRenderer.send(CH.newTab, url),
  close: (id) => ipcRenderer.send(CH.close, id),
  select: (id) => ipcRenderer.send(CH.select, id),
  navigate: (url) => ipcRenderer.send(CH.navigate, url),
  back: () => ipcRenderer.send(CH.back),
  forward: () => ipcRenderer.send(CH.forward),
  refresh: () => ipcRenderer.send(CH.refresh),
  selectProfile: (id) => ipcRenderer.send(CH.selectProfile, id),
  createProfile: (name, mode) => ipcRenderer.send(CH.createProfile, name, mode),
  deleteProfile: (id) => ipcRenderer.send(CH.deleteProfile, id),
  heightPx: (px) => ipcRenderer.send(CH.uiHeight, px),
  openMenu: () => ipcRenderer.send(CH.openMenu),
  extensionOpenCall: (uid) => ipcRenderer.send(CH.extFromHeader, uid),
  pinExtension: (uid, pinIt) => ipcRenderer.send(CH.extPin, uid, pinIt),
  extensionPopupCall: (uid, placeSpot) => ipcRenderer.send(CH.extPopup, uid, placeSpot),
  toggleChat: () => ipcRenderer.send(CH.toggleChat),
  openBookmarks: () => ipcRenderer.send(CH.openBookmarks),
  togglePageTheme: () => ipcRenderer.send(CH.togglePageTheme),
  toggleSync: () => ipcRenderer.send(CH.toggleSync),
  openAi: (service) => ipcRenderer.send(CH.aiFromHeader, service),
  stopRecordingCall: () => ipcRenderer.send(CH.recStop),
  openWalletCall: () => ipcRenderer.send(CH.walletFromHeader),
  translatePage: () => ipcRenderer.send(CH.translatePage),
  onDownloadFlight: (cb) => { ipcRenderer.on(CH.downloadFlight, (_e, tt) => cb(tt)) },
  blockingForSite: (turnOff) => ipcRenderer.send(CH.siteBlocking, turnOff),
  networkSettings: () => ipcRenderer.send(CH.networkSettings),
  kind: () => ipcRenderer.sendSync(CH.lookSync),
  onLook: (cb) => { ipcRenderer.on(CH.kind, (_e, vv) => cb(vv)) },
  setLookValue: (vv) => ipcRenderer.send(CH.setLook, vv),
  headerReady: () => ipcRenderer.send(CH.headerReady),
  addressInput: (text, x, y, w) => ipcRenderer.send(CH.addressInput, text, x, y, w),
  addressHide: () => ipcRenderer.send(CH.addressHide),
  addressStep: (d) => ipcRenderer.send(CH.addressStep, d),
  addressChosen: () => ipcRenderer.invoke(CH.addressChosen),
  onAddressFocus: (cb) => { ipcRenderer.on(CH.focusAddress, () => cb()) },
  toggleDownloads: () => ipcRenderer.send(CH.toggleDownloads),
  resetZoom: () => ipcRenderer.send(CH.resetZoom),
  reorderTab: (id, index) => ipcRenderer.send(CH.tabReorder, id, index),
  moveTabOut: (id) => ipcRenderer.send(CH.tabMoveOut, id),
  windowUnderCursor: () => ipcRenderer.invoke(CH.underCursor),
  tabsMenu: (id, x, y) => ipcRenderer.send(CH.tabsMenuInfo, id, x, y),
  restoreSession: () => ipcRenderer.send(CH.sessionFromHeader),
  passwordReplyCall: (id, ok) => ipcRenderer.send(CH.passwordReply, id, ok),
  passwordChosenCall: (id, loginName) => ipcRenderer.send(CH.passwordChosen, id, loginName),
  pinReply: (url, how) => ipcRenderer.send(CH.pinReply, url, how),
  permissionReply: (id, ok) => ipcRenderer.send(CH.permissionReply, id, ok),
  onToast: (cb) => { ipcRenderer.on(CH.toast, (_e, tt) => cb(tt)) },
  selectProfileCall: (id) => ipcRenderer.send(CH.selectProfile, id),
  dotColors: (id) => ipcRenderer.send(CH.dotChannel, id),
  onHeaderEdit: (cb) => { ipcRenderer.on(CH.headerEditNow, () => cb()) },
  onState: (cb) => {
    ipcRenderer.on(CH.state, (_e, s: TabsState) => cb(s))
  },
}

contextBridge.exposeInMainWorld('silas', api)

// Window theme: we set it on :root before the first frame and listen for changes (shared/theme.ts)
import type { Theme } from '../shared/theme'
import { applyTheme } from '../shared/theme-apply'
let theme: Theme = ipcRenderer.sendSync(CH.themeSync)
const mediaBase: string = ipcRenderer.sendSync(CH.themeMedia) // file:// of the media folder: picture surfaces of the header and menu
const place = () => { if (document.documentElement) applyTheme(theme, document.documentElement, mediaBase) }
place()
document.addEventListener('DOMContentLoaded', place)
ipcRenderer.on(CH.theme, (_e, tt: Theme) => { theme = tt; place() })
