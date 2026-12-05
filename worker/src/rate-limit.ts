/**
 * The rate limiter is a "token bucket". The algorithm and the call rateLimit(key, how many, per how many ms) are from rate-limit.ts of a previous project.
 *
 * Each key has a bucket of limit tokens, refilled at limit per windowMs. A request takes a token; no tokens means a refusal.
 * It lets a short burst through (a person pressed fast three times) and chokes a steady stream (a script in a loop).
 *
 * WHY IT IS HERE. Each order takes an amount "tail" for a day, and one plan has 99 tails. Without a limiter one script
 * takes them all and stops sales.
 *
 * WHY NOT "AS IS". In the previous project counters lived in Redis or in process memory. A Worker has neither: Redis is a
 * server, and isolate memory is not shared and does not live between calls: a counter in it would give each isolate its own limit. So
 * the bucket lies in D1.
 * WHY ONE QUERY. The check "is there a token" and the spend must be indivisible (in the previous project there was a Lua script for this):
 * with two queries two simultaneous calls would both see the last token and both pass. Here it is one UPSERT with RETURNING.
 *
 * IF THE DATABASE DID NOT ANSWER, the request is SKIPPED, as before: the limiter protects against nuisance, not against hacking.
 */
export type RateLimitResult = { ok: boolean; retryAfterMs: number }

export async function rateLimit(db: D1Database, key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
  const now = Date.now()
  try {
    // A new bucket: full minus one token. An old one: top up for the elapsed time (not above limit) and, if a token has accumulated, spend it.
    // In SET all expressions are computed from values BEFORE the update, so tokens and ok see the same top-up.
    const rr = await db.prepare(
      `INSERT INTO vedro (key, tokens, ts, ok) VALUES (?1, ?2 - 1, ?3, 1)
       ON CONFLICT(key) DO UPDATE SET
         tokens = MIN(?2, tokens + MAX(0, ?3 - ts) * ?2 * 1.0 / ?4) - (MIN(?2, tokens + MAX(0, ?3 - ts) * ?2 * 1.0 / ?4) >= 1),
         ok = (MIN(?2, tokens + MAX(0, ?3 - ts) * ?2 * 1.0 / ?4) >= 1),
         ts = ?3
       RETURNING tokens, ok`).bind(key, limit, now, windowMs).first<{ tokens: number; ok: number }>()
    if (!rr || rr.ok === 1) return { ok: true, retryAfterMs: 0 }
    return { ok: false, retryAfterMs: Math.ceil((1 - rr.tokens) * (windowMs / limit)) }
  } catch (e) {
    console.error('Limiter: the database did not answer, skipping the request:', e instanceof Error ? e.message : e)
    return { ok: true, retryAfterMs: 0 }
  }
}

/** Old buckets are cleaned by the cashier once per pass: otherwise the table would pile up a bucket for every IP that came once. */
export const chistitVedra = (db: D1Database) => db.prepare('DELETE FROM vedro WHERE ts < ?1').bind(Date.now() - 3600_000)

/**
 * A key by IP without the IP itself: buyers' addresses must not lie in the purchase database. A salted hash from settings and with a date: the key lives
 * a day and is not linked between days.
 */
export async function ipKey(ip: string, sol: string): Promise<string> {
  const day = new Date().toISOString().slice(0, 10)
  const bb = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${sol}|${day}|${ip}`))
  return [...new Uint8Array(bb).subarray(0, 12)].map((x) => x.toString(16).padStart(2, '0')).join('')
}
