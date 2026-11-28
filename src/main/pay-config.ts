// Заводские значения Pro: публичные ключи подписи и адреса нашего Worker'а. В коде их НЕТ: они берутся из .env при сборке
// (scripts/build.mjs подставляет их вместо __SILAS_*__) — вписывает хозяин сам.
//
// ПОЧЕМУ адрес Worker'а списком и с переопределением. Сборка, скачанная с GitHub, живёт у человека годами, и обновляться он не
// обязан. Зашитый намертво адрес означает: сменили адрес — у всех старых сборок молча умерла покупка. Поэтому:
//  - адресов несколько, пробуем по порядку (основной и запасной). На старте основной — поддомен *.workers.dev, а его местами
//    режут корпоративные фильтры и провайдеры, так что запасной нужен сразу, а не «когда-нибудь»;
//  - список можно заменить файлом pay.json в данных приложения: {"adresa":["https://…"]}. Это лазейка для человека со старой
//    сборкой (адрес публикуется в README), а не настройка в интерфейсе.
// Только https: по открытому http хэш аккаунта и адрес кошелька увидел бы любой посредник, а адрес ещё и подменил бы.
// Исключение — http://127.0.0.1 в сборке из исходников, для проверки на локальном Worker'е.
import { app } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import { разобратьПубличные } from './pro-key'

declare const __SILAS_PRO_PUBKEYS__: string
declare const __SILAS_PAY_URLS__: string

export const публичныеКлючи = разобратьПубличные(typeof __SILAS_PRO_PUBKEYS__ === 'string' ? __SILAS_PRO_PUBKEYS__ : '')

const годен = (u: unknown): u is string => {
  if (typeof u !== 'string') return false
  try {
    const а = new URL(u)
    if (а.username || а.password || а.search || а.hash) return false
    // В сборке из исходников допускаем http на петлю и на частные адреса локальной сети: на петлю Chromium прокси не применяет
    // вообще, и проверить покупку ЧЕРЕЗ прокси профиля можно только с Worker'ом на адресе локалки. В готовой сборке — только https.
    return а.protocol === 'https:' || (!app.isPackaged && а.protocol === 'http:' && /^(127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+)$/.test(а.hostname))
  } catch { return false }
}
const чистый = (u: string) => u.replace(/\/+$/, '')

export function адресаWorker(): string[] {
  const завод = (typeof __SILAS_PAY_URLS__ === 'string' ? __SILAS_PAY_URLS__ : '').split(',').map((с) => с.trim()).filter(годен).map(чистый)
  try {
    const ф = join(app.getPath('userData'), 'pay.json')
    if (existsSync(ф)) {
      const j = JSON.parse(readFileSync(ф, 'utf8')) as { adresa?: unknown }
      const свои = Array.isArray(j.adresa) ? j.adresa.filter(годен).map(чистый).slice(0, 5) : []
      if (свои.length) return свои
    }
  } catch { /* битый pay.json — работаем на заводских */ }
  return завод.slice(0, 5)
}
