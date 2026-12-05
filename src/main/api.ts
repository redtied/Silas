// Local API (Pro): control the browser from your own scripts: open a profile, a tab, put to sleep, run a scenario.
//
// WHY. A person with forty profiles needs to drive the browser from their own code (a bat file, Python), without
// rewriting the browser itself. This is the "local API" from the plan.
//
// WHY NOT CDP OR PUPPETEER DIRECTLY. Puppeteer connects to Chromium's debug port, which is enabled only by
// a launch flag and gives FULL access to all pages, including our own and other profiles', with no token.
// Enabling that by default hands the browser to any process on the machine. So: our own small API with a token,
// and whoever needs exactly Puppeteer starts Silas with the debug flag themselves and knows what they're getting into. This is stated
// on screen: it is NOT CDP.
//
// HOW IT IS LOCKED DOWN:
//   - we listen only on 127.0.0.1, unreachable from the network;
//   - the token is required in the Authorization header (or X-Silas-Token). The token is born when enabled and visible only
//     in settings;
//   - requests with an Origin header are rejected: that means a PAGE in the browser is knocking, not a script. It cannot learn the
//     token itself, but a foreign site might guess it from an open window, so it's simpler to refuse all pages at once;
//   - off by default, turned on by the user in settings;
//   - request bodies are read up to 64 KB, we have nothing bigger to receive here.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes } from 'node:crypto'
import type { Settings } from './settings'
import { tr } from '../shared/i18n'

export interface ApiHooks {
  profiles(): Array<{ id: number; name: string; mode: string; alive2: boolean }>
  select(id: number): boolean
  tab(id: number, url: string): boolean
  putToSleep(id: number): Promise<boolean>
  scripts(): string[]
  launch(profile: number, nameText: string): Promise<{ ok: true; reply: string } | { error: string }>
  state(): { version: string; profilesCount: number; activeOne: number }
}

const DEFAULT_PORT = 18422

const BODY_TOO_LARGE = Symbol('body-too-large')

export class LocalApi {
  private server: Server | null = null
  private port = 0
  private hooks: ApiHooks | null = null
  constructor(private settings: Settings) {}

  connect(kk: ApiHooks): void { this.hooks = kk }

  state(): { enabled: boolean; port: number; token: string } {
    const nn = this.settings.get().api
    return { enabled: !!this.server, port: this.port || (nn?.port ?? DEFAULT_PORT), token: nn?.token ?? '' }
  }

  /** Enable. The token is created on first enable and we never change it ourselves: it may already be written into someone's script. */
  async enable(port?: number): Promise<{ ok: true; port: number; token: string } | { error: string }> {
    if (this.server) return { ok: true, port: this.port, token: this.state().token }
    const nn = this.settings.get().api
    const token = nn?.token || randomBytes(24).toString('base64url')
    const pp = Number.isInteger(port) && port! > 1024 && port! < 65536 ? port! : (nn?.port ?? DEFAULT_PORT)
    try {
      await new Promise<void>((okFlag, no) => {
        const s = createServer((q, o) => void this.request(q, o, token))
        s.on('error', no)
        s.listen(pp, '127.0.0.1', () => { this.server = s; this.port = pp; okFlag() })
      })
    } catch (e) {
      return { error: (e instanceof Error ? e.message : tr('m.api.portUse')).slice(0, 160) }
    }
    this.settings.set({ api: { turnOn: true, port: pp, token } })
    console.log('[api] enabled on 127.0.0.1:' + pp)
    return { ok: true, port: pp, token }
  }

  disable(): void {
    this.server?.close()
    this.server = null
    const nn = this.settings.get().api
    this.settings.set({ api: { turnOn: false, port: nn?.port ?? DEFAULT_PORT, token: nn?.token ?? '' } })
  }

  /** New token: if the old one leaked somewhere, the user changes it themselves. The server restarts in the process. */
  async changeToken(): Promise<{ token: string }> {
    const previous = !!this.server
    const nn = this.settings.get().api
    const token = randomBytes(24).toString('base64url')
    this.settings.set({ api: { turnOn: previous, port: nn?.port ?? DEFAULT_PORT, token } })
    if (previous) { this.disable(); await this.enable(nn?.port) }
    return { token }
  }

  /** At app start: if the user left the API enabled, bring it up again. */
  async onStart(): Promise<void> {
    const nn = this.settings.get().api
    if (nn?.turnOn) await this.enable(nn.port)
  }

  private async request(q: IncomingMessage, o: ServerResponse, token: string): Promise<void> {
    const reply = (code: number, bodyData: unknown) => {
      const tt = JSON.stringify(bodyData)
      o.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      o.end(tt)
    }
    try {
      // Pages have no business here: a script never has an Origin, a page always does
      if (q.headers.origin) { reply(403, { error: tr('m.api.requestsFromWebPagesNot') }); return }
      const given = (q.headers.authorization ?? '').replace(/^Bearer\s+/i, '') || String(q.headers['x-silas-token'] ?? '')
      if (!token || given !== token) { reply(401, { error: tr('m.api.tokenRequired') }); return }
      const kk = this.hooks
      if (!kk) { reply(503, { error: tr('m.api.browserNotReadyYet') }); return }
      const u = new URL(q.url ?? '/', 'http://127.0.0.1')
      const pathName = u.pathname.replace(/\/+$/, '') || '/'
      // Rate limit: a runaway script must not clog the main thread. At most 40 requests per second; above that, 429
      const now = Date.now()
      this.requests = this.requests.filter((tt) => now - tt < 1000)
      if (this.requests.length >= 40) { reply(429, { error: 'Too many requests: max 40 per second' }); return }
      this.requests.push(now)
      const bodyData = q.method === 'POST' ? await this.bodyData(q) : {}
      if (bodyData === BODY_TOO_LARGE) { reply(413, { error: 'Request body is too large (limit 64 KB)' }); return }

      if (pathName === '/' || pathName === '/state') { reply(200, kk.state()); return }
      if (pathName === '/profiles') { reply(200, { profiles: kk.profiles() }); return }
      if (pathName === '/skripty') { reply(200, { scripts: kk.scripts() }); return }

      const mm = /^\/profil\/(\d+)\/(tab|vybrat|usnut|skript)$/.exec(pathName)
      if (mm && q.method === 'POST') {
        const id = Number(mm[1])
        if (mm[2] === 'vybrat') { reply(200, { ok: kk.select(id) }); return }
        if (mm[2] === 'usnut') { reply(200, { ok: await kk.putToSleep(id) }); return }
        if (mm[2] === 'tab') {
          const url = String((bodyData as { url?: unknown }).url ?? '')
          if (!/^https?:\/\//i.test(url)) { reply(400, { error: tr('m.api.httpSAddressRequired') }); return }
          reply(200, { ok: kk.tab(id, url) })
          return
        }
        const nameText = String((bodyData as { nameText?: unknown }).nameText ?? '')
        reply(200, await kk.launch(id, nameText))
        return
      }
      reply(404, { error: tr('m.api.noSuchPath') })
    } catch (e) {
      reply(500, { error: (e instanceof Error ? e.message : 'error').slice(0, 200) })
    }
  }

  private requests: number[] = [] // timestamps of recent requests (for the rate limit)

  private bodyData(q: IncomingMessage): Promise<unknown> {
    return new Promise((okFlag) => {
      let ss = ''
      // A body that was too large used to drop the connection without a reply; now we read it to the end, discarding, and answer 413
      let tooMany = false
      q.on('data', (ch) => { if (tooMany) return; ss += ch; if (ss.length > 65536) { ss = ''; tooMany = true } })
      q.on('end', () => { if (tooMany) { okFlag(BODY_TOO_LARGE); return } try { okFlag(ss ? JSON.parse(ss) : {}) } catch { okFlag({}) } })
      q.on('error', () => okFlag({}))
    })
  }
}
