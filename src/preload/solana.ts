// The Solana provider for the page: Wallet Standard (that is how modern sites find wallets: Jupiter, Raydium, Magic Eden and everyone who
// uses wallet-adapter) and the old window.solana (for sites that still go into it directly). Goes into the page's MAIN world as a string,
// so it must be self-contained: no imports, no outside variables, only arguments, like eip1193.ts.
//
// WHAT THIS IS. There are no keys here. The site gives a transaction, we hand it to main (main/wallet.ts), it sends it over WalletConnect to the phone, the user
// confirms in their wallet (Phantom and others), and the signature comes back here. The link with the bridge is events with random names, as in eip1193.ts.
//
// WE DO NOT PRETEND TO BE PHANTOM. isPhantom stays false: sites that do phantom-specific things would break, and posing as someone else's
// wallet in a privacy browser is not allowed. Modern sites see us via Wallet Standard as "Silas Wallet".
//
// HONEST LIMITS. One network: mainnet. Sending (signAndSendTransaction) goes to a public Solana node through the profile proxy.
// It works with what the phone can sign: legacy and versioned (v0) transactions and messages.

export function solanaProvider(bridge: string, initialAddress: string): void {
  const w = window as unknown as Record<string, unknown>
  let number = 0
  const listeners: Record<string, Array<(dd: unknown) => void>> = {}
  const standardListeners: Array<(dd: { accounts: unknown[] }) => void> = []
  let address = initialAddress || ''
  let connected = !!address
  const randomToken = (): string => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('')

  // --- base58 and base64 without dependencies ---
  const ALPH = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
  const toBase58 = (bb: Uint8Array): string => {
    const digits: number[] = []
    for (const byte of bb) {
      let wrap = byte
      for (let i = 0; i < digits.length; i++) { wrap += digits[i] << 8; digits[i] = wrap % 58; wrap = (wrap / 58) | 0 }
      while (wrap > 0) { digits.push(wrap % 58); wrap = (wrap / 58) | 0 }
    }
    let ss = ''
    for (const byte of bb) { if (byte === 0) ss += '1'; else break }
    for (let i = digits.length - 1; i >= 0; i--) ss += ALPH[digits[i]]
    return ss
  }
  const fromBase58 = (ss: string): Uint8Array => {
    const bytes: number[] = []
    for (const ch of ss) {
      const v = ALPH.indexOf(ch)
      if (v < 0) return new Uint8Array(0)
      let wrap = v
      for (let i = 0; i < bytes.length; i++) { wrap += bytes[i] * 58; bytes[i] = wrap & 0xff; wrap >>= 8 }
      while (wrap > 0) { bytes.push(wrap & 0xff); wrap >>= 8 }
    }
    for (const ch of ss) { if (ch === '1') bytes.push(0); else break }
    return new Uint8Array(bytes.reverse())
  }
  const toB64 = (bb: Uint8Array): string => { let ss = ''; for (let i = 0; i < bb.length; i += 0x8000) ss += String.fromCharCode(...bb.subarray(i, i + 0x8000)); return btoa(ss) }
  const fromB64 = (ss: string): Uint8Array => { const rr = atob(ss), bb = new Uint8Array(rr.length); for (let i = 0; i < rr.length; i++) bb[i] = rr.charCodeAt(i); return bb }

  // --- bridge to main ---
  const ask = (method: string, par: unknown[]): Promise<Record<string, unknown>> => new Promise((done, miss) => {
    const uid = 's' + ++number + '-' + randomToken()
    const reply = (e: Event): void => {
      window.removeEventListener(bridge + uid, reply as EventListener)
      let rr: { result?: Record<string, unknown>; error?: { code: number; message: string } } = {}
      try { rr = JSON.parse(String((e as CustomEvent).detail ?? '{}')) } catch { /* the answer did not parse */ }
      if (rr.error) { const oo = new Error(rr.error.message) as Error & { code?: number }; oo.code = rr.error.code; miss(oo) } else done(rr.result ?? {})
    }
    window.addEventListener(bridge + uid, reply as EventListener)
    window.dispatchEvent(new CustomEvent(bridge + 'req', { detail: JSON.stringify({ uid, method, par }) }))
  })

  const call = (event: string, dd?: unknown): void => { for (const ff of listeners[event] ?? []) { try { ff(dd) } catch { /* the site's listener failed */ } } }
  const notifyStandard = (): void => { for (const ff of standardListeners.slice()) { try { ff({ accounts: wallet.accounts }) } catch { /* see above */ } } }

  // A "public key" object with what sites ask of it. The real PublicKey lives in the site's library and is unavailable to us.
  const key = (aa: string) => {
    const bytes = fromBase58(aa)
    return {
      toBase58: () => aa, toString: () => aa, toJSON: () => aa, toBytes: () => bytes.slice(), toBuffer: () => bytes.slice(),
      equals: (oo: { toBase58?: () => string } | null) => !!oo && typeof oo.toBase58 === 'function' && oo.toBase58() === aa,
    }
  }

  // A site transaction -> bytes. Legacy: serialize with incomplete signatures; versioned: serialize().
  type Tx = { serialize: (oo?: unknown) => Uint8Array; version?: unknown; constructor: { from?: (bb: Uint8Array) => unknown; deserialize?: (bb: Uint8Array) => unknown } }
  const toBytes = (tx: unknown): Uint8Array => {
    if (tx instanceof Uint8Array) return tx
    const tt = tx as Tx
    if (tt && typeof tt.serialize === 'function') return tt.version !== undefined ? tt.serialize() : tt.serialize({ requireAllSignatures: false, verifySignatures: false })
    throw new Error('Unsupported transaction object')
  }
  // Signed bytes -> an object of the same class the site gave (otherwise its library will not recognize the answer)
  const fromBytes = (original: unknown, bb: Uint8Array): unknown => {
    if (original instanceof Uint8Array) return bb
    const tt = original as Tx
    const KK = tt.constructor
    if (tt.version !== undefined && typeof KK.deserialize === 'function') return KK.deserialize(bb)
    if (typeof KK.from === 'function') return KK.from(bb)
    return bb
  }

  const signIt = async (tx: unknown): Promise<Uint8Array> => {
    const rr = await ask('sol_signTransaction', [toB64(toBytes(tx))])
    return fromB64(String(rr.transaction ?? ''))
  }

  const connectIt = async (): Promise<ReturnType<typeof key>> => {
    const rr = await ask('sol_connect', [])
    address = String(rr.address ?? '')
    connected = !!address
    return key(address)
  }

  const provider = {
    isSilas: true,
    isPhantom: false,
    get publicKey() { return address ? key(address) : null },
    get isConnected() { return connected },
    async connect(_opts?: unknown) {
      const publicKey = await connectIt()
      call('connect', publicKey); notifyStandard()
      return { publicKey }
    },
    async disconnect() { address = ''; connected = false; call('disconnect'); notifyStandard() },
    async signTransaction(tx: unknown) { return fromBytes(tx, await signIt(tx)) },
    async signAllTransactions(txs: unknown[]) { const output: unknown[] = []; for (const tx of txs) output.push(fromBytes(tx, await signIt(tx))); return output },
    async signMessage(message: Uint8Array, _display?: unknown) {
      const rr = await ask('sol_signMessage', [toB64(message)])
      return { signature: fromB64(String(rr.signature ?? '')), publicKey: key(address) }
    },
    async signAndSendTransaction(tx: unknown, _opts?: unknown) {
      const rr = await ask('sol_signAndSend', [toB64(toBytes(tx))])
      return { signature: String(rr.signature ?? ''), publicKey: key(address) }
    },
    on(event: string, cb: (dd: unknown) => void) { (listeners[event] ??= []).push(cb); return provider },
    once(event: string, cb: (dd: unknown) => void) { const once = (dd: unknown): void => { provider.off(event, once); cb(dd) }; return provider.on(event, once) },
    off(event: string, cb: (dd: unknown) => void) { listeners[event] = (listeners[event] ?? []).filter((ff) => ff !== cb); return provider },
    removeListener(event: string, cb: (dd: unknown) => void) { return provider.off(event, cb) },
    removeAllListeners(event?: string) { if (event) delete listeners[event]; else for (const kk of Object.keys(listeners)) delete listeners[kk]; return provider },
  }

  // --- Wallet Standard ---
  const ICON = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+PHJlY3Qgd2lkdGg9IjY0IiBoZWlnaHQ9IjY0IiByeD0iMTQiIGZpbGw9IiMwYjBiMTEiLz48dGV4dCB4PSIzMiIgeT0iNDQiIGZvbnQtZmFtaWx5PSJzYW5zLXNlcmlmIiBmb250LXNpemU9IjM2IiBmb250LXdlaWdodD0iNzAwIiBmaWxsPSIjZjJmMmY1IiB0ZXh0LWFuY2hvcj0ibWlkZGxlIj5TPC90ZXh0Pjwvc3ZnPg=='
  const ACCOUNT_FEATURES = ['solana:signTransaction', 'solana:signAndSendTransaction', 'solana:signMessage']
  const bill = () => ({ address: address, publicKey: fromBase58(address), chains: ['solana:mainnet'], features: ACCOUNT_FEATURES, label: 'Silas' })
  const versions = ['legacy', 0]
  const wallet = {
    version: '1.0.0',
    name: 'Silas Wallet',
    icon: ICON,
    chains: ['solana:mainnet'],
    get accounts() { return address ? [bill()] : [] },
    features: {
      'standard:connect': { version: '1.0.0', connect: async () => { await provider.connect(); return { accounts: wallet.accounts } } },
      'standard:disconnect': { version: '1.0.0', disconnect: async () => { await provider.disconnect() } },
      'standard:events': {
        version: '1.0.0',
        on: (event: string, cb: (dd: { accounts: unknown[] }) => void) => {
          if (event === 'change') standardListeners.push(cb)
          return () => { const i = standardListeners.indexOf(cb); if (i >= 0) standardListeners.splice(i, 1) }
        },
      },
      'solana:signTransaction': {
        version: '1.0.0', supportedTransactionVersions: versions,
        signTransaction: async (...inputs: Array<{ transaction: Uint8Array }>) => { const output = []; for (const vv of inputs) output.push({ signedTransaction: await signIt(vv.transaction) }); return output },
      },
      'solana:signAndSendTransaction': {
        version: '1.0.0', supportedTransactionVersions: versions,
        signAndSendTransaction: async (...inputs: Array<{ transaction: Uint8Array }>) => {
          const output = []
          for (const vv of inputs) { const rr = await ask('sol_signAndSend', [toB64(vv.transaction)]); output.push({ signature: fromBase58(String(rr.signature ?? '')) }) }
          return output
        },
      },
      'solana:signMessage': {
        version: '1.0.0',
        signMessage: async (...inputs: Array<{ message: Uint8Array }>) => {
          const output = []
          for (const vv of inputs) { const rr = await ask('sol_signMessage', [toB64(vv.message)]); output.push({ signedMessage: vv.message, signature: fromB64(String(rr.signature ?? '')) }) }
          return output
        },
      },
    },
  }

  // Events from main: the user unlinked the phone or changed the account
  window.addEventListener(bridge + 'event', (e: Event) => {
    let ss: { nameText?: string; data?: unknown } = {}
    try { ss = JSON.parse(String((e as CustomEvent).detail ?? '{}')) } catch { return }
    if (ss.nameText !== 'solChanged') return
    const fresh = String(ss.data ?? '')
    if (fresh === address) return
    address = fresh
    connected = !!fresh
    if (fresh) call('accountChanged', key(fresh)); else call('disconnect')
    notifyStandard()
  })

  try { Object.defineProperty(w, 'solana', { value: provider, configurable: true, writable: true }) } catch { w.solana = provider }

  const register = (api: { register: (...kk: unknown[]) => void }): void => { try { api.register(wallet) } catch { /* the app refused */ } }
  try { window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: register })) } catch { /* the window does not allow it */ }
  try { window.addEventListener('wallet-standard:app-ready', (e) => { register((e as CustomEvent).detail) }) } catch { /* the window does not allow it */ }
}
