/**
 * Выдача ключей — сторона Worker'а. Он НЕ подписывает и подписывать не может: приватного ключа здесь нет, и украсть его отсюда
 * нельзя именно поэтому. Worker только отдаёт скрипту хозяина список оплаченных заявок и принимает от него уже подписанные ключи.
 *
 * Вход — по пропуску VYDACHA_TOKEN (секрет Worker'а). Это НЕ ключ подписи: с украденным пропуском можно положить в заявку мусор
 * вместо ключа (браузер его отвергнет по подписи) и увидеть хэши оплативших аккаунтов — неприятно, но Pro себе так не выписать.
 * Пропуск не задан — этих путей не существует вообще.
 */
import { enabledDepositAssets, type Env } from './monety'
import type { Итог } from './zayavki'

export const ПУТЬ_ВЫДАЧИ = { список: '/v1/vydacha/spisok', положить: '/v1/vydacha/polozhit' } as const

// Сравнение за постоянное время: по времени ответа пропуск не подобрать
async function пропускВерен(env: Env, req: Request): Promise<boolean> {
  const нужен = env.VYDACHA_TOKEN?.trim()
  const дан = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? ''
  if (!нужен || нужен.length < 24) return false
  const х = async (с: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(с)))
  const [а, б] = await Promise.all([х(нужен), х(дан)])
  let р = 0
  for (let i = 0; i < а.length; i++) р |= а[i] ^ б[i]
  return р === 0
}

export async function выдача(env: Env, req: Request, путь: string, т: Record<string, unknown>): Promise<Итог> {
  if (!(await пропускВерен(env, req))) return { код: 404, тело: { ошибка: 'otkaz' } } // как несуществующий путь: не подсказываем, что тут что-то есть

  if (путь === ПУТЬ_ВЫДАЧИ.список) {
    const оплачены = await env.DB.prepare(
      "SELECT id, akk, dnej_itog AS dnej, paid_at, asset, network, amount, amount_cents FROM zayavka WHERE status = 'oplachena' AND kluch IS NULL ORDER BY paid_at LIMIT 100").all()
    const спорных = await env.DB.prepare("SELECT COUNT(*) AS n FROM perevod WHERE status = 'unmatched'").first<{ n: number }>()
    // Список сетей — проверка «заполнены ли адреса»: пустой означает, что покупать не через что
    return { код: 200, тело: { сети: enabledDepositAssets(env).map((a) => a.label), оплачены: оплачены.results, нераспознанных: спорных?.n ?? 0 } }
  }

  if (путь === ПУТЬ_ВЫДАЧИ.положить) {
    const { id, ключ, серия } = т
    if (typeof id !== 'string' || typeof ключ !== 'string' || typeof серия !== 'string' || !/^[A-Za-z0-9_-]{20,300}$/.test(ключ) || !/^[0-9a-f]{16}$/.test(серия)) return { код: 400, тело: { ошибка: 'otkaz' } }
    const сейчас = Date.now()
    // Тот же замок, что у кассы: кладём только в оплаченную заявку без ключа. Повторный запуск скрипта изменит ноль строк —
    // второй раз заявка не выдаётся, и уже выданный ключ другим не затирается.
    const [положен] = await env.DB.batch([
      env.DB.prepare("UPDATE zayavka SET kluch = ?2, seria = ?3, issued_at = ?4, status = 'vydana' WHERE id = ?1 AND status = 'oplachena' AND kluch IS NULL").bind(id, ключ, серия, сейчас),
      env.DB.prepare("INSERT INTO kassa (at, kind, zayavka_id, amount_cents, meta) SELECT ?2, 'vydacha', ?1, 0, ?3 WHERE EXISTS (SELECT 1 FROM zayavka WHERE id = ?1 AND seria = ?4 AND issued_at = ?2)").bind(id, сейчас, JSON.stringify({ seria: серия }), серия),
    ])
    return { код: 200, тело: { ok: положен.meta.changes === 1 } }
  }
  return { код: 404, тело: { ошибка: 'otkaz' } }
}
