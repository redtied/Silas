/**
 * Касса: читает входящие переводы на НАШ кошелёк прямо из цепи и помечает оплаченной ту заявку, которую закрыл перевод.
 * Перенос bot/crypto-deposits.mts из Ember. Там это был круглосуточный процесс с циклом в 30 секунд; здесь — проход по
 * cron-триггеру Worker'а раз в минуту. Постоянного процесса у нас нет, и он не нужен: курсор сдвигается только на разобранное,
 * поэтому пропущенный или упавший проход догоняется следующим.
 *
 * ЧТО ДЕЛАЕТ ПРОХОД
 *   1. Гасит просроченные заявки и освобождает их суммы.
 *   2. По каждой сети читает переводы от курсора и записывает КАЖДЫЙ — в том числе не подошедшие ни к одной заявке.
 *   3. Сопоставляет нераспознанные переводы с заявками и помечает заявки оплаченными.
 *
 * ПРАВИЛО 1. Оплаченной заявку делает только касса (она верит цепи), а ключ подписывает только хозяин у себя. Сайт по кнопке
 *            не выдаёт ничего.
 * ПРАВИЛО 2. Сначала записать найденные переводы, потом сдвинуть курсор. Здесь это ОДНА транзакция в таком порядке: курсор
 *            не может сдвинуться, если переводы не записались. Обратный порядок терял бы деньги насовсем.
 * ПРАВИЛО 3. Уникальный индекс (network, tx_id, vout) — первый замок от двойного зачёта. vout обязателен.
 * ПРАВИЛО 4. Закрытие заявки с проверкой статуса — второй замок (в Ember — updateMany, здесь — UPDATE … WHERE status IN (…)).
 * ПРАВИЛО 5. Суммы монет — bigint в наименьших единицах; в базе и наружу — строкой.
 * ПРАВИЛО 6. Округления: просим вверх, засчитываем вниз, лишние знаки из цепи отбрасываем.
 * ПРАВИЛО 7. Курс берётся в момент прихода денег, а не при создании заявки.
 *
 * БЮДЖЕТ. У бесплатного Worker'а 50 подзапросов и 50 запросов к D1 на вызов. Поэтому запись переводов сети — один batch,
 * поиск заявок под переводы — два запроса с JOIN на все переводы сразу, а не по запросу на перевод.
 */
import { buildWatchers, type ChainTransfer, type ChainWatcher } from './chains'
import { findDepositAsset, type Env } from './monety'
import { centsForUnits, formatAmount, parseAmount, rawToUnits } from './deposit'
import { rateCentsFor } from './rates'
import { chistitVedra } from './rate-limit'
import { pogasit } from './zayavki'
import { notify } from './notify'

const log = (...части: unknown[]) => console.log(...части)

/**
 * Сколько после истечения заявки ещё признаём по ней перевод. Оплативший на пятой минуте после срока прислал ОДНОЗНАЧНО свою
 * сумму — не зачесть её было бы воровством. Но вечно ждать нельзя: сумма освобождена и однажды достанется другому.
 */
const LATE_GRACE_MS = 24 * 60 * 60 * 1000
/**
 * Перевод засчитывается заявке, только если пришёл не раньше её создания (с допуском на расхождение часов сети и наших).
 * В Ember этой проверки нет, и там нераспознанный перевод лежит в очереди вечно: кто угодно может потом создавать заявки, пока
 * не выпадет тот же хвост, и забрать чужой заблудившийся перевод себе. Перевод старше заявки — не её перевод по определению.
 */
const DOPUSK_CHASOV_MS = 10 * 60_000
/** Сколько заявок закрываем за проход: каждое закрытие — запрос к D1, а их 50 на вызов. Остальные закроет следующая минута. */
const ZA_PROHOD = 10
/** Переплата хвоста идёт покупателю днями, но не больше четверти сверху: защита от перевода «лишнего нуля» в бесконечный Pro. */
const POTOLOK_DNEJ = 1.25

/** Записывает переводы сети и сдвигает её курсор — одной транзакцией, переводы первыми (правило 2). */
async function pollChain(env: Env, watcher: ChainWatcher, saved: string | null): Promise<void> {
  const { transfers, cursor } = await watcher.poll(saved)
  const сейчас = Date.now()
  const пачка: D1PreparedStatement[] = []

  for (const t of transfers as ChainTransfer[]) {
    const asset = findDepositAsset(t.asset, t.network)
    if (!asset) { log(`! Перевод в монете, которой нет в конфиге: ${t.asset}/${t.network} (${t.txId})`); continue }
    // Сканер обязан сам не отдавать неподтверждённое. Проверяем всё равно: цена ошибки — ключ за транзакцию, которую можно отменить
    if (t.confirmations < asset.confirmations) { log(`! Сканер ${t.network} отдал перевод с ${t.confirmations} подтверждениями вместо ${asset.confirmations} — пропускаю ${t.txId}`); continue }
    const units = rawToUnits(t.raw, asset.chainDecimals, asset.decimals)
    // ПЫЛЬ. По TRON массово рассылают мусорные переводы на доли цента. Сумма, которая в нашей точности округляется в ноль, не
    // может совпасть ни с одной заявкой, а записанная забила бы очередь «пришло, а чьё — неизвестно» так, что настоящий спорный
    // перевод в ней потерялся бы.
    if (units === 0n) continue
    // Уже видели — не трогаем (ON CONFLICT DO NOTHING): статус перевода меняет только сопоставление, чтением цепи его не перезаписать
    пачка.push(env.DB.prepare(
      `INSERT INTO perevod (tx_id, vout, asset, network, amount, raw_amount, to_address, confirmations, at, seen_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10) ON CONFLICT (network, tx_id, vout) DO NOTHING`)
      .bind(t.txId, t.vout, t.asset, t.network, formatAmount(units, asset.decimals), t.raw.toString(), t.toAddress, t.confirmations, t.at.getTime(), сейчас))
  }
  // Курсор — ПОСЛЕДНИМ в той же транзакции
  if (cursor !== null && cursor !== saved) {
    пачка.push(env.DB.prepare('INSERT INTO kursor (network, value, updated_at) VALUES (?1, ?2, ?3) ON CONFLICT (network) DO UPDATE SET value = ?2, updated_at = ?3').bind(watcher.network, cursor, сейчас))
  }
  // D1 принимает до сотни выражений в пачке с запасом; режем на куски, курсор остаётся в последнем
  for (let i = 0; i < пачка.length; i += 50) await env.DB.batch(пачка.slice(i, i + 50))
}

interface Пара { pid: number; tx_id: string; vout: number; asset: string; network: string; amount: string; zid: string; dnej: number; cena_cents: number; quoted_rate_cents: number; quoted_amount_cents: number }
const ПОЛЯ_ПАРЫ = 'p.id AS pid, p.tx_id, p.vout, p.asset, p.network, p.amount, z.id AS zid, z.dnej, z.cena_cents, z.quoted_rate_cents, z.quoted_amount_cents'

/**
 * Ищет заявки под нераспознанные переводы.
 * Живая заявка — совпадение по claim_key однозначно: уникальный индекс не даёт двум живым заявкам ждать одну сумму.
 * Недавно истёкшая — однозначности уже нет (сумма освободилась и могла достаться другому), поэтому берём, только если кандидат
 * РОВНО ОДИН. Два кандидата — спор, который решает человек, а не угадывает касса.
 *
 * В Ember брались 200 самых старых нераспознанных переводов и под каждый искалась заявка. Здесь наоборот, JOIN: иначе двести
 * чужих переводов, которые никогда ни с чем не совпадут, навсегда заслонили бы очередь, и новые перестали бы зачитываться.
 */
async function найтиПары(env: Env): Promise<Пара[]> {
  const сейчас = Date.now()
  const живые = await env.DB.prepare(
    `SELECT ${ПОЛЯ_ПАРЫ} FROM perevod p JOIN zayavka z ON z.claim_key = p.asset || ':' || p.network || ':' || p.amount
     WHERE p.status = 'unmatched' AND z.status = 'zhdet' AND z.paid_at IS NULL AND p.at >= z.created_at - ?1 ORDER BY p.at LIMIT ?2`)
    .bind(DOPUSK_CHASOV_MS, ZA_PROHOD).all<Пара>()
  const пары = [...живые.results]
  if (пары.length < ZA_PROHOD) {
    const поздние = await env.DB.prepare(
      `SELECT ${ПОЛЯ_ПАРЫ}, COUNT(*) AS n FROM perevod p JOIN zayavka z ON z.asset = p.asset AND z.network = p.network AND z.amount = p.amount
       WHERE p.status = 'unmatched' AND p.seen_at > ?1 AND z.status = 'prosrochena' AND z.paid_at IS NULL AND z.expires_at > ?2
         AND p.at >= z.created_at - ?3 AND p.at <= z.expires_at + ?4
       GROUP BY p.id ORDER BY p.at LIMIT ?5`)
      .bind(сейчас - 2 * LATE_GRACE_MS, сейчас - LATE_GRACE_MS, DOPUSK_CHASOV_MS, LATE_GRACE_MS, ZA_PROHOD).all<Пара & { n: number }>()
    for (const п of поздние.results) {
      if (пары.some((x) => x.pid === п.pid || x.zid === п.zid)) continue
      if (п.n === 1) пары.push(п)
      else log(`! На сумму ${п.amount} ${п.asset} претендуют несколько истёкших заявок (перевод ${п.tx_id}) — разбери руками`)
    }
  }
  return пары.slice(0, ZA_PROHOD)
}

async function match(env: Env): Promise<void> {
  for (const п of await найтиПары(env)) {
    const asset = findDepositAsset(п.asset, п.network)
    if (!asset) continue // монету убрали из конфига — разбирать руками
    const units = parseAmount(п.amount, asset.decimals)
    if (units === null) { log(`! Непонятная сумма у перевода ${п.tx_id}: ${п.amount}`); continue }

    // ПРАВИЛО 7: КУРС БЕРЁТСЯ СЕЙЧАС, а не из заявки. Заявка показывала ориентир; курс, зафиксированный на сутки вперёд, — это
    // бесплатный опцион: монета просела — присылай её по старому курсу. У стейблкоина это одно и то же число.
    // Запрос курса — ДО транзакции базы, а не внутри.
    let rateCents: number
    try { rateCents = await rateCentsFor(asset) } catch (e) {
      // Источник курса моргнул — перевод остаётся unmatched и зачтётся следующим проходом. Терять его из-за этого нельзя
      log(`! Нет курса для ${asset.label}, отложил ${п.tx_id}:`, e instanceof Error ? e.message : e)
      continue
    }
    const amountCents = centsForUnits(units, rateCents, asset.decimals) // правило 6: вниз
    if (amountCents <= 0) { log(`! ${п.amount} ${п.asset} по курсу ${rateCents} стоит ноль — заявка ${п.zid} оставлена на разбор руками`); continue }

    // Сколько дней положено. Хвост суммы — наша служебная метка, забирать его себе нечестно (в Ember переплата шла на баланс
    // игрока): здесь она идёт днями. Тем же счётом волатильная монета, просевшая к приходу денег, даёт дней пропорционально
    // меньше — правило 7 в действии, а не отказ в ключе. Меньше одного дня не бывает: человек заплатил.
    const дней = Math.max(1, Math.min(Math.ceil(п.dnej * POTOLOK_DNEJ), Math.floor((п.dnej * amountCents) / п.cena_cents)))
    const сейчас = Date.now()
    const meta = JSON.stringify({ txId: п.tx_id, vout: п.vout, asset: п.asset, network: п.network, amount: п.amount, rateCents, quotedRateCents: п.quoted_rate_cents, quotedAmountCents: п.quoted_amount_cents, dnej: дней })

    try {
      // ОБА ЗАМКА В ОДНОЙ ТРАНЗАКЦИИ. D1 не даёт «прочитал — решил — откатил» внутри транзакции, поэтому откат Ember
      // («изменилось ноль строк → throw») здесь заменён условиями: каждое следующее выражение срабатывает, только если
      // предыдущее действительно закрыло ИМЕННО эту заявку ИМЕННО этим переводом.
      const [закрыта] = await env.DB.batch([
        // Правило 4: закрываем С ПРОВЕРКОЙ статуса. Заявку уже закрыли параллельно или перевод уже зачтён — изменится ноль строк.
        env.DB.prepare(
          `UPDATE zayavka SET status = 'oplachena', claim_key = NULL, perevod_id = ?2, tx_id = ?3, paid_at = ?4, rate_cents = ?5, amount_cents = ?6, dnej_itog = ?7
           WHERE id = ?1 AND status IN ('zhdet', 'prosrochena') AND paid_at IS NULL
             AND EXISTS (SELECT 1 FROM perevod WHERE id = ?2 AND status = 'unmatched')`).bind(п.zid, п.pid, п.tx_id, сейчас, rateCents, amountCents, дней),
        env.DB.prepare(
          `UPDATE perevod SET status = 'matched', zayavka_id = ?1 WHERE id = ?2 AND status = 'unmatched'
             AND EXISTS (SELECT 1 FROM zayavka WHERE id = ?1 AND perevod_id = ?2)`).bind(п.zid, п.pid),
        // Журнал кассы: деньги, вошедшие в проект, обязаны оставить след — и ровно один на заявку
        env.DB.prepare(
          `INSERT INTO kassa (at, kind, zayavka_id, amount_cents, meta) SELECT ?3, 'oplata', ?1, ?4, ?5
           WHERE EXISTS (SELECT 1 FROM zayavka WHERE id = ?1 AND perevod_id = ?2) AND NOT EXISTS (SELECT 1 FROM kassa WHERE zayavka_id = ?1 AND kind = 'oplata')`).bind(п.zid, п.pid, сейчас, amountCents, meta),
      ])
      if (закрыта.meta.changes !== 1) { log(`= Заявка ${п.zid.slice(0, 6)}… уже закрыта, пропускаю`); continue }

      const уехало = п.quoted_amount_cents === amountCents ? '' : ` (обещали ${(п.quoted_amount_cents / 100).toFixed(2)})`
      log(`$ Оплачено ${(amountCents / 100).toFixed(2)}${уехало}: ${п.amount} ${п.asset} ${п.network}, ${дней} дн. (${п.tx_id.slice(0, 16)}…)`)
      // После транзакции, а не внутри: сообщать о деньгах, которые ещё могут не записаться, — худшее из уведомлений
      await notify(env, `Оплата Pro $${(amountCents / 100).toFixed(2)}${уехало}\n${п.amount} ${п.asset} · ${п.network}\n${дней} дн. — запусти выдачу`)
    } catch (e) {
      log(`! Не смог зачесть перевод ${п.tx_id}:`, e instanceof Error ? e.message : e)
    }
  }
}

export async function tick(env: Env): Promise<void> {
  const watchers = buildWatchers(env, log)
  // Пустой список означает, что не задан ни один адрес кошелька: касса крутилась бы вхолостую, а оплаты просто не доходили бы
  if (watchers.length === 0) { log('! Ни одной сети: не заданы адреса кошельков (WALLET_TRX_ADDRESS, WALLET_EVM_ADDRESS)'); return }

  const [, , курсоры] = await env.DB.batch([pogasit(env.DB), chistitVedra(env.DB), env.DB.prepare('SELECT network, value FROM kursor')])
  const сохранён = new Map((курсоры.results as Array<{ network: string; value: string | null }>).map((к) => [к.network, к.value]))

  for (const watcher of watchers) {
    // Одна сеть недоступна — остальные читаем дальше: общий throw остановил бы приём во всех сетях из-за одной моргнувшей ноды
    try { await pollChain(env, watcher, сохранён.get(watcher.network) ?? null) } catch (e) {
      log(`! Сеть ${watcher.network} не прочиталась:`, e instanceof Error ? e.message : e)
    }
  }
  await match(env)
}
