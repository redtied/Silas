/**
 * The EVM network scanner: incoming ERC-20 and native coin transfers via ordinary JSON-RPC of a public node, without a key.
 * Carried over from chains/evm.ts of a previous project; the logic is untouched, settings come from env.
 *
 * ONE SCANNER FOR ALL EVM NETWORKS: they differ only by the node address and contract addresses.
 *
 * TOKENS AND THE NATIVE COIN ARE READ DIFFERENTLY:
 *   An ERC-20 transfer is an event in the log: found with one eth_getLogs by contract and recipient. Exact and complete.
 *   A native transfer emits no event, it is visible only in the block body: blocks are read one at a time. Hence catching up is slow
 *   (no more than MAX_NATIVE_BLOCKS per pass), and a transfer FROM INSIDE A CONTRACT (how some exchanges withdraw) is not visible in the block body
 *   at all, so there is a BALANCE WATCHDOG: if the balance grew more than what was found, a complaint with the exact difference goes to the log.
 *
 * On a free Worker the native coin is turned off in coins.ts (10 ms of CPU is not enough to parse block bodies); the code is left
 * working: it will turn on by a flag when there is somewhere to run it.
 */
import type { DepositAsset, Env } from '../coins'
import type { ChainPoll, ChainTransfer, ChainWatcher, Log } from './types'

/**
 * Nodes by network. THE ADDRESSES WERE CHOSEN BY TESTING, not by a "public nodes" list: on eth_getLogs with a recipient filter they behave
 * differently. Arbitrum: publicnode refuses even at 200 blocks, the official arb1.arbitrum.io gives 5000. Base: the opposite,
 * mainnet.base.org refuses after 200, publicnode gives 5000.
 * nativeScan: whether the native coin can be read: in Arbitrum a block comes every 0.29 s, keeping up block by block is physically impossible.
 */
const RPC: Record<string, { env: 'ETH_RPC_URL' | 'BASE_RPC_URL' | 'ARB_RPC_URL'; fallback: string; nativeScan: boolean }> = {
  ETH: { env: 'ETH_RPC_URL', fallback: 'https://ethereum-rpc.publicnode.com', nativeScan: true },
  BASE: { env: 'BASE_RPC_URL', fallback: 'https://base-rpc.publicnode.com', nativeScan: true },
  ARB: { env: 'ARB_RPC_URL', fallback: 'https://arb1.arbitrum.io/rpc', nativeScan: false },
}

/** keccak256("Transfer(address,address,uint256)") */
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
/** Blocks per eth_getLogs. Public nodes give up to about two thousand: we take with a margin. */
const MAX_LOG_RANGE = 1000
/** Blocks per pass for the native coin. Modest: free nodes answer 403 somewhere in the middle of a volley of a hundred block bodies. */
const MAX_NATIVE_BLOCKS = 25
const THROTTLE_MS = 120
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
/**
 * How far back we look on a cold start. A previous project had 300 blocks for all networks; here by time: about a day will not work
 * (that is thousands of requests), so we take one eth_getLogs range. A cold start happens once, on an empty database without orders.
 */
const COLD_START_BLOCKS = 300

type RpcLog = { address: string; topics: string[]; data: string; blockNumber: string; transactionHash: string; logIndex: string }
type RpcTx = { hash: string; to: string | null; from: string; value: string }
type RpcBlock = { number: string; timestamp: string; transactions: RpcTx[] }

const hexToNumber = (hex: string): number => parseInt(hex, 16)
const toHex = (n: number): string => `0x${n.toString(16)}`
/** The address laid out into 32 bytes: that is the form it lies in in topics. */
const topicFor = (address: string): string => `0x${'0'.repeat(24)}${address.slice(2).toLowerCase()}`
/** EVM addresses are case-insensitive. */
const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

export function evmWatcher(network: string, assets: readonly DepositAsset[], address: string, env: Env, log: Log): ChainWatcher {
  const node = RPC[network]
  if (!node) throw new Error(`For the network ${network} no node is set in chains/evm.ts`)
  const url = env[node.env]?.trim() || node.fallback
  const tokens = assets.filter((a) => a.contract !== null)
  const native = assets.find((a) => a.contract === null) ?? null
  // Not "not supported yet" but "not allowed": orders would be accepted, and nobody would read the payment for them
  if (native && !node.nativeScan) throw new Error(`Network ${network}: there is nothing to read the native coin with here: remove ${native.label} or accept only tokens`)

  /** How many confirmations the most cautious coin of this network requires. */
  const needConfirmations = Math.max(...assets.map((a) => a.confirmations))
  let rpcId = 0

  async function call<T>(method: string, params: unknown[]): Promise<T> {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) })
    if (!res.ok) throw new Error(`${network} RPC ${method}: HTTP ${res.status}`)
    const body = (await res.json()) as { result?: T; error?: { code: number; message: string } }
    if (body.error) throw new Error(`${network} RPC ${method}: ${body.error.message} (code ${body.error.code})`)
    if (body.result === undefined || body.result === null) throw new Error(`${network} RPC ${method}: an empty answer`)
    return body.result
  }

  /** Block time. A cache per pass: neighboring transfers often share a block. */
  async function blockTime(number: number, cache: Map<number, number>): Promise<number> {
    const hit = cache.get(number)
    if (hit !== undefined) return hit
    const block = await call<{ timestamp: string }>('eth_getBlockByNumber', [toHex(number), false])
    const at = hexToNumber(block.timestamp)
    cache.set(number, at)
    return at
  }

  return {
    network,
    async poll(cursor: string | null): Promise<ChainPoll> {
      const tip = hexToNumber(await call<string>('eth_blockNumber', []))
      // Above this height a transfer has not yet gathered confirmations
      const safeBlock = tip - (needConfirmations - 1)
      if (safeBlock <= 0) return { transfers: [], cursor }
      const done = cursor ? Number(cursor) : Math.max(0, safeBlock - COLD_START_BLOCKS)
      if (safeBlock <= done) return { transfers: [], cursor }

      const from = done + 1
      const transfers: ChainTransfer[] = []
      const times = new Map<number, number>()

      // ─────────────────────── ERC-20 tokens ───────────────────────
      // How far tokens were read: the range is limited by the node limit, and the cursor must not be moved beyond what was read
      const tokenTo = Math.min(safeBlock, from + MAX_LOG_RANGE - 1)
      for (const asset of tokens) {
        const logs = await call<RpcLog[]>('eth_getLogs', [{
          fromBlock: toHex(from), toBlock: toHex(tokenTo), address: asset.contract,
          topics: [TRANSFER_TOPIC, null, topicFor(address)], // recipient third: Transfer(from indexed, to indexed, value)
        }])
        for (const entry of logs) {
          // THE MAIN CHECK. The contract address filter is in the request itself, but we check the answer too: the price of a mistake is a key for nothing
          if (!sameAddress(entry.address, asset.contract as string)) { log(`! A foreign contract posing as ${asset.asset}: ${entry.address}`); continue }
          const to = `0x${entry.topics[2]?.slice(-40) ?? ''}`
          if (!sameAddress(to, address)) continue
          const raw = BigInt(entry.data)
          if (raw <= 0n) continue
          const blockNumber = hexToNumber(entry.blockNumber)
          transfers.push({
            txId: entry.transactionHash,
            vout: hexToNumber(entry.logIndex), // the event number in the block: transfers of one transaction must be told apart
            asset: asset.asset, network: asset.network, raw,
            at: new Date((await blockTime(blockNumber, times)) * 1000),
            confirmations: tip - blockNumber + 1, toAddress: to,
          })
        }
      }

      // ─────────────────────── native coin ───────────────────────
      let nativeTo = tokenTo
      if (native) {
        nativeTo = Math.min(safeBlock, from + MAX_NATIVE_BLOCKS - 1)
        let incoming = 0n
        let spentFromUs = false
        for (let number = from; number <= nativeTo; number++) {
          if (number > from) await pause(THROTTLE_MS)
          let block: RpcBlock
          try { block = await call<RpcBlock>('eth_getBlockByNumber', [toHex(number), true]) } catch (e) {
            // The node blinked. What was read up to this point stays valid: we move the boundary to the last successful block
            log(`! ${network}: block ${number} was not read (${e instanceof Error ? e.message : e}), I will continue from it on the next pass`)
            nativeTo = number - 1
            break
          }
          const at = hexToNumber(block.timestamp)
          times.set(number, at)
          block.transactions.forEach((tx, index) => {
            // Something left this address: the balance watchdog is turned off in this stretch, otherwise it would raise a false alarm
            if (tx.from && sameAddress(tx.from, address)) spentFromUs = true
            if (!tx.to || !sameAddress(tx.to, address)) return
            const raw = BigInt(tx.value)
            if (raw <= 0n) return
            incoming += raw
            // The number inside the block is by the transaction's place: the transaction order in a block is immutable
            transfers.push({ txId: tx.hash, vout: index, asset: native.asset, network: native.network, raw, at: new Date(at * 1000), confirmations: tip - number + 1, toAddress: tx.to })
          })
        }
        // -- Balance watchdog -- a safeguard, its failure does not crash the pass (a balance at an old block is kept only by archive nodes)
        if (!spentFromUs && nativeTo >= from) {
          try {
            const [before, after] = await Promise.all([call<string>('eth_getBalance', [address, toHex(from - 1)]), call<string>('eth_getBalance', [address, toHex(nativeTo)])])
            const delta = BigInt(after) - BigInt(before)
            if (delta !== incoming) log(`! ${network}: the balance changed by ${delta}, while transfers found for ${incoming} (blocks ${from}–${nativeTo}). The difference ${delta - incoming} looks like a transfer from inside a contract, it must be attached to an order by hand`)
          } catch (e) {
            log(`· ${network}: the balance check did not pass (${e instanceof Error ? e.message : e})`)
          }
        }
      }

      // The cursor goes only to where ALL network sources were read: the maximum of two marks would carry it past the unread
      const next = native ? Math.min(tokenTo, nativeTo) : tokenTo
      return { transfers, cursor: String(Math.max(next, done)) }
    },
  }
}
