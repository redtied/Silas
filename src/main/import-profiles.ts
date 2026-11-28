// Импорт профилей из других антидетект-браузеров (Dolphin Anty, GoLogin, AdsPower, Incogniton).
//
// ЗАЧЕМ. Человек не переедет с платного сервиса, если придётся заводить сорок профилей руками. Это главная причина
// остаться там, где уже заплачено, — и единственная наша работа здесь: прочитать чужой экспорт и сделать свои профили.
//
// ЧЕСТНАЯ ГРАНИЦА, и она записана прямо в интерфейсе. Официальных описаний формата у этих сервисов нет: разбор
// сделан ПО ИМЕНАМ ПОЛЕЙ, которые встречаются в их выгрузках. Поэтому:
//   • мы НЕ угадываем: поле, которого не поняли, идёт в список «не поняли» и показывается человеку до создания
//     профилей — он видит, что переедет, а что придётся дописать руками;
//   • ничего не создаётся до подтверждения: сначала разбор и показ, потом кнопка;
//   • куки в выгрузках этих сервисов чаще лежат отдельными файлами или вообще не выгружаются. Если куки оказались
//     внутри — заберём; если нет, у профиля есть свой импорт куки, и об этом сказано на экране.
//
// ПАРОЛИ ПРОКСИ. Пароль из чужого файла — секрет, и в profiles.json он не попадает: уходит в secrets.bin (DPAPI),
// как и все остальные пароли прокси. В журнал и в ответы страницы пароль не отдаётся никогда.
import type { Прокси, ТипПрокси } from '../shared/ipc'
import { слово } from '../shared/i18n'

export interface РазобранныйПрофиль {
  name: string
  proxy?: Прокси
  proxyParol?: string // в ответ странице НЕ уходит: его забирает main и кладёт в секреты
  userAgent?: string
  timezone?: string
  languages?: string[]
  screen?: { width: number; height: number }
  webglVendor?: string
  webglRenderer?: string
  cores?: number
  memory?: number
  notes?: string
  gruppa?: string
  cookies?: unknown[] // если выгрузка принесла куки прямо внутри профиля
  понято: string[] // какие поля разобраны (показываем человеку)
  неПонято: string[] // что нашли, но не поняли — честно в список
  // Что НАШЛИ, но сознательно НЕ переносим, и почему. Это не недоработка, а решение: чужой userAgent, подставленный
  // как есть, разойдётся с нашими Client Hints и версией движка — то есть выдаст подмену вместо того, чтобы её скрыть.
  неПереносим: string[]
}

export interface РазборИмпорта {
  источник: string // на что похожа выгрузка (по набору полей), или «неизвестный формат»
  профили: РазобранныйПрофиль[]
  ошибки: string[]
}

const МАКС_ПРОФИЛЕЙ = 500
const строка = (в: unknown, предел = 200): string => (typeof в === 'string' ? в.trim().slice(0, предел) : '')
const число = (в: unknown): number => { const n = Number(в); return Number.isFinite(n) ? n : 0 }

/** Имена, под которыми у разных сервисов лежит одно и то же. Порядок важен: берём первое найденное. */
const ПСЕВДОНИМЫ = {
  name: ['name', 'title', 'profileName', 'profile_name', 'profilename'],
  notes: ['notes', 'note', 'comment', 'description', 'remark'],
  gruppa: ['group', 'groupName', 'group_name', 'folder', 'tags', 'category'],
  userAgent: ['useragent', 'userAgent', 'user_agent', 'ua'],
  timezone: ['timezone', 'timeZone', 'time_zone', 'tz'],
  languages: ['languages', 'language', 'locale', 'lang', 'accept_language', 'acceptLanguage'],
} as const

// Прокси у всех четырёх лежит по-разному: отдельным объектом, плоскими полями или строкой «host:port:login:pass»
const ПРОКСИ_ОБЪЕКТЫ = ['proxy', 'proxyConfig', 'proxy_config', 'user_proxy_config', 'proxySettings', 'proxyString', 'proxy_url', 'proxyUrl', 'network']
const ТИПЫ: Record<string, ТипПрокси> = { http: 'http', https: 'http', socks5: 'socks5', socks: 'socks5', socks4: 'socks5' }

function разобратьПрокси(о: Record<string, unknown>): { proxy?: Прокси; пароль?: string; понято: string[]; неПонято: string[] } {
  const понято: string[] = [], неПонято: string[] = []
  // 1) вложенный объект
  let п: Record<string, unknown> | null = null
  for (const имя of ПРОКСИ_ОБЪЕКТЫ) {
    const в = о[имя]
    if (в && typeof в === 'object' && !Array.isArray(в)) { п = в as Record<string, unknown>; break }
    // 2) строка целиком: «socks5://login:pass@host:port» или «host:port:login:pass»
    if (typeof в === 'string' && в.trim()) {
      const р = изСтроки(в)
      if (р) { понято.push(слово('m.import-profiles.proksiStrokoy')); return { proxy: р.proxy, пароль: р.пароль, понято, неПонято } }
      неПонято.push(слово('m.import-profiles.proksiNeRazobraliStroku', { p1: String(в.slice(0, 40)) }))
      return { понято, неПонято }
    }
  }
  // 3) плоские поля в самом профиле
  const и = п ?? о
  const host = строка(и.host ?? и.proxyHost ?? и.proxy_host ?? и.ip ?? и.server, 253)
  const port = число(и.port ?? и.proxyPort ?? и.proxy_port)
  if (!host || !port) {
    if (п) неПонято.push(слово('m.import-profiles.proksiNetHostaIli'))
    return { понято, неПонято }
  }
  const сырТип = строка(и.type ?? и.tip ?? и.proxyType ?? и.proxy_type ?? i_mode(и) ?? 'http', 20).toLowerCase()
  const tip = ТИПЫ[сырТип]
  if (!tip) неПонято.push(слово('m.import-profiles.tipProksiPostaviliHttp', { сырТип: String(сырТип) }))
  const login = строка(и.login ?? и.username ?? i_user(и) ?? i_proxyLogin(и), 200)
  const пароль = строка(и.password ?? и.pass ?? и.parol ?? i_proxyPass(и), 400)
  понято.push('прокси' + (login ? слово('m.import-profiles.sLoginom') : ''))
  return { proxy: { tip: tip ?? 'http', host, port, ...(login ? { login } : {}) }, пароль: пароль || undefined, понято, неПонято }
}
const i_mode = (и: Record<string, unknown>) => и.mode ?? и.scheme ?? и.protocol
const i_user = (и: Record<string, unknown>) => и.user ?? и.proxy_user ?? и.proxyUsername
const i_proxyLogin = (и: Record<string, unknown>) => и.proxyLogin ?? и.proxy_login
const i_proxyPass = (и: Record<string, unknown>) => и.proxyPassword ?? и.proxy_password ?? и.proxyPass

/** «socks5://login:pass@host:port», «host:port», «host:port:login:pass» — три формы, которые реально встречаются. */
function изСтроки(с: string): { proxy: Прокси; пароль?: string } | null {
  const т = с.trim()
  const сСхемой = /^([a-z0-9]+):\/\/(?:([^:@/]+):([^@/]*)@)?([^:/@]+):(\d{1,5})/i.exec(т)
  if (сСхемой) {
    const tip = ТИПЫ[сСхемой[1].toLowerCase()] ?? 'http'
    return { proxy: { tip, host: сСхемой[4], port: Number(сСхемой[5]), ...(сСхемой[2] ? { login: сСхемой[2] } : {}) }, пароль: сСхемой[3] || undefined }
  }
  const части = т.split(':')
  if (части.length >= 2 && /^\d{1,5}$/.test(части[1])) {
    return { proxy: { tip: 'http', host: части[0], port: Number(части[1]), ...(части[2] ? { login: части[2] } : {}) }, пароль: части[3] || undefined }
  }
  return null
}

const первое = (о: Record<string, unknown>, имена: readonly string[]): unknown => {
  for (const и of имена) if (о[и] !== undefined && о[и] !== null && о[и] !== '') return развернуть(о[и])
  return undefined
}

/**
 * Снять обёртку «{ mode, value }». У Dolphin почти каждое поле отпечатка выглядит так: рядом со значением лежит
 * признак «вручную или автоматически». Нам нужно только значение; без этого разворота все такие поля читались как
 * объекты и терялись молча (нашёл стенд на синтетической выгрузке).
 */
function развернуть(в: unknown): unknown {
  if (!в || typeof в !== 'object' || Array.isArray(в)) return в
  const о = в as Record<string, unknown>
  for (const к of ['value', 'values', 'val', 'current']) if (о[к] !== undefined && о[к] !== null && о[к] !== '') return о[к]
  return в
}

// Отпечаток у всех лежит в своём «кармане»: достаём первый найденный, остальное ищем и в самом профиле
// «Карманы» — вложенные объекты, в которых разные сервисы держат отпечаток. Сюда же поля-обёртки Dolphin
// (useragent, timezone, locale, cpu, memory): у них внутри лежит и значение, и признак «вручную/авто».
const КАРМАНЫ = ['fingerprint', 'fingerprint_config', 'browser', 'navigator', 'fp', 'browserProfile', 'general', 'advanced',
  'webgl', 'screen', 'useragent', 'userAgent', 'timezone', 'locale', 'cpu', 'memory', 'webRTC', 'mediaDevices']

function разобратьПрофиль(сырой: unknown, i: number): РазобранныйПрофиль | string {
  if (!сырой || typeof сырой !== 'object' || Array.isArray(сырой)) return слово('m.import-profiles.zapisEtoNeObekt', { p1: String(i + 1) })
  const о = сырой as Record<string, unknown>
  const карманы: Record<string, unknown>[] = [о]
  for (const к of КАРМАНЫ) { const в = о[к]; if (в && typeof в === 'object' && !Array.isArray(в)) карманы.push(в as Record<string, unknown>) }
  const изЛюбого = (имена: readonly string[]): unknown => { for (const к of карманы) { const в = первое(к, имена); if (в !== undefined) return в } return undefined }

  const понято: string[] = [], неПонято: string[] = [], неПереносим: string[] = []
  const name = строка(первое(о, ПСЕВДОНИМЫ.name), 40) || слово('m.import-profiles.import', { p1: String(i + 1) })
  const п: РазобранныйПрофиль = { name, понято, неПонято, неПереносим }
  понято.push('имя')

  // userAgent НАШЛИ, но не переносим: наш собирается из версии движка и обязан совпадать с Client Hints и платформой.
  // Чужая строка разошлась бы с ними и выдала подмену — ровно то, от чего мы защищаем.
  const ua = строка(изЛюбого(ПСЕВДОНИМЫ.userAgent), 400)
  if (ua) { п.userAgent = ua; неПереносим.push(слово('m.import-profiles.useragentNashSobiraetsyaIz')) }

  const tz = строка(изЛюбого(ПСЕВДОНИМЫ.timezone), 60)
  // Часовой пояс принимаем только в виде «Europe/Berlin»: смещение в минутах нам не подходит (летнее время ломается)
  if (tz) { if (/^[A-Za-z]+\/[A-Za-z_+-]+/.test(tz)) { п.timezone = tz; понято.push(слово('m.import-profiles.chasovoyPoyas')) } else неПонято.push(слово('m.import-profiles.chasovoyPoyasNuzhenVid', { tz: String(tz) })) }

  const яз = изЛюбого(ПСЕВДОНИМЫ.languages)
  const список = Array.isArray(яз) ? яз.map((x) => строка(x, 20)).filter(Boolean) : строка(яз, 200).split(/[,;]/).map((x) => x.trim().split(';')[0]).filter(Boolean)
  if (список.length) { п.languages = список.slice(0, 10); понято.push('языки') }

  // Экран: либо числа, либо строка «1920x1080»
  const ш = число(изЛюбого(['width', 'screenWidth', 'screen_width', 'resolutionWidth']))
  const в = число(изЛюбого(['height', 'screenHeight', 'screen_height', 'resolutionHeight']))
  const стр = строка(изЛюбого(['resolution', 'screenResolution', 'screen_resolution', 'screenSize']), 20)
  const м = /^(\d{3,5})\s*[x×*]\s*(\d{3,5})$/.exec(стр)
  if (ш >= 640 && в >= 480) { п.screen = { width: ш, height: в }; понято.push('экран') }
  else if (м) { п.screen = { width: Number(м[1]), height: Number(м[2]) }; понято.push('экран') }
  else if (стр) неПонято.push(слово('m.import-profiles.razreshenie', { стр: String(стр) }))

  // Ядра и память переносим: это обычные числа, и они у нас настраиваются
  const ядра = число(изЛюбого(['cores', 'hardwareConcurrency', 'hardware_concurrency', 'cpu', 'cpuCores']))
  const пам = число(изЛюбого(['memory', 'deviceMemory', 'device_memory', 'ram']))
  if (ядра >= 1 && ядра <= 64) { п.cores = Math.round(ядра); понято.push('ядра') }
  if (пам >= 1 && пам <= 64) { п.memory = Math.round(пам); понято.push('память') }

  // WebGL тоже нашли и тоже не переносим: у нас видеокарта берётся из пула согласованных пар «производитель + модель».
  // Чужая модель рядом с нашим набором расширений и пределов — такая же нестыковка, как чужой userAgent.
  const вен = строка(изЛюбого(['vendor', 'webglVendor', 'unmaskedVendor', 'webgl_vendor']), 120)
  const рен = строка(изЛюбого(['renderer', 'webglRenderer', 'unmaskedRenderer', 'webgl_renderer']), 160)
  if (вен) п.webglVendor = вен
  if (рен) п.webglRenderer = рен
  if (вен || рен) неПереносим.push(слово('m.import-profiles.videokartaWebglUNas'))

  const зам = строка(первое(о, ПСЕВДОНИМЫ.notes), 500)
  if (зам) { п.notes = зам; понято.push('заметки') }
  const гр = первое(о, ПСЕВДОНИМЫ.gruppa)
  const группа = Array.isArray(гр) ? строка(гр[0], 40) : строка(гр, 40)
  if (группа) { п.gruppa = группа; понято.push('группа') }

  const пр = разобратьПрокси(о)
  if (пр.proxy) { п.proxy = пр.proxy; п.proxyParol = пр.пароль }
  понято.push(...пр.понято)
  неПонято.push(...пр.неПонято)

  // Куки, если выгрузка принесла их внутри профиля (у большинства сервисов они лежат отдельно — об этом сказано на экране)
  for (const имя of ['cookies', 'cookie', 'cookiesData']) {
    const c = о[имя]
    if (Array.isArray(c) && c.length) { п.cookies = c.slice(0, 5000); понято.push(слово('m.import-profiles.kuki', { p1: String(Math.min(c.length, 5000)) })); break }
  }

  return п
}

/** На что похожа выгрузка. Нужно только для надписи «кажется, это GoLogin» — на разбор это не влияет. */
function опознать(текст: string): string {
  const т = текст.slice(0, 20000).toLowerCase()
  if (т.includes('dolphin') || т.includes('mainWebsite'.toLowerCase())) return 'Dolphin Anty'
  if (т.includes('gologin') || т.includes('"os":') && т.includes('"navigator"')) return 'GoLogin'
  if (т.includes('adspower') || т.includes('user_proxy_config')) return 'AdsPower'
  if (т.includes('incogniton')) return 'Incogniton'
  return слово('m.import-profiles.neizvestnyyFormat')
}

/**
 * Разобрать текст выгрузки. Ничего не создаёт — только читает и показывает. Принимает:
 *   • массив профилей;
 *   • объект с массивом внутри (data / profiles / items / list / result);
 *   • один профиль объектом.
 */
export function разобратьИмпорт(текст: string): РазборИмпорта {
  const ошибки: string[] = []
  let j: unknown
  try { j = JSON.parse(текст) } catch { return { источник: слово('m.import-profiles.neizvestnyyFormat'), профили: [], ошибки: [слово('m.import-profiles.etoNeJsonFayl')] } }
  let массив: unknown[] | null = null
  if (Array.isArray(j)) массив = j
  else if (j && typeof j === 'object') {
    const о = j as Record<string, unknown>
    for (const к of ['data', 'profiles', 'items', 'list', 'result', 'rows']) if (Array.isArray(о[к])) { массив = о[к] as unknown[]; break }
    if (!массив) массив = [j] // один профиль одним объектом — тоже законная выгрузка
  }
  if (!массив || !массив.length) return { источник: опознать(текст), профили: [], ошибки: [слово('m.import-profiles.profileyVnutriNeNashlos')] }
  if (массив.length > МАКС_ПРОФИЛЕЙ) { ошибки.push(слово('m.import-profiles.vFayleZapiseyVozmem', { length: String(массив.length), МАКС_ПРОФИЛЕЙ: String(МАКС_ПРОФИЛЕЙ) })); массив = массив.slice(0, МАКС_ПРОФИЛЕЙ) }

  const профили: РазобранныйПрофиль[] = []
  массив.forEach((сырой, i) => {
    const р = разобратьПрофиль(сырой, i)
    if (typeof р === 'string') ошибки.push(р); else профили.push(р)
  })
  return { источник: опознать(текст), профили, ошибки }
}
