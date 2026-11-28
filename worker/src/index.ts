/**
 * Worker покупки Pro. Два входа: запросы браузера (заявки) и cron раз в минуту (касса).
 *
 * Всё содержательное — в теле POST. В адресе только путь: адреса оседают в логах, тела — нет. Поэтому GET здесь не отвечает
 * вообще, и идентификатор заявки в адрес не попадает никогда.
 * Сам Worker ничего о покупателе не пишет в лог: ни IP, ни хэш аккаунта, ни идентификатор заявки.
 */
import { ПУТЬ } from '../../src/shared/pro'
import type { Env } from './monety'
import { меню, создать, состояние, отменить, type Итог } from './zayavki'
import { выдача, ПУТЬ_ВЫДАЧИ } from './vydacha'
import { ipKey } from './rate-limit'
import { tick } from './kassa'

const ПРЕДЕЛ_ТЕЛА = 2048

const ответ = ({ код, тело }: Итог) => new Response(JSON.stringify(тело), { status: код, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } })

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const путь = new URL(req.url).pathname
    if (req.method !== 'POST') return ответ({ код: 404, тело: { ошибка: 'otkaz' } })
    let т: Record<string, unknown> = {}
    try {
      const текст = await req.text()
      if (текст.length > ПРЕДЕЛ_ТЕЛА) return ответ({ код: 413, тело: { ошибка: 'otkaz' } })
      const j: unknown = текст ? JSON.parse(текст) : {}
      if (!j || typeof j !== 'object' || Array.isArray(j)) return ответ({ код: 400, тело: { ошибка: 'otkaz' } })
      т = j as Record<string, unknown>
    } catch { return ответ({ код: 400, тело: { ошибка: 'otkaz' } }) }

    try {
      if (путь === ПУТЬ.меню) return ответ(меню(env))
      if (путь === ПУТЬ_ВЫДАЧИ.список || путь === ПУТЬ_ВЫДАЧИ.положить) return ответ(await выдача(env, req, путь, т))
      // IP нужен только ограничителю частоты и только обезличенным: в базу уходит хэш с солью и датой, сам адрес не хранится
      const ipk = await ipKey(req.headers.get('cf-connecting-ip') ?? 'net', env.RL_SALT ?? 'silas')
      if (путь === ПУТЬ.создать) return ответ(await создать(env, т, ipk))
      if (путь === ПУТЬ.состояние) return ответ(await состояние(env, т, ipk))
      if (путь === ПУТЬ.отмена) return ответ(await отменить(env, т, ipk))
      return ответ({ код: 404, тело: { ошибка: 'otkaz' } })
    } catch (e) {
      console.error('Запрос не обработан:', e instanceof Error ? e.message : e) // без тела запроса: в нём хэш аккаунта и идентификатор
      return ответ({ код: 500, тело: { ошибка: 'otkaz' } })
    }
  },

  async scheduled(_событие: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    // Проход не прошёл целиком — не повод падать: следующий догонит накопившееся, курсор сдвигается только на разобранное
    ctx.waitUntil(tick(env).catch((e) => console.error('Проход кассы не прошёл:', e instanceof Error ? e.message : e)))
  },
} satisfies ExportedHandler<Env>
