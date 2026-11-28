/**
 * Ограничитель частоты — «ведро с токенами». Алгоритм и вызов rateLimit(ключ, сколько, за_сколько_мс) — из rate-limit.ts Ember.
 *
 * У каждого ключа ведро на limit токенов, наполняется со скоростью limit за windowMs. Запрос забирает токен; нет токенов — отказ.
 * Пропускает короткий всплеск (человек быстро нажал три раза) и душит ровный поток (скрипт в цикле).
 *
 * ЗАЧЕМ ОН ЗДЕСЬ. Каждая заявка занимает «хвост» суммы на сутки, а хвостов у одного тарифа 99. Без ограничителя один скрипт
 * занимает все и останавливает продажи.
 *
 * ПОЧЕМУ НЕ «КАК ЕСТЬ». В Ember счётчики жили в Redis или в памяти процесса. У Worker'а нет ни того, ни другого: Redis — это
 * сервер, а память изолята не общая и не живёт между вызовами — счётчик в ней давал бы каждому изоляту свой лимит. Поэтому
 * ведро лежит в D1.
 * ПОЧЕМУ ОДНИМ ЗАПРОСОМ. Проверка «есть ли токен» и списание обязаны быть неделимыми (в Ember для этого был Lua-скрипт):
 * двумя запросами два одновременных вызова оба увидят последний токен и оба пройдут. Здесь это один UPSERT с RETURNING.
 *
 * ЕСЛИ БАЗА НЕ ОТВЕТИЛА — запрос ПРОПУСКАЕТСЯ, как в Ember: лимитер защищает от назойливости, а не от взлома.
 */
export type RateLimitResult = { ok: boolean; retryAfterMs: number }

export async function rateLimit(db: D1Database, key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
  const now = Date.now()
  try {
    // Новое ведро: полное минус один токен. Старое: долить за прошедшее время (не выше limit) и, если набралось на токен, списать.
    // В SET все выражения считаются от значений ДО обновления, поэтому tokens и ok видят одну и ту же доливку.
    const р = await db.prepare(
      `INSERT INTO vedro (key, tokens, ts, ok) VALUES (?1, ?2 - 1, ?3, 1)
       ON CONFLICT(key) DO UPDATE SET
         tokens = MIN(?2, tokens + MAX(0, ?3 - ts) * ?2 * 1.0 / ?4) - (MIN(?2, tokens + MAX(0, ?3 - ts) * ?2 * 1.0 / ?4) >= 1),
         ok = (MIN(?2, tokens + MAX(0, ?3 - ts) * ?2 * 1.0 / ?4) >= 1),
         ts = ?3
       RETURNING tokens, ok`).bind(key, limit, now, windowMs).first<{ tokens: number; ok: number }>()
    if (!р || р.ok === 1) return { ok: true, retryAfterMs: 0 }
    return { ok: false, retryAfterMs: Math.ceil((1 - р.tokens) * (windowMs / limit)) }
  } catch (e) {
    console.error('Лимитер: база не ответила, пропускаю запрос:', e instanceof Error ? e.message : e)
    return { ok: true, retryAfterMs: 0 }
  }
}

/** Старые вёдра чистит касса раз в проход: иначе таблица копила бы ведро на каждый IP, который заходил однажды. */
export const chistitVedra = (db: D1Database) => db.prepare('DELETE FROM vedro WHERE ts < ?1').bind(Date.now() - 3600_000)

/**
 * Ключ по IP без самого IP: в базе покупки адреса покупателей лежать не должны. Хэш с солью из настроек и с датой — ключ живёт
 * сутки и между днями не связывается.
 */
export async function ipKey(ip: string, sol: string): Promise<string> {
  const день = new Date().toISOString().slice(0, 10)
  const б = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${sol}|${день}|${ip}`))
  return [...new Uint8Array(б).subarray(0, 12)].map((x) => x.toString(16).padStart(2, '0')).join('')
}
