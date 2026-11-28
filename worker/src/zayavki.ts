/**
 * Заявки на покупку Pro: создать, спросить состояние, отменить. Перенос роута api/deposit/crypto из Ember.
 *
 * ПРАВИЛО 1: ЭТОТ ФАЙЛ НИЧЕГО НЕ ВЫДАЁТ. Он верит покупателю — создаёт заявку по нажатию кнопки. Оплаченной заявку делает только
 * касса (kassa.ts), увидев деньги в цепи, а ключ подписывает только хозяин у себя (vydacha.ts лишь принимает готовый ключ).
 * Выдавай ключ этот файл — хватило бы запроса «я оплатил».
 *
 * Покупатель здесь — не пользователь с сессией, а хэш номера аккаунта. Самого номера Worker не видит никогда: браузер присылает
 * хэш, он же потом подписывается в ключе. Дальше заявка опознаётся своим случайным идентификатором — он и есть пропуск к ключу.
 */
import type { ОтветЗаявка, МенюПокупки, СтатусЗаявки } from '../../src/shared/pro'
import { DEPOSIT, TARIFY, enabledDepositAssets, findDepositAsset, walletAddress, type Env } from './monety'
import { centsForUnits, claimKeyFor, formatAmount, unitsForCents, withDust } from './deposit'
import { rateCentsFor } from './rates'
import { rateLimit } from './rate-limit'

/** Сколько раз пробуем подобрать свободную сумму. В Ember 25; здесь 20 — у бесплатного D1 потолок 50 запросов на вызов. */
const DUST_ATTEMPTS = 20

export type Итог = { код: number; тело: unknown }
const отказ = (ошибка: 'chasto' | 'zanyato' | 'otkaz' | 'netu', код: number): Итог => ({ код, тело: { ошибка } })

export interface Строка {
  id: string; akk: string; asset: string; network: string; address: string; amount: string; dnej: number; dnej_itog: number | null
  status: СтатусЗаявки; expires_at: number; kluch: string | null
}
const ПОЛЯ = 'id, akk, asset, network, address, amount, dnej, dnej_itog, status, expires_at, kluch'

function наружу(с: Строка): ОтветЗаявка {
  const a = findDepositAsset(с.asset, с.network)
  return {
    id: с.id, asset: с.asset, network: с.network, подпись: a?.assetLabel ?? с.asset, сеть: a?.networkLabel ?? с.network,
    адрес: с.address, сумма: с.amount, дней: с.dnej_itog ?? с.dnej, до: с.expires_at, статус: с.status,
    ...(с.status === 'vydana' && с.kluch ? { ключ: с.kluch } : {}),
  }
}

export function меню(env: Env): Итог {
  const способы = enabledDepositAssets(env).map((a) => ({ asset: a.asset, network: a.network, подпись: a.assetLabel, сеть: a.networkLabel }))
  const м: МенюПокупки = { тарифы: TARIFY.map((т) => ({ ...т })), способы }
  return { код: 200, тело: м }
}

/** Гасит просроченные заявки и освобождает их суммы. Зовётся и кассой, и при создании: иначе хвосты ждали бы прохода кассы. */
export const pogasit = (db: D1Database) =>
  db.prepare("UPDATE zayavka SET status = 'prosrochena', claim_key = NULL WHERE status = 'zhdet' AND expires_at < ?1").bind(Date.now())

const HEX32 = /^[0-9a-f]{32}$/
const уникальность = (e: unknown, поле: string) => e instanceof Error && e.message.includes('UNIQUE constraint failed') && e.message.includes(поле)

export async function создать(env: Env, т: Record<string, unknown>, ipk: string): Promise<Итог> {
  const { asset: имя, network, тариф: тарифId, акк, разово } = т
  if (typeof имя !== 'string' || typeof network !== 'string' || typeof тарифId !== 'string' || typeof акк !== 'string' || typeof разово !== 'string' || !HEX32.test(акк) || !HEX32.test(разово)) return отказ('otkaz', 400)
  const db = env.DB

  // Повтор того же запроса (ответ потерялся, браузер пошёл через запасной адрес) возвращает ту же заявку, а не занимает вторую сумму
  const была = await db.prepare(`SELECT ${ПОЛЯ} FROM zayavka WHERE razovo = ?1`).bind(разово).first<Строка>()
  if (была) return была.akk === акк ? { код: 200, тело: наружу(была) } : отказ('otkaz', 400)

  // Каждая заявка занимает сумму на сутки — спамить ею дороже, чем обычным запросом. Два ведра: на адрес и общее на всех,
  // чтобы наплыв с тысячи адресов не выел дневную норму записей бесплатного D1.
  if (!(await rateLimit(db, `sozdat:${ipk}`, 6, 60_000)).ok || !(await rateLimit(db, 'sozdat:vse', 120, 60_000)).ok) return отказ('chasto', 429)

  const тариф = TARIFY.find((x) => x.id === тарифId)
  const asset = findDepositAsset(имя, network)
  // enabled и наличие адреса проверяем отдельно от «есть в конфиге»: выключенная сеть остаётся в конфиге ради старых переводов,
  // но новых заявок по ней быть не должно — платить было бы некуда
  if (!тариф || !asset || !enabledDepositAssets(env).includes(asset)) return отказ('otkaz', 400)

  const сейчас = Date.now()
  await pogasit(db).run()
  const живых = await db.prepare("SELECT COUNT(*) AS n FROM zayavka WHERE status = 'zhdet' AND (akk = ?1 OR ip_key = ?2)").bind(акк, ipk).first<{ n: number }>()
  if ((живых?.n ?? 0) >= DEPOSIT.maxOpenIntents) return отказ('chasto', 429)

  // Курс нужен, чтобы посчитать сумму перевода и показать ориентир. У стейблкоина это 100 без похода в сеть.
  let rateCents: number, address: string
  try { rateCents = await rateCentsFor(asset); address = walletAddress(asset, env) } catch (e) {
    console.error('Не удалось подготовить заявку:', e instanceof Error ? e.message : e)
    return { код: 503, тело: { ошибка: 'otkaz' } }
  }
  const base = unitsForCents(тариф.центов, rateCents, asset.decimals) // правило 6: просим — вверх
  const expiresAt = сейчас + DEPOSIT.intentTtlMinutes * 60_000
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => String.fromCharCode(x)).join('')
  const idB64 = btoa(id).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

  // Подбираем свободную сумму. Занятость проверяет НЕ этот цикл, а уникальный индекс по claim_key: проверка «есть ли такая
  // заявка» отдельным запросом ничего не гарантирует — между ней и вставкой влезет соседний запрос. Пробуем вставить и ловим отказ.
  for (let attempt = 0; attempt < DUST_ATTEMPTS; attempt++) {
    const units = withDust(base, asset)
    const amount = formatAmount(units, asset.decimals)
    const quoted = centsForUnits(units, rateCents, asset.decimals) // правило 6: считаем — вниз
    try {
      await db.prepare(
        `INSERT INTO zayavka (id, akk, razovo, ip_key, tarif, dnej, cena_cents, asset, network, address, amount, quoted_rate_cents, quoted_amount_cents, status, claim_key, expires_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 'zhdet', ?14, ?15, ?16)`)
        .bind(idB64, акк, разово, ipk, тариф.id, тариф.дней, тариф.центов, asset.asset, asset.network, address, amount, rateCents, quoted, claimKeyFor(asset.asset, asset.network, amount), expiresAt, сейчас).run()
      return { код: 200, тело: наружу({ id: idB64, akk: акк, asset: asset.asset, network: asset.network, address, amount, dnej: тариф.дней, dnej_itog: null, status: 'zhdet', expires_at: expiresAt, kluch: null }) }
    } catch (e) {
      if (уникальность(e, 'claim_key')) continue // сумма занята живой заявкой — следующий хвост
      if (уникальность(e, 'razovo')) { // тот же запрос пришёл дважды одновременно
        const с = await db.prepare(`SELECT ${ПОЛЯ} FROM zayavka WHERE razovo = ?1`).bind(разово).first<Строка>()
        if (с && с.akk === акк) return { код: 200, тело: наружу(с) }
      }
      // Любая другая ошибка — не занятость, а сломанная база. Глотать нельзя: отказ выглядел бы как «кончились суммы»
      console.error('Не удалось создать заявку:', e instanceof Error ? e.message : e)
      return { код: 500, тело: { ошибка: 'otkaz' } }
    }
  }
  // Все хвосты вокруг этой цены разобраны: бывает только при наплыве на один тариф в одной монете
  return отказ('zanyato', 409)
}

export async function состояние(env: Env, т: Record<string, unknown>, ipk: string): Promise<Итог> {
  if (typeof т.id !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(т.id)) return отказ('otkaz', 400)
  // Идентификатор — 128 случайных бит, перебором его не найти; ведро здесь от зацикленного клиента, а не от подбора
  if (!(await rateLimit(env.DB, `sost:${ipk}`, 30, 60_000)).ok) return отказ('chasto', 429)
  const с = await env.DB.prepare(`SELECT ${ПОЛЯ} FROM zayavka WHERE id = ?1`).bind(т.id).first<Строка>()
  if (!с) return отказ('netu', 404)
  // Срок вышел, а касса ещё не прошла — отвечаем по правде, не дожидаясь её
  if (с.status === 'zhdet' && с.expires_at < Date.now()) { await pogasit(env.DB).run(); с.status = 'prosrochena' }
  return { код: 200, тело: наружу(с) }
}

export async function отменить(env: Env, т: Record<string, unknown>, ipk: string): Promise<Итог> {
  if (typeof т.id !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(т.id)) return отказ('otkaz', 400)
  if (!(await rateLimit(env.DB, `sost:${ipk}`, 30, 60_000)).ok) return отказ('chasto', 429)
  // Только ждущую: заявку, которую касса уже закрыла оплатой, отменять нечем — деньги пришли. claim_key в NULL — сумма свободна
  await env.DB.prepare("UPDATE zayavka SET status = 'otmenena', claim_key = NULL WHERE id = ?1 AND status = 'zhdet'").bind(т.id).run()
  return состояние(env, т, ipk)
}
