/**
 * Сканер Solana: входящие переводы SOL и токенов SPL (USDT, USDC). Перенос chains/solana.ts из Ember с правками под Worker.
 *
 * ГЛАВНОЕ ОТЛИЧИЕ ОТ ОСТАЛЬНЫХ СЕТЕЙ. В Solana токены лежат НЕ на адресе кошелька, а на отдельных токен-счетах: у каждой пары
 * (владелец, токен) свой счёт со своим адресом. Поэтому следить надо не за адресом кошелька, а за этими счетами — их адреса
 * спрашиваем у ноды, чтобы не выводить самим и не ошибиться.
 *
 * ПОЧЕМУ НЕТ СЧЁТЧИКА ПОДТВЕРЖДЕНИЙ. Все запросы идут с commitment «finalized»: в Solana это означает, что блок уже необратим.
 * Считать подтверждения поверх этого нечего — отсюда confirmations: 1 в конфиге.
 *
 * КУРСОР — НОМЕР СЛОТА. Подписи у разных счетов разные, а слот общий для всей сети, поэтому одним числом отмечается место
 * сразу по всем счетам.
 *
 * СУММА БЕРЁТСЯ КАК РАЗНИЦА БАЛАНСОВ, а не из разбора инструкций. Так надёжнее: перевод мог прийти любым способом —
 * переводом, обменом внутри контракта, закрытием счёта, — а разница балансов до и после транзакции верна в любом случае.
 *
 * ПРАВКИ ПОД WORKER (20.11.2026):
 *  • адрес ноды из env, а не из process.env (его в Worker нет);
 *  • пределы снижены. У бесплатного Worker'а 50 подзапросов на один вызов, а в одном заходе кассы работают ВСЕ сканеры сразу
 *    (TRON, три сети EVM и эта). Каждая подпись — отдельный запрос за транзакцией, поэтому берём по восемь за проход.
 *    Недочитанность это не ломает: курсор в таком случае не двигается, и остаток дочитается следующим заходом.
 */
import type { DepositAsset, Env } from '../monety'
import type { ChainPoll, ChainTransfer, ChainWatcher, Log } from './types'

/** Подписей за проход на один счёт. Мало осознанно — см. шапку про подзапросы. */
const MAX_SIGNATURES = 8
/** Сколько токен-счетов на один токен считаем нормой. У своего кошелька он ровно один. */
const MAX_TOKEN_ACCOUNTS = 2
/** Насколько заглядываем назад на холодном старте: слот ~0.4 с, это примерно сутки. */
const COLD_START_SLOTS = 200_000

type SigInfo = { signature: string; slot: number; err: unknown }

type TokenBalance = {
  accountIndex: number
  mint: string
  owner?: string
  uiTokenAmount: { amount: string; decimals: number }
}

type TxResult = {
  slot: number
  blockTime: number | null
  meta: { err: unknown; preBalances: number[]; postBalances: number[]; preTokenBalances?: TokenBalance[]; postTokenBalances?: TokenBalance[] } | null
  transaction: { message: { accountKeys: Array<{ pubkey: string }> } }
}

export function solanaWatcher(assets: readonly DepositAsset[], address: string, env: Env, log: Log): ChainWatcher {
  const RPC = env.SOL_RPC_URL?.trim() || 'https://api.mainnet-beta.solana.com'
  const tokens = assets.filter((a) => a.contract !== null)
  const native = assets.find((a) => a.contract === null) ?? null
  let rpcId = 0

  async function call<T>(method: string, params: unknown[]): Promise<T> {
    const res = await fetch(RPC, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++rpcId, method, params }),
    })
    if (!res.ok) throw new Error(`Solana RPC ${method}: HTTP ${res.status}`)
    const body = (await res.json()) as { result?: T; error?: { code: number; message: string } }
    if (body.error) throw new Error(`Solana RPC ${method}: ${body.error.message} (код ${body.error.code})`)
    if (body.result === undefined) throw new Error(`Solana RPC ${method}: пустой ответ`)
    return body.result
  }

  // Версия транзакций, которую мы объявляем ноде. Ноль — только старые и v0; встретив транзакцию новее, нода НЕ пропускает
  // её, а отвечает ошибкой, и весь проход кассы падает. Поймано на живой сети: мимо проходили транзакции версии 1.
  // Поэтому планка поднимается сама по тексту ошибки и дальше держится. Разбирать нам всё равно нечего: мы читаем только
  // meta (балансы до и после) и accountKeys, а они одинаковы у любой версии. При jsonParsed в accountKeys попадают и адреса
  // из таблиц подстановки, поэтому индексы балансов совпадают — иначе нативную сумму можно было бы приписать чужому счёту.
  let версия = 0

  async function транзакция(signature: string): Promise<TxResult | null> {
    try {
      return await call<TxResult | null>('getTransaction', [signature, { commitment: 'finalized', encoding: 'jsonParsed', maxSupportedTransactionVersion: версия }])
    } catch (e) {
      const текст = e instanceof Error ? e.message : String(e)
      const м = /version \((\d+)\)/.exec(текст)
      if (м && Number(м[1]) > версия) {
        версия = Number(м[1])
        log(`Solana: нода отдаёт транзакции версии ${версия}, поднимаю планку`)
        return call<TxResult | null>('getTransaction', [signature, { commitment: 'finalized', encoding: 'jsonParsed', maxSupportedTransactionVersion: версия }])
      }
      throw e
    }
  }

  // Адреса токен-счетов по токенам. Спрашиваются у ноды и держатся в памяти: счёт создаётся один раз и адрес у него не меняется.
  // В Worker память живёт недолго (экземпляр умирает между вызовами), поэтому запрос повторится — это один подзапрос, не беда.
  const accountsByMint = new Map<string, string[]>()

  async function tokenAccounts(mint: string): Promise<string[]> {
    const hit = accountsByMint.get(mint)
    if (hit) return hit
    const res = await call<{ value: Array<{ pubkey: string }> }>('getTokenAccountsByOwner', [address, { mint }, { commitment: 'finalized', encoding: 'jsonParsed' }])
    const list = res.value.map((v) => v.pubkey)
    if (list.length > MAX_TOKEN_ACCOUNTS) log(`! Solana: у адреса ${list.length} токен-счетов для ${mint.slice(0, 8)}… — читаю первые ${MAX_TOKEN_ACCOUNTS}, остальные останутся невидимыми`)
    const kept = list.slice(0, MAX_TOKEN_ACCOUNTS)
    // Пустой список не кэшируем: счёт появится при первом же пополнении, и запомненная пустота означала бы, что мы его больше не увидим.
    if (kept.length > 0) accountsByMint.set(mint, kept)
    return kept
  }

  /** Подписи новее курсора. Возвращает ещё и то, дошли ли мы до известного. */
  async function freshSignatures(account: string, done: number): Promise<{ sigs: SigInfo[]; reachedKnown: boolean }> {
    const all = await call<SigInfo[]>('getSignaturesForAddress', [account, { limit: MAX_SIGNATURES, commitment: 'finalized' }])
    const sigs = all.filter((s) => s.slot > done && !s.err)
    // Дошли до уже разобранного, если встретили старую подпись или если нода отдала меньше, чем мы просили — значит история кончилась.
    const reachedKnown = all.length < MAX_SIGNATURES || all.some((s) => s.slot <= done)
    return { sigs, reachedKnown }
  }

  return {
    network: 'SOL',

    async poll(cursor: string | null): Promise<ChainPoll> {
      const tip = await call<number>('getSlot', [{ commitment: 'finalized' }])
      const cold = cursor === null
      const done = cold ? Math.max(0, tip - COLD_START_SLOTS) : Number(cursor)

      const transfers: ChainTransfer[] = []
      let newest = done
      let truncated = false

      // Что сейчас читаем: счёт и монета, которая на нём лежит
      const watch: Array<{ account: string; asset: DepositAsset }> = []
      for (const asset of tokens) for (const account of await tokenAccounts(asset.contract as string)) watch.push({ account, asset })
      // Нативные SOL лежат на самом адресе кошелька
      if (native) watch.push({ account: address, asset: native })

      for (const { account, asset } of watch) {
        const { sigs, reachedKnown } = await freshSignatures(account, done)
        if (!reachedKnown) truncated = true

        for (const info of sigs) {
          let tx: TxResult | null
          try {
            tx = await транзакция(info.signature)
          } catch (e) {
            // Одна нечитаемая транзакция не должна ронять весь проход, но и проглотить её нельзя: помечаем недочитанность,
            // курсор остаётся на месте, и следующий заход попробует снова. Правило простое — перечитать можно, потерять нельзя.
            log(`! Solana: транзакция ${info.signature.slice(0, 12)}… не прочиталась (${e instanceof Error ? e.message : 'ошибка'}), курсор не двигаю`)
            truncated = true
            continue
          }
          if (!tx?.meta || tx.meta.err) continue // транзакция с ошибкой денег не перемещает
          const at = tx.blockTime ? new Date(tx.blockTime * 1000) : new Date()
          if (info.slot > newest) newest = info.slot

          if (asset.contract === null) {
            // ── Нативные SOL: разница в балансах счёта кошелька ──
            const index = tx.transaction.message.accountKeys.findIndex((k) => k.pubkey === address)
            if (index < 0) continue
            const delta = BigInt(tx.meta.postBalances[index] ?? 0) - BigInt(tx.meta.preBalances[index] ?? 0)
            if (delta <= 0n) continue // отрицательная разница — наш собственный расход
            transfers.push({
              txId: info.signature,
              // Номер счёта в транзакции: устойчив и различает переводы, пришедшие одной транзакцией на разные наши счета
              vout: index,
              asset: asset.asset, network: asset.network, raw: delta, at, confirmations: 1, toAddress: address,
            })
          } else {
            // ── Токены SPL: разница в балансах токен-счёта ──
            // ГЛАВНАЯ СВЕРКА: mint обязан совпасть с адресом из конфига. Токен с тикером USDC выпускает в Solana любой за минуты,
            // и доверять можно только адресу выпуска.
            const ours = (b: TokenBalance) => b.mint === asset.contract && b.owner === address
            const post = (tx.meta.postTokenBalances ?? []).filter(ours)
            const pre = tx.meta.preTokenBalances ?? []
            for (const after of post) {
              const before = pre.find((b) => b.accountIndex === after.accountIndex && ours(b))
              const delta = BigInt(after.uiTokenAmount.amount) - BigInt(before?.uiTokenAmount.amount ?? '0')
              if (delta <= 0n) continue
              // Знаки у токена обязаны совпасть с конфигом: разойдутся — сумма будет понята в тысячу раз больше или меньше
              if (after.uiTokenAmount.decimals !== asset.chainDecimals) {
                log(`! ${asset.label}: сеть отдаёт decimals=${after.uiTokenAmount.decimals}, в конфиге ${asset.chainDecimals} — перевод ${info.signature} пропущен`)
                continue
              }
              transfers.push({ txId: info.signature, vout: after.accountIndex, asset: asset.asset, network: asset.network, raw: delta, at, confirmations: 1, toAddress: account })
            }
          }
        }
      }

      // Холодный старт историю не разбирает — ровно как в остальных сканерах, поэтому недочитанность на нём не повод замирать.
      if (truncated && !cold) {
        log(`! Solana: за ${MAX_SIGNATURES} подписей не дошёл до слота ${done}. Курсор не двигаю, чтобы не потерять переводы ниже прочитанного — дочитается следующим заходом`)
        return { transfers, cursor }
      }
      // Недочитанности нет — значит разобраны все подписи новее курсора, и его можно подвинуть к голове цепи.
      // Отступ в один слот — на случай, если что-то финализировалось уже после того, как мы спросили слот.
      return { transfers, cursor: String(Math.max(newest, tip - 1)) }
    },
  }
}
