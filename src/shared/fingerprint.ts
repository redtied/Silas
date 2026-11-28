// Контракт отпечатка: его собирает main (fingerprint/index.ts), а применяет preload (fingerprint/inject.ts).
// Client Hints: ОДИН источник и для JS (navigator.userAgentData), и для HTTP-заголовков Sec-CH-UA-*.
// Порядок брендов и GREASE-бренд здесь зафиксированы, поэтому заголовок и JS совпадают посимвольно.
export interface ПодсказкиКлиента {
  brands: { brand: string; version: string }[] // низкая энтропия: мажорные версии
  fullVersionList: { brand: string; version: string }[]
  mobile: boolean
  platform: string
  platformVersion: string
  architecture: string
  bitness: string
  model: string
  uaFullVersion: string
  navigatorPlatform: string // navigator.platform
}

export interface Отпечаток {
  ch: ПодсказкиКлиента
  userAgent: string
  chromeMajor: string
  chromeFull: string
  languages: string[]
  hardwareConcurrency: number
  deviceMemory: number
  screen: { width: number; height: number; availHeight: number; colorDepth: number }
  webglVendor: string
  webglRenderer: string
  // Зерно шума для canvas: свой у профиля, один на всех в режиме «Приватность».
  seed: number
  // Имя одноразового моста к main для подмены permissions.query (его создаёт preload; подмена забирает функцию и сразу удаляет имя из window)
  мостРазрешений?: string
}
