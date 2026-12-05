/**
 * The Solana scanner: incoming SOL and SPL tokens (USDT, USDC). Carried over from chains/solana.ts of a previous project, adapted for the Worker.
 *
 * THE MAIN DIFFERENCE FROM THE OTHER NETWORKS. In Solana tokens lie NOT on the wallet address but on separate token accounts: each
 * (owner, token) pair has its own account with its own address. So we must watch not the wallet address but these accounts: their addresses
 * we ask the node for, so as not to derive them ourselves and make a mistake.
 *
 * WHY THERE IS NO CONFIRMATION COUNTER. All requests go with the "finalized" commitment: in Solana this means the block is already irreversible.
 * There is nothing to count on top of that: hence confirmations: 1 in the config.
 *
 * THE CURSOR IS THE SLOT NUMBER. Signatures differ between accounts, while the slot is shared by the whole network, so one number marks the place
 * across all accounts at once.
 *
 * THE AMOUNT IS TAKEN AS A BALANCE DIFFERENCE, not from parsing instructions. This is more reliable: a transfer may arrive in any way:
 * a transfer, an exchange inside a contract, closing an account: and the balance difference before and after the transaction is right in any case.
 *
 * CHANGES FOR THE WORKER (2026-11-20):
 *  - the node address from env, not process.env (there is none in a Worker);
 *  - limits lowered. A free Worker has 50 subrequests per call, and in one cashier pass ALL scanners run at once
 *    (TRON, three EVM networks and this one). Each signature is a separate request for a transaction, so we take eight per pass.
 *    Under-reading does not break this: the cursor then does not move, and the rest is read next time.
 */
import type { DepositAsset, Env } from '../coins'
import type { ChainPoll, ChainTransfer, ChainWatcher, Log } from './types'

/** Signatures per pass per account. Few on purpose: see the header about subrequests. */
const MAX_SIGNATURES = 8
/** How many token accounts per token we consider normal. A wallet of our own has exactly one. */
const MAX_TOKEN_ACCOUNTS = 2
/** How far back we look on a cold start: a slot is ~0.4 s, about a day. */
const COLD_START_SLOTS = 200_000

type SigInfo = { signature: string; slot: number; err: unknown }

type TokenBalance = {
  accountIndex: number
  mint: string
  owner?: string
  uiTokenAmount: { amount: string; decimals: number }
}

type TxResult = {
  slot: number
  blockTime: number | null
  meta: { err: unknown; preBalances: number[]; postBalances: number[]; preTokenBalances?: TokenBalance[]; postTokenBalances?: TokenBalance[] } | null
  transaction: { message: { accountKeys: Array<{ pubkey: string }> } }
}

export function solanaWatcher(assets: readonly DepositAsset[], address: string, env: Env, log: Log): ChainWatcher {
  const RPC = env.SOL_RPC_URL?.trim() || 'https://api.mainnet-beta.solana.com'
  const tokens = assets.filter((a) => a.contract !== null)
  const native = assets.find((a) => a.contract === null) ?? null
  let rpcId = 0

  async function call<T>(method: string, params: unknown[]): Promise<T> {
    const res = await fetch(RPC, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
    })
    if (!res.ok) throw new Error(`Solana RPC ${method}: HTTP ${res.status}`)
    const body = (await res.json()) as { result?: T; error?: { code: number; message: string } }
    if (body.error) throw new Error(`Solana RPC ${method}: ${body.error.message} (code ${body.error.code})`)
    if (body.result === undefined) throw new Error(`Solana RPC ${method}: an empty answer`)
    return body.result
  }

  // The transaction version we declare to the node. Zero means only legacy and v0; on meeting a newer transaction the node does NOT skip
  // it but answers with an error, and the whole cashier pass fails. Caught on the live network: version 1 transactions passed by.
  // So the bar raises itself by the error text and then holds. We have nothing to parse anyway: we read only
  // meta (balances before and after) and accountKeys, and they are the same for any version. With jsonParsed accountKeys also include addresses
  // from lookup tables, so the balance indexes match: otherwise the native amount could be attributed to someone else's account.
  let version = 0

  async function transaction(signature: string): Promise<TxResult | null> {
    try {
      return await call<TxResult | null>('getTransaction', [signature, { commitment: 'finalized', encoding: 'jsonParsed', maxSupportedTransactionVersion: version }])
    } catch (e) {
      const text = e instanceof Error ? e.message : String(e)
      const mm = /version \((\d+)\)/.exec(text)
      if (mm && Number(mm[1]) > version) {
        version = Number(mm[1])
        log(`Solana: the node gives transactions of version ${version}, raising the bar`)
        return call<TxResult | null>('getTransaction', [signature, { commitment: 'finalized', encoding: 'jsonParsed', maxSupportedTransactionVersion: version }])
      }
      throw e
    }
  }

  // Token account addresses by token. Asked from the node and kept in memory: an account is created once and its address does not change.
  // In a Worker memory lives briefly (the instance dies between calls), so the request repeats: it is one subrequest, no trouble.
  const accountsByMint = new Map<string, string[]>()

  async function tokenAccounts(mint: string): Promise<string[]> {
    const hit = accountsByMint.get(mint)
    if (hit) return hit
    const res = await call<{ value: Array<{ pubkey: string }> }>('getTokenAccountsByOwner', [address, { mint }, { commitment: 'finalized', encoding: 'jsonParsed' }])
    const list = res.value.map((v) => v.pubkey)
    if (list.length > MAX_TOKEN_ACCOUNTS) log(`! Solana: the address has ${list.length} token accounts for ${mint.slice(0, 8)}... reading the first ${MAX_TOKEN_ACCOUNTS}, the rest will stay invisible`)
    const kept = list.slice(0, MAX_TOKEN_ACCOUNTS)
    // We do not cache an empty list: the account will appear on the first top-up, and a remembered emptiness would mean we never see it again.
    if (kept.length > 0) accountsByMint.set(mint, kept)
    return kept
  }

  /** Signatures newer than the cursor. Also returns whether we reached a known one. */
  async function freshSignatures(account: string, done: number): Promise<{ sigs: SigInfo[]; reachedKnown: boolean }> {
    const all = await call<SigInfo[]>('getSignaturesForAddress', [account, { limit: MAX_SIGNATURES, commitment: 'finalized' }])
    const sigs = all.filter((s) => s.slot > done && !s.err)
    // We reached the already processed if we met an old signature or if the node gave less than we asked: that means the history ended.
    const reachedKnown = all.length < MAX_SIGNATURES || all.some((s) => s.slot <= done)
    return { sigs, reachedKnown }
  }

  return {
    network: 'SOL',

    async poll(cursor: string | null): Promise<ChainPoll> {
      const tip = await call<number>('getSlot', [{ commitment: 'finalized' }])
      const cold = cursor === null
      const done = cold ? Math.max(0, tip - COLD_START_SLOTS) : Number(cursor)

      const transfers: ChainTransfer[] = []
      let newest = done
      let truncated = false

      // What we read now: the account and the coin lying on it
      const watch: Array<{ account: string; asset: DepositAsset }> = []
      for (const asset of tokens) for (const account of await tokenAccounts(asset.contract as string)) watch.push({ account, asset })
      // Native SOL lies on the wallet address itself
      if (native) watch.push({ account: address, asset: native })

      for (const { account, asset } of watch) {
        const { sigs, reachedKnown } = await freshSignatures(account, done)
        if (!reachedKnown) truncated = true

        for (const info of sigs) {
          let tx: TxResult | null
          try {
            tx = await transaction(info.signature)
          } catch (e) {
            // One unreadable transaction must not crash the whole pass, but it must not be swallowed either: we mark under-reading,
            // the cursor stays in place, and the next pass tries again. The rule is simple: re-reading is allowed, losing is not.
            log(`! Solana: the transaction ${info.signature.slice(0, 12)}... was not read (${e instanceof Error ? e.message : 'error'}), I am not moving the cursor`)
            truncated = true
            continue
          }
          if (!tx?.meta || tx.meta.err) continue // a failed transaction moves no money
          const at = tx.blockTime ? new Date(tx.blockTime * 1000) : new Date()
          if (info.slot > newest) newest = info.slot

          if (asset.contract === null) {
            // -- Native SOL: the difference in the wallet account balances --
            const index = tx.transaction.message.accountKeys.findIndex((k) => k.pubkey === address)
            if (index < 0) continue
            const delta = BigInt(tx.meta.postBalances[index] ?? 0) - BigInt(tx.meta.preBalances[index] ?? 0)
            if (delta <= 0n) continue // a negative difference is our own spending
            transfers.push({
              txId: info.signature,
              // The account number in the transaction: stable and tells apart transfers that came in one transaction to different accounts of ours
              vout: index,
              asset: asset.asset, network: asset.network, raw: delta, at, confirmations: 1, toAddress: address,
            })
          } else {
            // -- SPL tokens: the difference in token account balances --
            // THE MAIN CHECK: mint must match the address from the config. A token with the ticker USDC is issued in Solana by anyone in minutes,
            // and only the issue address can be trusted.
            const ours = (b: TokenBalance) => b.mint === asset.contract && b.owner === address
            const post = (tx.meta.postTokenBalances ?? []).filter(ours)
            const pre = tx.meta.preTokenBalances ?? []
            for (const after of post) {
              const before = pre.find((b) => b.accountIndex === after.accountIndex && ours(b))
              const delta = BigInt(after.uiTokenAmount.amount) - BigInt(before?.uiTokenAmount.amount ?? '0')
              if (delta <= 0n) continue
              // The token decimals must match the config: if they diverge the amount would be understood as a thousand times larger or smaller
              if (after.uiTokenAmount.decimals !== asset.chainDecimals) {
                log(`! ${asset.label}: the network gives decimals=${after.uiTokenAmount.decimals}, in the config ${asset.chainDecimals} - the transfer ${info.signature} skipped`)
                continue
              }
              transfers.push({ txId: info.signature, vout: after.accountIndex, asset: asset.asset, network: asset.network, raw: delta, at, confirmations: 1, toAddress: account })
            }
          }
        }
      }

      // A cold start does not parse history: exactly as in the other scanners, so under-reading on it is no reason to freeze.
      if (truncated && !cold) {
        log(`! Solana: in ${MAX_SIGNATURES} signatures did not reach the slot ${done}. I am not moving the cursor so as not to lose transfers below what was read: it will be read next time`)
        return { transfers, cursor }
      }
      // There is no under-reading: so all signatures newer than the cursor were parsed, and it can be moved toward the chain head.
      // An offset of one slot is in case something finalized after we asked for the slot.
      return { transfers, cursor: String(Math.max(newest, tip - 1)) }
    },
  }
}
