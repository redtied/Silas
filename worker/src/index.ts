/**
 * The Pro purchase Worker. Two entries: browser requests (orders) and a cron once a minute (the cashier).
 *
 * Everything of substance is in the POST body. The address holds only a path: addresses settle in logs, bodies do not. So GET does not answer
 * at all, and the order id never gets into the address.
 * The Worker itself writes nothing about the buyer to the log: no IP, no account hash, no order id.
 */
import { ROUTE } from '../../src/shared/pro'
import type { Env } from './coins'
import { menu, create, state, undoIt, type Outcome } from './orders'
import { issuance, ISSUE_PATH } from './issue'
import { ipKey } from './rate-limit'
import { tick } from './cashier'

const BODY_LIMIT = 2048

const reply = ({ code, bodyData }: Outcome) => new Response(JSON.stringify(bodyData), { status: code, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const pathName = new URL(req.url).pathname
    if (req.method !== 'POST') return reply({ code: 404, bodyData: { error: 'otkaz' } })
    let tt: Record<string, unknown> = {}
    try {
      const text = await req.text()
      if (text.length > BODY_LIMIT) return reply({ code: 413, bodyData: { error: 'otkaz' } })
      const j: unknown = text ? JSON.parse(text) : {}
      if (!j || typeof j !== 'object' || Array.isArray(j)) return reply({ code: 400, bodyData: { error: 'otkaz' } })
      tt = j as Record<string, unknown>
    } catch { return reply({ code: 400, bodyData: { error: 'otkaz' } }) }

    try {
      if (pathName === ROUTE.menu) return reply(menu(env))
      if (pathName === ISSUE_PATH.list || pathName === ISSUE_PATH.put) return reply(await issuance(env, req, pathName, tt))
      // The IP is needed only by the rate limiter and only anonymized: a salted hash with a date goes to the database, the address itself is not stored
      const ipk = await ipKey(req.headers.get('cf-connecting-ip') ?? 'net', env.RL_SALT ?? 'silas')
      if (pathName === ROUTE.create) return reply(await create(env, tt, ipk))
      if (pathName === ROUTE.state) return reply(await state(env, tt, ipk))
      if (pathName === ROUTE.cancel) return reply(await undoIt(env, tt, ipk))
      return reply({ code: 404, bodyData: { error: 'otkaz' } })
    } catch (e) {
      console.error('The request was not processed:', e instanceof Error ? e.message : e) // without the request body: it holds the account hash and the id
      return reply({ code: 500, bodyData: { error: 'otkaz' } })
    }
  },

  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    // A pass not completed is no reason to fail: the next catches up what accumulated, the cursor moves only by what was parsed
    ctx.waitUntil(tick(env).catch((e) => console.error('The cashier pass did not complete:', e instanceof Error ? e.message : e)))
  },
} satisfies ExportedHandler<Env>
