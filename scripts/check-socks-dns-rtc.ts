// Real Chromium SOCKS domain forwarding, NetLog DNS events, and loopback STUN.
// The standalone app uses only synthetic names and does not print IP candidates.
import { app, BrowserWindow, netLog, session } from 'electron'
import { createServer, type Socket } from 'node:net'
import { createServer as createHTTPServer } from 'node:http'
import { createSocket, type Socket as DgramSocket } from 'node:dgram'
import { readFileSync, mkdtempSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { configureProfileRoute, rememberProfileRtc, applyKnownProfileRtc } from '../src/main/proxy-routing'

const dir = mkdtempSync(join(tmpdir(), 'silas-socks-dns-rtc-'))
app.setPath('userData', dir)
app.commandLine.appendSwitch('no-proxy-server')
app.commandLine.appendSwitch('disable-background-networking')
// QA only: Chromium normally excludes loopback from ICE gathering. Enabling
// it in this isolated test gives a reachable local STUN positive control.
// https://chromium.googlesource.com/chromium/src/+/856a71f370f5b1542471de0ffd7c77d15b211a0d/content/public/common/content_switches.cc
app.commandLine.appendSwitch('allow-loopback-in-peer-connection')
app.on('web-contents-created', (_e, wc) => applyKnownProfileRtc(wc))
app.on('window-all-closed', () => {})
const host = 'silas-socks-dns-test.invalid'
const domains: string[] = []
const sockets = new Set<Socket>()
const socks = createServer((socket) => {
  sockets.add(socket)
  socket.once('close', () => sockets.delete(socket))
  socket.on('error', () => {})
  let stage = 0
  let data = Buffer.alloc(0)
  socket.on('data', (chunk) => {
    data = Buffer.concat([data, chunk])
    if (stage === 0 && data.length >= 2 && data.length >= 2 + data[1]) {
      if (data[0] !== 5) { socket.destroy(); return }
      data = data.subarray(2 + data[1])
      stage = 1
      socket.write(Buffer.from([5, 0]))
    }
    if (stage === 1 && data.length >= 5) {
      const type = data[3]
      const length = type === 1 ? 10 : type === 4 ? 22 : type === 3 ? 7 + data[4] : 0
      if (!length || data[0] !== 5 || data[1] !== 1) { socket.destroy(); return }
      if (data.length < length) return
      if (type === 3) domains.push(data.subarray(5, 5 + data[4]).toString('ascii'))
      data = data.subarray(length)
      stage = 2
      socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 80]))
    }
    if (stage === 2 && data.includes('\r\n\r\n')) {
      const body = '<!doctype html><title>Synthetic SOCKS</title><body>SOCKS</body>'
      stage = 3
      socket.end(`HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`)
    }
  })
})
const stunSockets = new Set<DgramSocket>()
let directOriginRequests = 0
const origin = createHTTPServer((_req, res) => { directOriginRequests++; res.setHeader('content-type', 'text/html'); res.end('<!doctype html><title>Local test</title>') })
const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms))
async function gather(wc: Electron.WebContents, port: number): Promise<{ total: number; udp: number }> {
  return wc.executeJavaScript(`(async () => {
    const connection = new RTCPeerConnection({iceServers:[{urls:'stun:127.0.0.1:${port}'}]})
    let candidates={total:0,udp:0}
    connection.onicecandidate=(event) => {if(event.candidate){ candidates.total++; if(event.candidate.protocol==='udp') candidates.udp++ }}
    connection.createDataChannel('local-probe')
    try { await connection.setLocalDescription(await connection.createOffer()); await new Promise(resolve=>setTimeout(resolve,5000)); return candidates }
    finally { connection.close() }
  })()`)
}
async function observeStun(wc: Electron.WebContents) {
  const socket = createSocket('udp4')
  stunSockets.add(socket)
  let packets = 0, responses = 0
  socket.on('message', (message, remote) => {
    // RFC 5389 Binding Request, only from the actual loopback source.
    // Return a valid Binding Success with a loopback XOR-MAPPED-ADDRESS;
    // never print the candidate IPs or contact a public STUN service.
    if (remote.address !== '127.0.0.1' || message.length < 20 || message.readUInt16BE(0) !== 1 || message.readUInt32BE(4) !== 0x2112a442) return
    packets++
    const reply = Buffer.alloc(32)
    reply.writeUInt16BE(0x0101, 0)
    reply.writeUInt16BE(12, 2)
    message.copy(reply, 4, 4, 20)
    reply.writeUInt16BE(0x0020, 20)
    reply.writeUInt16BE(8, 22)
    reply[25] = 1
    reply.writeUInt16BE(remote.port ^ 0x2112, 26)
    reply.writeUInt32BE((0x7f000001 ^ 0x2112a442) >>> 0, 28)
    socket.send(reply, remote.port, remote.address, (error) => { if (!error) responses++ })
  })
  try {
    socket.bind(0, '127.0.0.1')
    await once(socket, 'listening')
    const candidates = await gather(wc, socket.address().port)
    await sleep(100)
    return { packets, responses, candidates }
  } finally { stunSockets.delete(socket); try { socket.close() } catch { /* not bound */ } }
}
let exit = 1
const overall = setTimeout(() => { console.error('SOCKS/DNS/RTC bench timed out'); app.exit(1) }, 45000)
async function run(): Promise<void> {
  socks.listen(0, '127.0.0.1')
  origin.listen(0, '127.0.0.1')
  await Promise.all([once(socks, 'listening'), once(origin, 'listening')])
  const socksPort = (socks.address() as { port: number }).port
  const pagePort = (origin.address() as { port: number }).port
  const ses = session.fromPartition('silas-socks-dns-rtc')
  const owner = {}
  const log = join(dir, 'netlog.json')
  await netLog.startLogging(log)
  await configureProfileRoute(ses, null, true, owner)
  rememberProfileRtc(ses, false, undefined)
  const direct = new BrowserWindow({ show: false, webPreferences: { session: ses, sandbox: true, contextIsolation: true } })
  await direct.loadURL(`http://127.0.0.1:${pagePort}/direct-rtc`)
  const directResult = await observeStun(direct.webContents)
  direct.destroy()
  assert.ok(directResult.packets > 0 && directResult.responses > 0, 'local STUN positive control failed')

  rememberProfileRtc(ses, true, undefined)
  const privateDirect = new BrowserWindow({ show: false, webPreferences: { session: ses, sandbox: true, contextIsolation: true } })
  await privateDirect.loadURL(`http://127.0.0.1:${pagePort}/direct-private-rtc`)
  assert.equal(privateDirect.webContents.getWebRTCIPHandlingPolicy(), 'disable_non_proxied_udp')
  const privateDirectResult = await observeStun(privateDirect.webContents)
  privateDirect.destroy()
  assert.equal(privateDirectResult.packets, 0, 'protected direct page sent UDP STUN')
  assert.equal(privateDirectResult.candidates.udp, 0)
  const directBeforeProxy = directOriginRequests

  const rule = `socks5://127.0.0.1:${socksPort}`
  await configureProfileRoute(ses, rule, true, owner)
  rememberProfileRtc(ses, false, { type: 'socks5', host: '127.0.0.1', port: socksPort })
  const result = await ses.fetch(`http://${host}/dns-probe`)
  assert.match(await result.text(), /SOCKS/)
  assert.ok(domains.includes(host), 'SOCKS CONNECT did not carry the unresolved domain')
  const protectedWindow = new BrowserWindow({ show: false, webPreferences: { session: ses, sandbox: true, contextIsolation: true } })
  await protectedWindow.loadURL(`http://127.0.0.1:${pagePort}/protected-rtc`)
  assert.equal(protectedWindow.webContents.getWebRTCIPHandlingPolicy(), 'disable_non_proxied_udp')
  const protectedResult = await observeStun(protectedWindow.webContents)
  assert.equal(protectedResult.packets, 0, 'protected page sent a direct local STUN packet')
  assert.equal(protectedResult.candidates.udp, 0)
  protectedWindow.webContents.setWindowOpenHandler(() => ({ action: 'allow', overrideBrowserWindowOptions: { show: false } }))
  const created = once(protectedWindow.webContents, 'did-create-window')
  await protectedWindow.webContents.executeJavaScript(`window.open('http://127.0.0.1:${pagePort}/protected-popup-rtc','local-qa-popup','width=350,height=350'); true`)
  const [popup] = await created as [BrowserWindow]
  if (popup.webContents.isLoading()) await once(popup.webContents, 'did-stop-loading')
  assert.equal(popup.webContents.session, ses)
  assert.equal(popup.webContents.getWebRTCIPHandlingPolicy(), 'disable_non_proxied_udp')
  const popupResult = await observeStun(popup.webContents)
  assert.equal(popupResult.packets, 0, 'protected popup sent a direct local STUN packet')
  assert.equal(popupResult.candidates.udp, 0)
  assert.equal(directOriginRequests, directBeforeProxy, 'protected HTTP page bypassed proxy')
  popup.destroy()
  protectedWindow.destroy()
  await netLog.stopLogging()
  const logData = JSON.parse(readFileSync(log, 'utf8')) as {
    constants: { logEventTypes: Record<string, number> };
    events: Array<{ type: number; phase: number; source?: { id: number }; params?: { host?: string; tasks?: number[] } }>
  }
  // Keep only count-based diagnostic output, not raw network log data.
  unlinkSync(log)
  const { HOST_RESOLVER_MANAGER_REQUEST: requestType, HOST_RESOLVER_MANAGER_TASK_SEQUENCE_CREATED: sequenceType } = logData.constants.logEventTypes
  let localCacheOnly = 0
  for (const [index, event] of logData.events.entries()) {
    if (event.type !== requestType || event.phase !== 1 || !event.params?.host?.includes(host)) continue
    // Chromium's network quality estimator may check whether a proxied host
    // is private using LOCAL_ONLY resolution. Source task enum: CACHE_LOOKUP=4,
    // HOSTS=9. This does not start a system resolver or a DNS transaction.
    // https://chromium.googlesource.com/chromium/src/net/+/d89fe1d3e7a12b8e1e1c1907c6b962d16bece2f8/dns/host_resolver_manager.h
    const tail = logData.events.slice(index + 1)
    const end = tail.findIndex((candidate) => candidate.type === requestType && candidate.phase === 2 && candidate.source?.id === event.source?.id)
    assert.ok(end >= 0, 'resolver request had no end event')
    const sequence = tail.slice(0, end).find((candidate) => candidate.type === sequenceType && candidate.source?.id === event.source?.id)
    assert.ok(sequence?.params?.tasks?.every((task) => task === 4 || task === 9), 'destination lookup included a non-local DNS task')
    localCacheOnly++
  }
  const networkDNS = new Set(Object.entries(logData.constants.logEventTypes).filter(([name]) => /DNS_TRANSACTION|HOST_RESOLVER_SYSTEM_TASK/.test(name)).map(([, id]) => id))
  assert.ok(!logData.events.some((event) => networkDNS.has(event.type) && JSON.stringify(event.params)?.includes(host)), 'outbound resolver event for SOCKS destination')
  console.log(JSON.stringify({
    socks: 'actual Chromium forwarded synthetic DNS name unchanged',
    netLog: 'no network DNS task for synthetic destination; cache/hosts-only checks: ' + localCacheOnly,
    stunDirectPackets: directResult.packets,
    stunDirectResponses: directResult.responses,
    stunPrivateDirectPackets: privateDirectResult.packets,
    stunProtectedPackets: protectedResult.packets,
    stunPopupPackets: popupResult.packets,
    directCandidateCount: directResult.candidates.total,
    directUdpCandidateCount: directResult.candidates.udp,
    protectedCandidateCount: protectedResult.candidates.total,
    protectedUdpCandidateCount: protectedResult.candidates.udp,
    stunEvidence: 'positive loopback UDP control, no non-proxied UDP in protected direct, proxied or popup renderer; QA-only loopback switch',
  }))
  exit = 0
}
void app.whenReady().then(run).catch((error) => console.error(error)).finally(() => {
  clearTimeout(overall)
  for (const socket of sockets) socket.destroy()
  socks.close()
  origin.closeAllConnections()
  origin.close()
  for (const stun of stunSockets) { try { stun.close() } catch { /* not bound */ } }
  app.exit(exit)
})
