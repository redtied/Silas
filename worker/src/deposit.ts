/**
 * Identifying a crypto transfer by amount. Carried over from src/lib/deposit.ts of a previous project, the arithmetic unchanged.
 *
 * THE TASK. One address for everyone. A transfer has no name or label: from the chain only the coin, network, amount, hash and time are visible. The sender
 * can be recognized in a single way: assign them in advance an AMOUNT that nobody else expects at that moment.
 *
 * HOW. A "tail" in the last digits is added to the price: a $5 plan is paid as 5.37. The pair (coin, network, amount) is recorded in the order
 * under a unique index, so the database simply will not let a second live order be created for the same amount.
 *
 * RULE 5: EVERYTHING IN WHOLE NUMBERS. Comparing amounts here is not display but a decision "whose money is this". In a double 10.23 is not equal to 10.23,
 * so coin amounts live as bigint in smallest units, and go outward as a string.
 *
 * RULE 6: ROUNDING IS DIRECTED DELIBERATELY. We ask up, credit down, extra digits from the chain are dropped, not
 * rounded: rounding up on parsing could turn someone else's transfer into a match with an order.
 */
import type { DepositAsset } from './coins'

const scale = (decimals: number): bigint => 10n ** BigInt(decimals)

/** Parses a coin amount into smallest units. Extra digits are DROPPED. null if it does not look like an amount. */
export function parseAmount(raw: string, decimals: number): bigint | null {
  const value = raw.trim()
  if (!/^\d+(\.\d+)?$/.test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  const cut = fraction.slice(0, decimals).padEnd(decimals, '0')
  try { return BigInt(whole) * scale(decimals) + BigInt(cut || '0') } catch { return null }
}

/** Back into a string with exactly decimals digits: 1023n, 2 -> "10.23". */
export function formatAmount(units: bigint, decimals: number): string {
  const s = scale(decimals)
  const whole = units / s
  const fraction = (units % s).toString().padStart(decimals, '0')
  return decimals === 0 ? String(whole) : `${whole}.${fraction}`
}

/**
 * From the network's smallest units into our identification units: the network gives USDT in micro-dollars (6 digits), we identify by two:
 * 10023700 -> 1002. Extra digits are DROPPED (amounts are non-negative, bigint division rounds down).
 */
export function rawToUnits(raw: bigint, chainDecimals: number, decimals: number): bigint {
  if (chainDecimals === decimals) return raw
  if (chainDecimals > decimals) return raw / scale(chainDecimals - decimals)
  return raw * scale(decimals - chainDecimals)
}

/** How many units of the coin an amount in cents costs. UP: better to ask for one smallest unit more than to receive too little. */
export function unitsForCents(cents: number, rateCents: number, decimals: number): bigint {
  const numerator = BigInt(cents) * scale(decimals)
  const denominator = BigInt(rateCents)
  return (numerator + denominator - 1n) / denominator
}

/** How many cents these coin units cost. DOWN: a fraction below a cent cannot be credited anyway. */
export function centsForUnits(units: bigint, rateCents: number, decimals: number): number {
  return Number((units * BigInt(rateCents)) / scale(decimals))
}

/**
 * The transfer amount: the base plus a random tail. Random, not by a counter: with a counter the neighboring order's amount is guessable, and
 * someone else's transfer could be intercepted by creating an order for the same amount. Randomness is from crypto, not Math.random: the tail
 * here is the only thing that tells one payer from another.
 * Called in a loop: if the amount is taken, the database rejects the insert by claim_key, we take the next tail.
 */
export function withDust(base: bigint, asset: DepositAsset): bigint {
  const buffer = new Uint32Array(1)
  crypto.getRandomValues(buffer)
  return base + BigInt(1 + (buffer[0] % asset.dustSlots))
}

/** The amount-occupancy key: while an order awaits payment, it lies in the unique index. */
export const claimKeyFor = (asset: string, network: string, amount: string): string => `${asset}:${network}:${amount}`
