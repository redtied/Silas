// Разбор наборов куки для импорта: JSON (EditThisCookie, Cookie-Editor) и Netscape-txt (cookies.txt). Чистая функция без DOM и electron:
// её вызывает страница (предпросмотр «что внутри») и должен вызывать main перед записью в сессию (странице не верим, разбор повторяется).
// Где импорт обычно ломается — и что здесь держится нарочно:
//  • httpOnly: в Netscape это префикс «#HttpOnly_» перед доменом (его легко принять за комментарий и потерять);
//  • sameSite: в разных экспортах «no_restriction / None / unspecified / lax / Lax / strict» — приводим к тем значениям, что понимает Electron;
//  • expirationDate: секунды с эпохи (число с дробью допустимо); у части экспортов миллисекунды — переводим; сессионная кука (session:true,
//    нет срока или 0) остаётся СЕССИОННОЙ — поле срока не пишем, иначе она станет вечной и переживёт закрытие окна;
//  • домен с ведущей точкой («.example.com») значит «и поддомены», без точки — только этот хост (hostOnly): точку не теряем и не добавляем.
export type SameSite = 'unspecified' | 'no_restriction' | 'lax' | 'strict'
export interface КукаИмпорта {
  name: string; value: string; domain: string; path: string
  secure: boolean; httpOnly: boolean; hostOnly: boolean; sameSite: SameSite
  expirationDate?: number // секунды; нет поля — сессионная
}
export interface РазборКук { записи: КукаИмпорта[]; ошибки: string[]; формат: 'json' | 'netscape' | '' }

export const МАКС_КУК = 5000
const ДОМЕН = /^\.?[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/i
const ЗАПРЕЩЁННЫЕ = /[\u0000-\u001f\u007f;,\s=]/ // в имени: пробелы, управляющие, разделители

function sameSite(v: unknown): SameSite {
  const s = String(v ?? '').toLowerCase().replace(/[\s-]/g, '_')
  if (s === 'no_restriction' || s === 'none') return 'no_restriction'
  if (s === 'lax') return 'lax'
  if (s === 'strict') return 'strict'
  return 'unspecified'
}
// Срок: секунды; 13-значное число — миллисекунды; 0, пусто, NaN, session — сессионная (undefined)
function срок(v: unknown, сессия: unknown): number | undefined {
  if (сессия === true) return undefined
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  if (!Number.isFinite(n) || n <= 0) return undefined
  return n > 1e11 ? n / 1000 : n
}

function проверить(к: Partial<КукаИмпорта>, откуда: string, ошибки: string[]): КукаИмпорта | null {
  const name = String(к.name ?? ''), value = String(значСтрока(к.value))
  let domain = String(к.domain ?? '').trim().toLowerCase()
  if (!name || ЗАПРЕЩЁННЫЕ.test(name)) { ошибки.push(`${откуда}: недопустимое имя куки`); return null }
  if (value.length > 4096 || /[\u0000-\u001f\u007f]/.test(value)) { ошибки.push(`${откуда}: недопустимое значение «${name}»`); return null }
  if (!domain || !ДОМЕН.test(domain)) { ошибки.push(`${откуда}: недопустимый домен «${domain.slice(0, 60)}» у «${name}»`); return null }
  const path = String(к.path ?? '/') || '/'
  if (!path.startsWith('/') || /[\u0000-\u001f\u007f;]/.test(path)) { ошибки.push(`${откуда}: недопустимый путь у «${name}»`); return null }
  // hostOnly: явный флаг JSON; в Netscape — «без точки» (includeSubdomains=FALSE)
  const hostOnly = к.hostOnly ?? !domain.startsWith('.')
  if (hostOnly && domain.startsWith('.')) domain = domain.slice(1)
  if (!hostOnly && !domain.startsWith('.')) domain = '.' + domain
  return { name, value, domain, path, secure: !!к.secure, httpOnly: !!к.httpOnly, hostOnly, sameSite: к.sameSite ?? 'unspecified', ...(к.expirationDate !== undefined ? { expirationDate: к.expirationDate } : {}) }
}
const значСтрока = (v: unknown): string => (v === undefined || v === null ? '' : String(v))

function изJSON(текст: string): РазборКук {
  const ошибки: string[] = []
  let j: unknown
  try { j = JSON.parse(текст) } catch { return { записи: [], ошибки: ['Это не JSON: файл должен начинаться с [ (экспорт EditThisCookie или Cookie-Editor)'], формат: 'json' } }
  const список = Array.isArray(j) ? j : Array.isArray((j as { cookies?: unknown })?.cookies) ? (j as { cookies: unknown[] }).cookies : null
  if (!список) return { записи: [], ошибки: ['В JSON нет списка куки (ожидается массив объектов)'], формат: 'json' }
  const записи: КукаИмпорта[] = []
  список.slice(0, МАКС_КУК).forEach((x, i) => {
    const о = x as Record<string, unknown>
    if (!о || typeof о !== 'object') { ошибки.push(`запись ${i + 1}: не объект`); return }
    const ист = о.expirationDate ?? о.expires ?? о.expiry
    const к = проверить({
      name: имяИз(о), value: о.value as string, domain: (о.domain ?? о.host) as string, path: о.path as string, secure: !!о.secure, httpOnly: !!(о.httpOnly ?? о.httponly),
      hostOnly: typeof о.hostOnly === 'boolean' ? о.hostOnly : undefined, sameSite: sameSite(о.sameSite ?? о.same_site), expirationDate: срок(ист, о.session),
    }, `запись ${i + 1}`, ошибки)
    if (к) записи.push(к)
  })
  if (список.length > МАКС_КУК) ошибки.push(`слишком много записей: взято первые ${МАКС_КУК} из ${список.length}`)
  return { записи, ошибки, формат: 'json' }
}
const имяИз = (о: Record<string, unknown>): string => String(о.name ?? '')

function изNetscape(текст: string): РазборКук {
  const ошибки: string[] = [], записи: КукаИмпорта[] = []
  текст.split(/\r?\n/).forEach((строка, i) => {
    let л = строка.replace(/﻿/g, '')
    if (!л.trim()) return
    let httpOnly = false
    if (л.startsWith('#HttpOnly_')) { httpOnly = true; л = л.slice('#HttpOnly_'.length) } // это НЕ комментарий
    else if (л.trimStart().startsWith('#')) return
    const п = л.split('\t')
    if (п.length < 7) { ошибки.push(`строка ${i + 1}: ожидается 7 полей через табуляцию (получено ${п.length})`); return }
    const [domain, подд, path, secure, exp, name, ...знач] = п
    const к = проверить({ name, value: знач.join('\t'), domain, path, secure: secure.trim().toUpperCase() === 'TRUE', httpOnly, hostOnly: подд.trim().toUpperCase() !== 'TRUE' && !domain.startsWith('.'), sameSite: 'unspecified', expirationDate: срок(exp, false) }, `строка ${i + 1}`, ошибки)
    if (к) записи.push(к)
  })
  if (записи.length > МАКС_КУК) { ошибки.push(`слишком много записей: взято первые ${МАКС_КУК}`); записи.length = МАКС_КУК }
  return { записи, ошибки, формат: 'netscape' }
}

export function разобратьКуки(текст: string): РазборКук {
  const т = текст.replace(/^﻿/, '').trim()
  if (!т) return { записи: [], ошибки: ['Пусто'], формат: '' }
  if (т.startsWith('[') || т.startsWith('{')) return изJSON(т)
  return изNetscape(т)
}

// Сводка для предпросмотра: что внутри, по каким доменам
export function сводкаКук(записи: КукаИмпорта[], сейчас = Date.now() / 1000): { всего: number; доменов: number; поДоменам: Array<{ домен: string; число: number }>; httpOnly: number; сессионных: number; просроченных: number } {
  const м = new Map<string, number>()
  for (const к of записи) { const д = к.domain.replace(/^\./, ''); м.set(д, (м.get(д) ?? 0) + 1) }
  return {
    всего: записи.length, доменов: м.size, поДоменам: [...м].map(([домен, число]) => ({ домен, число })).sort((a, b) => b.число - a.число),
    httpOnly: записи.filter((к) => к.httpOnly).length, сессионных: записи.filter((к) => к.expirationDate === undefined).length,
    просроченных: записи.filter((к) => к.expirationDate !== undefined && к.expirationDate < сейчас).length,
  }
}
