/**
 * Bitcoin scanner: incoming transfers to our address via Esplora (blockstream.info, the same API as mempool.space).
 * No key, no registration: this is a public endpoint of the chain explorer. Carried over from chains/btc.ts of a previous project, adapted for the Worker.
 *
 * WHY THE CURSOR IS THE BLOCK HEIGHT, NOT TIME. A block's time is set by the miner and can go BACKWARDS relative to the previous block.
 * A time cursor would drift past transfers on such a block; height grows strictly.
 *
 * CONFIRMATIONS. A transaction from the latest block must not be credited: a one-block rollback happens by itself, with no malice
 * at all. So the cursor never rises above `tip - (confirmations - 1)`, and transactions above that height do not get into the
 * selection at all.
 *
 * CHANGES FOR THE WORKER (2026-11-20):
 *  - the API address comes from env, not process.env (there is none in a Worker);
 *  - MAX_PAGES lowered from 20 to 4. A free Worker has 50 subrequests per call, and in one cashier pass ALL scanners run
 *    at once (TRON, three EVM networks, Solana and this one). Four pages is a hundred transactions per pass; more does not arrive
 *    at our address in a minute. Under-reading does not break this: the cursor then does not move, the rest is read next time;
 *  - the subaddressIndex field was removed: ChainTransfer of this project has none (it was needed only for Monero).
 */
import type { DepositAsset, Env } from '../coins'
import type { ChainPoll, ChainTransfer, ChainWatcher, Log } from './types'

/**
 * Pages per pass; Esplora gives 25 confirmed transactions per page.
 * IF THIS WAS NOT ENOUGH, the cursor does NOT move and a complaint goes to the log. This is a deliberate choice between two bad options:
 * paging goes from fresh to old, so "under-read" means a hole BELOW what was read, and moving the cursor forward would mean
 * silently and forever losing the transfers from that hole. A stuck cursor with a shout in the log is cured by hand; lost money is not.
 */
const MAX_PAGES = 4

/**
 * How far back we look on a cold start: 144 blocks, about a day. Without this bound the first pass on an address
 * with history would page through it to the very start, hit the page limit and get stuck there, complaining in the log every cycle.
 */
const COLD_START_BLOCKS = 144

/** A transaction in an Esplora answer: only the needed fields. */
type EsploraTx = {
  txid: string
  vout: Array<{ value: number; scriptpubkey_address?: string }>
  status: { confirmed: boolean; block_height?: number; block_time?: number }
}

/**
 * Whether this is our address. Bech32 (`bc1...`) by the standard allows any case and counts as the same address, so we compare it
 * case-insensitively. Base58 (`1...`, `3...`) is case-sensitive: there "similar" strings are DIFFERENT addresses, and they must not be equated by case.
 */
const sameAddress = (a: string, b: string): boolean => {
  if (a === b) return true
  const bech = (s: string) => /^(bc1|tb1)/i.test(s)
  return bech(a) && bech(b) && a.toLowerCase() === b.toLowerCase()
}

export function btcWatcher(assets: readonly DepositAsset[], address: string, env: Env, log: Log): ChainWatcher {
  const configuredBase = env.ESPLORA_API_BASE?.trim() ?? ''
  let end = configuredBase.length
  while (end > 0 && configuredBase[end - 1] === '/') end--
  const BASE = configuredBase.slice(0, end) || 'https://blockstream.info/api'
  const asset = assets.find((a) => a.contract === null)
  // Bitcoin has no tokens: any "coin with a contract" here is a config error, and quietly returning zero transfers for it is not allowed.
  if (!asset || assets.length !== 1) throw new Error(`The BTC network accepts only the native coin, in the config: ${assets.map((a) => a.label).join(', ')}`)

  async function get<T>(path: string): Promise<T> {
    const res = await fetch(`${BASE}${path}`)
    if (!res.ok) throw new Error(`Esplora ${path}: HTTP ${res.status}`)
    return (await res.json()) as T
  }

  return {
    network: 'BTC',

    async poll(cursor: string | null): Promise<ChainPoll> {
      // We ask for the tip as text: /blocks/tip/height returns a bare number, not JSON, and res.json() fails on it.
      const vertexText = await fetch(`${BASE}/blocks/tip/height`)
      if (!vertexText.ok) throw new Error(`Esplora /blocks/tip/height: HTTP ${vertexText.status}`)
      const tip = Number((await vertexText.text()).trim())
      if (!Number.isInteger(tip) || tip <= 0) throw new Error(`Esplora: a strange chain tip "${tip}»`)

      // Above this height transactions have not yet gathered the needed confirmations.
      const safeHeight = tip - (asset.confirmations - 1)
      const cold = cursor === null
      const done = cold ? Math.max(0, safeHeight - COLD_START_BLOCKS) : Number(cursor)
      // No new sufficiently confirmed blocks appeared: there is no need to walk the pages.
      if (safeHeight <= done) return { transfers: [], cursor }

      const transfers: ChainTransfer[] = []
      let lastOne: string | null = null
      let arrived = false

      for (let page = 0; page < MAX_PAGES; page++) {
        // Types are explicit: without them inference goes in a circle: "last" gets its type from txs, and txs from the request built from it.
        const path: string = lastOne ? `/address/${address}/txs/chain/${lastOne}` : `/address/${address}/txs/chain`
        const txs: EsploraTx[] = await get<EsploraTx[]>(path)
        if (txs.length === 0) { arrived = true; break } // the address history ended: everything there is was read

        for (const tx of txs) {
          const height = tx.status.block_height
          if (!tx.status.confirmed || height === undefined) continue
          if (height <= done) { arrived = true; break } // reached what was already processed: no reason to go further down
          if (height > safeHeight) continue // too fresh, few confirmations; there are old ones lower in the list: we go on

          tx.vout.forEach((out, vout) => {
            if (!out.scriptpubkey_address || !sameAddress(out.scriptpubkey_address, address)) return
            if (!Number.isInteger(out.value) || out.value <= 0) return
            transfers.push({
              txId: tx.txid,
              // The transaction output number is the natural index: one transaction may have several outputs to our address.
              vout,
              asset: asset.asset, network: asset.network,
              raw: BigInt(out.value), // satoshi
              // A safeguard against a missing block time: zero would turn into 1970, and the order of order processing goes by time.
              at: tx.status.block_time ? new Date(tx.status.block_time * 1000) : new Date(),
              confirmations: tip - height + 1,
              toAddress: out.scriptpubkey_address,
            })
          })
        }

        if (arrived) break
        lastOne = txs[txs.length - 1].txid
      }

      // A cold start does not parse history: exactly as in the other scanners, so under-reading on it is no reason to freeze.
      if (!arrived && !cold) {
        log(`! BTC: in ${MAX_PAGES} pages did not reach the height ${done}. I am not moving the cursor so as not to lose transfers below what was read: it will be read next time`)
        return { transfers, cursor }
      }
      return { transfers, cursor: String(safeHeight) }
    },
  }
}
