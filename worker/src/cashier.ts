/**
 * The cashier: reads incoming transfers to OUR wallet straight from the chain and marks as paid the order that a transfer closed.
 * Carried over from bot/crypto-deposits.mts of a previous project. There it was a round-the-clock process with a 30-second loop; here it is a pass on the
 * Worker's cron trigger once a minute. We have no permanent process and do not need one: the cursor moves only by what was parsed,
 * so a skipped or failed pass is caught up by the next.
 *
 * WHAT A PASS DOES
 *   1. Expires overdue orders and frees their amounts.
 *   2. For each network reads transfers from the cursor and records EVERY one, including those that fit no order.
 *   3. Matches unrecognized transfers to orders and marks the orders paid.
 *
 * RULE 1. Only the cashier makes an order paid (it trusts the chain), and only the owner signs the key at their end. A site on a button
 *            issues nothing.
 * RULE 2. First record the found transfers, then move the cursor. Here this is ONE transaction in that order: the cursor
 *            cannot move if the transfers were not recorded. The reverse order would lose money for good.
 * RULE 3. The unique index (network, tx_id, vout) is the first lock against double crediting. vout is mandatory.
 * RULE 4. Closing an order with a status check is the second lock (in the previous project updateMany, here UPDATE ... WHERE status IN (...)).
 * RULE 5. Coin amounts are bigint in smallest units; in the database and outward as a string.
 * RULE 6. Rounding: we ask up, credit down, extra digits from the chain are dropped.
 * RULE 7. The rate is taken at the moment the money arrives, not when the order is created.
 *
 * BUDGET. A free Worker has 50 subrequests and 50 D1 queries per call. So recording a network's transfers is one batch,
 * searching orders for transfers is two queries with a JOIN over all transfers at once, not one query per transfer.
 */
import { buildWatchers, type ChainTransfer, type ChainWatcher } from './chains'
import { findDepositAsset, type Env } from './coins'
import { centsForUnits, formatAmount, parseAmount, rawToUnits } from './deposit'
import { rateCentsFor } from './rates'
import { chistitVedra } from './rate-limit'
import { pogasit } from './orders'
import { notify } from './notify'

const log = (...parts: unknown[]) => console.log(...parts)

/**
 * How long after an order expires we still recognize a transfer for it. One who paid at the fifth minute after the deadline sent UNAMBIGUOUSLY their own
 * amount: not crediting it would be theft. But we cannot wait forever: the amount is freed and will one day go to someone else.
 */
const LATE_GRACE_MS = 24 * 60 * 60 * 1000
/**
 * A transfer is credited to an order only if it arrived no earlier than its creation (with a tolerance for the clock drift between the network and ours).
 * A previous project had no such check, and there an unrecognized transfer lies in the queue forever: anyone can then create orders until
 * the same tail falls and take someone else's stray transfer for themselves. A transfer older than the order is not its transfer by definition.
 */
const DOPUSK_CHASOV_MS = 10 * 60_000
/** How many orders we close per pass: each closing is a D1 query, and there are 50 per call. The next minute will close the rest. */
const ZA_PROHOD = 10
/** The tail overpayment goes to the buyer in days, but no more than a quarter on top: protection against turning a "stray zero" into endless Pro. */
const POTOLOK_DNEJ = 1.25

/** Records the network's transfers and moves its cursor: in one transaction, transfers first (rule 2). */
async function pollChain(env: Env, watcher: ChainWatcher, saved: string | null): Promise<void> {
  const { transfers, cursor } = await watcher.poll(saved)
  const now = Date.now()
  const batch: D1PreparedStatement[] = []

  for (const t of transfers as ChainTransfer[]) {
    const asset = findDepositAsset(t.asset, t.network)
    if (!asset) { log(`! A transfer in a coin that is not in the config: ${t.asset}/${t.network} (${t.txId})`); continue }
    // A scanner must itself not give out the unconfirmed. We check anyway: the price of a mistake is a key for a transaction that can be cancelled
    if (t.confirmations < asset.confirmations) { log(`! The scanner ${t.network} gave a transfer with ${t.confirmations} confirmations instead of ${asset.confirmations} - skipping ${t.txId}`); continue }
    const units = rawToUnits(t.raw, asset.chainDecimals, asset.decimals)
    // DUST. TRON gets mass-mailed junk transfers worth fractions of a cent. An amount that rounds to zero at our precision cannot
    // match any order, and a recorded one would clog the "arrived, whose is unknown" queue so that a real disputed
    // transfer would be lost in it.
    if (units === 0n) continue
    // Already seen: we do not touch it (ON CONFLICT DO NOTHING): a transfer's status is changed only by matching, reading the chain must not overwrite it
    batch.push(env.DB.prepare(
      `INSERT INTO perevod (tx_id, vout, asset, network, amount, raw_amount, to_address, confirmations, at, seen_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) ON CONFLICT (network, tx_id, vout) DO NOTHING`)
      .bind(t.txId, t.vout, t.asset, t.network, formatAmount(units, asset.decimals), t.raw.toString(), t.toAddress, t.confirmations, t.at.getTime(), now))
  }
  // The cursor goes LAST in the same transaction
  if (cursor !== null && cursor !== saved) {
    batch.push(env.DB.prepare('INSERT INTO kursor (network, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT (network) DO UPDATE SET value = ?2, updated_at = ?3').bind(watcher.network, cursor, now))
  }
  // D1 accepts up to a hundred statements per batch, with margin; we cut into chunks, the cursor stays in the last
  for (let i = 0; i < batch.length; i += 50) await env.DB.batch(batch.slice(i, i + 50))
}

interface Pair { pid: number; tx_id: string; vout: number; asset: string; network: string; amount: string; zid: string; dnej: number; cena_cents: number; quoted_rate_cents: number; quoted_amount_cents: number }
const PAIR_FIELDS = 'p.id AS pid, p.tx_id, p.vout, p.asset, p.network, p.amount, z.id AS zid, z.dnej, z.cena_cents, z.quoted_rate_cents, z.quoted_amount_cents'

/**
 * Finds orders for unrecognized transfers.
 * A live order: a match by claim_key is unambiguous: the unique index does not let two live orders wait for one amount.
 * A recently expired one: there is no unambiguity any more (the amount was freed and could have gone to someone else), so we take it only if the candidate is
 * EXACTLY ONE. Two candidates are a dispute that a human resolves, not the cashier by guessing.
 *
 * A previous project took the 200 oldest unrecognized transfers and looked for an order for each. Here it is the opposite, a JOIN: otherwise two hundred
 * foreign transfers that will never match anything would block the queue forever, and new ones would stop being credited.
 */
async function findPairs(env: Env): Promise<Pair[]> {
  const now = Date.now()
  const live = await env.DB.prepare(
    `SELECT ${PAIR_FIELDS} FROM perevod p JOIN zayavka z ON z.claim_key = p.asset || ':' || p.network || ':' || p.amount
     WHERE p.status = 'unmatched' AND z.status = 'zhdet' AND z.paid_at IS NULL AND p.at >= z.created_at - ?1 ORDER BY p.at LIMIT ?2`)
    .bind(DOPUSK_CHASOV_MS, ZA_PROHOD).all<Pair>()
  const pairs = [...live.results]
  if (pairs.length < ZA_PROHOD) {
    const late = await env.DB.prepare(
      `SELECT ${PAIR_FIELDS}, COUNT(*) AS n FROM perevod p JOIN zayavka z ON z.asset = p.asset AND z.network = p.network AND z.amount = p.amount
       WHERE p.status = 'unmatched' AND p.seen_at > ?1 AND z.status = 'prosrochena' AND z.paid_at IS NULL AND z.expires_at > ?2
         AND p.at >= z.created_at - ?3 AND p.at <= z.expires_at + ?4
       GROUP BY p.id ORDER BY p.at LIMIT ?5`)
      .bind(now - 2 * LATE_GRACE_MS, now - LATE_GRACE_MS, DOPUSK_CHASOV_MS, LATE_GRACE_MS, ZA_PROHOD).all<Pair & { n: number }>()
    for (const pp of late.results) {
      if (pairs.some((x) => x.pid === pp.pid || x.zid === pp.zid)) continue
      if (pp.n === 1) pairs.push(pp)
      else log(`! For the amount ${pp.amount} ${pp.asset} several expired orders claim (the transfer ${pp.tx_id}) - sort it out by hand`)
    }
  }
  return pairs.slice(0, ZA_PROHOD)
}

async function match(env: Env): Promise<void> {
  for (const pp of await findPairs(env)) {
    const asset = findDepositAsset(pp.asset, pp.network)
    if (!asset) continue // the coin was removed from the config: to be sorted out by hand
    const units = parseAmount(pp.amount, asset.decimals)
    if (units === null) { log(`! An unclear amount for the transfer ${pp.tx_id}: ${pp.amount}`); continue }

    // RULE 7: THE RATE IS TAKEN NOW, not from the order. The order showed a guide; a rate fixed a day ahead is a
    // free option: the coin dropped, send it at the old rate. For a stablecoin it is the same number.
    // The rate request is BEFORE the database transaction, not inside it.
    let rateCents: number
    try { rateCents = await rateCentsFor(asset) } catch (e) {
      // The rate source blinked: the transfer stays unmatched and will be credited by the next pass. Losing it because of this is not allowed
      log(`! No rate for ${asset.label}, deferred ${pp.tx_id}:`, e instanceof Error ? e.message : e)
      continue
    }
    const amountCents = centsForUnits(units, rateCents, asset.decimals) // rule 6: down
    if (amountCents <= 0) { log(`! ${pp.amount} ${pp.asset} at the rate ${rateCents} is worth zero: the order ${pp.zid} was left to be sorted out by hand`); continue }

    // How many days are due. The amount tail is our service mark, keeping it for ourselves is not honest (in the previous project the overpayment went to the player's
    // balance): here it goes into days. By the same count a volatile coin that dropped by the time the money arrived gives days proportionally
    // fewer: rule 7 in action, not a refusal of the key. There is never less than one day: the person paid.
    const days = Math.max(1, Math.min(Math.ceil(pp.dnej * POTOLOK_DNEJ), Math.floor((pp.dnej * amountCents) / pp.cena_cents)))
    const now = Date.now()
    const meta = JSON.stringify({ txId: pp.tx_id, vout: pp.vout, asset: pp.asset, network: pp.network, amount: pp.amount, rateCents, quotedRateCents: pp.quoted_rate_cents, quotedAmountCents: pp.quoted_amount_cents, dnej: days })

    try {
      // BOTH LOCKS IN ONE TRANSACTION. D1 does not allow "read, decide, roll back" inside a transaction, so the previous project's rollback
      // ("changed zero rows -> throw") is replaced here by conditions: each following statement fires only if
      // the previous one really closed EXACTLY THIS order with EXACTLY THIS transfer.
      const [closed] = await env.DB.batch([
        // Rule 4: we close WITH a status check. If the order was already closed in parallel or the transfer is already credited, zero rows change.
        env.DB.prepare(
          `UPDATE zayavka SET status = 'oplachena', claim_key = NULL, perevod_id = ?2, tx_id = ?3, paid_at = ?4, rate_cents = ?5, amount_cents = ?6, dnej_itog = ?7
           WHERE id = ?1 AND status IN ('zhdet', 'prosrochena') AND paid_at IS NULL
             AND EXISTS (SELECT 1 FROM perevod WHERE id = ?2 AND status = 'unmatched')`).bind(pp.zid, pp.pid, pp.tx_id, now, rateCents, amountCents, days),
        env.DB.prepare(
          `UPDATE perevod SET status = 'matched', zayavka_id = ?1 WHERE id = ?2 AND status = 'unmatched'
             AND EXISTS (SELECT 1 FROM zayavka WHERE id = ?1 AND perevod_id = ?2)`).bind(pp.zid, pp.pid),
        // The cashier journal: money that entered the project must leave a trace, and exactly one per order
        env.DB.prepare(
          `INSERT INTO kassa (at, kind, zayavka_id, amount_cents, meta) SELECT ?3, 'oplata', ?1, ?4, ?5
           WHERE EXISTS (SELECT 1 FROM zayavka WHERE id = ?1 AND perevod_id = ?2) AND NOT EXISTS (SELECT 1 FROM kassa WHERE zayavka_id = ?1 AND kind = 'oplata')`).bind(pp.zid, pp.pid, now, amountCents, meta),
      ])
      if (closed.meta.changes !== 1) { log(`= Order ${pp.zid.slice(0, 6)}... is already closed, skipping`); continue }

      const leftOut = pp.quoted_amount_cents === amountCents ? '' : ` (promised ${(pp.quoted_amount_cents / 100).toFixed(2)})`
      log(`$ Paid ${(amountCents / 100).toFixed(2)}${leftOut}: ${pp.amount} ${pp.asset} ${pp.network}, ${days} d. (${pp.tx_id.slice(0, 16)}…)`)
      // After the transaction, not inside: reporting money that may still fail to be recorded is the worst of notifications
      await notify(env, `Pro payment $${(amountCents / 100).toFixed(2)}${leftOut}\n${pp.amount} ${pp.asset} · ${pp.network}\n${days} d. - run the issue`)
    } catch (e) {
      log(`! Could not credit the transfer ${pp.tx_id}:`, e instanceof Error ? e.message : e)
    }
  }
}

export async function tick(env: Env): Promise<void> {
  const watchers = buildWatchers(env, log)
  // An empty list means no wallet address is set: the cashier would spin idle, and payments would simply not arrive
  if (watchers.length === 0) { log('! No networks: wallet addresses are not set (WALLET_TRX_ADDRESS, WALLET_EVM_ADDRESS)'); return }

  const [, , cursors] = await env.DB.batch([pogasit(env.DB), chistitVedra(env.DB), env.DB.prepare('SELECT network, value FROM kursor')])
  const saved = new Map((cursors.results as Array<{ network: string; value: string | null }>).map((kk) => [kk.network, kk.value]))

  for (const watcher of watchers) {
    // One network is unavailable: we read the others on: a general throw would stop acceptance in all networks because of one blinking node
    try { await pollChain(env, watcher, saved.get(watcher.network) ?? null) } catch (e) {
      log(`! Network ${watcher.network} was not read:`, e instanceof Error ? e.message : e)
    }
  }
  await match(env)
}
