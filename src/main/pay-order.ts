// Pro purchase on the browser side: one live order, its storage and polling. The browser sees no money and "credits" nothing:
// it creates an order, shows the address with the amount and waits until the Worker says "issued" and gives the key. The key is then verified
// the same way as one typed by hand (license.ts): we do not take the Worker's word, we trust the signature.
//
// The order lies in pro-order.bin under safeStorage. It contains NEITHER the account number NOR its hash: only the order id, address,
// amount and term. The id is a bearer pass to the key, so it is not given to the page and not written to logs.
//
// "The window can be closed": the order survives a restart. Polling runs while the purchase screen is open, plus a rare background one: once every
// twenty minutes and only by the same path the order was created (through the profile proxy: so only through it; see pay-client.ts).
import { app, clipboard } from 'electron'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, writeFile, rm } from 'node:fs/promises'
import { vaultAvailable, encrypt, decrypt, writeQueue } from './vault'
import qrcode from 'qrcode-generator'
import { ROUTE, type OrderReply, type ProOrder, type PurchaseState, type PurchaseMenu, type PurchaseError, type KeyInputError, type CreateRequest } from '../shared/pro'
import { ask, parseOrder, requestMenu, type Reply } from './pay-client'
import { workerAddresses } from './pay-config'
import type { License } from './license'
import type { Profiles } from './profiles'
import { renameLegacyKeys } from '../shared/legacy-keys'
import { capturePaymentRoute, captureSavedPaymentRoute, paymentRouteCurrent, type PaymentRoute } from './payment-route'

interface Entry extends OrderReply { profile: number; keyError?: KeyInputError } // profile: through whose proxy it was created; 0 means no proxy

const BG = 20 * 60_000
// An expired order is still polled for a day: a transfer sent in the last minutes will be credited by the Worker late (a window from the transfer)
const CATCH_UP = 24 * 3600_000

export class Purchase {
  private file = join(app.getPath('userData'), 'pro-order.bin')
  private record: Entry | null = null
  private running: Promise<PurchaseError | null> | null = null

  constructor(private license: License, private profiles: Profiles) {
    setInterval(() => { void this.inBackground() }, BG).unref()
    setTimeout(() => { void this.inBackground() }, 45_000).unref() // and once soon after launch: the key may have arrived while the browser was closed
  }

  // Once at start, before the first window (index.ts): decryption is asynchronous (vault.ts). If we did not wait, the purchase screen would show
  // "no order", the user would create a second one, and it would occupy another amount.
  async load(): Promise<void> {
    try {
      if (!existsSync(this.file) || !vaultAvailable()) return
      const rr = await decrypt(await readFile(this.file))
      const j = renameLegacyKeys(JSON.parse(rr.text)) as Entry
      const zz = parseOrder(j)
      if (zz) this.record = { ...zz, profile: Number.isInteger(j.profile) && j.profile >= 0 ? j.profile : -1, ...(j.keyError ? { keyError: j.keyError } : {}) }
      if (zz && rr.reEncrypt) this.write()
    } catch { console.error('[purchase] pro-order.bin was not read') } // we do not print the reason: a piece of content could be in it
  }

  // In memory the order is already new; to disk right after and strictly in order (erasing is also in the queue, otherwise a late write
  // would resurrect the erased order). We take the snapshot now, not at write time.
  private enqueue = writeQueue('pro-order.bin')
  private write(): void {
    const snapshot = this.record ? JSON.stringify(this.record) : null
    void this.enqueue(async () => {
      if (snapshot === null) { await rm(this.file, { force: true }); return }
      if (vaultAvailable()) await writeFile(this.file, await encrypt(snapshot))
    })
  }

  private lookup = (id: number) => this.profiles.find(id)
  private valid = (route: PaymentRoute): boolean => paymentRouteCurrent(route, this.lookup)

  private forScreen(): ProOrder | null {
    const zz = this.record
    if (!zz) return null
    // The QR is only the address, without the amount and without the tron:/ethereum: scheme. Checked in transfer practice: wallets read links with an amount
    // differently, and for a token some of them put the amount in the network's NATIVE coin. Everyone understands an address; the user copies the amount with a button.
    const q = qrcode(0, 'M'); q.addData(zz.address); q.make()
    const n = q.getModuleCount(), qr: string[] = []
    for (let r = 0; r < n; r++) { let ss = ''; for (let c = 0; c < n; c++) ss += q.isDark(r, c) ? '1' : '0'; qr.push(ss) }
    return { asset: zz.asset, network: zz.network, signature: zz.signature, networkId: zz.networkId, address: zz.address, sum: zz.sum, days: zz.days, until: zz.until, status: zz.status, qr, throughProxy: zz.profile !== 0, ...(zz.keyError ? { keyError: zz.keyError } : {}) }
  }
  state(error?: PurchaseError | null): PurchaseState {
    return { configuredOk: workerAddresses().length > 0, purchaseOrder: this.forScreen(), ...(error ? { error } : {}) }
  }

  menu(profileNumber: number): Promise<Reply<PurchaseMenu>> {
    const route = capturePaymentRoute(profileNumber, this.lookup)
    return route ? requestMenu(route.via, () => this.valid(route)) : Promise.resolve({ error: 'profil' })
  }

  // Two quick presses (or two windows) passed the "no order" check BEFORE the first managed to record the result, and created an order each.
  // Now while an order is being created, the second call gets the same answer rather than starting its own.
  private beingCreated: Promise<PurchaseState> | null = null
  async create(asset: string, network: string, plan: string, profileNumber: number): Promise<PurchaseState> {
    if (this.record) return this.state()
    if (this.beingCreated) return this.beingCreated
    // Capture the route BEFORE the asynchronous account hash. A deleted or
    // edited profile must not turn a protected purchase into a direct request.
    const route = capturePaymentRoute(profileNumber, this.lookup)
    if (!route) return this.state('profil')
    this.beingCreated = this.createOrder(asset, network, plan, route).finally(() => { this.beingCreated = null })
    return this.beingCreated
  }
  private async createOrder(asset: string, network: string, plan: string, route: PaymentRoute): Promise<PurchaseState> {
    if (this.record) return this.state() // one order: a second would occupy another amount and confuse the user about which to pay
    const hash = await this.license.hash()
    if (!hash) return this.state('source')
    if (!vaultAvailable()) return this.state('refusal') // if we cannot save the order, we cannot retrieve the key either
    if (!this.valid(route)) return this.state('profil')
    // The account number never goes out at all: the Worker needs only its hash, the same that will be signed in the key. It goes once,
    // in the body of this request; afterwards the order is identified by its own random id.
    // one-time is the request mark: if the answer got lost on the way and we repeat via the fallback address, the Worker returns the same order
    // instead of occupying a second amount.
    const bodyData: CreateRequest & { once2: string } = { asset, network, plan, acc: hash.toString('hex'), once2: randomBytes(16).toString('hex') }
    const rr = await ask(ROUTE.create, bodyData, route.via, parseOrder, () => this.valid(route))
    if ('error' in rr) return this.state(rr.error)
    // We asked for one thing, they sent another: showing the user an address of the wrong network is not allowed, a transfer to the wrong network cannot be returned
    if (rr.ok.asset !== asset || rr.ok.network !== network) return this.state('refusal')
    this.record = { ...rr.ok, profile: route.via }
    this.write()
    await this.accept()
    return this.state()
  }

  // The key arrived: verify by signature and install. It fit: the order has done its job and is erased; it did not fit (the number was changed in time):
  // it stays on screen with the reason and a "copy key" button: it is paid for, it must not be lost.
  private async accept(): Promise<void> {
    const zz = this.record
    if (!zz || zz.status !== 'vydana' || !zz.key) return
    const rr = await this.license.enter(zz.key)
    if ('ok' in rr) this.record = null
    else zz.keyError = rr.error
    this.write()
  }

  // Ask the Worker about the order. Parallel calls (the screen timer and the background one) merge into one request
  check(): Promise<PurchaseError | null> {
    this.running ??= this.checkOnce().finally(() => { this.running = null })
    return this.running
  }
  private async checkOnce(): Promise<PurchaseError | null> {
    const zz = this.record
    if (!zz) return null
    if (zz.status === 'cancelled' || (zz.status === 'vydana' && zz.keyError)) return null // nothing more to ask
    if (zz.status === 'prosrochena' && Date.now() > zz.until + CATCH_UP) return null
    const route = captureSavedPaymentRoute(zz.profile, this.lookup)
    if (!route) return 'profil'
    const rr = await ask(ROUTE.state, { id: zz.id }, route.via, parseOrder, () => this.valid(route))
    if ('error' in rr) return rr.error // connection lost or the Worker refused: the order and an already issued key are NOT touched
    if (this.record !== zz || rr.ok.id !== zz.id) return null // while we waited for the answer, the order was cancelled or someone else's was sent
    // We do not take the address and amount from repeated replies: what the user has already seen and possibly already paid must not change on screen
    zz.status = rr.ok.status
    if (rr.ok.key) zz.key = rr.ok.key
    this.write()
    await this.accept()
    return null
  }
  private async inBackground(): Promise<void> {
    if (!this.record || !(await this.license.hash())) return // not signed in: we do not go to the network
    await this.check().catch(() => null)
  }

  // "Cancel order" / "New order". For a waiting one we ask the Worker to close it so the amount is freed; if we cannot reach it, no problem,
  // it expires by itself in a day. Locally we forget it in any case.
  async forget(): Promise<PurchaseState> {
    const zz = this.record
    this.record = null; this.write()
    if (zz && zz.status === 'zhdet') {
      const route = captureSavedPaymentRoute(zz.profile, this.lookup)
      if (route) void ask(ROUTE.cancel, { id: zz.id }, route.via, () => true, () => this.valid(route)).catch(() => null)
    }
    return this.state()
  }

  // main puts it on the clipboard from its own record: what goes into the wallet does not pass through the page
  copy(what: unknown): boolean {
    const zz = this.record
    const tt = !zz ? null : what === 'address' ? zz.address : what === 'summa' ? zz.sum : what === 'kluch' ? zz.key ?? null : null
    if (!tt) return false
    clipboard.writeText(tt)
    return true
  }
}
