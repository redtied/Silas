/**
 * Сканер Bitcoin: входящие переводы на наш адрес через Esplora (blockstream.info — то же API, что у mempool.space).
 * Ни ключа, ни регистрации: это открытый эндпоинт обозревателя цепи. Перенос chains/btc.ts из Ember с правками под Worker.
 *
 * ПОЧЕМУ КУРСОР — ВЫСОТА БЛОКА, А НЕ ВРЕМЯ. Время блока ставит майнер, и оно может идти НАЗАД относительно предыдущего блока.
 * Курсор по времени на таком отъехал бы мимо переводов; высота растёт строго.
 *
 * ПОДТВЕРЖДЕНИЯ. Транзакцию из последнего блока зачислять нельзя: откат на один блок случается сам собой, без всякого злого
 * умысла. Поэтому курсор никогда не поднимается выше `вершина − (подтверждений−1)`, а транзакции выше этой высоты в выборку
 * не попадают вовсе.
 *
 * ПРАВКИ ПОД WORKER (20.11.2026):
 *  • адрес API из env, а не из process.env (его в Worker нет);
 *  • MAX_PAGES снижен с 20 до 4. У бесплатного Worker'а 50 подзапросов на вызов, и в одном заходе кассы работают ВСЕ сканеры
 *    сразу (TRON, три сети EVM, Solana и эта). Четыре страницы — сотня транзакций за проход; больше на наш адрес за минуту
 *    не приходит. Недочитанность это не ломает: курсор тогда не двигается, остаток дочитается следующим заходом;
 *  • поле subaddressIndex убрано: в ChainTransfer этого проекта его нет (оно было нужно только Monero).
 */
import type { DepositAsset, Env } from '../monety'
import type { ChainPoll, ChainTransfer, ChainWatcher, Log } from './types'

/**
 * Страниц за один проход; Esplora отдаёт 25 подтверждённых транзакций на страницу.
 * ЕСЛИ ЭТОГО НЕ ХВАТИЛО — курсор НЕ двигается и в лог уходит жалоба. Это осознанный выбор между двумя плохими вариантами:
 * листание идёт от свежих к старым, поэтому «недочитал» означает дыру НИЖЕ прочитанного, и сдвинуть курсор вперёд значило бы
 * потерять переводы из этой дыры молча и навсегда. Застрявший курсор с криком в логе лечится руками; потерянные деньги — нет.
 */
const MAX_PAGES = 4

/**
 * Насколько заглядываем назад на холодном старте: 144 блока — примерно сутки. Без этой границы первый проход на адресе
 * с историей пошёл бы листать её до самого начала, упёрся бы в лимит страниц и застрял там, жалуясь в лог каждый цикл.
 */
const COLD_START_BLOCKS = 144

/** Транзакция в ответе Esplora — только нужные поля. */
type EsploraTx = {
  txid: string
  vout: Array<{ value: number; scriptpubkey_address?: string }>
  status: { confirmed: boolean; block_height?: number; block_time?: number }
}

/**
 * Наш ли это адрес. Bech32 (`bc1…`) по стандарту допускает любой регистр и считается тем же адресом, поэтому его сверяем без
 * учёта регистра. Base58 (`1…`, `3…`) регистрозависим: там «похожие» строки — это РАЗНЫЕ адреса, равнять их регистром нельзя.
 */
const тотЖеАдрес = (a: string, b: string): boolean => {
  if (a === b) return true
  const bech = (s: string) => /^(bc1|tb1)/i.test(s)
  return bech(a) && bech(b) && a.toLowerCase() === b.toLowerCase()
}

export function btcWatcher(assets: readonly DepositAsset[], address: string, env: Env, log: Log): ChainWatcher {
  const BASE = env.ESPLORA_API_BASE?.trim().replace(/\/+$/, '') || 'https://blockstream.info/api'
  const asset = assets.find((a) => a.contract === null)
  // В биткоине токенов нет: любая «монета с контрактом» здесь — ошибка конфига, и тихо отдавать по ней ноль переводов нельзя.
  if (!asset || assets.length !== 1) throw new Error(`Сеть BTC принимает только нативную монету, в конфиге: ${assets.map((a) => a.label).join(', ')}`)

  async function get<T>(path: string): Promise<T> {
    const res = await fetch(`${BASE}${path}`)
    if (!res.ok) throw new Error(`Esplora ${path}: HTTP ${res.status}`)
    return (await res.json()) as T
  }

  return {
    network: 'BTC',

    async poll(cursor: string | null): Promise<ChainPoll> {
      // Вершину спрашиваем текстом: /blocks/tip/height отдаёт голое число, а не JSON, и res.json() на нём падает.
      const вершинаТекст = await fetch(`${BASE}/blocks/tip/height`)
      if (!вершинаТекст.ok) throw new Error(`Esplora /blocks/tip/height: HTTP ${вершинаТекст.status}`)
      const tip = Number((await вершинаТекст.text()).trim())
      if (!Number.isInteger(tip) || tip <= 0) throw new Error(`Esplora: странная вершина цепи «${tip}»`)

      // Выше этой высоты транзакции ещё не набрали нужных подтверждений.
      const safeHeight = tip - (asset.confirmations - 1)
      const cold = cursor === null
      const done = cold ? Math.max(0, safeHeight - COLD_START_BLOCKS) : Number(cursor)
      // Новых достаточно подтверждённых блоков не появилось — ходить по страницам незачем.
      if (safeHeight <= done) return { transfers: [], cursor }

      const transfers: ChainTransfer[] = []
      let последняя: string | null = null
      let дошли = false

      for (let page = 0; page < MAX_PAGES; page++) {
        // Типы указаны явно: без них вывод уходит в круг — «последняя» получает тип из txs, а txs из запроса, который строится по ней.
        const path: string = последняя ? `/address/${address}/txs/chain/${последняя}` : `/address/${address}/txs/chain`
        const txs: EsploraTx[] = await get<EsploraTx[]>(path)
        if (txs.length === 0) { дошли = true; break } // история адреса закончилась — всё, что есть, прочитано

        for (const tx of txs) {
          const height = tx.status.block_height
          if (!tx.status.confirmed || height === undefined) continue
          if (height <= done) { дошли = true; break } // дошли до уже разобранного — дальше вниз идти незачем
          if (height > safeHeight) continue // слишком свежая, подтверждений мало; ниже по списку есть старые — идём дальше

          tx.vout.forEach((out, vout) => {
            if (!out.scriptpubkey_address || !тотЖеАдрес(out.scriptpubkey_address, address)) return
            if (!Number.isInteger(out.value) || out.value <= 0) return
            transfers.push({
              txId: tx.txid,
              // Номер выхода транзакции — естественный индекс: в одной транзакции на наш адрес может быть несколько выходов.
              vout,
              asset: asset.asset, network: asset.network,
              raw: BigInt(out.value), // сатоши
              // Подстраховка на отсутствующее время блока: ноль превратился бы в 1970 год, а по времени идёт порядок разбора заявок.
              at: tx.status.block_time ? new Date(tx.status.block_time * 1000) : new Date(),
              confirmations: tip - height + 1,
              toAddress: out.scriptpubkey_address,
            })
          })
        }

        if (дошли) break
        последняя = txs[txs.length - 1].txid
      }

      // Холодный старт историю не разбирает — ровно как в остальных сканерах, поэтому недочитанность на нём не повод замирать.
      if (!дошли && !cold) {
        log(`! BTC: за ${MAX_PAGES} страниц не дошёл до высоты ${done}. Курсор не двигаю, чтобы не потерять переводы ниже прочитанного — дочитается следующим заходом`)
        return { transfers, cursor }
      }
      return { transfers, cursor: String(safeHeight) }
    },
  }
}
