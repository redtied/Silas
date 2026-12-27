// The wallet provider for the page (EIP-1193 + EIP-6963). Goes into the page's MAIN world as a string, so it must
// be self-contained: no imports, no outside variables, only arguments.
//
// WHY SO AND NOT AN EXTENSION. Wallet extensions do not work in Electron (proved on bare Electron, see
// main/extensions.ts). Here the site gets the same window.ethereum, but behind it stands not a local key but a
// wallet on the phone via WalletConnect (main/wallet.ts). For the site there is no difference: it sees an ordinary provider.
//
// LINK WITH THE BRIDGE. The main world has no access to ipcRenderer, while preload lives in a separate world. We talk by events
// with RANDOM names (the same trick as the permission spoof): only our pair knows the name, and a site can neither
// eavesdrop on the answer nor forge it as the sender. We put STRINGS in detail: objects do not always
// survive cloning between worlds.

export function walletProvider(bridge: string, networkId: string, address: string): void {
  const w = window as unknown as Record<string, unknown>
  let requestNumber = 0
  const listeners: Record<string, Array<(dd: unknown) => void>> = {}
  let currentNetwork = networkId
  let currentAddress = address

  // Keep the helpers inside this provider: the function is serialized into the page world.
  const hex = (bytes: Uint8Array): string => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  const randomToken = (): string => hex(crypto.getRandomValues(new Uint8Array(16)))
  const randomProviderId = (): string => {
    // randomUUID is restricted to secure contexts; getRandomValues is also available on HTTP.
    if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    bytes[6] = (bytes[6] & 0x0f) | 0x40
    bytes[8] = (bytes[8] & 0x3f) | 0x80
    const id = hex(bytes)
    return [id.slice(0, 8), id.slice(8, 12), id.slice(12, 16), id.slice(16, 20), id.slice(20)].join('-')
  }

  const ask = (method: string, par: unknown[]): Promise<unknown> => new Promise((done, miss) => {
    const uid = 'r' + ++requestNumber + '-' + randomToken()
    const reply = (e: Event): void => {
      window.removeEventListener(bridge + uid, reply as EventListener)
      let rr: { result?: unknown; error?: { code: number; message: string } } = {}
      try { rr = JSON.parse(String((e as CustomEvent).detail ?? '{}')) } catch { /* the answer did not parse */ }
      if (rr.error) {
        const oo = new Error(rr.error.message) as Error & { code?: number }
        oo.code = rr.error.code
        miss(oo)
      } else done(rr.result)
    }
    window.addEventListener(bridge + uid, reply as EventListener)
    window.dispatchEvent(new CustomEvent(bridge + 'req', { detail: JSON.stringify({ uid, method, par }) }))
  })

  const provider = {
    isSilas: true,
    // We do not pretend to be MetaMask: sites that do MetaMask-specific things would break, and lying about
    // who we are is all the more not allowed in a privacy browser.
    isMetaMask: false,
    get chainId() { return currentNetwork },
    get networkVersion() { return String(parseInt(currentNetwork.slice(2), 16)) },
    get selectedAddress() { return currentAddress || null },
    async request(arg: { method: string; params?: unknown[] }): Promise<unknown> {
      const method = String(arg?.method ?? '')
      const par = Array.isArray(arg?.params) ? plainParams(arg.params) : []
      const result = await ask(method, par)
      if (method === 'eth_chainId' && typeof result === 'string') currentNetwork = result
      if ((method === 'eth_requestAccounts' || method === 'eth_accounts') && Array.isArray(result)) currentAddress = result[0] ? String(result[0]) : ''
      return result
    },
    on(event: string, cb: (dd: unknown) => void) { (listeners[event] ??= []).push(cb); return provider },
    once(event: string, cb: (dd: unknown) => void) {
      const once = (dd: unknown): void => { provider.removeListener(event, once); cb(dd) }
      return provider.on(event, once)
    },
    removeListener(event: string, cb: (dd: unknown) => void) {
      listeners[event] = (listeners[event] ?? []).filter((ff) => ff !== cb)
      return provider
    },
    removeAllListeners(event?: string) { if (event) delete listeners[event]; else for (const kk of Object.keys(listeners)) delete listeners[kk]; return provider },
    // Legacy stuff that ready libraries still use
    enable() { return provider.request({ method: 'eth_requestAccounts' }) },
    send(aa: unknown, bb?: unknown) {
      if (typeof aa === 'string') return provider.request({ method: aa, params: (bb as unknown[]) ?? [] })
      const zz = aa as { method: string; params?: unknown[] }
      if (typeof bb === 'function') return provider.sendAsync(zz, bb as (oo: unknown, rr?: unknown) => void)
      return provider.request(zz)
    },
    sendAsync(zz: { method: string; params?: unknown[]; id?: unknown; jsonrpc?: string }, cb: (oo: unknown, rr?: unknown) => void) {
      provider.request(zz).then(
        (result) => cb(null, { id: zz?.id, jsonrpc: '2.0', result: result }),
        (oo: Error & { code?: number }) => cb({ id: zz?.id, jsonrpc: '2.0', error: { code: oo.code ?? -32603, message: oo.message } }),
      )
    },
  }
  // We carry the parameters from the site as is, but through JSON: functions and proxies do not live between worlds
  function plainParams(pp: unknown[]): unknown[] { try { return JSON.parse(JSON.stringify(pp)) as unknown[] } catch { return [] } }

  const call = (event: string, dd: unknown): void => { for (const ff of listeners[event] ?? []) { try { ff(dd) } catch { /* the site's listener failed: not our trouble */ } } }

  // The main window and all frames: events from main arrive here over one channel
  window.addEventListener(bridge + 'event', (e: Event) => {
    let ss: { nameText?: string; data?: unknown } = {}
    try { ss = JSON.parse(String((e as CustomEvent).detail ?? '{}')) } catch { return }
    if (ss.nameText === 'chainChanged') { currentNetwork = String(ss.data ?? currentNetwork); call('chainChanged', currentNetwork) }
    else if (ss.nameText === 'accountsChanged') { const aa = Array.isArray(ss.data) ? ss.data : []; currentAddress = String(aa[0] ?? ''); call('accountsChanged', aa) }
    else if (ss.nameText === 'disconnect') { currentAddress = ''; call('accountsChanged', []); call('disconnect', {}) }
  })

  try {
    Object.defineProperty(w, 'ethereum', { value: provider, configurable: true, writable: true })
  } catch { w.ethereum = provider }

  // EIP-6963: modern sites do not touch window.ethereum directly but listen for provider announcements and let
  // the user choose. Without this we are simply absent from the wallet list.
  const info = {
    uuid: randomProviderId(),
    name: 'Silas Wallet',
    icon: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+PHJlY3Qgd2lkdGg9IjY0IiBoZWlnaHQ9IjY0IiByeD0iMTQiIGZpbGw9IiMwYjBiMTEiLz48dGV4dCB4PSIzMiIgeT0iNDQiIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiBmb250LXNpemU9IjM2IiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjZjJmMmY1IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj5TPC90ZXh0Pjwvc3ZnPg==',
    rdns: 'com.silas.browser',
  }
  const announce = (): void => { window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info: info, provider: provider }) })) }
  window.addEventListener('eip6963:requestProvider', announce)
  announce()
}
