// Pro bridge: license and purchase. It answers only the settings window (settings.html) and only after sign-in by number: the preload of internal
// pages is one, everyone sees the bridge, but main checks the sender frame's address, which a page cannot forge.
// Never sent out to a page: the number, its hash, the order id and the key itself (except when the user pasted it into the field themselves).
import { type Vpn } from './vpn'
import type { Scripts } from './scripts'
import type { LocalApi } from './api'
import type { Chat } from './chat'
import { ipcMain, clipboard, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CH } from '../shared/ipc'
import type { KeyInputResult, PurchaseState, LicenseState } from '../shared/pro'
import type { License } from './license'
import type { Purchase } from './pay-order'
import { tr } from '../shared/i18n'

const PAGE = pathToFileURL(join(__dirname, '../startpage/settings.html')).href
// Chat lives in two places: in the Pro section of settings and in the side panel (startpage/chat.html). So its channels
// have two senders, while everything else in Pro still has one.
const CHAT_PAGE = pathToFileURL(join(__dirname, '../startpage/chat.html')).href
// The profile panel also asks for the LIST of VPN configs: it is now chosen in the same place as the proxy. We give it only
// the list (names and node addresses): no configs or keys in it, they never leave the page.
const PROFILE_PAGE = pathToFileURL(join(__dirname, '../startpage/profile.html')).href
const TICKER = /^[A-Z0-9]{2,10}$/

export function attachPro(
  license: License, purchase: Purchase, signedIn: () => boolean, windowProfile: (wc: WebContents) => number,
  vpn: Vpn, scripts: Scripts, api: LocalApi, chat: Chat,
  // Running a scenario in the ACTIVE page of the window whose settings were used: the window knows its tab, the bridge does not
  runScript: (from: WebContents, nameText: string) => Promise<{ ok: true; reply: string } | { error: string }>,
  chatEnabled: () => boolean = () => true,
): void {
  const isOurs = (e: IpcMainInvokeEvent) => signedIn() && (e.senderFrame?.url ?? '').split(/[?#]/)[0] === PAGE
  const chatOne = (e: IpcMainInvokeEvent) => {
    const u = (e.senderFrame?.url ?? '').split(/[?#]/)[0]
    return signedIn() && chatEnabled() && (u === PAGE || u === CHAT_PAGE)
  }
  const empty: LicenseState = { status: 'free', until: null, hasCheck: false, strangeDate: false }
  const foreign: PurchaseState = { configuredOk: false, purchaseOrder: null, error: 'source' }

  ipcMain.handle(CH.proLicense, (e) => (isOurs(e) ? license.state() : empty))
  ipcMain.handle(CH.proKey, (e, key: unknown): Promise<KeyInputResult> | KeyInputResult => (isOurs(e) && typeof key === 'string' ? license.enter(key.slice(0, 600)) : { error: 'source' }))
  // "Paste": main reads the clipboard and returns only what can look like a key by shape: the page does not need the rest of the clipboard
  ipcMain.handle(CH.proPaste, async (e) => {
    if (!isOurs(e)) return ''
    const tt = (await clipboard.readText()).replace(/[\s"'«»]/g, '').slice(0, 300)
    return /^[A-Za-z0-9_-]+$/.test(tt) ? tt : ''
  })
  ipcMain.handle(CH.proPurchase, (e) => (isOurs(e) ? purchase.state() : foreign))
  ipcMain.handle(CH.proMenu, (e) => (isOurs(e) ? purchase.menu(windowProfile(e.sender)) : { error: 'source' }))
  ipcMain.handle(CH.proCreate, (e, asset: unknown, network: unknown, plan: unknown) =>
    isOurs(e) && typeof asset === 'string' && TICKER.test(asset) && typeof network === 'string' && TICKER.test(network) && typeof plan === 'string' && /^[a-z0-9_-]{1,16}$/.test(plan)
      ? purchase.create(asset, network, plan, windowProfile(e.sender)) : foreign)
  ipcMain.handle(CH.proCheck, async (e) => (isOurs(e) ? purchase.state(await purchase.check()) : foreign))
  ipcMain.handle(CH.proForget, (e) => (isOurs(e) ? purchase.forget() : foreign))
  ipcMain.handle(CH.proCopy, (e, what: unknown) => (isOurs(e) ? purchase.copy(what) : false))

  // --- VPN: own WireGuard configs (main/vpn.ts) ---
  // A Pro feature, which is why it lives in this bridge. The list is returned WITHOUT configs: the private key does not go to the page.
  // The tunnel is no longer system-wide: it comes up inside the profile and lives while the profile has tabs (main/vpn.ts).
  // So "enabled" here means "which profile is going through this config right now", not the state of a Windows service.
  const isProVpn = async () => (await license.state()).status === 'pro'
  const vpnListAllowed = (e: IpcMainInvokeEvent) => {
    const u = (e.senderFrame?.url ?? '').split(/[?#]/)[0]
    return signedIn() && (u === PAGE || u === PROFILE_PAGE)
  }
  ipcMain.handle(CH.vpnList, async (e) => {
    if (!vpnListAllowed(e)) return { pro: false, client: '', list: [] }
    const live = vpn.live()
    const list = vpn.list().map((zz) => ({ ...zz, enabled: live.some((zh) => zh.nameText === zz.nameText) }))
    // "client" stays in the reply for the old page: it is now the path to our helper, not to a foreign client
    return { pro: await isProVpn(), client: vpn.hasHelper() ? 'wireproxy' : '', list }
  })
  ipcMain.handle(CH.vpnLive, (e) => (isOurs(e) ? vpn.live() : []))
  ipcMain.handle(CH.vpnAdd, async (e, nameText: unknown, config: unknown) => {
    if (!isOurs(e)) return { error: 'source' }
    if (!(await isProVpn())) return { error: tr('m.bridge-pro.proFeature') }
    return vpn.add(nameText, config)
  })
  ipcMain.handle(CH.vpnRemove, (e, nameText: unknown) => { if (isOurs(e)) vpn.remove(nameText) })

  // --- automation scenarios (main/scripts.ts) and the local API (main/api.ts) ---
  // A scenario is the user's own code in their own page, so the Pro gate stands on storing and running, not on reading
  ipcMain.handle(CH.scriptsList, (e) => (isOurs(e) ? scripts.all() : []))
  ipcMain.handle(CH.scriptSave, async (e, nameText: unknown, code: unknown) => {
    if (!isOurs(e)) return { error: 'source' }
    if (!(await isProVpn())) return { error: tr('m.bridge-pro.proFeature') }
    return scripts.write(nameText, code)
  })
  ipcMain.handle(CH.scriptRemove, (e, nameText: unknown) => { if (isOurs(e)) scripts.remove(nameText) })
  ipcMain.handle(CH.scriptRun, async (e, nameText: unknown) => {
    if (!isOurs(e)) return { error: 'source' }
    if (!(await isProVpn())) return { error: tr('m.bridge-pro.proFeature') }
    return runScript(e.sender, String(nameText ?? ''))
  })
  ipcMain.handle(CH.apiState, (e) => (isOurs(e) ? api.state() : { enabled: false, port: 0, token: '' }))
  ipcMain.handle(CH.apiEnable, async (e, turnOn: unknown, port: unknown) => {
    if (!isOurs(e)) return { error: 'source' }
    if (turnOn !== true) { api.disable(); return { ok: true } }
    if (!(await isProVpn())) return { error: tr('m.bridge-pro.proFeature') }
    return api.enable(Number.isInteger(port) ? (port as number) : undefined)
  })
  ipcMain.handle(CH.apiToken, async (e) => (isOurs(e) && (await isProVpn()) ? api.changeToken() : { error: 'source' }))

  // --- P2P chat on Nostr (main/chat.ts) ---
  // The private key goes out in exactly one way: "copy nsec", and even that via the clipboard in main, not in the reply
  ipcMain.handle(CH.chatState, async (e) => {
    if (!chatOne(e)) return null
    // Settings state and redraw are read-only; only entering the chat panel
    // establishes the relay connection (explicit contact actions can also connect).
    if ((e.senderFrame?.url ?? '').split(/[?#]/)[0] === CHAT_PAGE && await isProVpn() && chatOne(e)) void chat.connect()
    return chat.state()
  })
  ipcMain.handle(CH.chatKey, async (e) => (chatOne(e) && (await isProVpn()) ? chat.createKey() : { error: 'source' }))
  // nsec is entered ONLY in settings: a private key is no thing to paste in passing into a narrow side panel
  ipcMain.handle(CH.chatKeyEnter, async (e, nsec: unknown) => (isOurs(e) && (await isProVpn()) ? chat.enterKey(nsec) : { error: 'source' }))
  ipcMain.handle(CH.chatKeyCopy, (e) => {
    if (!isOurs(e)) return false
    const n = chat.privateNsec()
    if (!n) return false
    clipboard.writeText(n)
    return true
  })
  ipcMain.handle(CH.chatRelays, (e, list: unknown) => { if (isOurs(e)) chat.setRelays(list) })
  ipcMain.handle(CH.chatPeer, (e, npub: unknown) => (chatOne(e) ? chat.setPeer(npub) : { error: 'source' }))
  ipcMain.handle(CH.chatSend, async (e, text: unknown, to: unknown) => (chatOne(e) && (await isProVpn()) ? chat.submit(text, to) : { error: 'source' }))
  ipcMain.handle(CH.chatClear, (e) => { if (isOurs(e)) chat.clear() })
  // Our own npub to the clipboard: it is not a secret (it must be given to the other person), but main writes to the clipboard: we give pages no clipboard access
  ipcMain.handle(CH.chatNpub, (e) => {
    if (!chatOne(e)) return false
    const n = chat.state().npub
    if (!n) return false
    clipboard.writeText(n)
    return true
  })
  // List of contacts. We ask for Pro only where the network is used: the user may look at and sign their own people
  // even after the subscription ended, otherwise an expired key would take away access to their own correspondence.
  ipcMain.handle(CH.chatAdd, async (e, npub: unknown, nameText: unknown) => (chatOne(e) && (await isProVpn()) ? chat.addContact(npub, nameText) : { error: 'source' }))
  ipcMain.handle(CH.chatName, (e, npub: unknown, nameText: unknown) => { if (chatOne(e)) chat.rename(npub, nameText) })
  ipcMain.handle(CH.chatRemove, (e, npub: unknown) => { if (chatOne(e)) chat.deleteContact(npub) })
  ipcMain.handle(CH.chatSelect, (e, npub: unknown) => { if (chatOne(e)) chat.select(npub) })
}
