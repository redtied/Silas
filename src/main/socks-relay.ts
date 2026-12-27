// Local relay for SOCKS5 WITH AUTHORIZATION. The trouble: Chromium cannot do SOCKS5 with a login and password: proxyRules accepts
// the address but authorization does not pass, and the app 'login' event does not come for SOCKS. So the browser goes to 127.0.0.1 without authorization,
// and we authorize with the provider ourselves (RFC 1929) and glue the sockets as is.
//  - we listen ONLY on 127.0.0.1 (not 0.0.0.0 and not ::): otherwise the whole local network would get a pass to the paid proxy;
//  - every incoming connection is checked: not loopback means dropped without an answer;
//  - we do not parse addresses and domains: the client's CONNECT and the provider's answer go straight through, DNS is resolved by the provider, not us;
//  - TCP CONNECT only; Chromium does not use UDP ASSOCIATE over SOCKS;
//  - the password lives only in this object's memory, neither it nor its length gets into logs and error texts.
import { createServer, connect, type Server, type Socket } from 'node:net'
import { tr } from '../shared/i18n'

export type ErrorKind = 'authorization' | 'net-reply' | 'ne-socks'
export class ProxyError extends Error {
  constructor(public kind: ErrorKind) { super(TEXT[kind]) }
}
export const TEXT: Record<ErrorKind, string> = {
  authorization: tr('m.socks-relay.proxyRejectedLoginPassword'),
  'net-reply': tr('m.socks-relay.proxyNotResponding'),
  'ne-socks': tr('m.socks-relay.notSocks5ProxyCheckType'),
}

interface Provider { host: string; port: number; login: string; password: string }
const LOOP = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const TIMEOUT_MS = 10_000

// Reads exactly n bytes from the socket (the remainder is left in the buffer for the next read)
function reader(s: Socket) {
  let buf = Buffer.alloc(0)
  let ended: Error | null = null
  let waiting: { n: number; ok: (b: Buffer) => void; fail: (e: Error) => void } | null = null
  const trying = () => { if (waiting && buf.length >= waiting.n) { const w = waiting; waiting = null; const rr = buf.subarray(0, w.n); buf = buf.subarray(w.n); w.ok(rr) } }
  s.on('data', (dd) => {
    if (buf.length + dd.length > 65536) { s.destroy(new Error('SOCKS handshake too large')); return }
    buf = Buffer.concat([buf, dd]); trying()
  })
  const failure = (e: Error) => { ended = e; if (waiting) { const w = waiting; waiting = null; w.fail(e) } }
  s.on('error', failure); s.on('end', () => failure(new Error('ended'))); s.on('close', () => failure(new Error('closed')))
  return {
    take: (n: number) => new Promise<Buffer>((ok, fail) => { if (ended) { fail(ended); return }; waiting = { n, ok, fail }; trying() }),
    remainder: () => { const oo = buf; buf = Buffer.alloc(0); return oo },
  }
}

// Connecting to the provider and authorization. Success is a ready socket that has passed RFC 1929, or an error of a clear kind.
async function authorize(pp: Provider, track?: (socket: Socket) => void): Promise<Socket> {
  const s = await new Promise<Socket>((ok, fail) => {
    const c = connect({ host: pp.host, port: pp.port, allowHalfOpen: true }) // a half closed by one side must not cut the other's answer
    track?.(c)
    const tt = setTimeout(() => { c.destroy(); fail(new ProxyError('net-reply')) }, TIMEOUT_MS)
    c.once('connect', () => { clearTimeout(tt); ok(c) })
    c.once('error', () => { clearTimeout(tt); fail(new ProxyError('net-reply')) })
    c.once('close', () => { clearTimeout(tt); fail(new ProxyError('net-reply')) })
  })
  const ch = reader(s)
  const stopFn = setTimeout(() => s.destroy(), TIMEOUT_MS) // a silent provider must not hang the startup
  try {
    s.write(Buffer.from([0x05, 0x01, 0x02])) // greeting: one method, login/password
    const oo = await ch.take(2).catch(() => { throw new ProxyError('net-reply') })
    if (oo[0] !== 0x05) throw new ProxyError('ne-socks')
    if (oo[1] === 0xff) throw new ProxyError('authorization')
    if (oo[1] === 0x02) {
      const ll = Buffer.from(pp.login, 'utf8'), pr = Buffer.from(pp.password, 'utf8')
      if (ll.length > 255 || pr.length > 255) throw new ProxyError('authorization')
      s.write(Buffer.concat([Buffer.from([0x01, ll.length]), ll, Buffer.from([pr.length]), pr]))
      const aa = await ch.take(2).catch(() => { throw new ProxyError('net-reply') })
      if (aa[0] !== 0x01) throw new ProxyError('ne-socks')
      if (aa[1] !== 0x00) throw new ProxyError('authorization')
    } else if (oo[1] !== 0x00) throw new ProxyError('ne-socks') // 0x00 means the provider lets in without authorization, that is fine too
    return s
  } catch (e) {
    s.destroy()
    throw e
  } finally {
    clearTimeout(stopFn)
    s.removeAllListeners('data') // the reader is no longer needed; after this the socket is glued with pipe
    s.pause() // until pipe is connected, bytes must not go into nothing
  }
}

export class Relay {
  private server: Server | null = null
  private readonly sockets = new Set<Socket>()
  port = 0
  // Called when, AFTER startup, the provider stopped accepting (for example the password was changed at the provider)
  onError: ((kind: ErrorKind) => void) | null = null

  // It comes up only after a successful trial authorization: if the password is not accepted we do not come up at all (we do not load the tab)
  static async launch(pp: Provider): Promise<Relay> {
    const p0 = await authorize(pp) // trial authorization
    p0.destroy()
    const rr = new Relay()
    await rr.listen(pp)
    return rr
  }

  private listen(pp: Provider): Promise<void> {
    return new Promise((ok, fail) => {
      // allowHalfOpen: the client closed ITS half (finished the request and sends no more): the tunnel must live while the answer is coming.
      // Without this Node closed the whole socket on the first FIN, and the server's answer did not arrive. Caught by the relay test bench.
      const srv = createServer({ allowHalfOpen: true }, (client) => void this.connection(client, pp))
      srv.once('error', fail)
      // Loopback only: 127.0.0.1, port 0: the system gives a free one
      srv.listen(0, '127.0.0.1', () => {
        this.server = srv
        this.port = (srv.address() as { port: number }).port
        ok()
      })
    })
  }

  private async connection(client: Socket, pp: Provider): Promise<void> {
    if (!client.remoteAddress || !LOOP.has(client.remoteAddress)) { client.destroy(); return } // not from loopback: no answer
    if (!this.server) { client.destroy(); return }
    this.track(client)
    const timer = setTimeout(() => client.destroy(), TIMEOUT_MS)
    client.on('error', () => client.destroy())
    const ch = reader(client)
    try {
      const gg = await ch.take(2)
      if (gg[0] !== 0x05) throw new Error(tr('m.socks-relay.notSocks5'))
      const methods = await ch.take(gg[1])
      if (!methods.includes(0x00)) throw new Error('Unsupported local SOCKS authentication')
      client.write(Buffer.from([0x05, 0x00]))
      const up = await authorize(pp, (socket) => this.track(socket))
      if (client.destroyed || !this.server) { up.destroy(); return }
      client.removeAllListeners('data')
      up.on('error', () => client.destroy()); client.on('error', () => up.destroy())
      client.on('close', () => up.destroy()); up.on('close', () => client.destroy())
      const excess = ch.remainder()
      if (excess.length) up.write(excess)
      client.pipe(up); up.pipe(client)
    } catch (e) {
      if (this.server && e instanceof ProxyError) this.onError?.(e.kind)
      client.destroy()
    } finally { clearTimeout(timer) }
  }

  private track(socket: Socket): void {
    this.sockets.add(socket)
    socket.once('close', () => this.sockets.delete(socket))
  }
  close(): void {
    const previous = this.server
    this.server = null
    previous?.close()
    // Closing a listening server alone leaves active and pending client sockets alive.
    for (const socket of this.sockets) socket.destroy()
  }
}

// For the proxy check: a trial authorization and that is all; the relay for the request is brought up separately
export const checkAuthorization = async (pp: Provider): Promise<void> => { (await authorize(pp)).destroy() }
