/**
 * Сканер сетей EVM: входящие переводы ERC-20 и нативной монеты через обычный JSON-RPC публичной ноды, без ключа.
 * Перенос chains/evm.ts из Ember; логика не тронута, настройки берутся из env.
 *
 * ОДИН СКАНЕР НА ВСЕ СЕТИ EVM: различаются только адрес ноды и адреса контрактов.
 *
 * ТОКЕНЫ И НАТИВНАЯ МОНЕТА ЧИТАЮТСЯ ПО-РАЗНОМУ:
 *   Перевод ERC-20 — событие в журнале: находится одним eth_getLogs по контракту и получателю. Точно и полно.
 *   Нативный перевод события НЕ выпускает, его видно только в теле блока — блоки читаются по одному. Отсюда: догон идёт медленно
 *   (не больше MAX_NATIVE_BLOCKS за проход), а перевод ИЗНУТРИ КОНТРАКТА (так выводят некоторые биржи) в теле блока не виден
 *   вообще — поэтому стоит СТОРОЖ ПО БАЛАНСУ: баланс вырос больше найденного — в лог уходит жалоба с точной разницей.
 *
 * На бесплатном Worker'е нативная монета выключена в monety.ts (10 мс процессора не хватит на разбор тел блоков); код оставлен
 * рабочим — включится флагом, когда будет где его гонять.
 */
import type { DepositAsset, Env } from '../monety'
import type { ChainPoll, ChainTransfer, ChainWatcher, Log } from './types'

/**
 * Ноды по сетям. АДРЕСА ВЫБРАНЫ ПРОВЕРКОЙ, а не по списку «публичные ноды»: на eth_getLogs с фильтром по получателю они ведут
 * себя по-разному. Arbitrum: publicnode отказывает даже на 200 блоках, официальная arb1.arbitrum.io отдаёт 5000. Base: наоборот,
 * mainnet.base.org отказывает после 200, publicnode отдаёт 5000.
 * nativeScan — можно ли читать нативную монету: в Arbitrum блок выходит раз в 0.29 с, успевать по одному блоку нельзя физически.
 */
const RPC: Record<string, { env: 'ETH_RPC_URL' | 'BASE_RPC_URL' | 'ARB_RPC_URL'; fallback: string; nativeScan: boolean }> = {
  ETH: { env: 'ETH_RPC_URL', fallback: 'https://ethereum-rpc.publicnode.com', nativeScan: true },
  BASE: { env: 'BASE_RPC_URL', fallback: 'https://base-rpc.publicnode.com', nativeScan: true },
  ARB: { env: 'ARB_RPC_URL', fallback: 'https://arb1.arbitrum.io/rpc', nativeScan: false },
}

/** keccak256("Transfer(address,address,uint256)") */
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
/** Блоков за один eth_getLogs. Публичные ноды отдают примерно до двух тысяч — берём с запасом. */
const MAX_LOG_RANGE = 1000
/** Блоков за проход для нативной монеты. Скромно: бесплатные ноды на залп из ста тел блоков отвечают 403 где-то на середине. */
const MAX_NATIVE_BLOCKS = 25
const THROTTLE_MS = 120
const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))
/**
 * Насколько заглядываем назад на холодном старте. В Ember было 300 блоков на все сети; здесь по времени: около суток не выйдет
 * (это тысячи запросов), поэтому берём один диапазон eth_getLogs. Холодный старт бывает один раз, на пустой базе без заявок.
 */
const COLD_START_BLOCKS = 300

type RpcLog = { address: string; topics: string[]; data: string; blockNumber: string; transactionHash: string; logIndex: string }
type RpcTx = { hash: string; to: string | null; from: string; value: string }
type RpcBlock = { number: string; timestamp: string; transactions: RpcTx[] }

const hexToNumber = (hex: string): number => parseInt(hex, 16)
const toHex = (n: number): string => `0x${n.toString(16)}`
/** Адрес, разложенный в 32 байта — в таком виде он лежит в topics. */
const topicFor = (address: string): string => `0x${'0'.repeat(24)}${address.slice(2).toLowerCase()}`
/** Адреса EVM регистронезависимы. */
const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()

export function evmWatcher(network: string, assets: readonly DepositAsset[], address: string, env: Env, log: Log): ChainWatcher {
  const node = RPC[network]
  if (!node) throw new Error(`Для сети ${network} не задана нода в chains/evm.ts`)
  const url = env[node.env]?.trim() || node.fallback
  const tokens = assets.filter((a) => a.contract !== null)
  const native = assets.find((a) => a.contract === null) ?? null
  // Не «пока не поддержано», а «так нельзя»: заявки принимались бы, а оплату по ним никто не прочитал бы
  if (native && !node.nativeScan) throw new Error(`Сеть ${network}: нативную монету здесь читать нечем — убери ${native.label} или принимай только токены`)

  /** Сколько подтверждений требует самая осторожная монета этой сети. */
  const needConfirmations = Math.max(...assets.map((a) => a.confirmations))
  let rpcId = 0

  async function call<T>(method: string, params: unknown[]): Promise<T> {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }) })
    if (!res.ok) throw new Error(`${network} RPC ${method}: HTTP ${res.status}`)
    const body = (await res.json()) as { result?: T; error?: { code: number; message: string } }
    if (body.error) throw new Error(`${network} RPC ${method}: ${body.error.message} (код ${body.error.code})`)
    if (body.result === undefined || body.result === null) throw new Error(`${network} RPC ${method}: пустой ответ`)
    return body.result
  }

  /** Время блока. Кэш на проход: у соседних переводов блок часто один. */
  async function blockTime(number: number, cache: Map<number, number>): Promise<number> {
    const hit = cache.get(number)
    if (hit !== undefined) return hit
    const block = await call<{ timestamp: string }>('eth_getBlockByNumber', [toHex(number), false])
    const at = hexToNumber(block.timestamp)
    cache.set(number, at)
    return at
  }

  return {
    network,
    async poll(cursor: string | null): Promise<ChainPoll> {
      const tip = hexToNumber(await call<string>('eth_blockNumber', []))
      // Выше этой высоты перевод ещё не набрал подтверждений
      const safeBlock = tip - (needConfirmations - 1)
      if (safeBlock <= 0) return { transfers: [], cursor }
      const done = cursor ? Number(cursor) : Math.max(0, safeBlock - COLD_START_BLOCKS)
      if (safeBlock <= done) return { transfers: [], cursor }

      const from = done + 1
      const transfers: ChainTransfer[] = []
      const times = new Map<number, number>()

      // ─────────────────────── токены ERC-20 ───────────────────────
      // Докуда дочитаны токены: диапазон ограничен пределом ноды, и курсор дальше прочитанного двигать нельзя
      const tokenTo = Math.min(safeBlock, from + MAX_LOG_RANGE - 1)
      for (const asset of tokens) {
        const logs = await call<RpcLog[]>('eth_getLogs', [{
          fromBlock: toHex(from), toBlock: toHex(tokenTo), address: asset.contract,
          topics: [TRANSFER_TOPIC, null, topicFor(address)], // получатель третьим: Transfer(from indexed, to indexed, value)
        }])
        for (const entry of logs) {
          // ГЛАВНАЯ СВЕРКА. Фильтр по адресу контракта стоит в самом запросе, но проверяем и ответ: цена ошибки — ключ за ничто
          if (!sameAddress(entry.address, asset.contract as string)) { log(`! Чужой контракт под видом ${asset.asset}: ${entry.address}`); continue }
          const to = `0x${entry.topics[2]?.slice(-40) ?? ''}`
          if (!sameAddress(to, address)) continue
          const raw = BigInt(entry.data)
          if (raw <= 0n) continue
          const blockNumber = hexToNumber(entry.blockNumber)
          transfers.push({
            txId: entry.transactionHash,
            vout: hexToNumber(entry.logIndex), // номер события в блоке: переводы одной транзакции различать обязательно
            asset: asset.asset, network: asset.network, raw,
            at: new Date((await blockTime(blockNumber, times)) * 1000),
            confirmations: tip - blockNumber + 1, toAddress: to,
          })
        }
      }

      // ─────────────────────── нативная монета ───────────────────────
      let nativeTo = tokenTo
      if (native) {
        nativeTo = Math.min(safeBlock, from + MAX_NATIVE_BLOCKS - 1)
        let incoming = 0n
        let spentFromUs = false
        for (let number = from; number <= nativeTo; number++) {
          if (number > from) await pause(THROTTLE_MS)
          let block: RpcBlock
          try { block = await call<RpcBlock>('eth_getBlockByNumber', [toHex(number), true]) } catch (e) {
            // Нода моргнула. Прочитанное до этого места остаётся в силе: сдвигаем границу на последний удачный блок
            log(`! ${network}: блок ${number} не прочитался (${e instanceof Error ? e.message : e}), продолжу с него в следующем проходе`)
            nativeTo = number - 1
            break
          }
          const at = hexToNumber(block.timestamp)
          times.set(number, at)
          block.transactions.forEach((tx, index) => {
            // С адреса что-то уходило — сторож по балансу в этом участке отключается, иначе поднял бы ложную тревогу
            if (tx.from && sameAddress(tx.from, address)) spentFromUs = true
            if (!tx.to || !sameAddress(tx.to, address)) return
            const raw = BigInt(tx.value)
            if (raw <= 0n) return
            incoming += raw
            // Номер внутри блока — по месту транзакции: порядок транзакций в блоке неизменен
            transfers.push({ txId: tx.hash, vout: index, asset: native.asset, network: native.network, raw, at: new Date(at * 1000), confirmations: tip - number + 1, toAddress: tx.to })
          })
        }
        // ── Сторож по балансу ── подстраховка, его отказ не роняет проход (баланс на старом блоке хранят только архивные ноды)
        if (!spentFromUs && nativeTo >= from) {
          try {
            const [before, after] = await Promise.all([call<string>('eth_getBalance', [address, toHex(from - 1)]), call<string>('eth_getBalance', [address, toHex(nativeTo)])])
            const delta = BigInt(after) - BigInt(before)
            if (delta !== incoming) log(`! ${network}: баланс изменился на ${delta}, а найдено переводов на ${incoming} (блоки ${from}–${nativeTo}). Разница ${delta - incoming} — похоже на перевод изнутри контракта, его надо привязать к заявке руками`)
          } catch (e) {
            log(`· ${network}: сверка по балансу не прошла (${e instanceof Error ? e.message : e})`)
          }
        }
      }

      // Курсор — только туда, докуда дочитаны ВСЕ источники сети: максимум из двух отметок увёл бы его за непрочитанное
      const next = native ? Math.min(tokenTo, nativeTo) : tokenTo
      return { transfers, cursor: String(Math.max(next, done)) }
    },
  }
}
