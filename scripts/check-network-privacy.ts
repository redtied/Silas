// Isolated Electron test bench. Only loopback endpoints; no real profile or VPN,
// no third-party test service, and no system-network changes.
import { app, BrowserWindow, session } from 'electron'
import { createServer, type Server } from 'node:http'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { once } from 'node:events'
import { endpointRule, configureProfileRoute, attachGuardedFilter, isProxyRoute, rememberProfileRtc, applyKnownProfileRtc } from '../src/main/proxy-routing'

const dir = mkdtempSync(join(tmpdir(), 'silas-electron-net-'))
app.setPath('userData', dir)
app.commandLine.appendSwitch('no-proxy-server')
app.commandLine.appendSwitch('disable-background-networking')
app.on('web-contents-created', (_e, wc) => applyKnownProfileRtc(wc))
app.on('window-all-closed', () => {})

async function listen(server: Server, host: string): Promise<number> {
  server.listen(0, host)
  await once(server, 'listening')
  return (server.address() as { port: number }).port
}
const destinations: string[] = []
let directRequests = 0
const origin4 = createServer((_req, res) => { directRequests++; res.end('DIRECT') })
const origin6 = createServer((_req, res) => { directRequests++; res.end('DIRECT') })
const proxy = createServer((req, res) => {
  destinations.push(req.url ?? '')
  res.setHeader('content-type', 'text/html')
  res.end('<!doctype html><title>Proxy test</title><body>PROXY</body>')
})
const result: Record<string, unknown> = {}
let exit = 1
const overall = setTimeout(() => { console.error('Network bench timed out'); app.exit(1) }, 30000)

async function run(): Promise<void> {
  const p4 = await listen(origin4, '127.0.0.1')
  let p6 = 0
  try { p6 = await listen(origin6, '::1') } catch { result.ipv6 = 'loopback IPv6 unavailable' }
  const pp = await listen(proxy, '127.0.0.1')
  const ses = session.fromPartition('silas-network-bench')
  const config = { type: 'http' as const, host: '127.0.0.1', port: pp }
  const owner = {}
  await configureProfileRoute(ses, null, true, owner)
  assert.equal(await (await ses.fetch(`http://127.0.0.1:${p4}/direct-baseline`)).text(), 'DIRECT')
  assert.equal(directRequests, 1)
  directRequests = 0
  let filterCalls = 0
  attachGuardedFilter(ses, (details, callback) => {
    filterCalls++
    callback(details.url.includes('/blocked-by-filter') ? { cancel: true } : {})
  })
  const changing = configureProfileRoute(ses, endpointRule(config.type, config.host, config.port), true, owner)
  await ses.fetch(`http://127.0.0.1:${p4}/during-change`).then(async (r) => assert.match(await r.text(), /PROXY/), () => {})
  await changing
  const targets = [`http://127.0.0.1:${p4}/canary`, 'http://silas-local-test.invalid/domain']
  if (p6) targets.push(`http://[::1]:${p6}/ipv6`)
  for (const address of targets) {
    const route = await ses.resolveProxy(address)
    assert.ok(isProxyRoute(route), address + ' resolved as ' + route)
    assert.match(await (await ses.fetch(address, { signal: AbortSignal.timeout(3000) })).text(), /PROXY/)
    assert.ok(destinations.includes(address))
  }
  assert.equal(directRequests, 0)
  await assert.rejects(() => ses.fetch(`http://127.0.0.1:${p4}/blocked-by-filter`))
  assert.ok(filterCalls > 0)
  assert.ok(!destinations.some((d) => d.includes('blocked-by-filter')))
  result.requestGate = 'direct baseline works, transition protected, existing filter preserved'
  result.ipv4 = 'proxied'
  result.destinationDns = 'unresolved synthetic hostname forwarded to proxy'
  if (p6) result.ipv6 = 'proxied with no loopback bypass'
  rememberProfileRtc(ses, false, config)
  const main = new BrowserWindow({ show: false, webPreferences: { session: ses, sandbox: true, contextIsolation: true } })
  main.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { show: false } }))
  await main.loadURL(targets[0])
  assert.equal(main.webContents.getWebRTCIPHandlingPolicy(), 'disable_non_proxied_udp')
  const popupCreated = once(main.webContents, 'did-create-window')
  await main.webContents.executeJavaScript(`window.open(${JSON.stringify(targets[0])}, 'silas-net-popup', 'width=500,height=500'); true`)
  const [popup] = await popupCreated as [BrowserWindow]
  assert.equal(popup.webContents.session, ses)
  assert.equal(popup.webContents.getWebRTCIPHandlingPolicy(), 'disable_non_proxied_udp')
  result.webrtc = 'strict policy verified on main renderer and popup'
  popup.destroy()
  main.destroy()
  await new Promise<void>((resolve) => { proxy.close(() => resolve()); proxy.closeAllConnections() })
  await ses.closeAllConnections()
  for (const address of targets) {
    await assert.rejects(() => ses.fetch(address, { signal: AbortSignal.timeout(3000) }))
  }
  assert.equal(directRequests, 0)
  result.failedProxy = 'all requests refused; no direct traffic reached either origin'
  await configureProfileRoute(ses, 'socks5://127.0.0.1:1', false, owner)
  await assert.rejects(() => ses.fetch(`http://127.0.0.1:${p4}/closed-gate`))
  assert.equal(directRequests, 0)
  await configureProfileRoute(ses, null, true, owner)
  assert.equal(await (await ses.fetch(`http://127.0.0.1:${p4}/explicit-direct`)).text(), 'DIRECT')
  assert.equal(directRequests, 1)
  result.explicitDirect = 'restored only after deliberate change'
  console.log(JSON.stringify(result))
  exit = 0
}
void app.whenReady().then(run).catch((error) => console.error(error)).finally(() => {
  clearTimeout(overall)
  for (const server of [origin4, origin6, proxy]) { server.closeAllConnections(); server.close() }
  app.exit(exit)
})
