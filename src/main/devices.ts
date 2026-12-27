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
import { keyFromString, publicKey, signIt, verifyEvent, encryptNip04, decryptNip04, relayType, type Event } from './nostr'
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
const MIN_BACKGROUND_REFRESH = 60_000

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
  private lastRefreshAt = 0
  private generation = 0
  private cancellations = new Set<() => void>()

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
    if (!nn) {
      if (this.number || this.cancellations.size) this.stop()
      return false
    }
    if (nn === this.number && this.isPrivate) return true
    this.stop()
    this.number = nn
    this.isPrivate = keyFromString('silas-devices-v1', nn)
    this.pub = publicKey(this.isPrivate)
    this.last = null
    this.link3 = false
    this.lastRefreshAt = 0
    return true
  }

  /** Sign-out revokes the old authorization even if the same number is entered again. */
  stop(): void {
    this.generation++
    this.isPrivate = null; this.pub = ''; this.number = ''; this.last = null; this.link3 = false; this.lastRefreshAt = 0
    this.running = null
    for (const cancel of [...this.cancellations]) cancel()
  }

  private current(account: string, generation: number): boolean {
    return this.generation === generation && this.accountNumber() === account && this.number === account
  }

  setName(nameText: unknown): void {
    const ii = String(nameText ?? '').trim().slice(0, 40)
    if (!ii) return
    this.nameText = ii
    this.writeSelf()
    // The following explicit UI refresh should publish the user's rename.
    this.lastRefreshAt = 0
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
    if (!this.keys()) return this.state()
    if (this.running) return this.running
    const operation = this.checkInOnce().finally(() => { if (this.running === operation) this.running = null })
    this.running = operation
    return operation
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
    // A redraw after sign-out/account switch must not display the old account.
    this.keys()
    const ss = this.last ?? { devices: [], clicks: [] }
    return { ...this.stateFrom(ss, this.settleUs(ss)), running: !!this.running }
  }

  /** A fresh list arrived: the settings page will redraw the section. Supplied by index.ts. */
  onUpdate: (() => void) | null = null

  /** Go to the relays in the background. Returns at once, waiting is forbidden (see state()). */
  refreshInBackground(): void {
    if (!this.keys() || this.running || Date.now() - this.lastRefreshAt < MIN_BACKGROUND_REFRESH) return
    this.lastRefreshAt = Date.now()
    const account = this.number, generation = this.generation
    void this.turn().then(() => { if (this.current(account, generation)) this.onUpdate?.() }).catch(() => { /* no connection: the state will say so itself */ })
  }

  /** A full run with waiting: only for user actions (kick out), where waiting is appropriate. */
  async checkIn(): Promise<DevicesState> { return this.turn() }

  private async checkInOnce(): Promise<DevicesState> {
    if (!this.keys()) return { list: [], limit: LIMIT, link3: false, debounce: 0 }
    const account = this.number, generation = this.generation
    console.log('[devices] reading the list from relays')
    const remote = await this.readIt()
    if (!this.current(account, generation)) return this.state()
    if (!remote) {
      // Silence, timeouts, and malformed events are not evidence of an empty
      // remote record. Never replace the remote list on that basis.
      this.link3 = false
      const cached = this.last ?? { devices: [], clicks: [] }
      return this.stateFrom(cached, this.settleUs(cached))
    }
    const ss = structuredClone(remote)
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
    if (change) {
      const accepted = await this.write(ss)
      if (!this.current(account, generation)) return this.state()
      console.log('[devices] writing the list:', accepted ? 'accepted' : tr('m.devices.relaysDidNotAccept'))
      this.last = accepted ? ss : remote
    } else this.last = ss
    return this.stateFrom(this.last, this.settleUs(this.last))
  }

  /** Kick out a device: remove from the list and forbid return for a day. No reason to kick ourselves, there is "Sign out" for that. */
  async kick(uid: unknown): Promise<{ ok: true } | { error: string }> {
    const ii = String(uid ?? '')
    if (!/^[0-9a-f]{16}$/.test(ii)) return { error: 'devs.unknown' }
    if (ii === this.uid) return { error: 'devs.notSelf' }
    if (!this.keys()) return { error: 'devs.noAccount' }
    const account = this.number, generation = this.generation
    const remote = await this.readIt()
    if (!remote || !this.current(account, generation)) return { error: 'devs.noLink' }
    const ss = structuredClone(remote)
    if (!ss.devices.some((uu) => uu.uid === ii)) return { error: 'devs.unknown' }
    ss.devices = ss.devices.filter((uu) => uu.uid !== ii)
    ss.clicks = [...ss.clicks.filter((kk) => kk.uid !== ii && kk.until > Date.now()), { uid: ii, until: Date.now() + SETTLE_MS }]
    if (!(await this.write(ss))) return { error: 'devs.notSaved' }
    if (!this.current(account, generation)) return { error: 'devs.noAccount' }
    this.last = ss
    return { ok: true }
  }

  /** Were we kicked out from another device? The main account sign-out is done by whoever asked (index.ts). */
  kickedUs(): number { return this.link3 ? this.settleUs(this.last) : 0 }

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
    const pub = this.pub, account = this.number, generation = this.generation
    return new Promise((done) => {
      let best: { when: number; ss: List } | null = null
      let answered = 0, closed = false, invalidRecord = false
      const addresses = RELAYS.filter(relayType)
      const finish = () => {
        if (closed) return
        closed = true; clearTimeout(timer); this.cancellations.delete(finish)
        for (const ws of sockets) { try { ws.close() } catch { /* already */ } }
        if (!this.current(account, generation)) { done(null); return }
        // A signed record is usable from any relay. Creating an empty record,
        // however, requires a definitive empty result from every configured relay.
        this.link3 = best !== null || (addresses.length > 0 && answered === addresses.length && !invalidRecord)
        done(best?.ss ?? (this.link3 ? { devices: [], clicks: [] } : null))
      }
      const timer = setTimeout(finish, WAIT_READ)
      timer.unref?.()
      this.cancellations.add(finish)
      const sockets: WebSocket[] = []
      let waiting = 0
      for (const address of addresses) {
        let ws: WebSocket
        try { ws = new WebSocket(address) } catch { continue }
        sockets.push(ws)
        waiting++
        let ownItem = false
        const readyThis = () => { if (ownItem) return; ownItem = true; if (--waiting <= 0) finish() }
        ws.onopen = () => {
          if (closed || ownItem || !this.current(account, generation)) { try { ws.close() } catch {}; if (!closed && !this.current(account, generation)) finish(); return }
          ws.send(JSON.stringify(['REQ', 'silas-dev', { kinds: [30078], authors: [pub], '#d': [LABEL], limit: 1 }]))
        }
        ws.onmessage = (mm) => {
          if (closed || ownItem || !this.current(account, generation)) return
          let pp: unknown
          try { pp = renameLegacyKeys(JSON.parse(String(mm.data))) } catch { return }
          if (!Array.isArray(pp)) return
          if (pp[0] === 'EOSE' && pp[1] === 'silas-dev') { if (!ownItem) answered++; readyThis(); return }
          if (pp[0] !== 'EVENT' || pp[1] !== 'silas-dev') return
          const eh = pp[2] as Event | undefined
          if (!eh || eh.kind !== 30078 || eh.pubkey !== pub) return
          try {
            if (!verifyEvent(eh) || !eh.tags.some((tag) => tag[0] === 'd' && tag[1] === LABEL)) { invalidRecord = true; return }
            const tt = decryptNip04(isPrivate, pub, eh.content)
            const j = renameLegacyKeys(JSON.parse(tt)) as { devices?: unknown; clicks?: unknown }
            if (!j || !Array.isArray(j.devices) || !Array.isArray(j.clicks)) { invalidRecord = true; return }
            const ss = parse(j)
            if (ss.devices.length !== j.devices.length || ss.clicks.length !== j.clicks.length) { invalidRecord = true; return }
            const when = Number(eh.created_at) || 0
            if (!best || when > best.when) best = { when, ss }
          } catch { invalidRecord = true }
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
    const account = this.number, generation = this.generation
    if (!this.current(account, generation)) return Promise.resolve(false)
    const eh = signIt(isPrivate, {
      pubkey: this.pub, created_at: Math.floor(Date.now() / 1000), kind: 30078,
      tags: [['d', LABEL]],
      content: encryptNip04(isPrivate, this.pub, JSON.stringify(ss)),
    })
    return new Promise((done) => {
      let accepted = false, closed = false, waiting = 0
      const sockets: WebSocket[] = []
      const finish = () => { if (closed) return; closed = true; clearTimeout(timer); this.cancellations.delete(finish); for (const ws of sockets) { try { ws.close() } catch { /* already */ } } done(accepted && this.current(account, generation)) }
      const timer = setTimeout(finish, WAIT_WRITE)
      timer.unref?.()
      this.cancellations.add(finish)
      for (const address of RELAYS.filter(relayType)) {
        let ws: WebSocket
        try { ws = new WebSocket(address) } catch { continue }
        sockets.push(ws)
        waiting++
        let ownItem = false
        const readyThis = () => { if (ownItem) return; ownItem = true; if (--waiting <= 0) finish() }
        ws.onopen = () => {
          if (closed || ownItem || !this.current(account, generation)) { try { ws.close() } catch {}; if (!closed && !this.current(account, generation)) finish(); return }
          ws.send(JSON.stringify(['EVENT', eh]))
        }
        ws.onmessage = (mm) => {
          if (closed || ownItem || !this.current(account, generation)) return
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
