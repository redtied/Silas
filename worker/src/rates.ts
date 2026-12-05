/**
 * The coin rate in cents. Carried over from src/lib/rates.ts of a previous project, unchanged in meaning.
 *
 * NEEDED ONLY BY VOLATILE COINS. A stablecoin's rate equals the dollar by definition, and going for it means adding a point
 * of failure out of nowhere: a down price source would stop USDT acceptance for no reason.
 *
 * THE SOURCE IS ONE: the Kraken public ticker, without a key and account. One is enough, because a source failure does not lose money:
 * the transfer stays unrecognized and will be credited by the next pass.
 *
 * Only the Worker goes for the rate. The buyer's browser never goes to Kraken: that would expose the very fact of a purchase.
 *
 * The cache lives for the Worker isolate's lifetime, 15 seconds: less than the confirmation time in any network of the list.
 */
const CACHE_TTL_MS = 15_000
/** Protection from a broken answer: zero, negative and junk. At such a rate the credit would go to thousands of dollars or to zero. */
const MAX_SANE_CENTS = 100_000_000

const cache = new Map<string, { cents: number; at: number }>()

export async function fetchRateCents(pair: string): Promise<number> {
  const hit = cache.get(pair)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.cents

  const res = await fetch(`https://api.kraken.com/0/public/Ticker?pair=${pair}`)
  if (!res.ok) throw new Error(`Kraken ${pair}: HTTP ${res.status}`)
  const body = (await res.json()) as { error?: string[]; result?: Record<string, { c?: string[] }> }
  // Kraken puts a refusal in the error field with a successful HTTP code
  if (body.error?.length) throw new Error(`Kraken ${pair}: ${body.error.join('; ')}`)
  // The pair name in the answer is normalized and differs from the requested one (XBTUSD -> XXBTZUSD): we take the single entry
  const entry = Object.values(body.result ?? {})[0]
  const cents = Math.round(Number(entry?.c?.[0]) * 100) // c is the last trade: [price, volume]
  if (!Number.isFinite(cents) || cents <= 0 || cents > MAX_SANE_CENTS) throw new Error(`Kraken ${pair}: a strange price ${entry?.c?.[0]}`)
  cache.set(pair, { cents, at: Date.now() })
  return cents
}

/** A hundred cents for a stablecoin, a request for the others. A separate function so that "asking a stablecoin for a price" has to be done deliberately. */
export async function rateCentsFor(asset: { stable: boolean; ratePair: string | null; label: string }): Promise<number> {
  if (asset.stable) return 100
  if (!asset.ratePair) throw new Error(`${asset.label}: the coin is volatile, but no pair is set for the rate`)
  return fetchRateCents(asset.ratePair)
}
