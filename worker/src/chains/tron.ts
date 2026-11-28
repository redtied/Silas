/**
 * Сканер TRON: входящие переводы TRC-20 на наш адрес через TronGrid. Перенос chains/tron.ts из Ember; логика курсора и сверок
 * не тронута, изменены только источник настроек (env вместо process.env) и число страниц за проход.
 *
 * КЛЮЧ. TronGrid работает и без ключа, но режет частоту. Бесплатный ключ даёт 100 000 запросов в сутки; опрос раз в минуту — это
 * полторы тысячи. Ключ только для чтения публичных данных: деньгами он не распоряжается.
 *
 * ТОЛЬКО ПОДТВЕРЖДЁННЫЕ. only_confirmed=true отдаёт лишь транзакции из solidified-блоков — в TRON это уже необратимо.
 *
 * КУРСОР — отметка времени последнего обработанного перевода (мс). При следующем проходе отступаем назад на OVERLAP_MS:
 * min_timestamp включающий, у переводов одного блока отметка совпадает, и без отступа последний перевод блока мог бы остаться
 * непрочитанным навсегда.
 */
import type { DepositAsset, Env } from '../monety'
import type { ChainPoll, ChainTransfer, ChainWatcher, Log } from './types'

const PAGE = 200 // больше TronGrid не отдаёт
/**
 * Страниц за проход. В Ember было 10; здесь 3, потому что у бесплатного Worker'а 50 подзапросов на вызов на все сети разом.
 * Недочитанное догонит следующий проход: курсор сдвигается только на разобранное. 600 входящих переводов USDT в минуту на
 * наш адрес — это не продажи, а атака пылью, и догонять её можно не спеша.
 */
const MAX_PAGES = 3
const OVERLAP_MS = 60_000
/**
 * Насколько курсор отстаёт от «сейчас», когда читать было нечего.
 * ЗАЧЕМ ДВИГАТЬ КУРСОР НА ПУСТОМ ПРОХОДЕ: иначе он замерзает, окно [курсор, сейчас] растёт само, через месяц каждый опрос
 * перечитывает месяц истории, упирается в лимит страниц — и курсор застревает навсегда, не доходя до головы цепи.
 * ПОЧЕМУ НЕ РОВНО «СЕЙЧАС»: между попаданием перевода в цепь и появлением в выборке есть задержка (блок должен стать
 * необратимым, индекс ноды — обновиться). Десять минут — запас примерно десятикратный.
 */
const CURSOR_SAFETY_MS = 10 * 60_000
/** С какого момента читаем без курсора. Сутки — срок жизни заявки: всё, что могло быть оплачено по живым заявкам, попадёт. */
const COLD_START_MS = 24 * 60 * 60 * 1000

type Trc20Row = { transaction_id: string; token_info: { address: string; decimals: number; symbol: string }; block_timestamp: number; from: string; to: string; type: string; value: string }
type Trc20Response = { data?: Trc20Row[]; success?: boolean; meta?: { fingerprint?: string } }

/** TronGrid отказал по частоте. Не поломка, а «приходи позже»: прочитанное остаётся в силе, надо лишь не двигать курсор за него. */
class RateLimited extends Error {}

/**
 * Устойчивые индексы переводам одной транзакции. TronGrid не отдаёт номер события, а он нужен: контракт может одной транзакцией
 * прислать несколько переводов, и без различения второй попал бы под уникальный индекс как повтор первого — пропал бы молча.
 * Сортировка по (сумма, отправитель) — чтобы номер не зависел от порядка записей в ответе: при повторном чтении индексы обязаны
 * получиться те же, иначе защита от повтора не сработает.
 */
function withVout(rows: Trc20Row[]): Array<Trc20Row & { vout: number }> {
  const byTx = new Map<string, Trc20Row[]>()
  for (const row of rows) { const list = byTx.get(row.transaction_id); if (list) list.push(row); else byTx.set(row.transaction_id, [row]) }
  const out: Array<Trc20Row & { vout: number }> = []
  for (const list of byTx.values()) {
    const sorted = [...list].sort((a, b) => a.value.localeCompare(b.value) || a.from.localeCompare(b.from))
    sorted.forEach((row, vout) => out.push({ ...row, vout }))
  }
  return out
}

export function tronWatcher(assets: readonly DepositAsset[], address: string, env: Env, log: Log): ChainWatcher {
  const BASE = env.TRONGRID_API_BASE?.trim() || 'https://api.trongrid.io'
  const key = env.TRONGRID_API_KEY?.trim()
  const trc20 = assets.filter((a) => a.contract !== null)
  const native = assets.filter((a) => a.contract === null)
  // Нативный TRX читается другим эндпоинтом. Молча отдавать по нему ноль переводов нельзя: это выглядело бы как «денег не
  // приходило», а не как «мы не умеем их видеть».
  if (native.length > 0) throw new Error(`Нативные монеты TRON не читаются этим сканером: ${native.map((a) => a.label).join(', ')}`)

  async function fetchPage(contract: string, minTimestamp: number, fingerprint: string | null): Promise<Trc20Response> {
    const query = new URLSearchParams({ only_to: 'true', only_confirmed: 'true', contract_address: contract, min_timestamp: String(minTimestamp), limit: String(PAGE), order_by: 'block_timestamp,asc' })
    if (fingerprint) query.set('fingerprint', fingerprint)
    const res = await fetch(`${BASE}/v1/accounts/${address}/transactions/trc20?${query}`, { headers: key ? { 'TRON-PRO-API-KEY': key } : {} })
    if (res.status === 429) throw new RateLimited(`TronGrid: ${(await res.text()).slice(0, 200)}`)
    if (!res.ok) throw new Error(`TronGrid: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
    return (await res.json()) as Trc20Response
  }

  return {
    network: 'TRX',
    async poll(cursor: string | null): Promise<ChainPoll> {
      const from = cursor ? Math.max(0, Number(cursor) - OVERLAP_MS) : Date.now() - COLD_START_MS
      const transfers: ChainTransfer[] = []
      /**
       * Докуда ДОЧИТАНО по каждой монете. Курсор один на сеть, а монет может быть несколько, и читаются они независимо: двигать
       * курсор можно только туда, докуда дочитаны ВСЕ. Максимум из отметок увёл бы курсор за непрочитанные переводы той монеты,
       * чьё чтение оборвалось, — потерял бы их молча и навсегда. null — «дочитана до конца».
       */
      const readUpTo = new Map<string, number | null>()
      let newestRow = 0

      for (const asset of trc20) {
        let fingerprint: string | null = null
        let lastRow = 0
        let truncated = false
        for (let page = 0; page < MAX_PAGES; page++) {
          let body: Trc20Response
          try { body = await fetchPage(asset.contract as string, from, fingerprint) } catch (e) {
            if (!(e instanceof RateLimited)) throw e
            log(`! ${asset.label}: ${e.message}`) // прочитанное остаётся; truncated не даст курсору уехать за непрочитанное
            truncated = true
            break
          }
          const rows = body.data ?? []
          if (rows.length === 0) break
          for (const row of withVout(rows)) {
            // ─── Сверки, без которых перевод принимать нельзя ───
            if (row.type !== 'Transfer') continue
            // Эндпоинт зовётся only_to, но проверяем сами: опечатка в параметре превратила бы наши исходящие во входящие
            if (row.to !== address) continue
            // ГЛАВНАЯ СВЕРКА: только адрес контракта, и только точным совпадением. Тикеру из ответа не верим.
            if (row.token_info?.address !== asset.contract) { log(`! Чужой контракт под видом ${asset.asset}: ${row.token_info?.address} (${row.transaction_id})`); continue }
            // Знаки токена обязаны совпасть с конфигом: разойдутся — сумма будет понята в тысячу раз больше или меньше
            if (row.token_info.decimals !== asset.chainDecimals) { log(`! ${asset.label}: сеть отдаёт decimals=${row.token_info.decimals}, в конфиге ${asset.chainDecimals} — перевод ${row.transaction_id} пропущен`); continue }
            if (!/^\d+$/.test(row.value)) { log(`! Непонятная сумма от TronGrid: ${row.value} (${row.transaction_id})`); continue }
            transfers.push({ txId: row.transaction_id, vout: row.vout, asset: asset.asset, network: asset.network, raw: BigInt(row.value), at: new Date(row.block_timestamp), confirmations: 1, toAddress: row.to })
            if (row.block_timestamp > lastRow) lastRow = row.block_timestamp
            if (row.block_timestamp > newestRow) newestRow = row.block_timestamp
          }
          fingerprint = body.meta?.fingerprint ?? null
          if (!fingerprint || rows.length < PAGE) break
          // Страницы кончились не потому, что цепь дочитана, а потому что упёрлись в свой лимит
          if (page === MAX_PAGES - 1) truncated = true
        }
        readUpTo.set(asset.asset, truncated ? lastRow : null)
      }

      const ceilings = [...readUpTo.values()].filter((v): v is number => v !== null)
      // Недочитанных нет — прочитано всё до «сейчас», курсор идёт вперёд независимо от того, нашлись ли переводы (см. CURSOR_SAFETY_MS).
      // Недочитанная монета без единой строки (отказ по частоте на первой странице) даёт потолок 0 — курсор остаётся на месте.
      const next = ceilings.length > 0 ? Math.min(...ceilings) : Math.max(newestRow, Date.now() - CURSOR_SAFETY_MS)
      // Назад курсор не ходит.
      // Отличие от Ember: там на холодном старте с отказом по частоте в базу уходил курсор "0", и следующий проход читал
      // историю адреса с начала времён. Ноль не записываем — без курсора следующий проход снова возьмёт последние сутки.
      const итог = Math.max(next, cursor ? Number(cursor) : 0)
      return { transfers, cursor: итог > 0 ? String(итог) : null }
    },
  }
}
