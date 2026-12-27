// P2P chat (Pro) on Nostr: correspondence without a server of ours, with a contact list.
//
// WHY NOSTR AND NOT OUR OWN SERVER. Our own chat server means money every month, logs with other people's messages and
// the duty to hand them to someone. Nostr has no center: a message is signed with the user's key and put on
// public relays, which are free and interchangeable (plan.md, Pro section: "real P2P, no servers needed").
//
// WHAT "P2P" MEANS HERE, HONESTLY. There is no direct connection between two people: the message passes through a relay. The relay
// cannot read it (encryption on a shared secret of the two keys), but it SEES who writes to whom and when: the event
// openly carries both public keys and the time. This is a property of Nostr, not our shortcoming, and the screen says so.
// Whoever needs to hide even the fact of correspondence needs not a browser chat but another tool.
//
// WHY NIP-04 AND NOT NIP-17. The old NIP-04 (AES-256-CBC on a shared secret) is supported by ALL clients, the new one by far
// not all. For correspondence with yourself and with those already on Nostr, compatibility matters more; the metadata is visible to the relay in
// both cases anyway. When NIP-17 becomes universal, only nostr.ts needs rewriting.
//
// CONTACT NAMES ARE OURS AND ONLY OURS. Nostr has profiles with names (kind 0), but we do not read them: a name from the network
// is a name someone else assigned to the user, and anyone can fake it. So the contact's name is entered by
// the browser's owner, stored locally under the vault and never goes out. A message from an unknown key arrives: the list
// gets a contact without a name (the page shows the start of the npub), and the user signs it themselves.
//
// KEY. The private key is stored under safeStorage (DPAPI), like passwords, and NEVER goes out: the page sees only
// the public one (npub) and the messages. Key export is a separate button and gives it to the clipboard via main.
import { app } from 'electron'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { encrypt, decrypt, writeQueue, vaultAvailable } from './vault'
import {
  bech32, fromHex, toHex, publicKey, newKey, fromBech32, pubFromInput, relayType,
  signIt, encryptNip04, decryptNip04, type Event,
} from './nostr'
import { tr } from '../shared/i18n'
import { renameLegacyKeys } from '../shared/legacy-keys'

export interface Message { uid: string; fromWhom: string; to: string; text: string; when: number; mine: boolean }
export interface ChatContact { npub: string; nameText: string; unread: number; lastThing: string; when: number }
export interface ChatState {
  has: boolean // whether a key has been created
  npub: string
  relays: Array<{ address: string; connected: boolean }>
  peer: string // npub of the active one: the old chat section in settings uses it too
  contacts: ChatContact[]
  messages: Message[] // correspondence ONLY with the active contact
}

const DEFAULT_RELAYS = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.nostr.band']
const MAX_MESSAGES = 2000
const MAX_TEXT = 4000
const MAX_CONTACTS = 100
// How long before retrying a relay after a drop. A growing ladder, not once a second: the relay is free and someone else's,
// hammering it with reconnects is a sure way to get banned by address.
const RETURN_PAUSES = [2_000, 5_000, 10_000, 20_000, 30_000, 60_000]

interface Entry { pub: string; nameText: string; unread: number }

export class Chat {
  private file = join(app.getPath('userData'), 'chat.bin')
  private isPrivate: Uint8Array | null = null
  private pub = '' // hex, 32 bytes (x-only)
  private relays: string[] = [...DEFAULT_RELAYS]
  private contacts: Entry[] = []
  private activeOne = '' // hex
  private messages: Message[] = []
  private connections = new Map<string, WebSocket>()
  private returns = new Map<string, NodeJS.Timeout>() // deferred reconnects per relay
  private dropouts = new Map<string, number>() // how many times in a row this relay dropped: the pause depends on it
  private wantLink = false // the user opened the chat: keep the connection and come back after drops
  private availabilityTimer: NodeJS.Timeout | null = null
  private enqueue = writeQueue('chat.bin')
  onChange: (() => void) | null = null
  enabled: () => boolean = () => true

  available(): boolean { return vaultAvailable() }

  async load(): Promise<void> {
    try {
      if (!existsSync(this.file) || !this.available()) return
      const rr = await decrypt(await readFile(this.file))
      const j = renameLegacyKeys(JSON.parse(rr.text)) as {
        priv?: string; relays?: string[]; peer?: string; activeOne?: string
        contacts?: Array<{ pub?: string; nameText?: string; unread?: number }>; messages?: Message[]
      }
      if (typeof j.priv === 'string' && /^[0-9a-f]{64}$/.test(j.priv)) this.takeKey(fromHex(j.priv))
      if (Array.isArray(j.relays)) this.relays = j.relays.filter((aa) => relayType(aa)).slice(0, 8)
      if (Array.isArray(j.contacts)) {
        this.contacts = j.contacts
          .filter((kk): kk is { pub: string } => typeof kk?.pub === 'string' && /^[0-9a-f]{64}$/.test(kk.pub))
          .map((kk) => ({ pub: kk.pub, nameText: String((kk as { nameText?: string }).nameText ?? '').slice(0, 40), unread: Math.max(0, Math.trunc(Number((kk as { unread?: number }).unread) || 0)) }))
          .slice(0, MAX_CONTACTS)
      }
      if (Array.isArray(j.messages)) this.messages = j.messages.filter((ss) => ss && typeof ss.text === 'string').slice(-MAX_MESSAGES)
      // The old file knew one contact and no contacts list: we carry it over into the list, otherwise the correspondence would stay
      // visible and the person in it would not.
      const previousOne = typeof j.activeOne === 'string' && j.activeOne ? j.activeOne : typeof j.peer === 'string' ? j.peer : ''
      if (/^[0-9a-f]{64}$/.test(previousOne)) { this.start3(previousOne); this.activeOne = previousOne }
      for (const ss of this.messages) {
        const foreign = ss.mine ? ss.to : ss.fromWhom
        if (/^[0-9a-f]{64}$/.test(foreign)) this.start3(foreign)
      }
    } catch { console.error('[chat] chat.bin was not read') }
  }

  private takeKey(pp: Uint8Array): void {
    this.isPrivate = pp
    this.pub = publicKey(pp)
  }

  private writeOut(): void {
    if (!this.available()) return
    const snapshot = JSON.stringify({
      priv: this.isPrivate ? toHex(this.isPrivate) : '',
      relays: this.relays, activeOne: this.activeOne,
      contacts: this.contacts, messages: this.messages.slice(-MAX_MESSAGES),
    })
    void this.enqueue(async () => { await writeFile(this.file, await encrypt(snapshot)) })
  }

  /** Contact in the list: if absent it appears without a name. Returns the entry. */
  private start3(pub: string): Entry {
    const has = this.contacts.find((kk) => kk.pub === pub)
    if (has) return has
    const nn: Entry = { pub, nameText: '', unread: 0 }
    this.contacts.push(nn)
    if (this.contacts.length > MAX_CONTACTS) this.contacts.splice(0, this.contacts.length - MAX_CONTACTS)
    return nn
  }

  private correspondence(pub: string): Message[] {
    return this.messages.filter((ss) => (ss.mine ? ss.to : ss.fromWhom) === pub)
  }

  state(): ChatState {
    const contacts = this.contacts.map((kk) => {
      const own = this.correspondence(kk.pub)
      const pp = own[own.length - 1]
      return { npub: bech32('npub', fromHex(kk.pub)), nameText: kk.nameText, unread: kk.unread, lastThing: pp ? pp.text.slice(0, 80) : '', when: pp ? pp.when : 0 }
    })
    // The one spoken to last goes on top: a list of 100 people otherwise turns into searching by eye
    contacts.sort((a, b) => b.when - a.when)
    return {
      has: !!this.isPrivate,
      npub: this.isPrivate ? bech32('npub', fromHex(this.pub)) : '',
      relays: this.relays.map((aa) => ({ address: aa, connected: this.connections.get(aa)?.readyState === 1 })),
      peer: this.activeOne ? bech32('npub', fromHex(this.activeOne)) : '',
      contacts,
      messages: this.activeOne ? this.correspondence(this.activeOne).slice(-300) : [],
    }
  }

  /** How many unread in total: the dot on the chat button in the header and on the panel tab. */
  unreadTotal(): number { return this.contacts.reduce((ss, kk) => ss + kk.unread, 0) }

  /** Create a key. We do not silently overwrite on a second call: the old key is the old correspondence. */
  createKey(): { ok: true } | { error: string } {
    if (!this.available()) return { error: tr('m.chat.systemEncryptionUnavailableThereNowhere') }
    if (this.isPrivate) return { error: tr('m.chat.keyAlreadyExists') }
    this.takeKey(newKey())
    this.writeOut()
    return { ok: true }
  }

  /** Own key from another client (nsec). Replaces the current one: the page asks about that, not us. */
  enterKey(nsec: unknown): { ok: true } | { error: string } {
    if (!this.available()) return { error: tr('m.chat.systemEncryptionUnavailable') }
    const ss = String(nsec ?? '').trim()
    const rr = fromBech32(ss)
    const raw = rr?.hrp === 'nsec' ? rr.data : /^[0-9a-f]{64}$/i.test(ss) ? fromHex(ss.toLowerCase()) : null
    if (!raw || raw.length !== 32) return { error: tr('m.chat.notNostrPrivateKeyNsec') }
    try { this.takeKey(raw) } catch { return { error: tr('m.chat.keyDidNotFit') } }
    this.messages = [] // the old correspondence was encrypted with the OLD key: it cannot be decrypted with the new one, and there is nothing to show
    for (const kk of this.contacts) kk.unread = 0
    this.writeOut()
    void this.reconnect()
    return { ok: true }
  }

  /** Our private key goes out only on an explicit request and only in main (the bridge puts it on the clipboard). */
  privateNsec(): string | null { return this.isPrivate ? bech32('nsec', this.isPrivate) : null }

  setRelays(list: unknown): void {
    const ss = Array.isArray(list) ? list.map((aa) => String(aa ?? '').trim()).filter(relayType).slice(0, 8) : []
    this.relays = ss.length ? ss : [...DEFAULT_RELAYS]
    this.writeOut()
    void this.reconnect()
  }

  /** Add a contact and make it active at once: this is one gesture of the user, not two. */
  addContact(npub: unknown, nameText: unknown): { ok: true } | { error: string } {
    const hex = pubFromInput(npub)
    if (!hex) return { error: tr('m.chat.notNostrPublicKeyNpub') }
    if (hex === this.pub) return { error: tr('m.chat.ownKey') }
    const kk = this.start3(hex)
    const ii = String(nameText ?? '').trim().slice(0, 40)
    if (ii) kk.nameText = ii
    this.activeOne = hex
    kk.unread = 0
    this.writeOut()
    void this.connect()
    this.onChange?.()
    return { ok: true }
  }

  rename(npub: unknown, nameText: unknown): void {
    const hex = pubFromInput(npub)
    const kk = this.contacts.find((x) => x.pub === hex)
    if (!kk) return
    kk.nameText = String(nameText ?? '').trim().slice(0, 40)
    this.writeOut()
    this.onChange?.()
  }

  /** Remove a contact together with their correspondence on this machine. Messages stay on the relays: we cannot delete them. */
  deleteContact(npub: unknown): void {
    const hex = pubFromInput(npub)
    if (!hex) return
    this.contacts = this.contacts.filter((kk) => kk.pub !== hex)
    this.messages = this.messages.filter((ss) => (ss.mine ? ss.to : ss.fromWhom) !== hex)
    if (this.activeOne === hex) this.activeOne = this.contacts[0]?.pub ?? ''
    this.writeOut()
    this.onChange?.()
  }

  /** Open a conversation: we also clear the unread counter, the user has seen them. */
  select(npub: unknown): void {
    const hex = pubFromInput(npub)
    if (!hex) { this.activeOne = ''; this.onChange?.(); return }
    const kk = this.contacts.find((x) => x.pub === hex)
    if (!kk) return
    this.activeOne = hex
    kk.unread = 0
    this.writeOut()
    this.onChange?.()
  }

  /** Old settings-section call: "set the contact" = add and select. An empty string clears the selection. */
  setPeer(npub: unknown): { ok: true } | { error: string } {
    if (!String(npub ?? '').trim()) { this.activeOne = ''; this.writeOut(); return { ok: true } }
    return this.addContact(npub, '')
  }

  async submit(text: unknown, to?: unknown): Promise<{ ok: true } | { error: string }> {
    if (!this.enabled()) return { error: tr('features.disabled') }
    const tt = String(text ?? '').slice(0, MAX_TEXT)
    const target = to !== undefined && String(to ?? '') ? pubFromInput(to) : this.activeOne
    if (!this.isPrivate) return { error: tr('m.chat.createKeyFirst') }
    if (!target) return { error: tr('m.chat.noContactSelected') }
    if (!tt.trim()) return { error: tr('m.chat.emptyMessage') }
    const eh = signIt(this.isPrivate, {
      pubkey: this.pub, created_at: Math.floor(Date.now() / 1000), kind: 4,
      tags: [['p', target]], content: encryptNip04(this.isPrivate, target, tt),
    })
    let gone = false
    for (const ws of this.connections.values()) if (ws.readyState === 1) { ws.send(JSON.stringify(['EVENT', eh])); gone = true }
    if (!gone) return { error: tr('m.chat.noConnectionAnyRelay') }
    this.add({ uid: eh.id, fromWhom: this.pub, to: target, text: tt, when: eh.created_at * 1000, mine: true })
    return { ok: true }
  }

  private add(ss: Message): void {
    if (this.messages.some((x) => x.uid === ss.uid)) return
    this.messages.push(ss)
    if (this.messages.length > MAX_MESSAGES) this.messages.splice(0, this.messages.length - MAX_MESSAGES)
    this.messages.sort((a, b) => a.when - b.when)
    const foreign = ss.mine ? ss.to : ss.fromWhom
    const kk = this.start3(foreign)
    // Unread counts only others' messages and only NOT in the open conversation: otherwise the dot would hang on what the user
    // is reading right now. Our own message that arrived from another device is not "unread" either.
    if (!ss.mine && foreign !== this.activeOne) kk.unread = Math.min(99, kk.unread + 1)
    this.writeOut()
    this.onChange?.()
  }

  /** Connect to relays and subscribe to our own correspondence. Called on entering the chat, not at startup. */
  async connect(): Promise<void> {
    if (!this.enabled() || !this.isPrivate) return
    this.wantLink = true
    if (!this.availabilityTimer) {
      this.availabilityTimer = setInterval(() => { if (!this.enabled()) this.turnOff() }, 1000)
      this.availabilityTimer.unref?.()
    }
    for (const address of this.relays) this.raise(address)
  }

  private raise(address: string): void {
    if (!this.enabled() || !this.isPrivate || !this.wantLink || this.connections.has(address)) return
    try {
      const ws = new WebSocket(address)
      this.connections.set(address, ws)
      const current = () => this.connections.get(address) === ws
      const allowed = () => current() && this.wantLink && this.enabled()
      ws.onopen = () => {
        if (!allowed()) { try { ws.close() } catch { /* already closed */ }; return }
        this.dropouts.delete(address) // the connection is up: the next drop starts again with a short pause
        // Own and addressed-to-us messages: kind 4, by p tag addressed to us, and our own sent ones (to see them from another device)
        ws.send(JSON.stringify(['REQ', 'silas', { kinds: [4], '#p': [this.pub], limit: 300 }]))
        ws.send(JSON.stringify(['REQ', 'silas-my', { kinds: [4], authors: [this.pub], limit: 300 }]))
        this.onChange?.()
      }
      ws.onmessage = (mm) => { if (allowed()) this.onMessage(String(mm.data)) }
      ws.onclose = () => { if (!current()) return; this.connections.delete(address); this.onChange?.(); this.comeBack(address) }
      ws.onerror = () => { try { ws.close() } catch { /* already */ } }
    } catch { this.connections.delete(address); this.comeBack(address) }
  }

  /**
   * Return to a relay after a drop. Public relays drop connections on their own: by timeout, on reboot, at the per-address
   * limit. Before, the chat silently died after such a drop until you re-entered the section: the connection was removed and nobody
   * brought it back. Now we return ourselves, with a growing pause, and only while the chat is open.
   */
  private comeBack(address: string): void {
    if (!this.wantLink || !this.enabled() || this.returns.has(address)) return
    const n = this.dropouts.get(address) ?? 0
    this.dropouts.set(address, n + 1)
    const tt = setTimeout(() => { this.returns.delete(address); this.raise(address) }, RETURN_PAUSES[Math.min(n, RETURN_PAUSES.length - 1)])
    tt.unref?.() // a pending timer must not keep the process alive on exit
    this.returns.set(address, tt)
  }

  turnOff(): void {
    this.wantLink = false
    if (this.availabilityTimer) clearInterval(this.availabilityTimer)
    this.availabilityTimer = null
    for (const tt of this.returns.values()) clearTimeout(tt)
    this.returns.clear()
    this.dropouts.clear()
    const sockets = [...this.connections.values()]
    this.connections.clear()
    for (const ws of sockets) { try { ws.close() } catch { /* already */ } }
  }

  private async reconnect(): Promise<void> {
    const wantedOne = this.wantLink
    this.turnOff()
    if (wantedOne) await this.connect()
  }

  private onMessage(data: string): void {
    if (!this.isPrivate) return
    let mm: unknown
    try { mm = renameLegacyKeys(JSON.parse(data)) } catch { return }
    if (!Array.isArray(mm) || mm[0] !== 'EVENT') return
    const eh = mm[2] as Event | undefined
    if (!eh || eh.kind !== 4 || typeof eh.content !== 'string' || typeof eh.pubkey !== 'string') return
    const to = (eh.tags ?? []).find((tt) => tt[0] === 'p')?.[1] ?? ''
    const mine = eh.pubkey === this.pub
    const foreign = mine ? to : eh.pubkey
    if (!/^[0-9a-f]{64}$/.test(foreign)) return
    // The relay checks the event signature, but we still read only what decrypted with OUR secret:
    // forging the content without knowing the secret is impossible, and forging the author means failing to decrypt it.
    let text = ''
    try { text = decryptNip04(this.isPrivate, foreign, eh.content) } catch { return }
    if (!text) return
    this.add({ uid: String(eh.id), fromWhom: eh.pubkey, to, text: text.slice(0, MAX_TEXT), when: (Number(eh.created_at) || 0) * 1000, mine })
  }

  /** Clear the correspondence on this machine. Messages stay on the relays: we cannot delete them from there, and the screen says so honestly. */
  clear(): void {
    this.messages = []
    for (const kk of this.contacts) kk.unread = 0
    this.writeOut()
    this.onChange?.()
  }
}
