// A wallet in the browser WITHOUT extensions, via WalletConnect.
//
// WHY AT ALL. Wallet extensions (MetaMask, Phantom) do not work in Electron and will not: checked
// on bare Electron: Phantom's service worker is written as an ES module, and Chromium inside Electron does not
// register such at all; MetaMask's worker starts but falls over on the missing chrome.windows. This is an engine
// limitation and cannot be fixed from our code (see extensions.ts, with the proof). So the wallet in Silas
// is made differently and more honestly: the site sees an ordinary window.ethereum, and the user signs on their PHONE, in their own wallet.
//
// WHAT THIS GIVES AN ANTI-DETECT BROWSER. The private key does not live in the browser at all: there is nothing for a site or an extension to steal.
// The connection is separate per profile: one profile, one wallet, different profiles are not linked by a shared address.
//
// A BOUNDARY THAT MUST BE UNDERSTOOD. Signing and sending is done by the wallet on the phone: we sign NOTHING and see no keys.
// Read requests (balance, contract calls) are not served by the phone: we send them to a public node of
// the network, and they go through the profile proxy, not around it.
//
// IT IS ENABLED PER PROFILE AND OFF BY DEFAULT. The presence of window.ethereum is a noticeable sign: by it a site understands
// that the user has a wallet. Enabling that silently for all profiles is not allowed, it contradicts everything else in the
// browser. Enabled for a profile: that profile's sites see the wallet; not enabled: they see nothing.
import { net, type Session } from 'electron'
import { WalletStore } from './wallet-store'
import SignClient from '@walletconnect/sign-client'
import qrcode from 'qrcode-generator'
import { tr } from '../shared/i18n'
import { toBase58, fromBase58, insertSignature } from './solana-tx'

// The WalletConnect project key: substituted at build time from .env (scripts/build.mjs). It is public by nature:
// it lies in the code of any wallet; there is no secret in it. If empty, the wallet honestly says the connection is not configured.
declare const __SILAS_WC_PROJECT__: string
const PROJECT_KEY = typeof __SILAS_WC_PROJECT__ === 'string' ? __SILAS_WC_PROJECT__ : ''

// Nodes for READ requests. The phone does not serve them: a wallet signs, it does not go to the network for balances.
// We take public nodes without keys and go through the profile proxy. The user will be able to enter their own node later.
const NODES: Record<string, string> = {
  '0x1': 'https://ethereum-rpc.publicnode.com',
  '0x89': 'https://polygon-bor-rpc.publicnode.com',
  '0x38': 'https://bsc-rpc.publicnode.com',
  '0xa4b1': 'https://arbitrum-one-rpc.publicnode.com',
  '0xa': 'https://optimism-rpc.publicnode.com',
  '0x2105': 'https://base-rpc.publicnode.com',
  '0xa86a': 'https://avalanche-c-chain-rpc.publicnode.com',
  '0x64': 'https://gnosis-rpc.publicnode.com',
  '0xe708': 'https://linea-rpc.publicnode.com',
  '0x82750': 'https://scroll-rpc.publicnode.com',
  '0x144': 'https://mainnet.era.zksync.io',
  '0x13e31': 'https://blast-rpc.publicnode.com',
  '0x1388': 'https://rpc.mantle.xyz',
  '0x92': 'https://rpc.soniclabs.com',
}
/** Networks the panel supports and that we ask the wallet for beyond Ethereum: chainId -> name for the list. */
export const EVM_NETWORKS: Record<string, string> = { '0x1': 'Ethereum', '0x89': 'Polygon', '0x38': 'BNB Chain', '0xa4b1': 'Arbitrum', '0xa': 'Optimism', '0x2105': 'Base', '0xa86a': 'Avalanche', '0x64': 'Gnosis', '0xe708': 'Linea', '0x82750': 'Scroll', '0x144': 'zkSync Era', '0x13e31': 'Blast', '0x1388': 'Mantle', '0x92': 'Sonic' }
// What goes to the phone: everything that needs a key. The rest is reading, we do it ourselves.
const TO_PHONE = new Set([
  'personal_sign', 'eth_sign', 'eth_signTypedData', 'eth_signTypedData_v3', 'eth_signTypedData_v4',
  'eth_sendTransaction', 'eth_signTransaction', 'eth_sendRawTransaction',
])
const SESSION_METHODS = ['personal_sign', 'eth_sign', 'eth_signTypedData', 'eth_signTypedData_v4', 'eth_sendTransaction', 'eth_signTransaction']
const SESSION_EVENTS = ['chainChanged', 'accountsChanged']
const NODE_WAIT = 15_000
// Solana: one network (mainnet). The WalletConnect identifier is the first 32 characters of the genesis block hash. The node is public and rate limited,
// but for sending one signed transaction it is enough; we go through the profile proxy.
const SOL_CHAIN = 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp'
const SOL_NODE = 'https://api.mainnet-beta.solana.com'
const SOLANA_METHODS = ['solana_signTransaction', 'solana_signMessage', 'solana_signAndSendTransaction']

export interface WalletState {
  configured: boolean // there is a project key: without it the connection cannot be brought up
  linked: boolean
  address: string
  networkId: string // chainId in the form 0x...
  solAddress: string // the Solana address, if the phone gave it too (empty means the wallet supports only EVM)
  link: string // wc:... for the QR while we wait for the phone
  qr: string[] // the same link as a picture: rows of '0' and '1'. We draw the matrix here, as on the payment screen
  waiting: boolean // the QR is shown, we wait for confirmation on the phone
  sites: string[] // who in this profile has already asked the wallet
  trouble: string
}

interface Link2 {
  theme: string
  address: string
  networkId: string
  solAddress: string
  sites: Set<string>
}

export class Wallet {
  private client: SignClient | null = null
  private rising: Promise<SignClient | null> | null = null
  private links = new Map<number, Link2>()
  private pending = new Map<number, { link: string; cancel: () => void }>()
  private linking = new Map<number, symbol>()
  private retiring = 0
  private relayClosing: Promise<void> | null = null
  private troubles = new Map<number, string>()
  /** The profile state changed: the panel will redraw. Supplied by index.ts. */
  onChange: ((profile: number, previousSites?: ReadonlySet<string>) => void) | null = null
  allowed: (profile: number) => boolean = () => true

  approvedOrigin(profile: number, origin: string): boolean { return this.allowed(profile) && !!this.links.get(profile)?.sites.has(origin) }

  // The shared WalletConnect SDK relay is not routed by a Chromium partition.
  // Invalidate profile-facing access AND retire its SDK session/ongoing pairing
  // when protection is enabled; never initialize a new relay to do cleanup.
  enforceRouting(): void {
    for (const profile of this.linking.keys()) if (!this.allowed(profile)) this.linking.delete(profile)
    for (const [profile, pending] of this.pending) if (!this.allowed(profile)) { pending.cancel(); this.onChange?.(profile) }
    for (const [profile, link] of this.links) if (!this.allowed(profile)) {
      this.links.delete(profile); this.onChange?.(profile, link.sites)
      if (this.client) this.retireSession(this.client, link.theme)
    }
    if (this.client) this.closeIdleRelay(this.client)
  }
  private idle(): boolean { return !this.links.size && !this.pending.size && !this.linking.size && !this.retiring }
  private closeIdleRelay(client: SignClient): void {
    if (this.client !== client || !this.idle() || this.relayClosing || client.core.relayer.transportExplicitlyClosed) return
    this.relayClosing = Promise.resolve().then(async () => {
      if (this.client === client && this.idle()) await client.core.relayer.transportClose()
    }).catch(() => {}).finally(() => { this.relayClosing = null })
  }
  private retireSession(client: SignClient, topic: string): void {
    const reason = { code: 6000, message: 'profile routing changed' }
    this.retiring++
    void (async () => {
      // Teardown an already connected relay session using the SDK's normal
      // disconnect. Do not reconnect a closed relay just to send a notification.
      if (client.core.relayer.connected) {
        try { await client.disconnect({ topic, reason }); return } catch { /* local revocation below */ }
      }
      await client.session.delete(topic, reason).catch(() => {})
      await client.core.crypto.deleteSymKey(topic).catch(() => {})
    })().catch(() => {}).finally(() => { this.retiring--; this.closeIdleRelay(client) })
  }
  private retirePairing(client: SignClient, uri: string): void {
    const topic = /^wc:([0-9a-f]{64})@2\?/i.exec(uri)?.[1]
    if (!topic) { this.closeIdleRelay(client); return }
    const reason = { code: 6000, message: 'profile routing changed' }
    this.retiring++
    void (async () => {
      if (client.core.relayer.connected) {
        try { await client.core.pairing.disconnect({ topic }); return } catch { /* local revocation below */ }
      }
      await client.pairing.delete(topic, reason).catch(() => {})
      await client.core.crypto.deleteSymKey(topic).catch(() => {})
    })().catch(() => {}).finally(() => { this.retiring--; this.closeIdleRelay(client) })
  }
  configured(): boolean { return !!PROJECT_KEY }

  state(profile: number): WalletState {
    const ss = this.allowed(profile) ? this.links.get(profile) : undefined
    const aw = this.allowed(profile) ? this.pending.get(profile) : undefined
    return {
      configured: this.configured(),
      linked: !!ss,
      address: ss?.address ?? '',
      networkId: ss?.networkId ?? '0x1',
      solAddress: ss?.solAddress ?? '',
      link: aw?.link ?? '',
      qr: aw?.link ? matrix(aw.link) : [],
      waiting: !!aw,
      sites: ss ? [...ss.sites] : [],
      trouble: this.allowed(profile) ? this.troubles.get(profile) ?? '' : tr('wc.protectedProfile'),
    }
  }

  /**
   * One client per app, and connections per profile. A separate client per profile would mean a separate storage and
   * a separate relay connection per profile: on 8 GB that is wasteful, and the separation is ours anyway:
   * by session topic, not by process.
   */
  private async raise(): Promise<SignClient | null> {
    if (this.client) return this.client
    if (!PROJECT_KEY) return null
    this.rising ??= WalletStore.open().then(storage => SignClient.init({
      projectId: PROJECT_KEY,
      // The name and address are shown to the user ON THE PHONE when they confirm the connection. We must not lie here: they must
      // see that they are connecting exactly with their own browser.
      metadata: { name: 'Silas', description: 'Silas · private browser', url: 'https://github.com/', icons: [] },
      storage,
    })).then((kk) => {
      this.client = kk
      // The wallet dropped from the phone side: the profile must see it, and not pretend the connection is alive
      kk.on('session_delete', ({ topic }) => this.forgetTopic(topic))
      kk.on('session_expire', ({ topic }) => this.forgetTopic(topic))
      kk.on('session_event', ({ topic, params }) => {
        const pair = [...this.links.entries()].find(([, ss]) => ss.theme === topic)
        if (!pair) return
        const [profile, ss] = pair
        if (params.event?.name === 'chainChanged') ss.networkId = toHex(params.event.data)
        if (params.event?.name === 'accountsChanged' && Array.isArray(params.event.data)) ss.address = String(params.event.data[0] ?? '').split(':').pop() ?? ss.address
        this.onChange?.(profile)
      })
      return kk
    }).catch((e) => {
      console.error('[wallet] client initialization failed')
      this.rising = null
      return null
    })
    return this.rising
  }

  private forgetTopic(theme: string): void {
    for (const [profile, ss] of this.links) if (ss.theme === theme) { this.links.delete(profile); this.onChange?.(profile, ss.sites) }
  }

  /**
   * Start the connection: we give the wc:... link (the panel draws it as a QR) and wait for confirmation on the phone.
   * It blocks nothing: the panel asks for the state and sees when the connection came up.
   */
  async link4(profile: number): Promise<{ link: string } | { error: string }> {
    if (!this.allowed(profile)) return { error: tr('wc.protectedProfile') }
    if (!this.configured()) return { error: tr('wc.noProject') }
    this.pending.get(profile)?.cancel()
    const attempt = Symbol()
    this.linking.set(profile, attempt)
    const current = () => this.allowed(profile) && this.linking.get(profile) === attempt
    const finish = () => { if (this.linking.get(profile) === attempt) this.linking.delete(profile) }
    const kk = await this.raise()
    if (!kk) { finish(); return { error: tr('wc.noLink') } }
    if (!current()) { finish(); this.closeIdleRelay(kk); return { error: tr('wc.protectedProfile') } }
    this.troubles.delete(profile)
    try {
      await this.relayClosing
      if (!current()) { finish(); this.closeIdleRelay(kk); return { error: tr('wc.protectedProfile') } }
      if (kk.core.relayer.transportExplicitlyClosed) await kk.core.relayer.transportOpen()
      if (!current()) { finish(); this.closeIdleRelay(kk); return { error: tr('wc.protectedProfile') } }
      const { uri, approval } = await kk.connect({
        requiredNamespaces: {
          eip155: { methods: SESSION_METHODS, chains: ['eip155:1'], events: SESSION_EVENTS },
        },
        optionalNamespaces: {
          // Networks beyond the first we request as NOT required: a wallet that supports only Ethereum would otherwise refuse entirely
          eip155: { methods: SESSION_METHODS, chains: Object.keys(EVM_NETWORKS).filter((hh) => hh !== '0x1').map((hh) => 'eip155:' + parseInt(hh.slice(2), 16)), events: SESSION_EVENTS },
          // Solana is optional too: a wallet without it will still connect (EVM), and Phantom will give both accounts
          solana: { methods: SOLANA_METHODS, chains: [SOL_CHAIN], events: [] },
        },
      })
      if (!uri || !current()) {
        finish()
        if (uri) this.retirePairing(kk, uri)
        // A proposal may have been accepted while the route was being changed.
        // Retire that newly returned SDK session rather than silently keeping it.
        void approval().then((sess) => this.retireSession(kk, sess.topic)).catch(() => {})
        this.closeIdleRelay(kk)
        return { error: tr(uri ? 'wc.protectedProfile' : 'wc.noLink') }
      }
      let alive = true
      const pending = { link: uri, cancel: () => {
        if (!alive) return
        alive = false; finish()
        if (this.pending.get(profile) === pending) this.pending.delete(profile)
        this.retirePairing(kk, uri)
      } }
      this.pending.set(profile, pending)
      // The panel must show the QR itself even when the connection was started not by the user with a button but by a site that asked for an account
      this.onChange?.(profile)
      void approval().then((sess) => {
        if (!alive || !current()) { this.retireSession(kk, sess.topic); return }
        finish()
        this.pending.delete(profile)
        const accounts2 = sess.namespaces.eip155?.accounts ?? []
        const first2 = String(accounts2[0] ?? '') // format eip155:1:0xabc...
        const parts = first2.split(':')
        const solAccount = String(sess.namespaces.solana?.accounts?.[0] ?? '') // format solana:5eykt...:<address>
        this.links.set(profile, { theme: sess.topic, address: parts[2] ?? '', networkId: toHex(parts[1] ?? '1'), solAddress: solAccount.split(':')[2] ?? '', sites: new Set() })
        console.log('[wallet] profile', profile, 'linked:', (parts[2] ?? '').slice(0, 10) + '…')
        this.onChange?.(profile)
      }).catch((e) => {
        if (!alive || !current()) return
        finish()
        this.pending.delete(profile)
        this.troubles.set(profile, e instanceof Error ? e.message.slice(0, 160) : tr('wc.refused'))
        this.onChange?.(profile)
        this.retirePairing(kk, uri)
      })
      return { link: uri }
    } catch (e) {
      finish()
      this.closeIdleRelay(kk)
      return { error: e instanceof Error ? e.message.slice(0, 160) : tr('wc.noLink') }
    }
  }

  /** The network for the profile's sites is chosen in the panel. false means the wallet is not linked or the network is not in the list. */
  selectNetwork(profile: number, networkId: string): boolean {
    const ss = this.links.get(profile)
    const target = toHex(networkId)
    if (!this.allowed(profile) || !ss || !EVM_NETWORKS[target]) return false
    ss.networkId = target
    this.onChange?.(profile)
    return true
  }

  /** Unlink the wallet from a profile: we close the session on the phone's side too. */
  async unlink(profile: number): Promise<void> {
    this.pending.get(profile)?.cancel()
    const ss = this.links.get(profile)
    this.links.delete(profile)
    this.troubles.delete(profile)
    this.onChange?.(profile, ss?.sites)
    if (!ss || !this.client) return
    try { await this.client.disconnect({ topic: ss.theme, reason: { code: 6000, message: 'user disconnected' } }) } catch { /* the session is already dead */ }
    this.closeIdleRelay(this.client)
  }

  /** The profile was deleted or the browser is closing. We do not break the session on the phone: the user may come back. */
  forget(profile: number): void {
    this.pending.get(profile)?.cancel()
    this.links.delete(profile)
    this.troubles.delete(profile)
  }

  /**
   * A page request (EIP-1193). Returns either a value or an error in the provider format: the page
   * must receive it AS AN ERROR, otherwise the site will wait for an answer forever.
   */
  async request(profile: number, origin: string, method: string, par: unknown[], ses: Session, authorize?: () => Promise<boolean>): Promise<{ result: unknown } | { error: { code: number; message: string } }> {
    const error = (code: number, message: string) => ({ error: { code, message } })
    if (!this.allowed(profile)) return error(4100, tr('wc.protectedProfile'))
    try { if (!/^https?:$/.test(new URL(origin).protocol) || new URL(origin).origin !== origin) return error(4100, 'Invalid requesting origin') }
    catch { return error(4100, 'Invalid requesting origin') }
    const ss = this.links.get(profile)
    if (method === 'eth_accounts') return { result: ss?.sites.has(origin) && ss.address ? [ss.address] : [] }
    if (method === 'eth_chainId') return { result: ss?.sites.has(origin) ? ss.networkId : '0x1' }
    if (method === 'net_version') return { result: String(parseInt((ss?.sites.has(origin) ? ss.networkId : '0x1').slice(2), 16)) }
    const connecting = method === 'eth_requestAccounts' || method === 'wallet_requestPermissions' || method === 'sol_connect'
    if (connecting) {
      if (method === 'wallet_requestPermissions' && (!par[0] || typeof par[0] !== 'object' || Array.isArray(par[0]) || !Object.hasOwn(par[0], 'eth_accounts') || Object.keys(par[0]).some(k => k !== 'eth_accounts'))) return error(-32602, 'Unsupported wallet permission request')
      if (!ss) { this.onLinkRequest?.(profile); return error(4100, 'Wallet is not connected: connect it in the Silas wallet panel') }
      if (!ss.sites.has(origin)) {
        if (!authorize || !await authorize() || this.links.get(profile) !== ss || !this.allowed(profile)) return error(4001, 'Wallet account access refused')
        ss.sites.add(origin)
        this.onChange?.(profile)
      }
      if (method === 'sol_connect') return this.solanaRequest(profile, ss, method, par, ses)
      if (method === 'wallet_requestPermissions') return { result: [{ parentCapability: 'eth_accounts' }] }
      return { result: ss.address ? [ss.address] : [] }
    }
    if (!ss || !ss.sites.has(origin)) return error(4100, 'Wallet access has not been approved for this site')
    if (method.startsWith('sol_')) return this.solanaRequest(profile, ss, method, par, ses)
    if (method === 'wallet_switchEthereumChain') {
      const target = toHex((par[0] as { chainId?: string })?.chainId ?? '0x1')
      if (!NODES[target]) return { error: { code: 4902, message: 'Unrecognized chain' } }
      if (ss) { ss.networkId = target; this.onChange?.(profile) }
      return { result: null }
    }
    if (TO_PHONE.has(method)) {
      if (!ss || !this.client) return { error: { code: 4100, message: 'Wallet is not connected' } }
      try {
        const result = await this.client.request({
          topic: ss.theme,
          chainId: 'eip155:' + parseInt(ss.networkId.slice(2), 16),
          request: { method: method, params: par },
        })
        return { result }
      } catch (e) {
        // A user's refusal on the phone is code 4001, sites understand it and show "you cancelled"
        const tt = e instanceof Error ? e.message : String(e)
        return { error: { code: /reject|denied|cancel/i.test(tt) ? 4001 : -32603, message: tt.slice(0, 200) } }
      }
    }
    // Everything else is reading. The phone does not do it, we go to a public node WITH THE PROFILE SESSION (so through
    // its proxy): otherwise a balance request would bypass the proxy and expose the real address.
    return this.node(ss?.networkId ?? '0x1', method, par, ses)
  }

  /**
   * Solana requests from the page (preload/solana.ts): sol_connect, sol_signTransaction, sol_signMessage, sol_signAndSend. We have no keys:
   * the transaction goes over WalletConnect to the phone, a signature (or an already signed transaction) comes back, and we assemble the answer for the page.
   */
  private async solanaRequest(profile: number, ss: Link2 | undefined, method: string, par: unknown[], ses: Session): Promise<{ result: unknown } | { error: { code: number; message: string } }> {
    const no = (code: number, message: string) => ({ error: { code, message } })
    if (method === 'sol_connect') {
      if (ss?.solAddress) return { result: { address: ss.solAddress } }
      if (ss) return no(4100, 'This wallet did not share a Solana account: connect a wallet that supports Solana (for example Phantom)')
      this.onLinkRequest?.(profile)
      return no(4100, 'Wallet is not connected: connect it in the Silas wallet panel')
    }
    if (!ss?.solAddress || !this.client) return no(4100, 'Wallet is not connected')
    const data = typeof par[0] === 'string' ? par[0] : ''
    if (!data) return no(-32602, 'bad params')
    const ask = async (method2: string, parameters: unknown): Promise<Record<string, unknown>> =>
      (await this.client!.request({ topic: ss.theme, chainId: SOL_CHAIN, request: { method: method2, params: parameters } })) as Record<string, unknown>
    try {
      if (method === 'sol_signMessage') {
        const rr = await ask('solana_signMessage', { message: toBase58(Buffer.from(data, 'base64')), pubkey: ss.solAddress })
        return { result: { signature: Buffer.from(fromBase58(String(rr.signature ?? ''))).toString('base64') } }
      }
      if (method === 'sol_signTransaction' || method === 'sol_signAndSend') {
        const original = Buffer.from(data, 'base64')
        const rr = await ask('solana_signTransaction', { transaction: data })
        // Wallets answer differently: Phantom and new ones with a ready signed transaction, old ones with a single signature. We assemble from what arrived.
        let ready2: Uint8Array | null = typeof rr.transaction === 'string' ? Buffer.from(rr.transaction, 'base64') : null
        const signature = typeof rr.signature === 'string' ? fromBase58(rr.signature) : null
        if (!ready2 && signature) ready2 = insertSignature(original, signature, fromBase58(ss.solAddress))
        if (!ready2) return no(-32603, 'Wallet did not return a signature')
        const readyB64 = Buffer.from(ready2).toString('base64')
        if (method === 'sol_signTransaction') return { result: { transaction: readyB64 } }
        const sending = await this.node('', 'sendTransaction', [readyB64, { encoding: 'base64', preflightCommitment: 'confirmed' }], ses, SOL_NODE)
        if ('error' in sending) return sending
        return { result: { signature: String(sending.result) } }
      }
      return no(-32601, 'Unsupported method')
    } catch (e) {
      const tt = e instanceof Error ? e.message : String(e)
      return no(/reject|denied|cancel/i.test(tt) ? 4001 : -32603, tt.slice(0, 200))
    }
  }

  /** The wallet panel must open itself when a site asked for an account and there is no connection. Supplied by the window. */
  onLinkRequest: ((profile: number) => void) | null = null

  private node(networkId: string, method: string, par: unknown[], ses: Session, nodeAddress?: string): Promise<{ result: unknown } | { error: { code: number; message: string } }> {
    const url = nodeAddress ?? NODES[networkId] ?? NODES['0x1']
    const bodyData = JSON.stringify({ jsonrpc: '2.0', id: Date.now() % 100000, method: method, params: par ?? [] })
    return new Promise((done) => {
      let closed = false
      const finish = (rr: { result: unknown } | { error: { code: number; message: string } }) => { if (!closed) { closed = true; done(rr) } }
      const req = net.request({ method: 'POST', url, session: ses, useSessionCookies: false })
      req.setHeader('Content-Type', 'application/json')
      const timer = setTimeout(() => { try { req.abort() } catch { /* already */ } finish({ error: { code: -32603, message: 'RPC timeout' } }) }, NODE_WAIT)
      timer.unref?.()
      req.on('response', (oo) => {
        const chunks: Buffer[] = []
        oo.on('data', (dd) => chunks.push(dd))
        oo.on('end', () => {
          clearTimeout(timer)
          try {
            const j = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { result?: unknown; error?: { code?: number; message?: string } }
            if (j.error) finish({ error: { code: j.error.code ?? -32603, message: String(j.error.message ?? 'RPC error').slice(0, 200) } })
            else finish({ result: j.result })
          } catch { finish({ error: { code: -32603, message: 'Bad RPC answer' } }) }
        })
        oo.on('error', () => { clearTimeout(timer); finish({ error: { code: -32603, message: 'RPC error' } }) })
      })
      req.on('error', () => { clearTimeout(timer); finish({ error: { code: -32603, message: 'RPC unreachable' } }) })
      req.write(bodyData)
      req.end()
    })
  }
}

/** The wc:... link into a QR matrix as rows of '0' and '1', exactly as on the payment screen: the page draws it, we compute it. */
function matrix(link: string): string[] {
  try {
    const q = qrcode(0, 'M')
    q.addData(link)
    q.make()
    const n = q.getModuleCount(), output: string[] = []
    for (let r = 0; r < n; r++) { let ss = ''; for (let c = 0; c < n; c++) ss += q.isDark(r, c) ? '1' : '0'; output.push(ss) }
    return output
  } catch { return [] }
}

/** A network number into the 0x... form: wallets send a number, a string and "eip155:137". */
function toHex(vv: unknown): string {
  const ss = String(vv ?? '').trim()
  if (/^0x[0-9a-f]+$/i.test(ss)) return ss.toLowerCase()
  const n = Number(ss.includes(':') ? ss.split(':').pop() : ss)
  return Number.isFinite(n) && n > 0 ? '0x' + n.toString(16) : '0x1'
}
