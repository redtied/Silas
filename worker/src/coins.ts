/**
 * Coins, networks, plans and acceptance rules. Carried over from src/lib/coins.ts of a previous project, almost as is.
 * The ONLY file that is configured: plans, enabled flags, new networks.
 *
 * Contract addresses, chainDecimals and the number of confirmations were verified in a previous project with requests to the networks themselves: touching them at random means
 * accepting transfers that do not exist or not seeing those that came.
 *
 * What changed against the previous project:
 *  - there is no process.env: in a Worker settings arrive as an env object, so walletAddress takes it as an argument;
 *  - instead of an arbitrary top-up amount, Pro plans;
 *  - the order lifetime is a day, not an hour: the person goes looking for a coin, not playing;
 *  - at start only TRON and EVM. Solana, BTC and XMR are added after the sample from the transfer (the network entries and scanners lie there).
 */

export interface Env {
  DB: D1Database
  WALLET_TRX_ADDRESS?: string
  WALLET_EVM_ADDRESS?: string
  WALLET_SOL_ADDRESS?: string
  WALLET_BTC_ADDRESS?: string
  SOL_RPC_URL?: string // our own Solana node; empty means the public api.mainnet-beta, which has hard request limits
  ESPLORA_API_BASE?: string // our own Esplora API for BTC; empty means the public blockstream.info/api
  TRONGRID_API_KEY?: string
  TRONGRID_API_BASE?: string
  ETH_RPC_URL?: string
  BASE_RPC_URL?: string
  ARB_RPC_URL?: string
  ISSUE_TOKEN?: string // the pass of the issue script (not the signing private key: there is none here and cannot be)
  RL_SALT?: string // salt for anonymizing the IP in the rate limiter
  TG_BOT_TOKEN?: string
  TG_CHAT_ID?: string
}

/**
 * Pro plans. The price in USD cents. The id goes to the database and the browser: it cannot be changed, only added to.
 *
 * The discount ladder is counted from a month: $5.00, $4.33, $4.00, $3.75 per month. The step is small on purpose: a long plan must be
 * more profitable but not so much that a short one looks like a punishment: a person buys an unfamiliar browser and will not start with a year.
 * We do not make a year four times cheaper than three months for the same reason we do not make a lifetime plan: a key with a date inside is
 * a subscription, and revenue is needed steady, not in one splash.
 *
 * PRICES OF DIFFERENT PLANS MUST NOT COINCIDE, and the difference between them must be larger than the identification tail (up to 99 smallest
 * units). Otherwise two plans would share one amount range, and a transfer would be identified as someone else's order: exactly the trouble the tail
 * was invented against. Here the step between prices is dollars, with a multiple margin.
 */
export const TARIFY = [
  { id: 'm1', days: 30, cents: 500 },
  { id: 'm3', days: 90, cents: 1300 },
  { id: 'm6', days: 180, cents: 2400 },
  { id: 'y1', days: 365, cents: 4500 },
] as const

export const DEPOSIT = {
  /** How long an order waits for payment. While it is alive its amount is taken and nobody else gets it: so the term is finite. */
  intentTtlMinutes: 24 * 60,
  /**
   * Live orders at once per account and per IP. Each order takes an amount "tail" for a day, and one price has only
   * dustSlots tails: without this ceiling one script would take them all and stop sales until tomorrow.
   */
  maxOpenIntents: 3,
} as const

/**
 * THE TOKEN CHECK GOES BY CONTRACT ADDRESS, NOT BY TICKER. Anyone can issue a token named USDT in a couple of minutes and send
 * even a million. Trusting the ticker from the node's answer means issuing a key for nothing. The ticker is the label on the box, the contract address is the box itself.
 */
export type ChainFamily = 'tron' | 'evm' | 'solana' | 'btc'

export type DepositNetwork = {
  /** The network code. It goes to the database and the API, cannot be changed: it would break old orders. */
  id: string
  family: ChainFamily
  networkLabel: string
  /** The token contract address; null means the network's native coin. Checked by EXACT match. */
  contract: string | null
  /** Decimals in the network's smallest unit: 6 for USDT. A property of the network, not our decision. */
  chainDecimals: number
  /** Decimals taking part in IDENTIFICATION. Our decision, rigidly tied to dustSlots: the maximum overpayment = dustSlots x 10^-decimals. */
  decimals: number
  /** How many different "tails" one base amount can have. */
  dustSlots: number
  /** Confirmations before crediting. Zero would mean a key for a transaction that can still be cancelled. */
  confirmations: number
  /** The name of the setting with our wallet address in this network. The address itself is not stored in code. */
  addressEnv: 'WALLET_TRX_ADDRESS' | 'WALLET_EVM_ADDRESS' | 'WALLET_SOL_ADDRESS' | 'WALLET_BTC_ADDRESS'
  /** false: the network stays in the config (the scanner must recognize old transfers), but is not offered to the buyer. */
  enabled: boolean
}

export type DepositCoin = {
  asset: string
  assetLabel: string
  /** The rate equals the dollar by definition: there is no need to go for a price. */
  stable: boolean
  /** The Kraken public ticker pair (rates.ts). null for a stablecoin. */
  ratePair: string | null
  networks: readonly DepositNetwork[]
}

/**
 * VOLATILE COINS ARE CREDITED AT THE RATE AT THE MOMENT THE MONEY ARRIVES (rule 7). The order shows a guide; how much that is in dollars
 * is decided by the cashier when it sees the transfer in the chain. Otherwise a rate fixed a day ahead becomes a free option.
 */
export const DEPOSIT_COINS: readonly DepositCoin[] = [
  {
    asset: 'USDT', assetLabel: 'USDT', stable: true, ratePair: null,
    networks: [
      {
        id: 'TRX', family: 'tron', networkLabel: 'TRON (TRC-20)',
        // Tether USDT on TRON. Source: tronscan.org, the Tether USD contract.
        contract: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
        chainDecimals: 6,
        // 2 digits: 5.37, not 5.3712. People type four digits with mistakes, especially from a phone, and a mistake in the amount is a
        // transfer the cashier does not identify, and sorting by hand. The price of the decision: up to 99 cents on top and 99 live orders per plan.
        decimals: 2, dustSlots: 99,
        // TronGrid with only_confirmed gives only solidified transactions, which is already irreversible.
        confirmations: 1, addressEnv: 'WALLET_TRX_ADDRESS', enabled: true,
      },
      {
        id: 'ETH', family: 'evm', networkLabel: 'Ethereum (ERC-20)',
        // Tether USD on Ethereum. Source: etherscan.io, the Tether USD contract.
        contract: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
        chainDecimals: 6, decimals: 2, dustSlots: 99,
        // Twelve blocks are about two and a half minutes: finality in Ethereum comes later than inclusion in a block.
        confirmations: 12, addressEnv: 'WALLET_EVM_ADDRESS', enabled: true,
      },
      {
        id: 'ARB', family: 'evm', networkLabel: 'Arbitrum',
        // USD₮0 is the omnichain version of USDT, on Arbitrum it is the canonical USDT (issued under a Tether license, backed 1:1
        // in a vault on Ethereum). The contract's ticker is "USD₮0": verified by querying the contract. It is a wrapper, one more layer of risk,
        // so USDC issued by Circle directly stands beside it.
        contract: '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9',
        chainDecimals: 6, decimals: 2, dustSlots: 99,
        // An Arbitrum block is about a third of a second, 120 blocks are about half a minute.
        confirmations: 120, addressEnv: 'WALLET_EVM_ADDRESS', enabled: true,
      },
      {
        id: 'SOL', family: 'solana', networkLabel: 'Solana',
        // Tether USDT on Solana. Verified by querying the network on 2026-11-20: decimals 6, 3.84 billion in circulation: a fake does not have such volumes.
        contract: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
        chainDecimals: 6, decimals: 2, dustSlots: 99,
        // All requests go with the "finalized" commitment, which is already irreversible: a separate confirmation counter is not needed.
        confirmations: 1, addressEnv: 'WALLET_SOL_ADDRESS', enabled: true,
      },
    ],
  },
  {
    // USDC on L2 is more appropriate than USDT: Circle issues it THERE DIRECTLY. On Base it is the only sensible option: the token that is called
    // USDT there has nothing to do with Tether (its contract answers "decimals 18": a fake for those who trust the ticker).
    asset: 'USDC', assetLabel: 'USDC', stable: true, ratePair: null,
    networks: [
      {
        id: 'BASE', family: 'evm', networkLabel: 'Base',
        // Circle USDC on Base. Verified by querying the contract: the ticker "USDC", decimals 6.
        contract: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
        chainDecimals: 6, decimals: 2, dustSlots: 99,
        confirmations: 30, addressEnv: 'WALLET_EVM_ADDRESS', enabled: true, // a Base block is two seconds, 30 blocks are about a minute
      },
      {
        id: 'ARB', family: 'evm', networkLabel: 'Arbitrum',
        // Circle USDC on Arbitrum. Verified by querying the contract: the ticker "USDC", decimals 6.
        contract: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
        chainDecimals: 6, decimals: 2, dustSlots: 99,
        confirmations: 120, addressEnv: 'WALLET_EVM_ADDRESS', enabled: true,
      },
      {
        id: 'SOL', family: 'solana', networkLabel: 'Solana',
        // Circle USDC on Solana. Verified by querying the network on 2026-11-20: decimals 6, 8.56 billion in circulation.
        contract: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        chainDecimals: 6, decimals: 2, dustSlots: 99,
        confirmations: 1, addressEnv: 'WALLET_SOL_ADDRESS', enabled: true,
      },
    ],
  },
  {
    // Native SOL. Unlike native ETH it is read cheaply: transfers are seen by the address's own signatures, block bodies
    // need not be parsed, so it fits into a free Worker.
    asset: 'SOL', assetLabel: 'SOL', stable: false, ratePair: 'SOLUSD',
    networks: [
      {
        id: 'SOL', family: 'solana', networkLabel: 'Solana',
        contract: null,
        chainDecimals: 9,
        // 6 digits: at a price of about two hundred dollars the step is a fifth of a cent, the tail overpayment up to two cents.
        decimals: 6, dustSlots: 99, confirmations: 1, addressEnv: 'WALLET_SOL_ADDRESS', enabled: true,
      },
    ],
  },
  {
    // Bitcoin. Added at the owner's request on 2026-11-20: it is where money is held by those who do not touch stablecoins at all.
    // It is read cheaply despite being native: Esplora gives an ADDRESS's history as a ready list, block bodies need not be parsed
    // (that is the whole difference from native ETH, which is why it is turned off).
    asset: 'BTC', assetLabel: 'Bitcoin', stable: false, ratePair: 'XBTUSD', // in a Kraken answer the pair comes as XXBTZUSD: rates.ts takes the single entry
    networks: [
      {
        id: 'BTC', family: 'btc', networkLabel: 'Bitcoin',
        contract: null,
        chainDecimals: 8,
        // All 8 digits: a satoshi costs about a tenth of a cent, so a tail of 99 satoshi is a dime of overpayment.
        // There is nothing to shorten, and any shortening here is an amount that would have to be sorted out by hand.
        decimals: 8, dustSlots: 99,
        // Two blocks. One almost suffices, but a one-block rollback in Bitcoin happens by itself, with no malice at all.
        confirmations: 2, addressEnv: 'WALLET_BTC_ADDRESS', enabled: true,
      },
    ],
  },
  {
    asset: 'ETH', assetLabel: 'ETH', stable: false, ratePair: 'ETHUSD',
    networks: [
      {
        id: 'ETH', family: 'evm', networkLabel: 'Ethereum',
        contract: null,
        chainDecimals: 18,
        // 7 digits: at a price of about two and a half thousand the step is a quarter cent, the overpayment up to three cents.
        decimals: 7, dustSlots: 99, confirmations: 12, addressEnv: 'WALLET_EVM_ADDRESS',
        // OFF, and not "haven't got around to it". A native transfer leaves no event in the log: it is visible only in the block body,
        // blocks are read one at a time, and an Ethereum block body is hundreds of kilobytes of JSON. A free Worker has 10 ms of CPU and
        // 50 subrequests per call: parsing two dozen blocks does not fit in that. Turn on only on a paid Workers plan
        // or when chain reading moves to our own machine. The scanner (chains/evm.ts) can read the native coin.
        enabled: false,
      },
    ],
  },
]

/** The "coin + network" pair as one record: that is the form in which the order, the cashier and the database know it. */
export type DepositAsset = DepositNetwork & { asset: string; assetLabel: string; network: string; label: string; stable: boolean; ratePair: string | null }

export const DEPOSIT_ASSETS: readonly DepositAsset[] = DEPOSIT_COINS.flatMap((coin) =>
  coin.networks.map((net) => ({ ...net, asset: coin.asset, assetLabel: coin.assetLabel, network: net.id, label: `${coin.assetLabel} · ${net.networkLabel}`, stable: coin.stable, ratePair: coin.ratePair })))

export const findDepositAsset = (asset: string, network: string): DepositAsset | null =>
  DEPOSIT_ASSETS.find((a) => a.asset === asset && a.network === network) ?? null

/**
 * Our wallet address in this network. From the Worker's settings, not from code: a swapped address in the repository is buyers'
 * money going past the cashier and without a trace. The addresses are NEW, not from a previous project: amount occupancy is checked by an index in ITS OWN database, and two
 * projects on one address would issue one amount to two people: the first transfer would close both orders, and the logs would be clean.
 */
export function walletAddress(asset: DepositAsset, env: Env): string {
  const value = env[asset.addressEnv]?.trim()
  if (!value) throw new Error(`${asset.addressEnv} is not set: without it payments cannot be accepted ${asset.label}`)
  return value
}

/** Networks that can be offered to a buyer: enabled AND with an address set. A network without an address is an order with nowhere to pay. */
export const enabledDepositAssets = (env: Env): readonly DepositAsset[] => DEPOSIT_ASSETS.filter((a) => a.enabled && !!env[a.addressEnv]?.trim())
