// Кошелёк в браузере БЕЗ расширений — через WalletConnect.
//
// ЗАЧЕМ ЭТО ВООБЩЕ. Расширения-кошельки (MetaMask, Phantom) в Electron не работают и работать не будут: проверено
// на голом Electron — у Phantom служебный воркер написан ES-модулем, а Chromium внутри Electron такие не
// регистрирует вовсе; у MetaMask воркер стартует, но валится на отсутствующем chrome.windows. Это ограничение
// движка, и из нашего кода оно не чинится (см. extensions.ts, там же доказательства). Поэтому кошелёк в Silas
// сделан иначе и честнее: сайт видит обычный window.ethereum, а подписывает человек на ТЕЛЕФОНЕ, в своём кошельке.
//
// ЧТО ЭТО ДАЁТ АНТИДЕТЕКТУ. Приватный ключ не живёт в браузере вообще — его нечем украсть ни сайту, ни расширению.
// Соединение у каждого профиля своё: один профиль — один кошелёк, разные профили не склеиваются общим адресом.
//
// ГРАНИЦА, КОТОРУЮ НАДО ПОНИМАТЬ. Подпись и отправку делает кошелёк на телефоне: мы НИЧЕГО не подписываем и ключей
// не видим. Запросы на чтение (баланс, вызовы контрактов) телефон не обслуживает — их мы шлём на публичный узел
// сети, и идут они через прокси профиля, а не мимо него.
//
// ВКЛЮЧАЕТСЯ ПОПРОФИЛЬНО И ПО УМОЛЧАНИЮ ВЫКЛЮЧЕН. Наличие window.ethereum — заметный признак: по нему сайт понимает,
// что у человека есть кошелёк. Включать такое всем профилям молча нельзя, это противоречит всему остальному в
// браузере. Включил профилю — сайты этого профиля видят кошелёк; не включал — не видят ничего.
import { app, net, type Session } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import SignClient from '@walletconnect/sign-client'
import qrcode from 'qrcode-generator'
import { слово } from '../shared/i18n'

// Ключ проекта WalletConnect: подставляется при сборке из .env (scripts/build.mjs). Он публичный по своей природе —
// лежит в коде любого кошелька; секрета в нём нет. Пусто — кошелёк честно говорит, что связь не настроена.
declare const __SILAS_WC_PROJECT__: string
const КЛЮЧ_ПРОЕКТА = typeof __SILAS_WC_PROJECT__ === 'string' ? __SILAS_WC_PROJECT__ : ''

// Узлы для запросов на ЧТЕНИЕ. Телефон их не обслуживает: кошелёк подписывает, а не ходит в сеть за балансами.
// Берём публичные узлы без ключей и ходим через прокси профиля. Свой узел человек сможет вписать позже.
const УЗЛЫ: Record<string, string> = {
  '0x1': 'https://ethereum-rpc.publicnode.com',
  '0x89': 'https://polygon-bor-rpc.publicnode.com',
  '0x38': 'https://bsc-rpc.publicnode.com',
  '0xa4b1': 'https://arbitrum-one-rpc.publicnode.com',
  '0xa': 'https://optimism-rpc.publicnode.com',
  '0x2105': 'https://base-rpc.publicnode.com',
}
// Что уходит на телефон: всё, что требует ключа. Остальное — чтение, его мы делаем сами.
const НА_ТЕЛЕФОН = new Set([
  'personal_sign', 'eth_sign', 'eth_signTypedData', 'eth_signTypedData_v3', 'eth_signTypedData_v4',
  'eth_sendTransaction', 'eth_signTransaction', 'eth_sendRawTransaction',
])
const МЕТОДЫ_СЕССИИ = ['personal_sign', 'eth_sign', 'eth_signTypedData', 'eth_signTypedData_v4', 'eth_sendTransaction', 'eth_signTransaction']
const СОБЫТИЯ_СЕССИИ = ['chainChanged', 'accountsChanged']
const ЖДАТЬ_УЗЕЛ = 15_000

export interface СостояниеКошелька {
  настроен: boolean // есть ключ проекта: без него связь не поднять
  связан: boolean
  адрес: string
  сеть: string // chainId в виде 0x…
  ссылка: string // wc:… для QR, пока ждём телефон
  qr: string[] // та же ссылка картинкой: строки из '0' и '1'. Рисуем матрицу здесь, как в экране оплаты
  ждём: boolean // показан QR, ждём подтверждения на телефоне
  сайты: string[] // кто в этом профиле уже спрашивал кошелёк
  беда: string
}

interface Связь {
  тема: string
  адрес: string
  сеть: string
  сайты: Set<string>
}

export class Кошелёк {
  private клиент: SignClient | null = null
  private поднимается: Promise<SignClient | null> | null = null
  private связи = new Map<number, Связь>()
  private ожидания = new Map<number, { ссылка: string; отмена: () => void }>()
  private беды = new Map<number, string>()
  /** Состояние профиля изменилось: панель перерисуется. Подставляет index.ts. */
  приИзменении: ((профиль: number) => void) | null = null

  настроен(): boolean { return !!КЛЮЧ_ПРОЕКТА }

  состояние(профиль: number): СостояниеКошелька {
    const с = this.связи.get(профиль)
    const ож = this.ожидания.get(профиль)
    return {
      настроен: this.настроен(),
      связан: !!с,
      адрес: с?.адрес ?? '',
      сеть: с?.сеть ?? '0x1',
      ссылка: ож?.ссылка ?? '',
      qr: ож?.ссылка ? матрица(ож.ссылка) : [],
      ждём: !!ож,
      сайты: с ? [...с.сайты] : [],
      беда: this.беды.get(профиль) ?? '',
    }
  }

  /**
   * Клиент один на приложение, а связи — по профилю. Отдельный клиент на профиль означал бы отдельное хранилище и
   * отдельное соединение с релеем на каждый профиль: на 8 ГБ это расточительство, а разделение всё равно наше —
   * по теме сессии, а не по процессу.
   */
  private async поднять(): Promise<SignClient | null> {
    if (this.клиент) return this.клиент
    if (!КЛЮЧ_ПРОЕКТА) return null
    this.поднимается ??= SignClient.init({
      projectId: КЛЮЧ_ПРОЕКТА,
      // Имя и адрес показываются человеку НА ТЕЛЕФОНЕ, когда он подтверждает связь. Врать тут нельзя: он должен
      // видеть, что соединяется именно со своим браузером.
      metadata: { name: 'Silas', description: 'Silas · private browser', url: 'https://github.com/', icons: [] },
      storage: new ХранилищеСвязей(),
    }).then((к) => {
      this.клиент = к
      // Кошелёк отвалился со стороны телефона — профиль обязан это увидеть, а не делать вид, что связь жива
      к.on('session_delete', ({ topic }) => this.забытьТему(topic))
      к.on('session_expire', ({ topic }) => this.забытьТему(topic))
      к.on('session_event', ({ topic, params }) => {
        const пара = [...this.связи.entries()].find(([, с]) => с.тема === topic)
        if (!пара) return
        const [профиль, с] = пара
        if (params.event?.name === 'chainChanged') с.сеть = вHex(params.event.data)
        if (params.event?.name === 'accountsChanged' && Array.isArray(params.event.data)) с.адрес = String(params.event.data[0] ?? '').split(':').pop() ?? с.адрес
        this.приИзменении?.(профиль)
      })
      return к
    }).catch((e) => {
      console.error('[кошелёк] клиент не поднялся:', e instanceof Error ? e.message : e)
      this.поднимается = null
      return null
    })
    return this.поднимается
  }

  private забытьТему(тема: string): void {
    for (const [профиль, с] of this.связи) if (с.тема === тема) { this.связи.delete(профиль); this.приИзменении?.(профиль) }
  }

  /**
   * Начать связь: отдаём ссылку wc:… (её панель рисует как QR) и ждём подтверждения на телефоне.
   * Ничего не блокирует: панель спрашивает состояние и видит, когда связь поднялась.
   */
  async связать(профиль: number): Promise<{ ссылка: string } | { ошибка: string }> {
    if (!this.настроен()) return { ошибка: слово('wc.noProject') }
    const к = await this.поднять()
    if (!к) return { ошибка: слово('wc.noLink') }
    this.ожидания.get(профиль)?.отмена()
    this.беды.delete(профиль)
    try {
      const { uri, approval } = await к.connect({
        requiredNamespaces: {
          eip155: { methods: МЕТОДЫ_СЕССИИ, chains: ['eip155:1'], events: СОБЫТИЯ_СЕССИИ },
        },
        optionalNamespaces: {
          // Сети сверх первой просим НЕобязательными: кошелёк, который умеет только Ethereum, иначе откажет совсем
          eip155: { methods: МЕТОДЫ_СЕССИИ, chains: ['eip155:137', 'eip155:56', 'eip155:42161', 'eip155:10', 'eip155:8453'], events: СОБЫТИЯ_СЕССИИ },
        },
      })
      if (!uri) return { ошибка: слово('wc.noLink') }
      let жив = true
      this.ожидания.set(профиль, { ссылка: uri, отмена: () => { жив = false; this.ожидания.delete(профиль) } })
      // Панель должна показать QR сама, даже если связь начал не человек кнопкой, а сайт, попросивший счёт
      this.приИзменении?.(профиль)
      void approval().then((сессия) => {
        if (!жив) return
        this.ожидания.delete(профиль)
        const счета = сессия.namespaces.eip155?.accounts ?? []
        const первый = String(счета[0] ?? '') // формата eip155:1:0xabc…
        const части = первый.split(':')
        this.связи.set(профиль, { тема: сессия.topic, адрес: части[2] ?? '', сеть: вHex(части[1] ?? '1'), сайты: new Set() })
        console.log('[кошелёк] профиль', профиль, 'связан:', (части[2] ?? '').slice(0, 10) + '…')
        this.приИзменении?.(профиль)
      }).catch((e) => {
        if (!жив) return
        this.ожидания.delete(профиль)
        this.беды.set(профиль, e instanceof Error ? e.message.slice(0, 160) : слово('wc.refused'))
        this.приИзменении?.(профиль)
      })
      return { ссылка: uri }
    } catch (e) {
      return { ошибка: e instanceof Error ? e.message.slice(0, 160) : слово('wc.noLink') }
    }
  }

  /** Отвязать кошелёк от профиля: сессию закрываем и на стороне телефона тоже. */
  async отвязать(профиль: number): Promise<void> {
    this.ожидания.get(профиль)?.отмена()
    const с = this.связи.get(профиль)
    this.связи.delete(профиль)
    this.беды.delete(профиль)
    this.приИзменении?.(профиль)
    if (!с || !this.клиент) return
    try { await this.клиент.disconnect({ topic: с.тема, reason: { code: 6000, message: 'user disconnected' } }) } catch { /* сессия уже умерла */ }
  }

  /** Профиль удалён или браузер закрывается. Сессию на телефоне не рвём: человек может вернуться. */
  забыть(профиль: number): void {
    this.ожидания.get(профиль)?.отмена()
    this.связи.delete(профиль)
    this.беды.delete(профиль)
  }

  /**
   * Запрос страницы (EIP-1193). Возвращает либо значение, либо ошибку в формате провайдера — её страница
   * обязана получить КАК ОШИБКУ, иначе сайт будет вечно ждать ответа.
   */
  async запрос(профиль: number, origin: string, метод: string, парам: unknown[], ses: Session): Promise<{ итог: unknown } | { ошибка: { code: number; message: string } }> {
    const с = this.связи.get(профиль)
    if (с && origin) { с.сайты.add(origin); }

    if (метод === 'eth_accounts') return { итог: с ? [с.адрес] : [] }
    if (метод === 'eth_chainId') return { итог: с?.сеть ?? '0x1' }
    if (метод === 'net_version') return { итог: String(parseInt((с?.сеть ?? '0x1').slice(2), 16)) }
    if (метод === 'eth_requestAccounts' || метод === 'wallet_requestPermissions') {
      if (с) return { итог: [с.адрес] }
      // Связи нет: сайт получает честный отказ, а человек — открытую панель кошелька с QR. Молча ждать телефон,
      // пока сайт висит в ожидании, нельзя: это выглядит как «кнопка не работает».
      this.приПросьбеСвязать?.(профиль)
      return { ошибка: { code: 4100, message: 'Wallet is not connected: connect it in the Silas wallet panel' } }
    }
    if (метод === 'wallet_switchEthereumChain') {
      const цель = вHex((парам[0] as { chainId?: string })?.chainId ?? '0x1')
      if (!УЗЛЫ[цель]) return { ошибка: { code: 4902, message: 'Unrecognized chain' } }
      if (с) { с.сеть = цель; this.приИзменении?.(профиль) }
      return { итог: null }
    }
    if (НА_ТЕЛЕФОН.has(метод)) {
      if (!с || !this.клиент) return { ошибка: { code: 4100, message: 'Wallet is not connected' } }
      try {
        const итог = await this.клиент.request({
          topic: с.тема,
          chainId: 'eip155:' + parseInt(с.сеть.slice(2), 16),
          request: { method: метод, params: парам },
        })
        return { итог }
      } catch (e) {
        // Отказ человека на телефоне — это код 4001, его сайты понимают и показывают «вы отменили»
        const т = e instanceof Error ? e.message : String(e)
        return { ошибка: { code: /reject|denied|cancel/i.test(т) ? 4001 : -32603, message: т.slice(0, 200) } }
      }
    }
    // Всё остальное — чтение. Телефон этим не занимается, идём на публичный узел СЕССИЕЙ ПРОФИЛЯ (значит, через
    // его прокси): иначе запрос про баланс ушёл бы мимо прокси и засветил настоящий адрес.
    return this.узел(с?.сеть ?? '0x1', метод, парам, ses)
  }

  /** Панель кошелька должна открыться сама, когда сайт попросил счёт, а связи нет. Подставляет окно. */
  приПросьбеСвязать: ((профиль: number) => void) | null = null

  private узел(сеть: string, метод: string, парам: unknown[], ses: Session): Promise<{ итог: unknown } | { ошибка: { code: number; message: string } }> {
    const url = УЗЛЫ[сеть] ?? УЗЛЫ['0x1']
    const тело = JSON.stringify({ jsonrpc: '2.0', id: Date.now() % 100000, method: метод, params: парам ?? [] })
    return new Promise((готово) => {
      let закрыто = false
      const кончить = (р: { итог: unknown } | { ошибка: { code: number; message: string } }) => { if (!закрыто) { закрыто = true; готово(р) } }
      const зап = net.request({ method: 'POST', url, session: ses, useSessionCookies: false })
      зап.setHeader('Content-Type', 'application/json')
      const таймер = setTimeout(() => { try { зап.abort() } catch { /* уже */ } кончить({ ошибка: { code: -32603, message: 'RPC timeout' } }) }, ЖДАТЬ_УЗЕЛ)
      таймер.unref?.()
      зап.on('response', (о) => {
        const куски: Buffer[] = []
        о.on('data', (д) => куски.push(д))
        о.on('end', () => {
          clearTimeout(таймер)
          try {
            const j = JSON.parse(Buffer.concat(куски).toString('utf8')) as { result?: unknown; error?: { code?: number; message?: string } }
            if (j.error) кончить({ ошибка: { code: j.error.code ?? -32603, message: String(j.error.message ?? 'RPC error').slice(0, 200) } })
            else кончить({ итог: j.result })
          } catch { кончить({ ошибка: { code: -32603, message: 'Bad RPC answer' } }) }
        })
        о.on('error', () => { clearTimeout(таймер); кончить({ ошибка: { code: -32603, message: 'RPC error' } }) })
      })
      зап.on('error', () => { clearTimeout(таймер); кончить({ ошибка: { code: -32603, message: 'RPC unreachable' } }) })
      зап.write(тело)
      зап.end()
    })
  }
}

/**
 * Своё хранилище связей вместо штатного (@walletconnect/keyvaluestorage).
 *
 * ПОЧЕМУ СВОЁ. Штатное не пережило нашу сборку: esbuild складывает main одним файлом CommonJS, а у той библиотеки
 * модуль ESM с default-экспортом, и в бандле получалось «import_keyvaluestorage.default is not a constructor» —
 * клиент не поднимался вообще. Тянуть ради этого ещё одну внешнюю зависимость в рантайм незачем: хранилищу нужны
 * пять методов и обычный JSON-файл.
 *
 * ЧТО ЗДЕСЬ ЛЕЖИТ. Ключи сессий WalletConnect — то, чем подтверждается уже разрешённая телефоном связь. Это НЕ
 * ключи кошелька (их у нас нет и быть не может), но потерять их — значит просить человека сканировать QR заново,
 * поэтому файл живёт в userData и переживает перезапуск.
 */
class ХранилищеСвязей {
  private файл = join(app.getPath('userData'), 'walletconnect.json')
  private данные: Record<string, unknown> = {}
  private записьЖдёт: NodeJS.Timeout | null = null

  constructor() {
    try { if (existsSync(this.файл)) this.данные = JSON.parse(readFileSync(this.файл, 'utf8')) as Record<string, unknown> } catch { this.данные = {} }
  }

  private записать(): void {
    // Пишем не на каждый ключ: библиотека дёргает хранилище десятками вызовов подряд на одно рукопожатие
    if (this.записьЖдёт) return
    this.записьЖдёт = setTimeout(() => {
      this.записьЖдёт = null
      try { writeFileSync(this.файл, JSON.stringify(this.данные)) } catch { console.error('[кошелёк] связи не записаны на диск') }
    }, 200)
    this.записьЖдёт.unref?.()
  }

  getKeys(): Promise<string[]> { return Promise.resolve(Object.keys(this.данные)) }
  getEntries<T = unknown>(): Promise<[string, T][]> { return Promise.resolve(Object.entries(this.данные) as [string, T][]) }
  getItem<T = unknown>(ключ: string): Promise<T | undefined> { return Promise.resolve(this.данные[ключ] as T | undefined) }
  setItem<T = unknown>(ключ: string, значение: T): Promise<void> { this.данные[ключ] = значение; this.записать(); return Promise.resolve() }
  removeItem(ключ: string): Promise<void> { delete this.данные[ключ]; this.записать(); return Promise.resolve() }
}

/** Ссылку wc:… в матрицу QR строками из '0' и '1' — ровно как на экране оплаты: рисует её страница, считаем мы. */
function матрица(ссылка: string): string[] {
  try {
    const q = qrcode(0, 'M')
    q.addData(ссылка)
    q.make()
    const n = q.getModuleCount(), вых: string[] = []
    for (let r = 0; r < n; r++) { let с = ''; for (let c = 0; c < n; c++) с += q.isDark(r, c) ? '1' : '0'; вых.push(с) }
    return вых
  } catch { return [] }
}

/** Номер сети в вид 0x…: кошельки присылают и число, и строку, и «eip155:137». */
function вHex(в: unknown): string {
  const с = String(в ?? '').trim()
  if (/^0x[0-9a-f]+$/i.test(с)) return с.toLowerCase()
  const n = Number(с.includes(':') ? с.split(':').pop() : с)
  return Number.isFinite(n) && n > 0 ? '0x' + n.toString(16) : '0x1'
}
