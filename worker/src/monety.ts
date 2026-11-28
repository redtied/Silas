/**
 * Монеты, сети, тарифы и правила приёма. Перенос src/lib/monety.ts из Ember (Downloads/krypta-perenos), почти как есть.
 * ЕДИНСТВЕННЫЙ файл, который настраивают: тарифы, флаги enabled, новые сети.
 *
 * Адреса контрактов, chainDecimals и число подтверждений проверены в Ember запросами к самим сетям — трогать их наугад значит
 * принимать переводы, которых нет, или не видеть те, что пришли.
 *
 * Что изменено против Ember:
 *  - process.env нет: в Worker настройки приходят объектом env, поэтому walletAddress берёт его аргументом;
 *  - вместо произвольной суммы пополнения — тарифы Pro;
 *  - срок заявки сутки, а не час: человек идёт искать монету, а не играет;
 *  - на старте только TRON и EVM. Solana, BTC и XMR добавляются по образцу из переноса (записи сетей и сканеры лежат там).
 */

export interface Env {
  DB: D1Database
  WALLET_TRX_ADDRESS?: string
  WALLET_EVM_ADDRESS?: string
  WALLET_SOL_ADDRESS?: string
  WALLET_BTC_ADDRESS?: string
  SOL_RPC_URL?: string // своя нода Solana; пусто — публичная api.mainnet-beta, у неё жёсткие лимиты запросов
  ESPLORA_API_BASE?: string // своё Esplora-API для BTC; пусто — публичное blockstream.info/api
  TRONGRID_API_KEY?: string
  TRONGRID_API_BASE?: string
  ETH_RPC_URL?: string
  BASE_RPC_URL?: string
  ARB_RPC_URL?: string
  VYDACHA_TOKEN?: string // пропуск скрипта выдачи (не приватный ключ подписи: того здесь нет и быть не может)
  RL_SALT?: string // соль для обезличивания IP в ограничителе частоты
  TG_BOT_TOKEN?: string
  TG_CHAT_ID?: string
}

/**
 * Тарифы Pro. Цена в центах USD. id уходит в базу и в браузер — менять нельзя, можно добавлять.
 *
 * Лестница скидок считана с месяца: $5.00, $4.33, $4.00, $3.75 за месяц. Шаг мелкий осознанно — длинный тариф должен быть
 * выгоднее, но не настолько, чтобы короткий выглядел наказанием: человек покупает незнакомый браузер и начинать с года не станет.
 * Год дешевле трёх месяцев вчетверо не делаем по той же причине, по которой не делаем пожизненный: ключ с датой внутри — это
 * подписка, и выручка нужна ровной, а не одним всплеском.
 *
 * ЦЕНЫ РАЗНЫХ ТАРИФОВ НЕ ДОЛЖНЫ СОВПАДАТЬ, и разница между ними обязана быть больше хвоста опознания (до 99 наименьших
 * единиц). Иначе два тарифа делили бы один диапазон сумм, и перевод опознался бы как чужая заявка — ровно та беда, от которой
 * хвост и придуман. Здесь шаг между ценами — доллары, запас кратный.
 */
export const TARIFY = [
  { id: 'm1', дней: 30, центов: 500 },
  { id: 'm3', дней: 90, центов: 1300 },
  { id: 'm6', дней: 180, центов: 2400 },
  { id: 'y1', дней: 365, центов: 4500 },
] as const

export const DEPOSIT = {
  /** Сколько заявка ждёт оплату. Пока она жива, её сумма занята и никто другой её не получит — поэтому срок конечный. */
  intentTtlMinutes: 24 * 60,
  /**
   * Живых заявок одновременно на один аккаунт и на один IP. Каждая заявка занимает «хвост» суммы на сутки, а хвостов у одной
   * цены всего dustSlots: без этого потолка один скрипт занял бы все и остановил продажи до завтра.
   */
  maxOpenIntents: 3,
} as const

/**
 * СВЕРКА ТОКЕНА ИДЁТ ПО АДРЕСУ КОНТРАКТА, А НЕ ПО ТИКЕРУ. Выпустить токен с названием USDT может любой за пару минут и прислать
 * хоть миллион. Доверять тикеру из ответа ноды — значит выдать ключ за ничто. Тикер — подпись на коробке, адрес контракта — сама коробка.
 */
export type ChainFamily = 'tron' | 'evm' | 'solana' | 'btc'

export type DepositNetwork = {
  /** Код сети. Уходит в базу и в API, менять нельзя — сломает старые заявки. */
  id: string
  family: ChainFamily
  networkLabel: string
  /** Адрес контракта токена; null — нативная монета сети. Сверяется ТОЧНЫМ совпадением. */
  contract: string | null
  /** Знаков в наименьшей единице сети: 6 у USDT. Свойство сети, а не наше решение. */
  chainDecimals: number
  /** Знаков, участвующих в ОПОЗНАНИИ. Наше решение, жёстко связано с dustSlots: максимальная переплата = dustSlots × 10^-decimals. */
  decimals: number
  /** Сколько разных «хвостов» бывает у одной базовой суммы. */
  dustSlots: number
  /** Подтверждений до зачисления. Ноль означал бы ключ за транзакцию, которую ещё можно отменить. */
  confirmations: number
  /** Имя настройки с адресом нашего кошелька в этой сети. Сам адрес в коде не хранится. */
  addressEnv: 'WALLET_TRX_ADDRESS' | 'WALLET_EVM_ADDRESS' | 'WALLET_SOL_ADDRESS' | 'WALLET_BTC_ADDRESS'
  /** false — сеть остаётся в конфиге (сканер должен узнавать старые переводы), но покупателю не предлагается. */
  enabled: boolean
}

export type DepositCoin = {
  asset: string
  assetLabel: string
  /** Курс равен доллару по определению — за ценой ходить не нужно. */
  stable: boolean
  /** Пара публичного тикера Kraken (rates.ts). null у стейблкоина. */
  ratePair: string | null
  networks: readonly DepositNetwork[]
}

/**
 * ВОЛАТИЛЬНЫЕ МОНЕТЫ ЗАЧИТЫВАЮТСЯ ПО КУРСУ НА МОМЕНТ ПРИХОДА ДЕНЕГ (правило 7). Заявка показывает ориентир; сколько это в долларах,
 * решает касса, когда видит перевод в цепи. Иначе курс, зафиксированный на сутки вперёд, становится бесплатным опционом.
 */
export const DEPOSIT_COINS: readonly DepositCoin[] = [
  {
    asset: 'USDT', assetLabel: 'USDT', stable: true, ratePair: null,
    networks: [
      {
        id: 'TRX', family: 'tron', networkLabel: 'TRON (TRC-20)',
        // Tether USDT в TRON. Источник: tronscan.org, контракт Tether USD.
        contract: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
        chainDecimals: 6,
        // 2 знака: 5.37, а не 5.3712. Четыре знака человек набирает с ошибками, особенно с телефона, а ошибка в сумме — это
        // перевод, который касса не опознает, и разбор руками. Цена решения: до 99 центов сверху и 99 живых заявок на один тариф.
        decimals: 2, dustSlots: 99,
        // TronGrid при only_confirmed отдаёт только solidified-транзакции, а это уже необратимо.
        confirmations: 1, addressEnv: 'WALLET_TRX_ADDRESS', enabled: true,
      },
      {
        id: 'ETH', family: 'evm', networkLabel: 'Ethereum (ERC-20)',
        // Tether USD в Ethereum. Источник: etherscan.io, контракт Tether USD.
        contract: '0xdAC17F958D2ee523a2206206994597C13D831ec7',
        chainDecimals: 6, decimals: 2, dustSlots: 99,
        // Двенадцать блоков — около двух с половиной минут: окончательность в Ethereum наступает позже включения в блок.
        confirmations: 12, addressEnv: 'WALLET_EVM_ADDRESS', enabled: true,
      },
      {
        id: 'ARB', family: 'evm', networkLabel: 'Arbitrum',
        // USD₮0 — омничейн-версия USDT, на Arbitrum именно она канонический USDT (выпуск по лицензии Tether, обеспечение 1:1
        // в хранилище на Ethereum). Тикер у контракта «USD₮0» — проверено запросом к контракту. Это обёртка, на один слой риска
        // больше, поэтому рядом стоит USDC, выпущенный Circle напрямую.
        contract: '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9',
        chainDecimals: 6, decimals: 2, dustSlots: 99,
        // Блок Arbitrum — около трети секунды, 120 блоков — примерно полминуты.
        confirmations: 120, addressEnv: 'WALLET_EVM_ADDRESS', enabled: true,
      },
      {
        id: 'SOL', family: 'solana', networkLabel: 'Solana',
        // Tether USDT в Solana. Проверено запросом к сети 20.11.2026: decimals 6, в обращении 3.84 млрд — у подделки таких объёмов не бывает.
        contract: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
        chainDecimals: 6, decimals: 2, dustSlots: 99,
        // Все запросы идут с commitment «finalized», а это уже необратимо: отдельный счётчик подтверждений не нужен.
        confirmations: 1, addressEnv: 'WALLET_SOL_ADDRESS', enabled: true,
      },
    ],
  },
  {
    // USDC на L2 уместнее USDT: Circle выпускает его там НАПРЯМУЮ. На Base он единственный разумный вариант: токен, который там
    // называется USDT, к Tether отношения не имеет (его контракт отвечает «decimals 18» — подделка для тех, кто верит тикеру).
    asset: 'USDC', assetLabel: 'USDC', stable: true, ratePair: null,
    networks: [
      {
        id: 'BASE', family: 'evm', networkLabel: 'Base',
        // Circle USDC в Base. Проверено запросом к контракту: тикер «USDC», decimals 6.
        contract: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913',
        chainDecimals: 6, decimals: 2, dustSlots: 99,
        confirmations: 30, addressEnv: 'WALLET_EVM_ADDRESS', enabled: true, // блок Base — две секунды, 30 блоков — около минуты
      },
      {
        id: 'ARB', family: 'evm', networkLabel: 'Arbitrum',
        // Circle USDC в Arbitrum. Проверено запросом к контракту: тикер «USDC», decimals 6.
        contract: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831',
        chainDecimals: 6, decimals: 2, dustSlots: 99,
        confirmations: 120, addressEnv: 'WALLET_EVM_ADDRESS', enabled: true,
      },
      {
        id: 'SOL', family: 'solana', networkLabel: 'Solana',
        // Circle USDC в Solana. Проверено запросом к сети 20.11.2026: decimals 6, в обращении 8.56 млрд.
        contract: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
        chainDecimals: 6, decimals: 2, dustSlots: 99,
        confirmations: 1, addressEnv: 'WALLET_SOL_ADDRESS', enabled: true,
      },
    ],
  },
  {
    // Нативная SOL. В отличие от нативного ETH она читается дёшево: переводы видно по подписям самого адреса, тела блоков
    // разбирать не надо, поэтому в бесплатный Worker она помещается.
    asset: 'SOL', assetLabel: 'SOL', stable: false, ratePair: 'SOLUSD',
    networks: [
      {
        id: 'SOL', family: 'solana', networkLabel: 'Solana',
        contract: null,
        chainDecimals: 9,
        // 6 знаков: при цене около двухсот долларов шаг — пятая часть цента, переплата хвоста до двух центов.
        decimals: 6, dustSlots: 99, confirmations: 1, addressEnv: 'WALLET_SOL_ADDRESS', enabled: true,
      },
    ],
  },
  {
    // Биткоин. Добавлен по просьбе хозяина 20.11.2026: у него держат деньги те, кто стейблкоинов не касается вовсе.
    // Читается дёшево, несмотря на нативность: Esplora отдаёт историю АДРЕСА готовым списком, тела блоков разбирать не надо
    // (в этом вся разница с нативным ETH, который поэтому и выключен).
    asset: 'BTC', assetLabel: 'Bitcoin', stable: false, ratePair: 'XBTUSD', // в ответе Kraken пара приходит как XXBTZUSD — rates.ts берёт единственную запись
    networks: [
      {
        id: 'BTC', family: 'btc', networkLabel: 'Bitcoin',
        contract: null,
        chainDecimals: 8,
        // Все 8 знаков: сатоши стоит около десятой доли цента, так что хвост в 99 сатоши — это гривенник переплаты.
        // Укорачивать нечего, а любое укорачивание здесь — это сумма, которую придётся разбирать руками.
        decimals: 8, dustSlots: 99,
        // Два блока. Одного почти хватает, но откат на один блок в биткоине случается сам собой, без всякого злого умысла.
        confirmations: 2, addressEnv: 'WALLET_BTC_ADDRESS', enabled: true,
      },
    ],
  },
  {
    asset: 'ETH', assetLabel: 'ETH', stable: false, ratePair: 'ETHUSD',
    networks: [
      {
        id: 'ETH', family: 'evm', networkLabel: 'Ethereum',
        contract: null,
        chainDecimals: 18,
        // 7 знаков: при цене около двух с половиной тысяч шаг — четверть цента, переплата до трёх центов.
        decimals: 7, dustSlots: 99, confirmations: 12, addressEnv: 'WALLET_EVM_ADDRESS',
        // ВЫКЛЮЧЕНО, и не «пока руки не дошли». Нативный перевод не оставляет события в журнале: его видно только в теле блока,
        // блоки читаются по одному, а тело блока Ethereum — сотни килобайт JSON. У бесплатного Worker'а 10 мс процессора и
        // 50 подзапросов на вызов: разбор двух десятков блоков в это не помещается. Включать только на платном тарифе Workers
        // или когда чтение цепей переедет на свою машину. Сканер (chains/evm.ts) нативную монету читать умеет.
        enabled: false,
      },
    ],
  },
]

/** Пара «монета + сеть» одной записью — в таком виде её знают заявка, касса и база. */
export type DepositAsset = DepositNetwork & { asset: string; assetLabel: string; network: string; label: string; stable: boolean; ratePair: string | null }

export const DEPOSIT_ASSETS: readonly DepositAsset[] = DEPOSIT_COINS.flatMap((coin) =>
  coin.networks.map((net) => ({ ...net, asset: coin.asset, assetLabel: coin.assetLabel, network: net.id, label: `${coin.assetLabel} · ${net.networkLabel}`, stable: coin.stable, ratePair: coin.ratePair })))

export const findDepositAsset = (asset: string, network: string): DepositAsset | null =>
  DEPOSIT_ASSETS.find((a) => a.asset === asset && a.network === network) ?? null

/**
 * Адрес нашего кошелька в этой сети. Из настроек Worker'а, а не из кода: подменённый адрес в репозитории — это деньги
 * покупателей, ушедшие мимо кассы и без следа. Адреса НОВЫЕ, не из Ember: занятость суммы проверяет индекс в СВОЕЙ базе, и два
 * проекта на одном адресе выдали бы одну сумму двум людям — первый перевод закрыл бы обе заявки, а в логах было бы чисто.
 */
export function walletAddress(asset: DepositAsset, env: Env): string {
  const value = env[asset.addressEnv]?.trim()
  if (!value) throw new Error(`${asset.addressEnv} не задан — без него нельзя принимать ${asset.label}`)
  return value
}

/** Сети, которые можно предложить покупателю: включены И у них задан адрес. Сеть без адреса — это заявка, по которой некуда платить. */
export const enabledDepositAssets = (env: Env): readonly DepositAsset[] => DEPOSIT_ASSETS.filter((a) => a.enabled && !!env[a.addressEnv]?.trim())
