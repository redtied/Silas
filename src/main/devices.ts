// Account devices: up to five, you can see who signed in, any can be kicked out, a kicked one cannot return for a day.
//
// HONEST ABOUT THE NATURE OF THIS LIST. We have no verification server (plan.md: "every Pro feature is about $0 infrastructure"), and the code
// is open under MIT. So a REAL lock is impossible: a browser built from source may not ask about any
// list. That is why this is ACCOUNTING, not a lock: it shows the number's owner where the account was signed in from, and lets them kick out
// an extra device, i.e. it protects against "the number leaked to an acquaintance", not against someone who edits the source. The
// screen says so; promising a lock would be exactly the lie we already got hit for.
//
// WHY NOSTR AND NOT OUR OWN SERVER. All devices of one number must see the list, so it needs a shared place.
// Nostr relays are free, and chat correspondence (chat.ts) already goes through them. The list key is derived FROM THE ACCOUNT NUMBER
// (nostr.ts: keyFromString): all devices of one number arrive at the same key, and no key exchange
// between them is needed. The list content is encrypted with the same key to itself (NIP-04), so the relay sees
// only "some key put some record".
//
// WHAT THE RELAY SEES. The fact a record exists and its time. The account number cannot be recovered from the public key (sha256), but
// whoever knows the number can read and rewrite the list: the number is the account sign-in, and this is exactly the same boundary as for
// the account itself.
//
// THE RECORD IS REPLACEABLE (kind 30078, NIP-78): each key has one, a new one overwrites the old. So the workflow is
// "read, merge with ours, write", not "append". Two devices that started in the same second may overwrite
// each other; the next list update fixes that and it is not worth dragging locks in here.
import { app } from 'electron'
import { hostname, platform, release } from 'node:os'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { keyFromString, publicKey, signIt, encryptNip04, decryptNip04, relayType, type Event } from './nostr'
import { tr } from '../shared/i18n'
import { renameLegacyKeys } from '../shared/legacy-keys'

export interface AccountDevice {
  uid: string
  nameText: string
  os: string
  signedIn: number // when this device first checked in to the list
  seen: number // when it last checked in
  this2: boolean // this is the machine where settings are open
}
export interface DevicesState {
  /** Empty means the list could not be read (no network or relays silent). Then we show at least ourselves and say so. */
  list: AccountDevice[]
  limit: number
  link3: boolean // the list was really read from relays
  debounce: number // if we were kicked out: until when we cannot return (0 means not kicked)
}

interface Entry { uid: string; nameText: string; os: string; signedIn: number; seen: number }
interface List { devices: Entry[]; clicks: Array<{ uid: string; until: number }> }

const RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.nostr.band']
const LABEL = 'silas-devices' // d-tag of the replaceable record
const LIMIT = 5
const SETTLE_MS = 24 * 60 * 60 * 1000
// How long we wait for relays. This is a CEILING, not a delay: a read ends at EOSE from all live relays, a write at the first
// "accepted". But the ceiling is still visible to the user (the section waits for the list), so it is short: better "no connection" than
// ten seconds of a grey screen.
const WAIT_READ = 4000
const WAIT_WRITE = 4000

const osString = (): string => `${platform() === 'win32' ? 'Windows' : platform() === 'darwin' ? 'macOS' : platform()} ${release().split('.').slice(0, 2).join('.')}`

export class Devices {
  private file = join(app.getPath('userData'), 'device.json')
  private uid = ''
  private nameText = ''
  private isPrivate: Uint8Array | null = null
  private pub = ''
  private number = ''
  private last: List | null = null
  private link3 = false

  /** Account number. Main provides it (silas-account), and only while the user is signed in. */
  constructor(private accountNumber: () => string | null) {
    try {
      if (existsSync(this.file)) {
        const j = renameLegacyKeys(JSON.parse(readFileSync(this.file, 'utf8'))) as { uid?: string; nameText?: string }
        if (typeof j.uid === 'string' && /^[0-9a-f]{16}$/.test(j.uid)) this.uid = j.uid
        if (typeof j.nameText === 'string') this.nameText = j.nameText.slice(0, 40)
      }
    } catch { /* the file is missing or corrupted: we create a new one */ }
    if (!this.uid) this.uid = randomBytes(8).toString('hex')
    // Default name is the machine name: the user recognizes their device in the list without any setup
    if (!this.nameText) this.nameText = (hostname() || tr('m.devices.device')).slice(0, 40)
    this.writeSelf()
  }

  private writeSelf(): void {
    // The device id is not a secret: it is a random 8 bytes by which the list tells machines apart. There is no reason to encrypt
    // it, but it must not be lost, otherwise every launch would look like a new device and eat the limit.
    try { writeFileSync(this.file, JSON.stringify({ uid: this.uid, nameText: this.nameText }), 'utf8') } catch { console.error('[devices] device.json was not written') }
  }

  /** The list key is derived from the number. The number changed ("Sign out" and sign in with another): the key and the list changed too. */
  private keys(): boolean {
    const nn = this.accountNumber()
    if (!nn) { this.isPrivate = null; this.pub = ''; this.number = ''; return false }
    if (nn === this.number && this.isPrivate) return true
    this.number = nn
    this.isPrivate = keyFromString('silas-devices-v1', nn)
    this.pub = publicKey(this.isPrivate)
    this.last = null
    return true
  }

  setName(nameText: unknown): void {
    const ii = String(nameText ?? '').trim().slice(0, 40)
    if (!ii) return
    this.nameText = ii
    this.writeSelf()
  }

  /** Cooldown: until when this device cannot return (0 means not kicked). */
  private settleUs(ss: List | null): number {
    const kk = ss?.clicks.find((x) => x.uid === this.uid)
    return kk && kk.until > Date.now() ? kk.until : 0
  }

  /**
   * Check in to the list and return it. Called when the "Account" section opens and after sign-in.
   * We were kicked out and the cooldown has not ended: we are not added to the list and say so: this is the "day of cooldown".
   * The limit is taken by others: we are not added either, but we show the list so the user knows whom to kick.
   */
  /**
   * The check-in is requested by two parties at once: the "Account" section on open and the bridge on the page's request. Two runs at once are
   * two reads and two writes of a replaceable record, i.e. a race with ourselves (caught by the test bench: the second call waited for
   * the first and hit the ceiling). So only one run is in flight, and the others receive its same result.
   */
  private running: Promise<DevicesState> | null = null
  private async turn(): Promise<DevicesState> {
    if (this.running) return this.running
    this.running = this.checkInOnce().finally(() => { this.running = null })
    return this.running
  }

  /**
   * WHAT WE GIVE THE PAGE, AND WHY WE DON'T WAIT FOR THE NETWORK.
   * A settings section is drawn only after its `prepare()` has awaited everything, and the layer watchdog (main/layer.ts)
   * removes the layer if the page has not reported ready within 3 seconds. I got burned by this already: the device list
   * goes to relays, its waiting got into `prepare()` of the "Account" section, and the settings window stopped opening
   * AT ALL, with the plate "Did not open: settings". So the network never makes anyone wait here: we give what we know
   * now, the update goes in the background, and when it arrives we call onUpdate, and the page redraws itself.
   */
  state(): DevicesState & { running: boolean } {
    const ss = this.last ?? { devices: [], clicks: [] }
    return { ...this.stateFrom(ss, this.settleUs(ss)), running: !!this.running }
  }

  /** A fresh list arrived: the settings page will redraw the section. Supplied by index.ts. */
  onUpdate: (() => void) | null = null

  /** Go to the relays in the background. Returns at once, waiting is forbidden (see state()). */
  refreshInBackground(): void {
    if (this.running) return
    void this.turn().then(() => this.onUpdate?.()).catch(() => { /* no connection: the state will say so itself */ })
  }

  /** A full run with waiting: only for user actions (kick out), where waiting is appropriate. */
  async checkIn(): Promise<DevicesState> { return this.turn() }

  private async checkInOnce(): Promise<DevicesState> {
    if (!this.keys()) return { list: [], limit: LIMIT, link3: false, debounce: 0 }
    console.log('[devices] reading the list from relays')
    const ss = (await this.readIt()) ?? { devices: [], clicks: [] }
    console.log('[devices] read: entries', ss.devices.length, 'connection', this.link3)
    const debounce = this.settleUs(ss)
    const ya = ss.devices.find((uu) => uu.uid === this.uid)
    const currently = Date.now()
    let change = false
    if (debounce) {
      // A kicked device does not return to the list by itself, otherwise "kick out" would mean nothing
      if (ya) { ss.devices = ss.devices.filter((uu) => uu.uid !== this.uid); change = true }
    } else if (ya) {
      if (ya.nameText !== this.nameText || ya.os !== osString() || currently - ya.seen > 60_000) { ya.nameText = this.nameText; ya.os = osString(); ya.seen = currently; change = true }
    } else if (ss.devices.length < LIMIT) {
      ss.devices.push({ uid: this.uid, nameText: this.nameText, os: osString(), signedIn: currently, seen: currently })
      change = true
    }
    // We remove kicks whose cooldown has ended: otherwise the list would grow forever
    const liveClicks = ss.clicks.filter((kk) => kk.until > currently)
    if (liveClicks.length !== ss.clicks.length) { ss.clicks = liveClicks; change = true }
    if (change) console.log('[devices] writing the list:', await this.write(ss) ? 'accepted' : tr('m.devices.relaysDidNotAccept'))
    this.last = ss
    return this.stateFrom(ss, debounce)
  }

  /** Kick out a device: remove from the list and forbid return for a day. No reason to kick ourselves, there is "Sign out" for that. */
  async kick(uid: unknown): Promise<{ ok: true } | { error: string }> {
    const ii = String(uid ?? '')
    if (!/^[0-9a-f]{16}$/.test(ii)) return { error: 'devs.unknown' }
    if (ii === this.uid) return { error: 'devs.notSelf' }
    if (!this.keys()) return { error: 'devs.noAccount' }
    const ss = (await this.readIt()) ?? this.last
    if (!ss) return { error: 'devs.noLink' }
    if (!ss.devices.some((uu) => uu.uid === ii)) return { error: 'devs.unknown' }
    ss.devices = ss.devices.filter((uu) => uu.uid !== ii)
    ss.clicks = [...ss.clicks.filter((kk) => kk.uid !== ii && kk.until > Date.now()), { uid: ii, until: Date.now() + SETTLE_MS }]
    if (!(await this.write(ss))) return { error: 'devs.notSaved' }
    this.last = ss
    return { ok: true }
  }

  /** Were we kicked out from another device? The main account sign-out is done by whoever asked (index.ts). */
  kickedUs(): number { return this.settleUs(this.last) }

  private stateFrom(ss: List, debounce: number): DevicesState {
    return {
      list: ss.devices
        .map((uu) => ({ uid: uu.uid, nameText: uu.nameText, os: uu.os, signedIn: uu.signedIn, seen: uu.seen, this2: uu.uid === this.uid }))
        .sort((a, b) => (a.this2 ? -1 : b.this2 ? 1 : b.seen - a.seen)),
      limit: LIMIT,
      link3: this.link3,
      debounce,
    }
  }

  // --- relays ---

  /** Read the replaceable record from relays. null means no relay answered (then we overwrite nothing!). */
  private readIt(): Promise<List | null> {
    const isPrivate = this.isPrivate
    if (!isPrivate) return Promise.resolve(null)
    return new Promise((done) => {
      let best: { when: number; ss: List } | null = null
      let liveCount = 0, closed = false
      const finish = () => { if (closed) return; closed = true; clearTimeout(timer); for (const ws of sockets) { try { ws.close() } catch { /* already */ } } this.link3 = best !== null || liveCount > 0; done(best?.ss ?? (liveCount > 0 ? { devices: [], clicks: [] } : null)) }
      const timer = setTimeout(finish, WAIT_READ)
      timer.unref?.()
      const sockets: WebSocket[] = []
      let waiting = 0
      for (const address of RELAYS.filter(relayType)) {
        let ws: WebSocket
        try { ws = new WebSocket(address) } catch { continue }
        sockets.push(ws)
        waiting++
        let ownItem = false
        const readyThis = () => { if (ownItem) return; ownItem = true; if (--waiting <= 0) finish() }
        ws.onopen = () => { liveCount++; ws.send(JSON.stringify(['REQ', 'silas-dev', { kinds: [30078], authors: [this.pub], '#d': [LABEL], limit: 1 }])) }
        ws.onmessage = (mm) => {
          let pp: unknown
          try { pp = renameLegacyKeys(JSON.parse(String(mm.data))) } catch { return }
          if (!Array.isArray(pp)) return
          if (pp[0] === 'EOSE') { readyThis(); return }
          if (pp[0] !== 'EVENT') return
          const eh = pp[2] as Event | undefined
          if (!eh || eh.kind !== 30078 || eh.pubkey !== this.pub) return
          try {
            const tt = decryptNip04(isPrivate, this.pub, eh.content)
            const j = renameLegacyKeys(JSON.parse(tt)) as { devices?: unknown; clicks?: unknown }
            const ss = parse(j)
            const when = Number(eh.created_at) || 0
            if (!best || when > best.when) best = { when, ss }
          } catch { /* not our record or a broken one: just skip it */ }
        }
        ws.onerror = () => { try { ws.close() } catch { /* already */ } }
        ws.onclose = readyThis
      }
      if (!waiting) finish()
    })
  }

  /** Write the list. false means no relay accepted, and the user must be told: otherwise they think they kicked a device out. */
  private write(ss: List): Promise<boolean> {
    const isPrivate = this.isPrivate
    if (!isPrivate) return Promise.resolve(false)
    const eh = signIt(isPrivate, {
      pubkey: this.pub, created_at: Math.floor(Date.now() / 1000), kind: 30078,
      tags: [['d', LABEL]],
      content: encryptNip04(isPrivate, this.pub, JSON.stringify(ss)),
    })
    return new Promise((done) => {
      let accepted = false, closed = false, waiting = 0
      const sockets: WebSocket[] = []
      const finish = () => { if (closed) return; closed = true; clearTimeout(timer); for (const ws of sockets) { try { ws.close() } catch { /* already */ } } done(accepted) }
      const timer = setTimeout(finish, WAIT_WRITE)
      timer.unref?.()
      for (const address of RELAYS.filter(relayType)) {
        let ws: WebSocket
        try { ws = new WebSocket(address) } catch { continue }
        sockets.push(ws)
        waiting++
        let ownItem = false
        const readyThis = () => { if (ownItem) return; ownItem = true; if (--waiting <= 0) finish() }
        ws.onopen = () => ws.send(JSON.stringify(['EVENT', eh]))
        ws.onmessage = (mm) => {
          let pp: unknown
          try { pp = renameLegacyKeys(JSON.parse(String(mm.data))) } catch { return }
          // OK with true means the relay stored it. We wait for the first such answer and consider the job done
          if (Array.isArray(pp) && pp[0] === 'OK' && pp[1] === eh.id) { if (pp[2] === true) accepted = true; readyThis(); if (accepted) finish() }
        }
        ws.onerror = () => { try { ws.close() } catch { /* already */ } }
        ws.onclose = readyThis
      }
      if (!waiting) finish()
    })
  }
}

/** Parsing the received list: everything that came from a relay is foreign data, even if our own key encrypted it. */
function parse(j: { devices?: unknown; clicks?: unknown }): List {
  const uu = Array.isArray(j.devices) ? j.devices : []
  const kk = Array.isArray(j.clicks) ? j.clicks : []
  const numberVal = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.trunc(v) : 0)
  return {
    devices: uu
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
      .filter((x) => typeof x.uid === 'string' && /^[0-9a-f]{16}$/.test(x.uid))
      .map((x) => ({ uid: x.uid as string, nameText: String(x.nameText ?? '').slice(0, 40), os: String(x.os ?? '').slice(0, 40), signedIn: numberVal(x.signedIn), seen: numberVal(x.seen) }))
      .slice(0, LIMIT),
    clicks: kk
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
      .filter((x) => typeof x.uid === 'string' && /^[0-9a-f]{16}$/.test(x.uid))
      .map((x) => ({ uid: x.uid as string, until: numberVal(x.until) }))
      .slice(0, 20),
  }
}
