// Разрешения сайтов НА ПРОФИЛЬ. Пока их не было, решал сам Chromium, а выданный набор разрешений — признак, по которому профили склеиваются.
// На партиции КАЖДОГО профиля ставятся оба обработчика: запрос (setPermissionRequestHandler) и проверка (setPermissionCheckHandler).
// Без второго сайт через permissions.query видел бы «granted» там, где мы ничего не давали, — противоречие в отпечатке.
//  • Спрашиваем (плашка в шапке «Разрешить / Запретить», решение запоминается по сайту и профилю): камера и микрофон (media), уведомления, чтение буфера.
//  • Молча разрешаем то, без чего нормальные сайты ломаются и что не спрашивает ни один браузер: запись в буфер по жесту, полный экран, захват указателя.
//  • Молча запрещаем всё остальное, а MIDI, USB, HID, serial и Bluetooth — тем более: их не спрашивают нормальные сайты.
//  • Геолокация особая: даже разрешённая отдаёт ПОДМЕНЁННЫЕ координаты из страны прокси (подмена — CDP в tabs.ts). Нет подмены — отказ,
//    настоящие координаты не отдаются никогда, даже с разрешением.
// ЧЕСТНАЯ ГРАНИЦА: у Electron проверка булева, поэтому для ещё не решённого запроса permissions.query сообщит «denied», а не «prompt».
// Список выданного — в настройках профиля, с «Отозвать».
import { join } from 'node:path'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { Session, WebContents } from 'electron'
import { папкаДанныхПрофиля } from './profile-data'
import type { Профили } from './profiles'
import { геоТочка } from '../fingerprint/geo'

export type Решение = 'allow' | 'deny'
type Карта = Record<string, Record<string, Решение>> // origin → разрешение → решение
const СПРАШИВАТЬ = new Set(['media', 'notifications', 'clipboard-read'])
const РАЗРЕШАТЬ = new Set(['clipboard-sanitized-write', 'fullscreen', 'pointerLock'])
export const ПОДПИСИ: Record<string, string> = { media: 'camera/microphone', notifications: 'notifications', 'clipboard-read': 'clipboard', geolocation: 'geolocation' }

const происхождение = (u: string): string => { try { const x = new URL(u); return /^https?:$/.test(x.protocol) ? x.origin : '' } catch { return '' } }
/**
 * Расширение — не сайт. Его права человек выдал один раз, когда поставил папку в браузер, и спрашивать их заново
 * нам нечем: плашка «разрешить камеру» от chrome-extension://bfnael… не говорит человеку ничего.
 *
 * Молчаливый отказ всему подряд обошёлся дорого: проверка возвращала false для любого адреса, который не http(s),
 * а регистрация служебного воркера MV3 проходит ровно через неё — Chromium отвечал «Service worker registration
 * failed. Status code: 15» (kErrorDisallowed). Для кошелька это смерть: весь его разум живёт в воркере, popup без
 * него показывает пустой прямоугольник. Ровно это и видел хозяин у Phantom.
 */
const этоРасширение = (u: string): boolean => u.startsWith('chrome-extension://')

export class Разрешения {
  private карты = new Map<number, Карта>()
  private ждут = new Map<number, { профиль: number; origin: string; разрешение: string; ответ: (ok: boolean) => void; таймер: ReturnType<typeof setTimeout> }>()
  private счёт = 0
  private подключены = new Set<number>()
  // Показать вопрос человеку в окне, где живёт вкладка; false — спросить негде (запрос отклоняется)
  спросить: ((wc: WebContents, id: number, текст: { origin: string; разрешение: string; media?: string[] }) => boolean) | null = null

  constructor(private профили: Профили) {}

  private файл = (id: number) => join(папкаДанныхПрофиля(id), 'permissions.json')
  private карта(id: number): Карта {
    let к = this.карты.get(id)
    if (к) return к
    к = {}
    try { if (existsSync(this.файл(id))) { const j = JSON.parse(readFileSync(this.файл(id), 'utf8')); for (const [o, р] of Object.entries(j ?? {})) for (const [п, р2] of Object.entries(р as Record<string, unknown>)) if (р2 === 'allow' || р2 === 'deny') (к[o] ??= {})[п] = р2 } } catch { /* битый файл — как будто выдано ничего */ }
    this.карты.set(id, к); return к
  }
  private записать(id: number): void { try { mkdirSync(папкаДанныхПрофиля(id), { recursive: true }); writeFileSync(this.файл(id), JSON.stringify(this.карта(id))) } catch { console.error('[разрешения] не записаны') } }

  список(id: number): Array<{ origin: string; разрешение: string; решение: Решение }> {
    return Object.entries(this.карта(id)).flatMap(([origin, р]) => Object.entries(р).map(([разрешение, решение]) => ({ origin, разрешение, решение })))
  }
  // Для подмены permissions.query в странице (fingerprint/inject.ts): нерешённое — prompt, как у Chrome; решённое — как реально
  состояния(id: number, origin: string): Record<string, string> {
    const o = происхождение(origin); if (!o) return {}
    const к = this.карта(id)[o] ?? {}
    const р = (п: string) => (к[п] === 'allow' ? 'granted' : к[п] === 'deny' ? 'denied' : 'prompt')
    return { notifications: р('notifications'), media: р('media'), 'clipboard-read': р('clipboard-read'), geolocation: к.geolocation === 'allow' && !this.геоМожно(id) ? 'prompt' : р('geolocation') }
  }
  отозвать(id: number, origin: string, разрешение: string): void {
    const к = this.карта(id); if (!к[origin]) return
    delete к[origin][разрешение]; if (!Object.keys(к[origin]).length) delete к[origin]
    this.записать(id)
  }
  забытьПрофиль(id: number): void { this.карты.delete(id) }

  // Геолокация разрешима только когда есть чем её подменить (иначе ушли бы настоящие координаты)
  private геоМожно(id: number): boolean { const p = this.профили.найти(id); return !!p && p.geoPoStrane !== false && !!геоТочка(p) }

  private решено(id: number, origin: string, разрешение: string): Решение | undefined { return this.карта(id)[origin]?.[разрешение] }

  подключить(ses: Session, profileId: number): void {
    if (this.подключены.has(profileId)) return
    this.подключены.add(profileId)
    // Устройства (USB/HID/serial/Bluetooth): молча «нет», выбор устройства не показывается вообще
    ses.setDevicePermissionHandler(() => false)
    ses.setPermissionCheckHandler((_wc, разрешение, origin, d) => {
      const адрес = (d as { requestingUrl?: string })?.requestingUrl || origin
      // Страницы и воркеры расширений судим по их манифесту, а не по нашим правилам для сайтов. Камеру и микрофон
      // всё равно не отдаём молча: это единственное, из-за чего расширение может подсматривать в комнате.
      if (этоРасширение(адрес)) return разрешение !== 'media'
      const o = происхождение(адрес)
      if (!o) return false
      if (РАЗРЕШАТЬ.has(разрешение)) return true
      if (разрешение === 'geolocation') return this.решено(profileId, o, 'geolocation') === 'allow' && this.геоМожно(profileId)
      return СПРАШИВАТЬ.has(разрешение) && this.решено(profileId, o, разрешение) === 'allow'
    })
    ses.setPermissionRequestHandler((wc, разрешение, ответ, d) => {
      const адрес = (d as { requestingUrl?: string })?.requestingUrl || wc.getURL()
      // Расширение просит то, что человек ему уже разрешил, поставив его. Кроме камеры и микрофона — их не даём
      // без вопроса, а спросить от имени chrome-extension:// внятно не получится, поэтому отказ.
      if (этоРасширение(адрес)) return ответ(разрешение !== 'media')
      const o = происхождение(адрес)
      if (!o) return ответ(false)
      if (РАЗРЕШАТЬ.has(разрешение)) return ответ(true)
      const спрашивать = СПРАШИВАТЬ.has(разрешение) || разрешение === 'geolocation'
      if (!спрашивать) return ответ(false)
      if (разрешение === 'geolocation' && !this.геоМожно(profileId)) return ответ(false) // нечем подменить — не отдаём настоящие
      const было = this.решено(profileId, o, разрешение)
      if (было) return ответ(было === 'allow')
      const id = ++this.счёт
      const медиа = (d as { mediaTypes?: string[] })?.mediaTypes
      if (!this.спросить || !this.спросить(wc, id, { origin: o, разрешение, media: медиа })) return ответ(false)
      this.ждут.set(id, { профиль: profileId, origin: o, разрешение, ответ, таймер: setTimeout(() => this.ответить(id, false, false), 60_000) })
    })
  }

  // Ответ человека (запомнить = сохранить решение по сайту); таймаут и закрытие вопроса — отказ без запоминания
  ответить(id: number, ok: boolean, запомнить = true): void {
    const з = this.ждут.get(id); if (!з) return
    clearTimeout(з.таймер); this.ждут.delete(id)
    if (запомнить) { (this.карта(з.профиль)[з.origin] ??= {})[з.разрешение] = ok ? 'allow' : 'deny'; this.записать(з.профиль) }
    try { з.ответ(ok) } catch { /* вкладка уже закрыта */ }
  }
}
