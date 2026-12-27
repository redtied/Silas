// Real bundled Wireproxy, synthetic keys, and a loopback-only UDP peer which
// deliberately never acknowledges WireGuard. No system adapter, real tunnel,
// public VPN server, or user's account/profile is touched.
import { app } from 'electron'
import { createSocket } from 'node:dgram'
import { generateKeyPairSync } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { once } from 'node:events'
import { type ChildProcess } from 'node:child_process'
import assert from 'node:assert/strict'
import { Vpn } from '../src/main/vpn'
import { openVault } from '../src/main/vault'

const userData = process.argv[2]
if (!userData || !userData.includes('silas-vpn-check-')) throw new Error('Isolated test data path required')
mkdirSync(userData, { recursive: true })
app.setPath('userData', userData)
app.commandLine.appendSwitch('no-proxy-server')
app.commandLine.appendSwitch('disable-background-networking')
const udp = createSocket('udp4')
let initiated = 0
udp.on('message', (message) => { if (message.length === 148 && message.readUInt32LE(0) === 1) initiated++ })
const vaultFolder = join(userData, 'vpn')
mkdirSync(vaultFolder)
const old = join(vaultFolder, 'run-900-00000000-0000-4000-8000-000000000001.conf')
const sentinel = join(vaultFolder, 'unrelated.txt')
writeFileSync(old, 'synthetic crash residue')
writeFileSync(sentinel, 'keep')

function keys() {
  const pair = generateKeyPairSync('x25519')
  return {
    private: pair.privateKey.export({ type: 'pkcs8', format: 'der' }).subarray(-32).toString('base64'),
    public: pair.publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('base64'),
  }
}
const testConfig = (port: number): string => {
  const local = keys()
  const remote = keys()
  return `[Interface]\nPrivateKey = ${local.private}\nAddress = 10.221.0.2/32\nDNS = 10.221.0.53\n[Peer]\nPublicKey = ${remote.public}\nAllowedIPs = 0.0.0.0/0\nEndpoint = 127.0.0.1:${port}\n`
}
const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms))
async function waitFor(test: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms
  while (Date.now() < end) { if (test()) return; await sleep(50) }
  throw new Error('VPN bench condition timed out')
}
type Tunnel = { process2: ChildProcess; port: number; ready: boolean }
const ownTunnels = (vpn: Vpn): Map<number, Tunnel> => (vpn as unknown as { tunnels: Map<number, Tunnel> }).tunnels
const generated = () => readdirSync(vaultFolder).filter((name) => name.startsWith('run-'))
const terminated = (process: ChildProcess) => process.exitCode !== null || process.signalCode !== null
let vpn: Vpn | undefined
let exitCode = 1
const overall = setTimeout(() => { vpn?.stopAll(); console.error('VPN bench timed out'); app.exit(1) }, 80000)
async function run(): Promise<void> {
  udp.bind(0, '127.0.0.1')
  await once(udp, 'listening')
  const port = udp.address().port
  assert.equal(await openVault(), true)
  vpn = new Vpn()
  assert.equal(vpn.hasHelper(), true, 'bundled Wireproxy not available')
  await vpn.load()
  assert.equal(existsSync(old), false)
  assert.equal(existsSync(sentinel), true)
  assert.deepEqual(vpn.add('QA one', testConfig(port)), { ok: true })
  assert.deepEqual(vpn.add('QA two', testConfig(port)), { ok: true })
  assert.ok(vpn.list().every((record) => !('config' in record)))

  const result1 = vpn.profilePort('QA one', 901).then(() => 'unexpected success', () => 'failed closed')
  await waitFor(() => initiated > 0)
  const first = ownTunnels(vpn).get(901)!
  assert.ok(first)
  assert.equal(first.ready, false)
  assert.equal(vpn.live().length, 0)
  await waitFor(() => generated().length === 0)
  assert.equal(await result1, 'failed closed')
  await waitFor(() => terminated(first.process2))
  assert.equal(ownTunnels(vpn).size, 0)
  assert.equal(vpn.live().length, 0)

  // Two callers on one profile share exactly one helper. Different profiles
  // have separate loopback ports/processes. Stopping either closes its own.
  const one = vpn.profilePort('QA one', 902).then(() => false, () => true)
  const same = vpn.profilePort('QA one', 902).then(() => false, () => true)
  const other = vpn.profilePort('QA two', 903).then(() => false, () => true)
  await waitFor(() => ownTunnels(vpn!).size === 2)
  const a = ownTunnels(vpn).get(902)!
  const b = ownTunnels(vpn).get(903)!
  assert.notEqual(a.port, b.port)
  assert.notEqual(a.process2.pid, b.process2.pid)
  assert.equal(vpn.live().length, 0)
  vpn.halt(902)
  assert.equal(ownTunnels(vpn).has(903), true)
  vpn.remove('QA two')
  assert.deepEqual(await Promise.all([one, same, other]), [true, true, true])
  await waitFor(() => terminated(a.process2) && terminated(b.process2))
  await waitFor(() => generated().length === 0)
  assert.equal(vpn.live().length, 0)
  assert.equal(ownTunnels(vpn).size, 0)
  assert.equal(existsSync(sentinel), true)
  console.log(JSON.stringify({
    wireproxy: 'actual helper sent local WireGuard initiation datagrams',
    noPeerResponse: 'failed closed, no ready tunnel reported',
    configCleanup: 'removed crash residue and plaintext before handshake completed, unrelated file preserved',
    concurrency: 'same profile uses one helper, distinct profiles separate',
    teardown: 'halt and config removal rejected pending calls and stopped both processes',
    authenticatedPeer: 'not tested: intentionally unresponsive loopback peer',
  }))
  exitCode = 0
}
void app.whenReady().then(run).catch((error) => console.error(error)).finally(() => {
  vpn?.stopAll()
  clearTimeout(overall)
  try { udp.close() } catch { /* not bound */ }
  app.exit(exitCode)
})
