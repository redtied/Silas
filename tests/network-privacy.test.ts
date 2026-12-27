import { test } from 'node:test'
import assert from 'node:assert/strict'
import { endpointRule, profileProxy, isProxyRoute, matchingProxyAuth, rememberProfileRtc, applyKnownProfileRtc, configureProfileRoute, profileTrafficReady } from '../src/main/proxy-routing'
import { parseConfig } from '../src/main/vpn'
import { modelEndpoint } from '../src/main/service-endpoint'
import { Relay } from '../src/main/socks-relay'
import { createServer, createConnection, type Socket } from 'node:net'
import { once } from 'node:events'

test('only one valid proxy endpoint is accepted; malformed rules never become DIRECT', () => {
  assert.equal(endpointRule('socks5', 'proxy.example', 1080), 'socks5://proxy.example:1080')
  assert.equal(endpointRule('http', '::1', 8080), 'http://[::1]:8080')
  assert.equal(endpointRule('http', '[2001:db8::1]', 8080), 'http://[2001:db8::1]:8080')
  for (const host of ['', 'a,b', 'proxy:80;direct://', 'http://proxy', 'a;b', 'user@proxy', 'proxy /x']) {
    assert.throws(() => endpointRule('http', host, 8080))
  }
  for (const port of [0, -1, 65536, 1.2, NaN, '8080']) assert.throws(() => endpointRule('http', 'proxy.example', port))
  assert.throws(() => endpointRule('direct', 'proxy.example', 8080))
  assert.deepEqual(profileProxy('http://proxy.example:8080'), { mode: 'fixed_servers', proxyRules: 'http://proxy.example:8080', proxyBypassRules: '<-loopback>' })
})

test('explicit proxy resolution rejects direct and mixed fallbacks', () => {
  for (const route of ['DIRECT', 'PROXY localhost:80; DIRECT', '', 'DIRECT; SOCKS5 localhost:1080']) assert.equal(isProxyRoute(route), false)
  for (const route of ['PROXY localhost:80', 'SOCKS5 127.0.0.1:1080', 'HTTPS proxy.example:443; SOCKS5 [::1]:1080']) assert.equal(isProxyRoute(route), true)
})

test('model endpoint chooses direct routing only for a parsed loopback host', () => {
  assert.deepEqual(modelEndpoint('http://localhost:11434/v1'), { url: 'http://localhost:11434/v1/chat/completions', local: true })
  assert.deepEqual(modelEndpoint('http://[::1]:11434/v1/'), { url: 'http://[::1]:11434/v1/chat/completions', local: true })
  assert.equal(modelEndpoint('https://remote.example/v1')?.local, false)
  for (const address of ['http://localhost:80@remote.example/v1', 'https://localhost:80@remote.example/v1', 'http://remote.example/v1', 'https://user:password@remote.example/v1', 'https://remote.example/v1?x=y']) assert.equal(modelEndpoint(address), null)
})

test('proxy credentials are never sent to website Basic authentication or a different proxy', () => {
  const pp = { type: 'http' as const, host: 'Proxy.example', port: 8080, login: 'user' }
  assert.equal(matchingProxyAuth(pp, { isProxy: false, host: 'proxy.example', port: 8080 }), false)
  assert.equal(matchingProxyAuth(pp, { isProxy: true, host: 'different.example', port: 8080 }), false)
  assert.equal(matchingProxyAuth(pp, { isProxy: true, host: 'proxy.example', port: 8081 }), false)
  assert.equal(matchingProxyAuth(pp, { isProxy: true, host: 'proxy.example', port: 8080 }), true)
})

test('all renderers in a protected session receive the WebRTC no-direct-UDP policy', () => {
  const ses = {} as Electron.Session
  const calls: string[] = []
  const wc = { session: ses, setWebRTCIPHandlingPolicy: (v: string) => calls.push(v) } as unknown as Electron.WebContents
  rememberProfileRtc(ses, false, { type: 'http', host: 'proxy.example', port: 8080 })
  applyKnownProfileRtc(wc)
  applyKnownProfileRtc(wc)
  rememberProfileRtc(ses, false, undefined)
  applyKnownProfileRtc(wc)
  assert.deepEqual(calls, ['disable_non_proxied_udp', 'disable_non_proxied_udp', 'default'])
})

test('WireGuard configs cannot introduce independently exposed wireproxy listeners', () => {
  const base = '[Interface]\nPrivateKey = test-key\nAddress = 10.1.1.2/32\n[Peer]\nPublicKey = public-key\nEndpoint = example.invalid:51820\n'
  assert.equal(typeof parseConfig(base), 'object')
  for (const section of ['Socks5', 'HTTP', 'TCPClientTunnel', 'TCPServerTunnel']) {
    assert.equal(typeof parseConfig(base + '\n[' + section + ']\nBindAddress = 0.0.0.0:1080\n'), 'string')
  }
  assert.equal(typeof parseConfig('WGConfig = some-other-file.conf\n' + base), 'string')
  assert.equal(typeof parseConfig(base.replace('test-key', '$SYNTHETIC_ENV_KEY')), 'string')
  assert.equal(typeof parseConfig(base.replace('Endpoint =', 'Endpoint = example.invalid:51821\nEndpoint =')), 'string')
  assert.equal(typeof parseConfig(base.replace('[Interface]', '#[Interface]')), 'string')
})

test('authenticated SOCKS relay forwards a domain untouched and closes all active or idle connections', { timeout: 10000 }, async () => {
  const providerSockets = new Set<Socket>()
  const domainRequests: string[] = []
  const server = createServer((socket) => {
    providerSockets.add(socket)
    socket.once('close', () => providerSockets.delete(socket))
    socket.on('error', () => {})
    let stage = 0
    let buffer = Buffer.alloc(0)
    socket.on('data', (chunk) => {
      buffer = Buffer.concat([buffer, chunk])
      if (stage === 0 && buffer.length >= 2 + buffer[1]) {
        buffer = buffer.subarray(2 + buffer[1]); stage = 1; socket.write(Buffer.from([5, 2]))
      }
      if (stage === 1 && buffer.length >= 2 + buffer[1] + 1) {
        const passwordLength = buffer[2 + buffer[1]]
        const total = 3 + buffer[1] + passwordLength
        if (buffer.length < total) return
        buffer = buffer.subarray(total); stage = 2; socket.write(Buffer.from([1, 0]))
      }
      if (stage === 2 && buffer.length >= 5 && buffer[3] === 3 && buffer.length >= 7 + buffer[4]) {
        domainRequests.push(buffer.subarray(5, 5 + buffer[4]).toString('ascii'))
        buffer = buffer.subarray(7 + buffer[4]); stage = 3
        socket.write(Buffer.from([5, 0, 0, 1, 127, 0, 0, 1, 0, 80]))
      }
      if (stage === 3 && buffer.length) { socket.write(buffer); buffer = Buffer.alloc(0) }
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = (server.address() as { port: number }).port
  let relay: Relay | undefined
  const clients: Socket[] = []
  try {
    relay = await Relay.launch({ host: '127.0.0.1', port, login: 'synthetic', password: 'synthetic' })
    const active = createConnection({ port: relay.port, host: '127.0.0.1' })
    const idle = createConnection({ port: relay.port, host: '127.0.0.1' })
    clients.push(active, idle)
    await Promise.all([once(active, 'connect'), once(idle, 'connect')])
    let data = once(active, 'data')
    active.write(Buffer.from([5, 1, 0]))
    assert.deepEqual((await data)[0], Buffer.from([5, 0]))
    const domain = Buffer.from('local-test.invalid')
    data = once(active, 'data')
    active.write(Buffer.concat([Buffer.from([5, 1, 0, 3, domain.length]), domain, Buffer.from([0, 80])]))
    assert.equal((await data)[0][1], 0)
    assert.deepEqual(domainRequests, ['local-test.invalid'])
    data = once(active, 'data')
    active.write('relay-test')
    assert.equal((await data)[0].toString(), 'relay-test')
    const closed = Promise.all([once(active, 'close'), once(idle, 'close')])
    relay.close()
    await closed
    assert.equal(active.destroyed, true)
    assert.equal(idle.destroyed, true)
  } finally {
    relay?.close()
    for (const socket of clients) socket.destroy()
    for (const socket of providerSockets) socket.destroy()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  }
})

test('optional profile service cannot use an unprepared, transitioning or stale route', async () => {
  let route='DIRECT'
  const ses={webRequest:{onBeforeRequest:()=>{}},closeAllConnections:async()=>{},
    setProxy:async (p:{proxyRules?:string})=>{route=p.proxyRules?'SOCKS5 127.0.0.1:8080':'DIRECT'},
    resolveProxy:async()=>route} as unknown as Electron.Session
  const old={}, next={}
  assert.equal(profileTrafficReady(ses,old),false)
  const preparing=configureProfileRoute(ses,null,true,old)
  assert.equal(profileTrafficReady(ses,old),false)
  await preparing
  assert.equal(profileTrafficReady(ses,old),true)
  assert.equal(profileTrafficReady(ses,next),false)
  const change=configureProfileRoute(ses,'socks5://127.0.0.1:8080',false,next)
  assert.equal(profileTrafficReady(ses,old),false)
  await change
  assert.equal(profileTrafficReady(ses,next),false)
  await configureProfileRoute(ses,'socks5://127.0.0.1:8080',true,next)
  assert.equal(profileTrafficReady(ses,next),true)
  assert.equal(profileTrafficReady(ses,old),false)
})
