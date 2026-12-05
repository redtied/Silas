/**
 * Purchase orders for Pro: create, ask the state, cancel. Carried over from the api/deposit/crypto route of a previous project.
 *
 * RULE 1: THIS FILE ISSUES NOTHING. It trusts the buyer: it creates an order on a button press. An order is made paid only by
 * the cashier (cashier.ts), after seeing money in the chain, and the key is signed only by the owner at their end (issue.ts only accepts a ready key).
 * If this file issued keys, a request "I paid" would suffice.
 *
 * The buyer here is not a user with a session but the account number hash. The Worker never sees the number itself: the browser sends
 * the hash, and it is later signed into the key. After that the order is identified by its own random id: that is the pass to the key.
 */
import type { OrderReply, PurchaseMenu, OrderStatus } from '../../src/shared/pro'
import { DEPOSIT, TARIFY, enabledDepositAssets, findDepositAsset, walletAddress, type Env } from './coins'
import { centsForUnits, claimKeyFor, formatAmount, unitsForCents, withDust } from './deposit'
import { rateCentsFor } from './rates'
import { rateLimit } from './rate-limit'

/** How many times we try to find a free amount. A previous project had 25; here 20: free D1 has a ceiling of 50 queries per call. */
const DUST_ATTEMPTS = 20

export type Outcome = { code: number; bodyData: unknown }
const refusal = (error: 'chasto' | 'zanyato' | 'otkaz' | 'netu', code: number): Outcome => ({ code, bodyData: { error } })

export interface Line2 {
  id: string; akk: string; asset: string; network: string; address: string; amount: string; dnej: number; dnej_itog: number | null
  status: OrderStatus; expires_at: number; kluch: string | null
}
const FIELDS = 'id, akk, asset, network, address, amount, dnej, dnej_itog, status, expires_at, kluch'

function outward(ss: Line2): OrderReply {
  const a = findDepositAsset(ss.asset, ss.network)
  return {
    id: ss.id, asset: ss.asset, network: ss.network, signature: a?.assetLabel ?? ss.asset, networkId: a?.networkLabel ?? ss.network,
    address: ss.address, sum: ss.amount, days: ss.dnej_itog ?? ss.dnej, until: ss.expires_at, status: ss.status,
    ...(ss.status === 'vydana' && ss.kluch ? { key: ss.kluch } : {}),
  }
}

export function menu(env: Env): Outcome {
  const methods = enabledDepositAssets(env).map((a) => ({ asset: a.asset, network: a.network, signature: a.assetLabel, networkId: a.networkLabel }))
  const mm: PurchaseMenu = { plans: TARIFY.map((tt) => ({ ...tt })), methods }
  return { code: 200, bodyData: mm }
}

/** Expires overdue orders and frees their amounts. Called by both the cashier and on creation: otherwise tails would wait for the cashier pass. */
export const pogasit = (db: D1Database) =>
  db.prepare("UPDATE zayavka SET status = 'prosrochena', claim_key = NULL WHERE status = 'zhdet' AND expires_at < ?1").bind(Date.now())

const HEX32 = /^[0-9a-f]{32}$/
const uniqueness = (e: unknown, field: string) => e instanceof Error && e.message.includes('UNIQUE constraint failed') && e.message.includes(field)

export async function create(env: Env, tt: Record<string, unknown>, ipk: string): Promise<Outcome> {
  const { asset: nameText, network, plan: planId, acc, once2 } = tt
  if (typeof nameText !== 'string' || typeof network !== 'string' || typeof planId !== 'string' || typeof acc !== 'string' || typeof once2 !== 'string' || !HEX32.test(acc) || !HEX32.test(once2)) return refusal('otkaz', 400)
  const db = env.DB

  // A repeat of the same request (the answer got lost, the browser went via the fallback address) returns the same order and does not take a second amount
  const was = await db.prepare(`SELECT ${FIELDS} FROM zayavka WHERE razovo = ?1`).bind(once2).first<Line2>()
  if (was) return was.akk === acc ? { code: 200, bodyData: outward(was) } : refusal('otkaz', 400)

  // Each order takes an amount for a day: spamming with it is costlier than with an ordinary request. Two buckets: per address and a shared one for all,
  // so a flood from a thousand addresses does not eat the daily write quota of free D1.
  if (!(await rateLimit(db, `sozdat:${ipk}`, 6, 60_000)).ok || !(await rateLimit(db, 'sozdat:vse', 120, 60_000)).ok) return refusal('chasto', 429)

  const plan = TARIFY.find((x) => x.id === planId)
  const asset = findDepositAsset(nameText, network)
  // enabled and the address presence are checked separately from "is in the config": a disabled network stays in the config for old transfers,
  // but there must be no new orders for it: there would be nowhere to pay
  if (!plan || !asset || !enabledDepositAssets(env).includes(asset)) return refusal('otkaz', 400)

  const now = Date.now()
  await pogasit(db).run()
  const liveCount = await db.prepare("SELECT COUNT(*) AS n FROM zayavka WHERE status = 'zhdet' AND (akk = ?1 OR ip_key = ?2)").bind(acc, ipk).first<{ n: number }>()
  if ((liveCount?.n ?? 0) >= DEPOSIT.maxOpenIntents) return refusal('chasto', 429)

  // The rate is needed to compute the transfer amount and show a guide. For a stablecoin it is 100 without going to the network.
  let rateCents: number, address: string
  try { rateCents = await rateCentsFor(asset); address = walletAddress(asset, env) } catch (e) {
    console.error('Could not prepare the order:', e instanceof Error ? e.message : e)
    return { code: 503, bodyData: { error: 'otkaz' } }
  }
  const base = unitsForCents(plan.cents, rateCents, asset.decimals) // rule 6: we ask up
  const expiresAt = now + DEPOSIT.intentTtlMinutes * 60_000
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => String.fromCharCode(x)).join('')
  const idB64 = btoa(id).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

  // We pick a free amount. Occupancy is checked NOT by this loop but by the unique index on claim_key: a check "is there such an
  // order" by a separate query guarantees nothing: a neighboring request slips in between it and the insert. We try to insert and catch the refusal.
  for (let attempt = 0; attempt < DUST_ATTEMPTS; attempt++) {
    const units = withDust(base, asset)
    const amount = formatAmount(units, asset.decimals)
    const quoted = centsForUnits(units, rateCents, asset.decimals) // rule 6: we count down
    try {
      await db.prepare(
        `INSERT INTO zayavka (id, akk, razovo, ip_key, tarif, dnej, cena_cents, asset, network, address, amount, quoted_rate_cents, quoted_amount_cents, status, claim_key, expires_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 'zhdet', ?14, ?15, ?16)`)
        .bind(idB64, acc, once2, ipk, plan.id, plan.days, plan.cents, asset.asset, asset.network, address, amount, rateCents, quoted, claimKeyFor(asset.asset, asset.network, amount), expiresAt, now).run()
      return { code: 200, bodyData: outward({ id: idB64, akk: acc, asset: asset.asset, network: asset.network, address, amount, dnej: plan.days, dnej_itog: null, status: 'zhdet', expires_at: expiresAt, kluch: null }) }
    } catch (e) {
      if (uniqueness(e, 'claim_key')) continue // the amount is taken by a live order: the next tail
      if (uniqueness(e, 'razovo')) { // the same request came twice at once
        const ss = await db.prepare(`SELECT ${FIELDS} FROM zayavka WHERE razovo = ?1`).bind(once2).first<Line2>()
        if (ss && ss.akk === acc) return { code: 200, bodyData: outward(ss) }
      }
      // Any other error is not occupancy but a broken database. It must not be swallowed: the failure would look like "ran out of amounts"
      console.error('Could not create the order:', e instanceof Error ? e.message : e)
      return { code: 500, bodyData: { error: 'otkaz' } }
    }
  }
  // All tails around this price are taken: happens only with a flood on one plan in one coin
  return refusal('zanyato', 409)
}

export async function state(env: Env, tt: Record<string, unknown>, ipk: string): Promise<Outcome> {
  if (typeof tt.id !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(tt.id)) return refusal('otkaz', 400)
  // The id is 128 random bits, it cannot be found by guessing; the bucket here is against a looping client, not against guessing
  if (!(await rateLimit(env.DB, `sost:${ipk}`, 30, 60_000)).ok) return refusal('chasto', 429)
  const ss = await env.DB.prepare(`SELECT ${FIELDS} FROM zayavka WHERE id = ?1`).bind(tt.id).first<Line2>()
  if (!ss) return refusal('netu', 404)
  // The term is over and the cashier has not passed yet: we answer truthfully, without waiting for it
  if (ss.status === 'zhdet' && ss.expires_at < Date.now()) { await pogasit(env.DB).run(); ss.status = 'prosrochena' }
  return { code: 200, bodyData: outward(ss) }
}

export async function undoIt(env: Env, tt: Record<string, unknown>, ipk: string): Promise<Outcome> {
  if (typeof tt.id !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(tt.id)) return refusal('otkaz', 400)
  if (!(await rateLimit(env.DB, `sost:${ipk}`, 30, 60_000)).ok) return refusal('chasto', 429)
  // Only a waiting one: an order the cashier already closed by payment cannot be cancelled: the money came. claim_key to NULL means the amount is free
  await env.DB.prepare("UPDATE zayavka SET status = 'otmenena', claim_key = NULL WHERE id = ?1 AND status = 'zhdet'").bind(tt.id).run()
  return state(env, tt, ipk)
}
