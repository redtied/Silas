/**
 * Key issuing: the Worker's side. It does NOT sign and cannot sign: there is no private key here, and it cannot be stolen from here
 * for exactly that reason. The Worker only gives the owner's script the list of paid orders and accepts already signed keys from it.
 *
 * Entry is by the ISSUE_TOKEN pass (the Worker's secret). It is NOT a signing key: with a stolen pass one can put junk into an order
 * instead of a key (the browser will reject it by signature) and see the hashes of the paying accounts: unpleasant, but Pro cannot be written for oneself this way.
 * If the pass is not set, these paths do not exist at all.
 */
import { enabledDepositAssets, type Env } from './coins'
import type { Outcome } from './orders'

export const ISSUE_PATH = { list: '/v1/vydacha/spisok', put: '/v1/vydacha/polozhit' } as const

// Constant-time comparison: the pass cannot be guessed by response time
async function passValid(env: Env, req: Request): Promise<boolean> {
  const needed = env.ISSUE_TOKEN?.trim()
  const given = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? ''
  if (!needed || needed.length < 24) return false
  const hh = async (ss: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ss)))
  const [aa, bb] = await Promise.all([hh(needed), hh(given)])
  let rr = 0
  for (let i = 0; i < aa.length; i++) rr |= aa[i] ^ bb[i]
  return rr === 0
}

export async function issuance(env: Env, req: Request, pathName: string, tt: Record<string, unknown>): Promise<Outcome> {
  if (!(await passValid(env, req))) return { code: 404, bodyData: { error: 'otkaz' } } // as a nonexistent path: we do not hint that there is something here

  if (pathName === ISSUE_PATH.list) {
    const paid = await env.DB.prepare(
      "SELECT id, akk, dnej_itog AS dnej, paid_at, asset, network, amount, amount_cents FROM zayavka WHERE status = 'oplachena' AND kluch IS NULL ORDER BY paid_at LIMIT 100").all()
    const disputed = await env.DB.prepare("SELECT COUNT(*) AS n FROM perevod WHERE status = 'unmatched'").first<{ n: number }>()
    // The network list is a check "are the addresses filled in": empty means there is nothing to buy through
    return { code: 200, bodyData: { networks3: enabledDepositAssets(env).map((a) => a.label), paid: paid.results, unrecognized: disputed?.n ?? 0 } }
  }

  if (pathName === ISSUE_PATH.put) {
    const { id, key, series } = tt
    if (typeof id !== 'string' || typeof key !== 'string' || typeof series !== 'string' || !/^[A-Za-z0-9_-]{20,300}$/.test(key) || !/^[0-9a-f]{16}$/.test(series)) return { code: 400, bodyData: { error: 'otkaz' } }
    const now = Date.now()
    // The same lock as the cashier's: we put only into a paid order without a key. A repeated run of the script changes zero rows:
    // the order is not issued a second time, and an already issued key is not overwritten by another.
    const [placed] = await env.DB.batch([
      env.DB.prepare("UPDATE zayavka SET kluch = ?2, seria = ?3, issued_at = ?4, status = 'vydana' WHERE id = ?1 AND status = 'oplachena' AND kluch IS NULL").bind(id, key, series, now),
      env.DB.prepare("INSERT INTO kassa (at, kind, zayavka_id, amount_cents, meta) SELECT ?2, 'vydacha', ?1, 0, ?3 WHERE EXISTS (SELECT 1 FROM zayavka WHERE id = ?1 AND seria = ?4 AND issued_at = ?2)").bind(id, now, JSON.stringify({ seria: series }), series),
    ])
    return { code: 200, bodyData: { ok: placed.meta.changes === 1 } }
  }
  return { code: 404, bodyData: { error: 'otkaz' } }
}
