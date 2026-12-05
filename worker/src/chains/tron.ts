/**
 * The TRON scanner: incoming TRC-20 transfers to our address via TronGrid. Carried over from chains/tron.ts of a previous project; the cursor and check logic
 * is untouched, only the settings source (env instead of process.env) and the page count per pass were changed.
 *
 * KEY. TronGrid works without a key too, but limits the rate. A free key gives 100,000 requests a day; polling once a minute is
 * one and a half thousand. The key is only for reading public data: it does not control money.
 *
 * ONLY CONFIRMED. only_confirmed=true gives only transactions from solidified blocks: in TRON that is already irreversible.
 *
 * THE CURSOR IS THE TIMESTAMP of the last processed transfer (ms). On the next pass we step back by OVERLAP_MS:
 * min_timestamp is inclusive, transfers of one block share a timestamp, and without the step back the last transfer of a block could stay
 * unread forever.
 */
import type { DepositAsset, Env } from '../coins'
import type { ChainPoll, ChainTransfer, ChainWatcher, Log } from './types'

const PAGE = 200 // TronGrid gives no more
/**
 * Pages per pass. A previous project had 10; here 3, because a free Worker has 50 subrequests per call for all networks at once.
 * The unread will be caught up by the next pass: the cursor moves only by what was parsed. 600 incoming USDT transfers a minute to
 * our address is not sales but a dust attack, and it can be caught up with leisurely.
 */
const MAX_PAGES = 3
const OVERLAP_MS = 60_000
/**
 * How far the cursor lags "now" when there was nothing to read.
 * WHY MOVE THE CURSOR ON AN EMPTY PASS: otherwise it freezes, the window [cursor, now] grows by itself, in a month every poll
 * re-reads a month of history, hits the page limit, and the cursor gets stuck forever, never reaching the chain head.
 * WHY NOT EXACTLY "NOW": between a transfer landing in the chain and appearing in the selection there is a delay (the block must become
 * irreversible, the node index must update). Ten minutes is a margin of about tenfold.
 */
const CURSOR_SAFETY_MS = 10 * 60_000
/** From what moment we read without a cursor. A day is the order lifetime: everything that could be paid on live orders will be caught. */
const COLD_START_MS = 24 * 60 * 60 * 1000

type Trc20Row = { transaction_id: string; token_info: { address: string; decimals: number; symbol: string }; block_timestamp: number; from: string; to: string; type: string; value: string }
type Trc20Response = { data?: Trc20Row[]; success?: boolean; meta?: { fingerprint?: string } }

/** TronGrid refused by rate. Not a breakage but "come later": what was read stays valid, we only must not move the cursor beyond it. */
class RateLimited extends Error {}

/**
 * Stable indexes for transfers of one transaction. TronGrid gives no event number, and it is needed: a contract can send several
 * transfers in one transaction, and without telling them apart the second would hit the unique index as a repeat of the first and vanish silently.
 * Sorting by (amount, sender) so the number does not depend on the order of records in the answer: on a re-read the indexes must
 * come out the same, otherwise the duplicate protection will not work.
 */
function withVout(rows: Trc20Row[]): Array<Trc20Row & { vout: number }> {
  const byTx = new Map<string, Trc20Row[]>()
  for (const row of rows) { const list = byTx.get(row.transaction_id); if (list) list.push(row); else byTx.set(row.transaction_id, [row]) }
  const out: Array<Trc20Row & { vout: number }> = []
  for (const list of byTx.values()) {
    const sorted = [...list].sort((a, b) => a.value.localeCompare(b.value) || a.from.localeCompare(b.from))
    sorted.forEach((row, vout) => out.push({ ...row, vout }))
  }
  return out
}

export function tronWatcher(assets: readonly DepositAsset[], address: string, env: Env, log: Log): ChainWatcher {
  const BASE = env.TRONGRID_API_BASE?.trim() || 'https://api.trongrid.io'
  const key = env.TRONGRID_API_KEY?.trim()
  const trc20 = assets.filter((a) => a.contract !== null)
  const native = assets.filter((a) => a.contract === null)
  // Native TRX is read by another endpoint. Quietly returning zero transfers for it is not allowed: it would look like "no money
  // came", not like "we cannot see it".
  if (native.length > 0) throw new Error(`Native TRON coins are not read by this scanner: ${native.map((a) => a.label).join(', ')}`)

  async function fetchPage(contract: string, minTimestamp: number, fingerprint: string | null): Promise<Trc20Response> {
    const query = new URLSearchParams({ only_to: 'true', only_confirmed: 'true', contract_address: contract, min_timestamp: String(minTimestamp), limit: String(PAGE), order_by: 'block_timestamp,asc' })
    if (fingerprint) query.set('fingerprint', fingerprint)
    const res = await fetch(`${BASE}/v1/accounts/${address}/transactions/trc20?${query}`, { headers: key ? { 'TRON-PRO-API-KEY': key } : {} })
    if (res.status === 429) throw new RateLimited(`TronGrid: ${(await res.text()).slice(0, 200)}`)
    if (!res.ok) throw new Error(`TronGrid: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
    return (await res.json()) as Trc20Response
  }

  return {
    network: 'TRX',
    async poll(cursor: string | null): Promise<ChainPoll> {
      const from = cursor ? Math.max(0, Number(cursor) - OVERLAP_MS) : Date.now() - COLD_START_MS
      const transfers: ChainTransfer[] = []
      /**
       * How far each coin was READ. The cursor is one per network, while there can be several coins, and they are read independently: the cursor
       * can be moved only to where ALL were read. The maximum of the marks would carry the cursor past the unread transfers of the coin
       * whose reading broke off, losing them silently and forever. null means "read to the end".
       */
      const readUpTo = new Map<string, number | null>()
      let newestRow = 0

      for (const asset of trc20) {
        let fingerprint: string | null = null
        let lastRow = 0
        let truncated = false
        for (let page = 0; page < MAX_PAGES; page++) {
          let body: Trc20Response
          try { body = await fetchPage(asset.contract as string, from, fingerprint) } catch (e) {
            if (!(e instanceof RateLimited)) throw e
            log(`! ${asset.label}: ${e.message}`) // what was read stays; truncated will not let the cursor go past the unread
            truncated = true
            break
          }
          const rows = body.data ?? []
          if (rows.length === 0) break
          for (const row of withVout(rows)) {
            // ─── Checks without which a transfer cannot be accepted ───
            if (row.type !== 'Transfer') continue
            // The endpoint is called only_to, but we check ourselves: a typo in the parameter would turn our outgoing into incoming
            if (row.to !== address) continue
            // THE MAIN CHECK: only the contract address, and only by exact match. We do not trust the ticker from the answer.
            if (row.token_info?.address !== asset.contract) { log(`! A foreign contract posing as ${asset.asset}: ${row.token_info?.address} (${row.transaction_id})`); continue }
            // The token decimals must match the config: if they diverge the amount would be understood as a thousand times larger or smaller
            if (row.token_info.decimals !== asset.chainDecimals) { log(`! ${asset.label}: the network gives decimals=${row.token_info.decimals}, in the config ${asset.chainDecimals} - the transfer ${row.transaction_id} skipped`); continue }
            if (!/^\d+$/.test(row.value)) { log(`! An unclear amount from TronGrid: ${row.value} (${row.transaction_id})`); continue }
            transfers.push({ txId: row.transaction_id, vout: row.vout, asset: asset.asset, network: asset.network, raw: BigInt(row.value), at: new Date(row.block_timestamp), confirmations: 1, toAddress: row.to })
            if (row.block_timestamp > lastRow) lastRow = row.block_timestamp
            if (row.block_timestamp > newestRow) newestRow = row.block_timestamp
          }
          fingerprint = body.meta?.fingerprint ?? null
          if (!fingerprint || rows.length < PAGE) break
          // The pages ended not because the chain was read to the end but because we hit our own limit
          if (page === MAX_PAGES - 1) truncated = true
        }
        readUpTo.set(asset.asset, truncated ? lastRow : null)
      }

      const ceilings = [...readUpTo.values()].filter((v): v is number => v !== null)
      // No unread: everything up to "now" was read, the cursor goes forward regardless of whether transfers were found (see CURSOR_SAFETY_MS).
      // An unread coin without a single row (rate refusal on the first page) gives a ceiling of 0: the cursor stays in place.
      const next = ceilings.length > 0 ? Math.min(...ceilings) : Math.max(newestRow, Date.now() - CURSOR_SAFETY_MS)
      // The cursor does not go back.
      // Difference from the previous project: there, on a cold start with a rate refusal, the cursor "0" went to the database, and the next pass read
      // the address history from the beginning of time. We do not write zero: without a cursor the next pass again takes the last day.
      const result = Math.max(next, cursor ? Number(cursor) : 0)
      return { transfers, cursor: result > 0 ? String(result) : null }
    },
  }
}
