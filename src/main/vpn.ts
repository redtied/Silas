// VPN in Pro is YOUR OWN CONFIG (BYO WireGuard), working INSIDE A PROFILE, like a proxy.
//
// WHY EXACTLY SO AND NOT OUR OWN VPN. Our own servers mean money every month and legal responsibility for other people's
// traffic; on the project budget that is impossible (plan.md, Pro section). So traffic does not go through us, and this is honestly
// written on the screen.
//
// WHY NOT A SYSTEM TUNNEL, AS IT USED TO BE. First we called an installed wireguard.exe, and it brought up the tunnel
// FOR THE WHOLE MACHINE. The owner said plainly: such a VPN is not needed here, it is needed as a PROXY REPLACEMENT, inside a profile, because
// not everyone has a proxy, but many have a VPN. And he is right: a machine-wide tunnel in an anti-detect browser is meaningless:
// all profiles immediately get the same IP, exactly what profiles are separated against.
//
// HOW IT IS DONE NOW. The tunnel is brought up IN USER SPACE, by its own process per profile, and given out
// as SOCKS5 on 127.0.0.1, and from there it is an ordinary profile proxy, with all the harness already written (fail-closed,
// IP check, zone spoof by country). No administrator rights are needed, the system network is not touched, each
// profile has its own tunnel and its own exit.
//
// WHAT BRINGS IT UP. A separate small helper vendor/wireproxy.exe (the wireproxy project, Go, MIT). We cannot have our own implementation of
// WireGuard: that is encryption, a Noise handshake and our own TCP/IP stack: months of work and
// exactly the case where our own cryptography is not acceptable (a project rule). The helper is started only on the profile's explicit
// choice, listens only on loopback and dies together with the profile's last tab.
//
// PRIVATE KEY. The whole config lies encrypted (safeStorage, DPAPI) in vpn.bin, like passwords. It never goes
// to the page: it sees only the name, the node address and that a key exists. The helper reads the config from a file, so the file
// is put in userData and deleted RIGHT after the start: it lives on disk for seconds, not for the whole run.
import { app } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer, createConnection } from 'node:net'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync } from 'node:fs'
import { readFile, writeFile, unlink, readdir, lstat } from 'node:fs/promises'
import { vaultAvailable, encrypt, decrypt, writeQueue } from './vault'
import { tr } from '../shared/i18n'
import { renameLegacyKeys } from '../shared/legacy-keys'

export interface VpnRecord {
  nameText: string // as the user named it (and how the tunnel service will be named)
  node: string // The Endpoint from the config: we do not hide it: it is a server address, not a secret
  address: string // The interface Address
  dns: string
  isAdded: number
}
interface Full extends VpnRecord { config: string }

const MAX = 20
// The helper binary is named per platform and architecture (see scripts/vendor-wireproxy.mjs); if it is missing the VPN honestly reports that.
const HELPER_NAME = process.platform === 'win32' ? 'wireproxy.exe' : process.platform === 'darwin' ? `wireproxy-${process.arch}` : 'wireproxy'
const NAME_OK = /^[A-Za-zА-Яа-я0-9 _-]{1,32}$/ // the tunnel service name: without paths and quotes

/** Config parsing. Returns fields to show or an error text: we will not guess for the user. */
export function parseConfig(text: string): { node: string; address: string; dns: string } | string {
  const tt = String(text ?? '')
  if (tt.length > 20000) return tr('m.vpn.configOver20KbNot')
  // Only a WireGuard configuration is accepted. Additional wireproxy listener
  // sections could bind a private tunnel to a non-loopback address.
  let section: Map<string, string> | undefined
  let device: Map<string, string> | undefined
  const peers: Array<Map<string, string>> = []
  for (const raw of tt.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#') || line.startsWith(';')) continue
    const heading = /^\[([^\]]+)\](?:\s*[#;].*)?$/.exec(line)?.[1]?.trim().toLowerCase()
    if (heading) {
      section = new Map()
      if (heading === 'interface' && !device && !peers.length) device = section
      else if (heading === 'peer' && device) peers.push(section)
      else return tr('m.vpn.noInterfacePeerSections')
      continue
    }
    const field = /^([A-Za-z][A-Za-z0-9]*)\s*=\s*(.*)$/.exec(line)
    // Wireproxy accepts root WGConfig (an arbitrary file path) and expands
    // values starting with "$" from the process environment. A pasted profile
    // must be self-contained. No duplicate/ambiguous key is accepted.
    if (!section || !field || field[2].startsWith('$') || section.has(field[1].toLowerCase())) return tr('m.vpn.noInterfacePeerSections')
    section.set(field[1].toLowerCase(), field[2].trim())
  }
  if (!device || !peers.length) return tr('m.vpn.noInterfacePeerSections')
  if (!device.get('privatekey')) return tr('m.vpn.interfaceHasNoPrivatekey')
  if (peers.some((peer) => !peer.get('publickey'))) return tr('m.vpn.peerHasNoPublickey')
  const node = peers.find((peer) => peer.get('endpoint'))?.get('endpoint') ?? ''
  if (!node) return tr('m.vpn.peerHasNoEndpointNowhere')
  return { node: node.slice(0, 120), address: (device.get('address') ?? '').slice(0, 120), dns: (device.get('dns') ?? '').slice(0, 120) }
}

const OWN_RUN_FILE = /^run-\d+-(?:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|[a-z0-9]{6,20})\.conf$/i
async function removeRunConfig(file: string): Promise<void> {
  for (let attempt = 0; attempt < 4; attempt++) {
    try { await unlink(file); return } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return
      await new Promise((resolve) => setTimeout(resolve, 100 * (attempt + 1)))
    }
  }
  console.error('[vpn] temporary configuration could not be removed')
}

export class Vpn {
  private file = join(app.getPath('userData'), 'vpn.bin')
  private folder = join(app.getPath('userData'), 'vpn')
  private data: Full[] | null = null
  private unreadable = false
  private enqueue = writeQueue('vpn.bin')

  available(): boolean { return vaultAvailable() }

  async load(): Promise<void> {
    this.data = []
    // A previous process may have crashed between creating and unlinking its
    // own temporary config. Only clean known generated files in this directory.
    try {
      const folder = await lstat(this.folder)
      if (folder.isDirectory() && !folder.isSymbolicLink()) {
        for (const entry of await readdir(this.folder, { withFileTypes: true })) {
          if (entry.isFile() && OWN_RUN_FILE.test(entry.name)) await removeRunConfig(join(this.folder, entry.name))
        }
      }
    } catch { /* a fresh installation has no VPN folder */ }
    try {
      if (!existsSync(this.file) || !this.available()) return
      const rr = await decrypt(await readFile(this.file))
      const j: unknown = renameLegacyKeys(JSON.parse(rr.text))
      // Files saved by intermediate builds called the fields name/added: accept them too
      if (Array.isArray(j)) for (const zz of j as Array<Record<string, unknown>>) { if (zz && zz.nameText === undefined && typeof zz.name === 'string') zz.nameText = zz.name; if (zz && zz.isAdded === undefined && typeof zz.added === 'number') zz.isAdded = zz.added }
      this.data = Array.isArray(j) ? j.filter((zz): zz is Full => !!zz && typeof zz.nameText === 'string' && typeof zz.config === 'string').slice(0, MAX) : []
      if (rr.reEncrypt) this.writeOut()
    } catch {
      this.data = []
      this.unreadable = true // the file exists but did not read: we do not overwrite it with an empty one, otherwise we would lose other people's configs
      console.error('[vpn] vpn.bin was not read')
    }
  }

  private everything(): Full[] { return (this.data ??= []) }

  private writeOut(): void {
    if (this.unreadable || !this.available()) return
    const snapshot = JSON.stringify(this.everything())
    void this.enqueue(async () => { await writeFile(this.file, await encrypt(snapshot)) })
  }

  /** The list WITHOUT configs: the private key never goes to the page. */
  list(): VpnRecord[] {
    return this.everything().map(({ nameText, node, address, dns, isAdded }) => ({ nameText, node, address, dns, isAdded }))
  }

  add(nameText: unknown, config: unknown): { ok: true } | { error: string } {
    if (!this.available()) return { error: tr('m.vpn.systemEncryptionUnavailableThereNowhere') }
    const ii = String(nameText ?? '').trim()
    if (!NAME_OK.test(ii)) return { error: tr('m.vpn.nameUp32LettersDigits') }
    if (this.everything().some((zz) => zz.nameText.toLowerCase() === ii.toLowerCase())) return { error: tr('m.vpn.nameAlreadyExists') }
    if (this.everything().length >= MAX) return { error: tr('m.vpn.donTStoreMoreThan', { MAX: String(MAX) }) }
    const rr = parseConfig(String(config ?? ''))
    if (typeof rr === 'string') return { error: rr }
    this.everything().push({ nameText: ii, ...rr, isAdded: Date.now(), config: String(config) })
    this.writeOut()
    return { ok: true }
  }

  remove(nameText: unknown): void {
    const ii = String(nameText ?? '')
    const was = this.everything().length
    this.data = this.everything().filter((zz) => zz.nameText !== ii)
    if (this.everything().length !== was) {
      this.writeOut()
      for (const [profile, name] of this.wanted) if (name === ii) {
        this.halt(profile)
        this.onFailure?.(profile, tr('m.vpn.configNotFound'))
      }
    }
  }

  /** Whether there is anything to bring up a tunnel with. If the file is missing, we honestly say so, rather than pretend the VPN works. */
  hasHelper(): boolean { return !!thisHelper() }

  /** Which profiles sit through a tunnel right now: the page shows this next to the config. */
  live(): Array<{ profile: number; nameText: string; port: number }> {
    return [...this.tunnels.entries()].filter(([, tt]) => tt.ready).map(([profile, tt]) => ({ profile, nameText: tt.nameText, port: tt.port }))
  }

  private tunnels = new Map<number, { nameText: string; port: number; process2: ChildProcess; ready: boolean }>()
  /** The tunnel fell on its own (the helper died, the config was not accepted): the window tells the user with a plate. Supplied by index.ts. */
  onFailure: ((profile: number, text: string) => void) | null = null

  /**
   * The SOCKS5 port for a profile: brings up the tunnel if not up yet and returns the port on 127.0.0.1.
   * If it throws, going through this profile is impossible; tabs stay with the closed door (fail-closed) and do not
   * go directly. This is the same rule as for a proxy: an empty page is better than an exposed home address.
   */
  // Several tabs of one profile ask for the port at once at launch. The second one used to see a tunnel that was already registered but not yet working and
  // got the port too early: its pages failed. Now all asking tabs wait for the same start.
  private starting = new Map<number, { nameText: string; promise: Promise<number> }>()
  /** Profiles that must have a tunnel (they have tabs): if the helper dies for itself, we bring it up again. */
  private wanted = new Map<number, string>()
  private generation = new Map<number, symbol>()
  /** The tunnel was brought up again after a fall: the window reloads the profile's tabs onto the new port. Supplied by index.ts. */
  onRestarted: ((profile: number) => void) | null = null
  /** Every restart attempt failed: the owner of the profile may switch it to another config (rotation). Supplied by index.ts. */
  onGaveUp: ((profile: number) => void) | null = null
  async profilePort(nameText: unknown, profile: number): Promise<number> {
    const ii = String(nameText ?? '')
    const pending = this.starting.get(profile)
    if (pending && pending.nameText === ii && this.wanted.get(profile) === ii) return pending.promise
    const active = this.tunnels.get(profile)
    if (!pending && active?.ready && active.nameText === ii && !active.process2.killed && active.process2.exitCode === null) return active.port
    this.halt(profile)
    const generation = Symbol()
    this.generation.set(profile, generation)
    this.wanted.set(profile, ii)
    const promise = this.bringUp(ii, profile, generation)
    this.starting.set(profile, { nameText: ii, promise })
    try { return await promise } finally { if (this.starting.get(profile)?.promise === promise) this.starting.delete(profile) }
  }

  private async bringUp(ii: string, profile: number, generation: symbol): Promise<number> {
    const current = () => this.generation.get(profile) === generation && this.wanted.get(profile) === ii
    const assertCurrent = () => { if (!current()) throw new Error('VPN operation cancelled') }
    const zz = this.everything().find((x) => x.nameText === ii)
    if (!zz) throw new Error(tr('m.vpn.configNotFound'))
    if (typeof parseConfig(zz.config) === 'string') throw new Error(tr('m.vpn.noInterfacePeerSections'))
    const exe = thisHelper()
    if (!exe) throw new Error(tr('m.vpn.noTunnelHelperVendorWireproxy'))

    const port = await freePort()
    assertCurrent()
    try { mkdirSync(this.folder, { recursive: true }) } catch { /* already exists */ }
    const folder = await lstat(this.folder)
    if (!folder.isDirectory() || folder.isSymbolicLink()) throw new Error(tr('m.vpn.tunnelDidNotComeUp'))
    assertCurrent()
    // The file name is random and short-lived: the private key is inside, and it has no business lying on disk
    const pathName = join(this.folder, `run-${profile}-${randomUUID()}.conf`)
    // We extend the user's config only with a [Socks5] section: their own lines are not touched at all
    const errors: string[] = []
    let process2: ChildProcess | undefined
    let started = false
    try {
      await writeFile(pathName, `${zz.config.trimEnd()}\n\n[Socks5]\nBindAddress = 127.0.0.1:${port}\n`, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
      assertCurrent()
      process2 = spawn(exe, ['-c', pathName], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      const child = process2
      child.stderr?.on('data', (dd) => { errors.push(String(dd)); if (errors.length > 40) errors.shift() })
      child.stdout?.on('data', (dd) => { errors.push(String(dd)); if (errors.length > 40) errors.shift() })
      const ended = new Promise<never>((_, reject) => {
        const down = () => {
          if (this.tunnels.get(profile)?.process2 === child) {
            this.tunnels.delete(profile)
            if (started && current()) {
              this.onFailure?.(profile, tr('m.vpn.vpnTunnelDiedProfileLeft'))
              void this.restartLater(profile, ii)
            }
          }
          reject(new Error('VPN helper stopped'))
        }
        child.once('error', down)
        child.once('exit', down)
      })
      const tunnel = { nameText: ii, port, process2: child, ready: false }
      this.tunnels.set(profile, tunnel)
      const alive = () => current() && this.tunnels.get(profile)?.process2 === child
      await Promise.race([waitPort(port, 8000, alive), ended])
      assertCurrent()
      // The helper has read and accepted the file before opening its socket.
      // No need to keep the private key plaintext during remote handshake retries.
      await removeRunConfig(pathName)
      // The helper listens at once, long before the WireGuard handshake is done: an open port is not a working tunnel. We wait for a real connection
      // THROUGH it (up to ~20 s), so that a tab is opened onto a tunnel that really passes traffic, not onto one that is still "getting up".
      await Promise.race([waitTunnel(port, 20_000, alive), ended])
      assertCurrent()
      if (child.exitCode !== null || child.killed) throw new Error('VPN helper stopped')
      started = true
      tunnel.ready = true
    } catch {
      if (process2 && this.tunnels.get(profile)?.process2 === process2) this.tunnels.delete(profile)
      try { process2?.kill() } catch { /* already stopped */ }
      const log = errors.join('')
      // The helper's own log is noise for a person: say what it MEANS. A handshake that never completes is the server not answering this config (it is offline, the config is
      // old, or the same config is in use on another device at the same moment: a WireGuard key can talk from one place at a time).
      if (/handshake did not complete/i.test(log)) throw new Error(tr('m.vpn.handshakeFailed'))
      // Helper output might include configuration fields. Never expose it to UI.
      throw new Error(tr('m.vpn.tunnelDidNotComeUp'))
    } finally {
      // We remove the file with the private key at once: the helper already read it at start
      await removeRunConfig(pathName)
    }
    console.log('[vpn] the profile tunnel', profile, '→ 127.0.0.1:' + port, '(' + ii + ')')
    return port
  }

  /** Shut down a profile's tunnel: the last tab closed, the profile was deleted or the config changed. */
  halt(profile: number): void {
    this.wanted.delete(profile)
    this.generation.delete(profile)
    this.starting.delete(profile)
    const tt = this.tunnels.get(profile)
    if (!tt) return
    this.tunnels.delete(profile)
    try { tt.process2.kill() } catch { /* already dead */ }
  }

  /** The helper died by itself while the profile still needs it: three tries with growing pauses, then the user sees the plate that already went out. */
  private async restartLater(profile: number, name: string): Promise<void> {
    for (const pause of [1500, 4000, 9000]) {
      await new Promise((r) => setTimeout(r, pause))
      if (this.wanted.get(profile) !== name || this.tunnels.has(profile)) return // halted meanwhile, or somebody already restarted it
      console.log('[vpn] the tunnel of profile', profile, 'fell: bringing it up again')
      try { await this.profilePort(name, profile); this.onRestarted?.(profile); return } catch { /* the next try */ }
    }
    this.onGaveUp?.(profile)
  }

  /** App exit: no helper must outlive the browser. */
  stopAll(): void { for (const pp of new Set([...this.tunnels.keys(), ...this.starting.keys(), ...this.wanted.keys()])) this.halt(pp) }
}

/**
 * Where the helper lies. In development vendor/ next to the project, in a built version in resources next to app.asar
 * (electron-builder puts it there via extraResources: an executable cannot be put inside the asar, it cannot be launched
 * from there).
 */
function thisHelper(): string | null {
  const paths = [
    join(process.resourcesPath ?? '', 'vendor', HELPER_NAME),
    join(app.getAppPath(), 'vendor', HELPER_NAME),
    join(app.getAppPath(), '..', 'vendor', HELPER_NAME),
  ]
  for (const pp of paths) { try { if (existsSync(pp)) return pp } catch { /* next */ } }
  return null
}

/** A free port on loopback: we ask the system to give any and release it at once: the helper will take it next. */
function freePort(): Promise<number> {
  return new Promise((okFlag, no) => {
    const ss = createServer()
    ss.on('error', no)
    ss.listen(0, '127.0.0.1', () => {
      const aa = ss.address()
      const pp = typeof aa === 'object' && aa ? aa.port : 0
      ss.close(() => (pp ? okFlag(pp) : no(new Error('no free port'))))
    })
  })
}

/** Wait until the helper starts accepting connections. While the port is silent, there is no tunnel. */
function waitPort(port: number, ms: number, current: () => boolean): Promise<void> {
  const until = Date.now() + ms
  return new Promise((okFlag, no) => {
    const probe = (): void => {
      if (!current()) { no(new Error('VPN operation cancelled')); return }
      const ss = createConnection({ port: port, host: '127.0.0.1' })
      ss.setTimeout(1000)
      const giveUp = (): void => no(new Error('the port did not open'))
      const miss = (): void => {
        ss.destroy()
        if (Date.now() > until) giveUp()
        else setTimeout(probe, 200)
      }
      ss.on('connect', () => { ss.destroy(); okFlag() })
      ss.on('timeout', miss)
      ss.on('error', miss)
    }
    probe()
  })
}

/** A real SOCKS5 connection to a public address THROUGH the tunnel: it succeeds only when the WireGuard handshake is done. Retried until the time is up. */
function waitTunnel(port: number, ms: number, current: () => boolean): Promise<void> {
  const until = Date.now() + ms
  const once = (host: string, dest: number): Promise<boolean> => new Promise((done) => {
    const ss = createConnection({ port, host: '127.0.0.1' })
    let stage = 0
    let response = Buffer.alloc(0)
    let finished = false
    const timer = setTimeout(() => end(false), Math.max(1, Math.min(4000, until - Date.now())))
    const end = (ok: boolean): void => { if (!finished) { finished = true; clearTimeout(timer); ss.destroy(); done(ok) } }
    ss.on('error', () => end(false))
    ss.on('close', () => end(false))
    ss.on('connect', () => ss.write(Buffer.from([5, 1, 0])))
    ss.on('data', (buf) => {
      if (response.length + buf.length > 1024) return end(false)
      response = Buffer.concat([response, buf])
      if (stage === 0) {
        if (response.length < 2) return
        if (response[0] !== 5 || response[1] !== 0) return end(false)
        response = response.subarray(2)
        stage = 1
        const ip = host.split('.').map(Number)
        ss.write(Buffer.from([5, 1, 0, 1, ...ip, dest >> 8, dest & 255]))
      }
      if (stage === 1 && response.length >= 4) {
        if (response[0] !== 5 || response[1] !== 0 || response[2] !== 0) return end(false)
        const type = response[3]
        if (type !== 1 && type !== 3 && type !== 4) return end(false)
        if (type === 3 && response.length < 5) return
        const length = type === 1 ? 10 : type === 4 ? 22 : 7 + response[4]
        if (response.length >= length) end(true)
      }
    })
  })
  return (async () => {
    for (let n = 0; Date.now() < until && current(); n++) {
      const target: [string, number] = n % 2 === 0 ? ['1.1.1.1', 443] : ['8.8.8.8', 443]
      if (await once(...target)) return
      await new Promise((r) => setTimeout(r, 500))
    }
    throw new Error('the tunnel did not pass traffic')
  })()
}
