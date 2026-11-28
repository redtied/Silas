// Сборка отпечатка из профиля. Сам отпечаток детерминирован зерном профиля: тот же профиль
// всегда выглядит одинаково (иначе сайт видит «новое устройство» при каждом заходе —
// это хуже, чем любой отпечаток). Внутри комплект берётся из пулов РЕАЛЬНЫХ сочетаний,
// а не случайных чисел: 1366x768 с RTX 4090 и 2 ядрами — как раз то, что палит антидетект.
import type { Профиль, ОпцииОтпечатка, ЗначенияОтпечатка } from '../shared/ipc'
import type { Отпечаток } from '../shared/fingerprint'
import { подсказки } from './clienthints'
import { геоТочка } from './geo'
import { языкиПоСтране } from './languages'
import { шаблоны } from './shablony'
import { свести } from './consistency'
import { слово } from '../shared/i18n'
export { заголовкиCH, ПамятьПодсказок } from './clienthints'
export { геоТочка } from './geo'

const ЭКРАНЫ = [
  { width: 1920, height: 1080 }, { width: 1920, height: 1080 }, { width: 1536, height: 864 },
  { width: 1366, height: 768 }, { width: 1440, height: 900 }, { width: 2560, height: 1440 },
]
const ВИДЕОКАРТЫ: Array<[string, string]> = [
  ['Google Inc. (NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)'],
  ['Google Inc. (NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)'],
  ['Google Inc. (NVIDIA)', 'ANGLE (NVIDIA, NVIDIA GeForce GTX 1060 6GB Direct3D11 vs_5_0 ps_5_0, D3D11)'],
  ['Google Inc. (Intel)', 'ANGLE (Intel, Intel(R) UHD Graphics 630 Direct3D11 vs_5_0 ps_5_0, D3D11)'],
  ['Google Inc. (Intel)', 'ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)'],
  ['Google Inc. (AMD)', 'ANGLE (AMD, AMD Radeon RX 580 Series Direct3D11 vs_5_0 ps_5_0, D3D11)'],
  ['Google Inc. (AMD)', 'ANGLE (AMD, AMD Radeon RX 6600 Direct3D11 vs_5_0 ps_5_0, D3D11)'],
]
const ЯЗЫКИ = [
  ['ru-RU', 'ru', 'en-US', 'en'], ['ru-RU', 'ru'], ['en-US', 'en'],
  ['en-GB', 'en-US', 'en'], ['de-DE', 'de', 'en-US', 'en'], ['es-ES', 'es', 'en'],
]
const ЯДРА = [4, 6, 8, 8, 12, 16]
const ПАМЯТЬ = [4, 8, 8] // navigator.deviceMemory у Chrome режется до 8

// mulberry32: крошечный детерминированный ГСЧ, чтобы не тянуть зависимость.
function гсч(зерно: number) {
  let a = зерно >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function собрать(зерно: number, режимТолпы: boolean, chrome: string): Omit<Отпечаток, 'userAgent' | 'chromeMajor' | 'chromeFull' | 'ch'> {
  // «Приватность»: один комплект на всех — самый массовый (1080p, Intel, en-US).
  if (режимТолпы) {
    const [v, r] = ВИДЕОКАРТЫ[3]
    return { languages: ЯЗЫКИ[2], hardwareConcurrency: 8, deviceMemory: 8, screen: { ...ЭКРАНЫ[0], availHeight: 1040, colorDepth: 24 }, webglVendor: v, webglRenderer: r, seed: 1 }
  }
  const р = гсч(зерно)
  const выбрать = <T>(a: T[]) => a[Math.floor(р() * a.length)]
  const экран = выбрать(ЭКРАНЫ)
  const [v, r] = выбрать(ВИДЕОКАРТЫ)
  return {
    languages: выбрать(ЯЗЫКИ), hardwareConcurrency: выбрать(ЯДРА), deviceMemory: выбрать(ПАМЯТЬ),
    // 40 px — высота панели задач Windows, availHeight у реальных машин почти всегда такой
    screen: { ...экран, availHeight: экран.height - 40, colorDepth: 24 }, webglVendor: v, webglRenderer: r,
    seed: (зерно ^ 0x9e3779b9) >>> 0,
  }
}

// Пулы отдаём форме профиля: ручной выбор тоже только из реальных сочетаний, а не произвольные числа.
// Имя видеокарты без служебной обвязки ANGLE: «NVIDIA GeForce GTX 1650» вместо длинной строки WebGL.
export const имяВидеокарты = (r: string): string => r.replace(/^ANGLE \((?:[^,]+, )?/, '').replace(/ Direct3D11.*$/, '').replace(/, D3D11\)$/, '')

// Ходовые пояса для ручного выбора (полный список IANA — сотни строк, человеку он не нужен)
const ПОЯСА = ['Europe/Moscow', 'Europe/Kaliningrad', 'Europe/Kyiv', 'Europe/Minsk', 'Europe/Berlin', 'Europe/Paris', 'Europe/London', 'Europe/Warsaw', 'Europe/Madrid', 'Europe/Rome', 'Europe/Istanbul', 'Asia/Dubai', 'Asia/Almaty', 'Asia/Tbilisi', 'Asia/Yerevan', 'Asia/Bangkok', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Sao_Paulo']

export const опцииОтпечатка = (): ОпцииОтпечатка => ({
  screens: ЭКРАНЫ, gpus: ВИДЕОКАРТЫ.map(([, r]) => имяВидеокарты(r)), timezones: ПОЯСА,
  languages: ЯЗЫКИ, cores: [...new Set(ЯДРА)], memory: [...new Set(ПАМЯТЬ)],
  // Шаблоны по стране (fingerprint/shablony.ts): язык, пояс и экран одним выбором
  шаблоны: шаблоны(),
})

export function отпечатокДляПрофиля(п: Профиль, chromeПолная: string): Отпечаток {
  const major = chromeПолная.split('.')[0]
  const авто = собрать(п.seed, п.mode === 'privatnost', chromeПолная)
  // Ручные правки — только в режиме «Профили»; в «Приватности» смысл как раз в том, чтобы быть как все.
  const р = п.mode === 'profili' ? п.fp : undefined
  const экран = р?.screen ?? авто.screen
  const карта = р?.gpu !== undefined ? ВИДЕОКАРТЫ[р.gpu] : undefined
  return {
    // Версия Chrome — настоящая версия движка: мы не умеем менять движок, а UA другой версии
    // палится по набору API. Строку без «Electron/…» собираем сами (Electron по умолчанию его дописывает).
    userAgent: `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`,
    chromeMajor: major,
    chromeFull: chromeПолная,
    ch: подсказки(major, chromeПолная),
    ...авто,
    languages: эффективныйЯзык(п, авто.languages).языки,
    hardwareConcurrency: р?.cores ?? авто.hardwareConcurrency,
    deviceMemory: р?.memory ?? авто.deviceMemory,
    screen: { width: экран.width, height: экран.height, availHeight: экран.height - 40, colorDepth: 24 },
    webglVendor: карта ? карта[0] : авто.webglVendor,
    webglRenderer: карта ? карта[1] : авто.webglRenderer,
  }
}

const склонить = (n: number, о: [string, string, string]) => (n % 10 === 1 && n % 100 !== 11 ? о[0] : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? о[1] : о[2])
export const системныйПояс = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone

/**
 * Эффективный язык профиля — тем же правилом, что и пояс: вручную (только «Антидетект») → по стране прокси → из зерна.
 * Список один на оба слоя: он уходит и в navigator.languages, и в Accept-Language (ses.setUserAgent), поэтому разойтись
 * им негде. «Приватность» язык по прокси НЕ подставляет: там смысл в том, чтобы быть как все, а уникальная пара
 * «язык страны + массовый отпечаток» из толпы как раз выделяет.
 */
export function эффективныйЯзык(п: Профиль, изЗерна: string[]): { языки: string[]; источник: 'вручную' | 'по прокси' | 'из зерна' } {
  if (п.mode === 'profili' && п.fp?.languages?.length) return { языки: п.fp.languages, источник: 'вручную' }
  if (п.mode === 'profili' && п.sinhroYazyk !== false && п.proxy && п.proxy.tip !== 'net') {
    const я = языкиПоСтране(п.proxyGeo?.countryCode)
    if (я) return { языки: я, источник: 'по прокси' }
  }
  return { языки: изЗерна, источник: 'из зерна' }
}

// Эффективный часовой пояс профиля: вручную (только «Антидетект») → по стране прокси (если включена синхронизация и прокси
// проверен) → иначе undefined (остаётся системный). Пояс подменяется отдельно от JS-отпечатка — через CDP в tabs.ts.
export function эффективныйПояс(п: Профиль): { tz: string; источник: 'вручную' | 'по прокси' } | undefined {
  if (п.mode === 'profili' && п.fp?.timezone) return { tz: п.fp.timezone, источник: 'вручную' }
  if (п.sinhroPoyas && п.proxy && п.proxy.tip !== 'net' && п.proxyGeo?.tz) return { tz: п.proxyGeo.tz, источник: 'по прокси' }
  return undefined
}

// Показать человеку его отпечаток: РЕАЛЬНЫЕ значения из зерна (а не слово «Авто») — ровно то, что получит сайт.
export function значенияОтпечатка(п: Профиль): ЗначенияОтпечатка {
  const f = отпечатокДляПрофиля(п, process.versions.chrome)
  const э = эффективныйПояс(п)
  const я = эффективныйЯзык(п, собрать(п.seed, п.mode === 'privatnost', process.versions.chrome).languages)
  return {
    seedHex: (п.mode === 'privatnost' ? 1 : п.seed).toString(16).padStart(8, '0'),
    languages: f.languages.join(', '),
    languagesИсточник: я.источник,
    screen: `${f.screen.width} × ${f.screen.height}`,
    cores: `${f.hardwareConcurrency} ${склонить(f.hardwareConcurrency, [слово('sprof.yadro1'), слово('sprof.yadra'), слово('sprof.yader')])}`,
    memory: слово('fp.gb', { n: f.deviceMemory }),
    gpu: имяВидеокарты(f.webglRenderer),
    timezone: э?.tz ?? системныйПояс(),
    timezoneИсточник: э?.источник ?? 'системный',
    svodka: свести(п, f, э, системныйПояс(), геоТочка(п)),
  }
}