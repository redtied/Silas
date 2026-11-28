// Глобальные настройки браузера: один JSON в userData. Профильные данные живут в profiles.ts,
// сюда — только то, что общее для всех профилей: поисковик, фон стартовой и ОБЩИЕ значения для новых профилей.
// Общие значения профиль забирает себе при создании и дальше хранит сам, поэтому правка здесь прошлых профилей не меняет.
import { app } from 'electron'
import { join, isAbsolute } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import type { НастройкиSilas, НовыйПрофильДефолты, НастройкиОтпечатка, НастройкиКопий } from '../shared/ipc'
import { ПОИСКОВИКИ, ПОИСК_ПО_УМОЛЧАНИЮ } from '../shared/search'
import { слово } from '../shared/i18n'

const НОВЫЙ: НовыйПрофильДефолты = { режим: 'privatnost', sinhroPoyas: true, sinhroYazyk: true, geoPoStrane: true, skrytWebrtc: true, clientHints: true }
// вкладкиМинут: 30 — столько же, сколько у сна профиля, и так же осознанно. Агрессивнее нельзя: усыпление теряет незаполненную
// форму и состояние страницы, а человек, у которого на десятой минуте пропал набранный текст, больше этой настройке не поверит.
const СОН = { минут: 30, потолок: 8, чисткаКэша: true, вкладкиМинут: 30 }
const УМОЛЧАНИЕ: НастройкиSilas = { замедлитьФон: false, поисковик: ПОИСК_ПО_УМОЛЧАНИЮ, новыйПрофиль: { ...НОВЫЙ }, сон: { ...СОН }, тема: слово('sapp.stal') }

export class Настройки {
  private файл = join(app.getPath('userData'), 'settings.json')
  private данные: НастройкиSilas = { ...УМОЛЧАНИЕ, новыйПрофиль: { ...НОВЫЙ }, сон: { ...СОН } }
  // Раскладка раньше жила здесь (поле `вид`), теперь она часть темы. Старое поле читаем один раз, Темы переносит его в тему и просит удалить.
  private старый: unknown = undefined

  constructor() {
    try {
      if (existsSync(this.файл)) {
        const j = JSON.parse(readFileSync(this.файл, 'utf8'))
        this.данные = { ...УМОЛЧАНИЕ, ...j, новыйПрофиль: { ...НОВЫЙ, ...(j?.новыйПрофиль ?? {}) }, сон: { ...СОН, ...(j?.сон ?? {}) }, ...(j?.правкиТемы && typeof j.правкиТемы === 'object' ? { правкиТемы: j.правкиТемы } : {}) }
        this.старый = j?.вид
        delete (this.данные as { вид?: unknown }).вид
        // Пути расширений проверяем так же, как всё остальное из файла: подсунутый путь — это чужой код, загруженный в профиль
        this.данные.расширения = годныеПути(j?.расширения)
      }
    } catch {
      // Битый файл не должен ронять запуск — откатываемся к умолчанию.
    }
  }

  получить(): НастройкиSilas { return this.данные }
  старыйВид(): unknown { return this.старый }
  убратьСтарыйВид(): void { this.старый = undefined; writeFileSync(this.файл, JSON.stringify(this.данные, null, 2)) } // файл переписывается уже без поля `вид`

  // Страница шлёт частичный объект; принимаем только известные поля нужного типа, остальное выкидываем.
  задать(п: Partial<НастройкиSilas>): void {
    if (п && 'расширения' in п) this.данные.расширения = годныеПути(п.расширения)
    const ии = п?.панельИИ
    if (ии && typeof ии === 'object' && (ии.сервис === 'claude' || ии.сервис === 'gpt') && Number.isInteger(ии.ширина) && ии.ширина >= 200 && ии.ширина <= 1200) this.данные.панельИИ = { сервис: ии.сервис, ширина: ии.ширина }
    if (typeof п?.пароли === 'boolean') this.данные.пароли = п.пароли
    if (typeof п?.история === 'boolean') this.данные.история = п.история
    if (typeof п?.обновления === 'boolean') this.данные.обновления = п.обновления
    // Локальный API: порт в разумных границах, токен — только то, что сами же и выдали (base64url)
    const а = п?.api
    if (а && typeof а === 'object' && Number.isInteger(а.порт) && а.порт > 1024 && а.порт < 65536 && typeof а.токен === 'string' && /^[A-Za-z0-9_-]{0,64}$/.test(а.токен)) {
      this.данные.api = { вкл: а.вкл === true, порт: а.порт, токен: а.токен }
    }
    // ПИН: сюда приходит уже посчитанный хеш с солью (main/pin.ts) — сам ПИН в настройках не хранится никогда.
    // null — снять ПИН; поэтому проверяем наличие ключа, а не истинность значения.
    if (п && 'пин' in п) {
      const з = п.пин
      if (з && typeof з === 'object' && /^[0-9a-f]{8,64}$/.test(String(з.соль)) && /^[0-9a-f]{64}$/.test(String(з.хеш))) this.данные.пин = { соль: з.соль, хеш: з.хеш }
      else delete this.данные.пин
    }
    if (typeof п?.замедлитьФон === 'boolean') this.данные.замедлитьФон = п.замедлитьФон
    if (typeof п?.поисковик === 'string' && п.поисковик in ПОИСКОВИКИ) this.данные.поисковик = п.поисковик
    if (п && 'правкиТемы' in п) { if (п.правкиТемы && typeof п.правкиТемы === 'object') this.данные.правкиТемы = п.правкиТемы; else delete this.данные.правкиТемы }
    const к = п?.копии as Partial<НастройкиКопий> | undefined
    if (к && typeof к === 'object') {
      const т = this.данные.копии ?? { авто: true, хранить: 7 }
      if (typeof к.авто === 'boolean') т.авто = к.авто
      if (Number.isInteger(к.хранить) && к.хранить! >= 1 && к.хранить! <= 60) т.хранить = к.хранить!
      if (typeof к.папка === 'string' && к.папка.length <= 260 && /^[A-Za-z]:[\\/]/.test(к.папка)) т.папка = к.папка
      if (typeof к.последняя === 'number' && Number.isFinite(к.последняя)) т.последняя = к.последняя
      this.данные.копии = т
    }
    if (typeof п?.тема === 'string' && п.тема.length > 0 && п.тема.length <= 40) this.данные.тема = п.тема
    // Язык интерфейса. Этот список — БЕЛЫЙ: поле, которого здесь нет, молча не сохраняется. На этом уже обожглись
    // дважды (язык и сервер перевода «сохранялись» и пропадали после перезапуска) — стенд поймал.
    if (п?.язык === 'ru' || п?.язык === 'en') this.данные.язык = п.язык
    // Перевод страницы: пустой адрес разрешён (это способ выключить перевод), мусорный — нет
    const пер = п?.перевод
    if (пер && typeof пер === 'object') {
      const сервер = String(пер.сервер ?? '').trim().slice(0, 300)
      let годен = !сервер
      if (сервер) { try { const u = new URL(сервер); годен = u.protocol === 'https:' || u.protocol === 'http:' } catch { годен = false } }
      if (годен) {
        this.данные.перевод = {
          сервер,
          ключ: String(пер.ключ ?? '').slice(0, 200),
          язык: /^[a-z]{2}(-[A-Za-z]{2,4})?$/.test(String(пер.язык ?? '')) ? String(пер.язык) : 'ru',
        }
      }
    }
    const с = п?.сон
    if (с && typeof с === 'object') {
      if (typeof с.минут === 'number' && с.минут >= 0 && с.минут <= 1440) this.данные.сон.минут = с.минут
      if (Number.isInteger(с.потолок) && с.потолок >= 1 && с.потолок <= 100) this.данные.сон.потолок = с.потолок
      if (typeof с.чисткаКэша === 'boolean') this.данные.сон.чисткаКэша = с.чисткаКэша
      if (typeof с.вкладкиМинут === 'number' && с.вкладкиМинут >= 0 && с.вкладкиМинут <= 1440) this.данные.сон.вкладкиМинут = с.вкладкиМинут
    }
    const н = п?.новыйПрофиль as Partial<НовыйПрофильДефолты> | undefined
    if (н && typeof н === 'object') {
      const д = this.данные.новыйПрофиль
      if (н.режим === 'privatnost' || н.режим === 'profili') д.режим = н.режим
      for (const к of ['sinhroPoyas', 'sinhroYazyk', 'geoPoStrane', 'skrytWebrtc', 'clientHints'] as const) if (typeof н[к] === 'boolean') д[к] = н[к]
      if (н.fp && typeof н.fp === 'object') {
        // Полный набор приходит с страницы; проверяем каждое поле так же, как форма профиля (profiles.ts)
        const f = н.fp, r: НастройкиОтпечатка = {}
        if (Array.isArray(f.languages) && f.languages.length) r.languages = f.languages.filter((s) => typeof s === 'string' && /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(s)).slice(0, 5)
        if (Number.isInteger(f.cores) && f.cores! >= 1 && f.cores! <= 32) r.cores = f.cores
        if (Number.isInteger(f.memory) && [1, 2, 4, 8, 16].includes(f.memory!)) r.memory = f.memory
        if (f.screen && Number.isInteger(f.screen.width) && Number.isInteger(f.screen.height)) r.screen = { width: f.screen.width, height: f.screen.height }
        if (Number.isInteger(f.gpu) && f.gpu! >= 0) r.gpu = f.gpu
        if (typeof f.timezone === 'string') { try { new Intl.DateTimeFormat('en-US', { timeZone: f.timezone }); r.timezone = f.timezone } catch { /* не IANA */ } }
        if (Object.keys(r).length) д.fp = r; else delete д.fp
      }
      if ('proxyBibId' in н) { if (Number.isInteger(н.proxyBibId)) д.proxyBibId = н.proxyBibId; else delete д.proxyBibId }
    }
    writeFileSync(this.файл, JSON.stringify(this.данные, null, 2))
  }
}

// Пути папок расширений: только абсолютные с буквой диска, не длиннее 300 знаков, не больше двадцати и без повторов.
// Это чужой код, который будет загружен в профиль, поэтому строка «похоже на путь» здесь не подходит.
function годныеПути(в: unknown): string[] | undefined {
  if (!Array.isArray(в)) return undefined
  const свои = [...new Set(в.filter((п): п is string => typeof п === 'string' && п.length <= 300 && isAbsolute(п)))]
  return свои.length ? свои.slice(0, 20) : undefined
}
