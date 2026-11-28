// Разговор с нашим Worker'ом: единственное место в браузере, откуда покупка выходит в сеть. Больше покупка не говорит ни с кем —
// ни с биржей за курсом (сумму считает Worker и присылает готовой: браузер, сам идущий на Kraken, светил бы наружу факт покупки),
// ни с генератором QR (рисуем локально), ни с аналитикой.
//
// Все запросы — POST, всё содержательное в теле. В адресе только путь: адреса оседают в логах любого посредника, тела — нет.
//
// ЧЕРЕЗ ЧТО ИДЁТ ЗАПРОС. Если у профиля, из которого открыли покупку, есть прокси — через сессию этого профиля, то есть через его
// прокси. И тут главная ловушка: сессия профиля, у которого в этом запуске ещё не поднимали вкладок, прокси НЕ знает и пошла бы
// напрямую, с домашнего IP. Поэтому перед каждым запросом спрашиваем у самой сессии, как она пойдёт на этот адрес (resolveProxy), и
// при ответе DIRECT не идём вообще: отказ лучше засвеченного адреса. Понижения «прокси не готов — сходим напрямую» нет нигде.
import { session, type Session } from 'electron'
import { ПУТЬ, type ОтветЗаявка, type МенюПокупки, type СтатусЗаявки, type ОшибкаПокупки } from '../shared/pro'
import { адресаWorker } from './pay-config'

const ТАЙМАУТ = 12_000
const ПРЕДЕЛ_ОТВЕТА = 32 * 1024 // наш Worker отвечает сотнями байт; мегабайт в ответе — это уже не он

export type Ответ<T> = { ok: T } | { ошибка: ОшибкаПокупки }

// 0 — без прокси: отдельная сессия в памяти, не сессия профиля (куки и кэш профиля покупке ни к чему).
// ГРАБЛИ (поймано по net-log): новая сессия Electron по умолчанию берёт «системные настройки прокси», а там включено автоопределение —
// и Chromium перед первым же запросом идёт искать в локальной сети хост «wpad». Это и утечка в локалку («здесь кто-то что-то
// запрашивает»), и дыра: кто ответит на wpad, тот и назначит прокси нашей покупке. Поэтому явное direct, как у вкладок профиля без прокси.
let прямаяГотова: Promise<Session> | null = null
export async function сессияПокупки(профильId: number, образец: string): Promise<Session | null> {
  if (профильId <= 0) {
    прямаяГотова ??= (async () => { const s = session.fromPartition('silas-pay'); await s.setProxy({ mode: 'direct' }); return s })()
    return прямаяГотова
  }
  const ses = session.fromPartition(`persist:profile-${профильId}`)
  try { if (/direct/i.test(await ses.resolveProxy(образец))) return null } catch { return null }
  return ses
}

export async function спросить<T>(путь: string, тело: unknown, профильId: number, разобрать: (j: unknown) => T | null): Promise<Ответ<T>> {
  const адреса = адресаWorker()
  if (!адреса.length) return { ошибка: 'nenastroeno' }
  let мимоПрокси = 0
  for (const адрес of адреса) {
    // Проверка — на КАЖДЫЙ адрес отдельно: один адрес сессия профиля может вести через прокси, а другой (петля, исключение
    // из правил) — напрямую. Такой адрес пропускаем, а не «пробуем как получится».
    const ses = await сессияПокупки(профильId, адрес)
    if (!ses) { мимоПрокси++; continue }
    let r: Response
    try {
      r = await ses.fetch(адрес + путь, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(тело ?? {}),
        credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(ТАЙМАУТ),
      })
    } catch { continue } // не достучались — пробуем запасной адрес
    // Достучались: дальше ответ ЭТОГО адреса окончательный. Идти с тем же запросом на запасной после внятного отказа нельзя —
    // так «слишком часто» превращалось бы в «попробуем ещё раз с другого входа».
    if (r.status === 429) return { ошибка: 'chasto' }
    if (r.status >= 500) continue // Worker упал у этого входа — запасной может быть жив
    try {
      const текст = await r.text()
      if (текст.length > ПРЕДЕЛ_ОТВЕТА) return { ошибка: 'otkaz' }
      const j = JSON.parse(текст) as { ошибка?: unknown }
      if (j && typeof j === 'object' && typeof j.ошибка === 'string') return { ошибка: j.ошибка === 'chasto' ? 'chasto' : j.ошибка === 'zanyato' ? 'zanyato' : 'otkaz' }
      if (!r.ok) return { ошибка: 'otkaz' }
      const р = разобрать(j)
      return р === null ? { ошибка: 'otkaz' } : { ok: р }
    } catch { return { ошибка: 'otkaz' } }
  }
  return { ошибка: мимоПрокси === адреса.length ? 'profil' : 'svyaz' }
}

// ---- разбор ответов. Всё, что пришло из сети, попадёт человеку на экран и в буфер обмена, а по адресу и сумме он отправит деньги.
// Поэтому поля проверяются по форме, а не «лишь бы строка»: адрес и сумма — только из знаков, из которых они состоят.
const строка = (в: unknown, re: RegExp): string | null => (typeof в === 'string' && re.test(в) ? в : null)
const ТИКЕР = /^[A-Z0-9]{2,10}$/, ПОДПИСЬ = /^[\p{L}\p{N} ()._-]{1,40}$/u
const СТАТУСЫ: СтатусЗаявки[] = ['zhdet', 'oplachena', 'vydana', 'prosrochena', 'otmenena']

export function разобратьЗаявку(j: unknown): ОтветЗаявка | null {
  if (!j || typeof j !== 'object') return null
  const о = j as Record<string, unknown>
  const id = строка(о.id, /^[A-Za-z0-9_-]{22,64}$/), asset = строка(о.asset, ТИКЕР), network = строка(о.network, ТИКЕР)
  const подпись = строка(о.подпись, ПОДПИСЬ), сеть = строка(о.сеть, ПОДПИСЬ)
  const адрес = строка(о.адрес, /^[A-Za-z0-9]{24,100}$/), сумма = строка(о.сумма, /^\d{1,12}(\.\d{1,18})?$/)
  const статус = СТАТУСЫ.find((с) => с === о.статус)
  if (!id || !asset || !network || !подпись || !сеть || !адрес || !сумма || !статус) return null
  if (!Number.isInteger(о.дней) || (о.дней as number) < 1 || (о.дней as number) > 3660 || typeof о.до !== 'number' || !Number.isFinite(о.до)) return null
  const ключ = о.ключ === undefined ? undefined : строка(о.ключ, /^[A-Za-z0-9_-]{20,300}$/)
  if (ключ === null) return null
  return { id, asset, network, подпись, сеть, адрес, сумма, дней: о.дней as number, до: о.до, статус, ...(ключ ? { ключ } : {}) }
}

export function разобратьМеню(j: unknown): МенюПокупки | null {
  if (!j || typeof j !== 'object') return null
  const о = j as { тарифы?: unknown; способы?: unknown }
  if (!Array.isArray(о.тарифы) || !Array.isArray(о.способы)) return null
  const тарифы = о.тарифы.slice(0, 8).flatMap((т: Record<string, unknown>) => {
    const id = строка(т?.id, /^[a-z0-9_-]{1,16}$/)
    return id && Number.isInteger(т.дней) && (т.дней as number) > 0 && Number.isInteger(т.центов) && (т.центов as number) > 0 ? [{ id, дней: т.дней as number, центов: т.центов as number }] : []
  })
  const способы = о.способы.slice(0, 24).flatMap((с: Record<string, unknown>) => {
    const asset = строка(с?.asset, ТИКЕР), network = строка(с?.network, ТИКЕР), подпись = строка(с?.подпись, ПОДПИСЬ), сеть = строка(с?.сеть, ПОДПИСЬ)
    return asset && network && подпись && сеть ? [{ asset, network, подпись, сеть }] : []
  })
  return тарифы.length && способы.length ? { тарифы, способы } : null
}

export const запроситьМеню = (профильId: number) => спросить(ПУТЬ.меню, {}, профильId, разобратьМеню)
