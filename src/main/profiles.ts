// Хранилище профилей: один JSON в userData. Сами куки/кэш Electron держит в партиции
// `persist:profile-N` на диске, тут только список (имя, режим, метка, прокси без пароля, аккаунт без паролей) —
// поэтому профилей можно держать сколько угодно, RAM ест только то, что реально открыто.
// ПАРОЛИ, 2FA и пароли прокси здесь НЕ хранятся никогда: они в secrets.bin через safeStorage (см. secrets.ts).
import { app } from 'electron'
import { join, isAbsolute } from 'node:path'
import { randomInt } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { меткаПо, чистаяМетка } from '../shared/color'
import type { Профиль, ПрофильВвод, Гео, Прокси, НовыйПрофильДефолты } from '../shared/ipc'
import type { Секреты } from './secrets'
import { слово } from '../shared/i18n'

const новоеЗерно = () => randomInt(1, 2 ** 31)
const короткая = (с: unknown, n: number) => String(с ?? '').slice(0, n)

// Часовой пояс принимаем только настоящий IANA — иначе CDP-подмена упадёт на первой вкладке
const поясВалиден = (tz: unknown): tz is string => {
  if (typeof tz !== 'string' || tz.length > 64) return false
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true } catch { return false }
}

function чистоеГео(г: unknown): Гео | undefined {
  const x = г as Partial<Гео> | undefined
  if (!x || typeof x.ip !== 'string' || typeof x.tz !== 'string' || !поясВалиден(x.tz)) return undefined
  return { ip: короткая(x.ip, 64), country: короткая(x.country, 80), countryCode: короткая(x.countryCode, 4), city: короткая(x.city, 80), tz: x.tz, ...(Number.isFinite(x.lat) && Math.abs(x.lat!) <= 90 && Number.isFinite(x.lon) && Math.abs(x.lon!) <= 180 ? { lat: x.lat, lon: x.lon } : {}), ms: Math.max(0, Math.round(Number(x.ms) || 0)), at: Number(x.at) || Date.now() }
}

// Общие значения, которые профиль может «тронуть сам»: по ним панель подписывает поле «своё» или «из настроек Silas»
const КЛЮЧИ_ОБЩИХ = ['mode', 'sinhroPoyas', 'sinhroYazyk', 'geoPoStrane', 'skrytWebrtc', 'clientHints']

export class Профили {
  private файл = join(app.getPath('userData'), 'profiles.json')
  private список: Профиль[] = []
  private каталогКартинок = join(app.getPath('userData'), 'avatars')
  private следующийId = 1
  private старыеПароли = new Map<number, string>() // пароли прокси из открытого JSON прошлой версии — уйдут в secrets.bin

  constructor() {
    // БИТЫЙ ФАЙЛ НЕ ИМЕЕТ ПРАВА РОНЯТЬ БРАУЗЕР. Проверять приходится не только «разобрался ли JSON»: найдено проверкой
    // 20.11.2026, что валидный JSON ломал запуск насмерть в двух видах — объект вместо списка (`for…of` по нему бросает,
    // и окно не поднимается вовсе) и список с null внутри (обращение к полям null в миграциях ниже). За номером лежат
    // профили с чужими аккаунтами, и «переустанови» тут не ответ, поэтому берём только то, что похоже на профиль,
    // а остальное молча выбрасываем.
    let былоВФайле = -1 // -1 — файла не было вовсе (первый запуск): это не «выбросили записи», говорить об этом нечего
    try {
      if (existsSync(this.файл)) {
        const j: unknown = JSON.parse(readFileSync(this.файл, 'utf8'))
        const сырые = Array.isArray(j) ? j : []
        былоВФайле = сырые.length
        this.список = сырые.filter((p): p is Профиль => !!p && typeof p === 'object' && Number.isInteger((p as Профиль).id) && (p as Профиль).id > 0)
        // Имя и режим приводим к годному виду здесь же: ниже они идут в UI и в раскладку, а не в проверки
        for (const p of this.список) {
          if (typeof p.name !== 'string' || !p.name.trim()) p.name = слово('m.profiles.profil', { id: String(p.id) })
          if (p.mode !== 'privatnost' && p.mode !== 'profili') p.mode = 'privatnost'
        }
      }
    } catch {
      // Файл вообще не разобрался: начинаем с чистого, партиции на диске целы.
      this.список = []
    }
    if (this.список.length === 0) this.список.push({ id: 1, name: слово('sapp.obrazetsProfil'), mode: 'privatnost', seed: новоеЗерно(), metka: меткаПо(0), sinhroPoyas: true, skrytWebrtc: true, geoPoStrane: true, clientHints: true, svoi: [] })
    // Что-то выбросили — честно скажем в лог: человек должен иметь шанс понять, почему профилей стало меньше.
    // Только когда файл БЫЛ и записей в нём было больше, чем уцелело: на первом запуске и при пустом файле говорить не о чем.
    if (былоВФайле > 0 && былоВФайле !== this.список.length) console.error(`[профили] в profiles.json было записей ${былоВФайле}, годных ${this.список.length} — негодные выброшены`)
    // Миграции файла прошлых версий, один раз и навсегда:
    for (const p of this.список as Array<Профиль & { color?: string; proxy?: Прокси & { type?: string; user?: string; pass?: string } }>) {
      if (typeof p.seed !== 'number') p.seed = новоеЗерно()
      // цвет лежал плоским полем color → metka (сплошная); профили без цвета — по кругу из пресетов
      p.metka = чистаяМетка(p.metka ?? { cvet: p.color, tip: 'solid' }, меткаПо(p.id - 1))
      delete p.color
      if (typeof p.sinhroPoyas !== 'boolean') p.sinhroPoyas = true
      if (typeof p.skrytWebrtc !== 'boolean') p.skrytWebrtc = true
      if (typeof p.geoPoStrane !== 'boolean') p.geoPoStrane = true
      if (typeof p.clientHints !== 'boolean') p.clientHints = true
      // прокси: {type,user,pass} → {tip,login}; пароль забираем из открытого JSON, дальше он живёт в secrets.bin
      const px = p.proxy
      if (px && px.type !== undefined) {
        if (px.pass) this.старыеПароли.set(p.id, px.pass)
        p.proxy = { tip: px.type === 'socks5' || px.type === 'socks4' ? 'socks5' : 'http', host: px.host, port: px.port, ...(px.user ? { login: px.user } : {}) }
      }
    }
    mkdirSync(this.каталогКартинок, { recursive: true })
    this.следующийId = Math.max(...this.список.map((p) => p.id)) + 1
    // Пока старые пароли не перенесены, файл не перезаписываем — иначе они пропали бы, не доехав до secrets.bin
    if (!this.старыеПароли.size) this.сохранить()
  }

  // Вызывается после старта, когда safeStorage уже доступен. Пароль уходит в secrets.bin, из profiles.json пропадает.
  перенестиПароли(секреты: Секреты): void {
    for (const [id, пароль] of this.старыеПароли) {
      try { секреты.задать(id, 'proxyParol', пароль) } catch { console.error('[профили] пароль прокси не перенесён в защищённое хранилище') }
    }
    this.старыеПароли.clear()
    this.сохранить()
  }

  все(): Профиль[] { return this.список }
  найти(id: number): Профиль | undefined { return this.список.find((p) => p.id === id) }
  использующиеПрокси(bibId: number): Профиль[] { return this.список.filter((p) => p.proxy?.bibId === bibId) }
  // Запись библиотеки удаляют, а профили её копируют (host/port/login остались в профиле) — снимаем только ссылку
  отвязатьПрокси(bibId: number): void {
    for (const p of this.список) if (p.proxy?.bibId === bibId) delete p.proxy.bibId
    this.сохранить()
  }

  // Новый профиль забирает общие значения СЕБЕ целиком и дальше от них не зависит; svoi пуст — «ничего не трогал»
  создать(name: string, д: НовыйПрофильДефолты, прокси?: { proxy: Прокси; proxyGeo?: Гео }): Профиль {
    const id = this.следующийId++
    const p: Профиль = {
      id, name: name.trim() || слово('m.profiles.profil', { id: String(id) }), mode: д.режим, seed: новоеЗерно(), metka: меткаПо(id - 1),
      sinhroPoyas: д.sinhroPoyas, sinhroYazyk: д.sinhroYazyk !== false, skrytWebrtc: д.skrytWebrtc, geoPoStrane: д.geoPoStrane, clientHints: д.clientHints, svoi: [],
      ...(д.режим === 'profili' && д.fp ? { fp: structuredClone(д.fp) } : {}), // общие значения отпечатка — копия, профиль дальше хранит своё
      ...(прокси ? { proxy: прокси.proxy, proxyGeo: прокси.proxyGeo } : {}),
    }
    this.список.push(p)
    this.сохранить()
    return p
  }

  // Клон: копируем НАСТРОЙКИ, не данные (ни куки, ни хранилище, ни история, ни загрузки — партиция у клона новая и пустая). Два правила, без которых клон вреден:
  //  • НОВОЕ зерно отпечатка: одинаковое зерно склеило бы профили — клон делал бы ровно то, от чего мы защищаем;
  //  • прокси НЕ наследуется (и его гео): один прокси на два профиля склеивает их по IP. Поле пустое, об этом говорит и интерфейс.
  // Папка загрузок тоже не наследуется (у каждого профиля своя), метка — новая по кругу, а не та же: профили должны отличаться на глаз.
  клонировать(id: number): Профиль | null {
    const с = this.найти(id); if (!с) return null
    const новый = this.следующийId++
    const к: Профиль = structuredClone(с)
    Object.assign(к, { id: новый, name: слово('m.profiles.kopiya', { imya: с.name.slice(0, 32) }).slice(0, 40), seed: новоеЗерно(), metka: меткаПо(новый - 1) })
    for (const п of ['proxy', 'proxyGeo', 'avatar', 'skachPapka', 'poslednijVhod', 'accId', 'akkaunt'] as const) delete (к as unknown as Record<string, unknown>)[п]
    this.список.push(к); this.сохранить()
    return к
  }

  // Последний профиль не удаляем — иначе браузеру негде открывать вкладки.
  /**
   * Удаление НА ВЫХОДЕ (разовый профиль). Запрет «последний профиль не удаляем» здесь не действует: он нужен, чтобы
   * у работающего браузера всегда было, где открыть вкладку, а на выходе открывать уже нечего. Пустой список — тоже
   * законное состояние: на следующем запуске окно встанет «без профиля», и человек выберет или создаст.
   */
  удалитьНаВыходе(id: number): void {
    this.убратьФайл(this.найти(id)?.avatar)
    this.список = this.список.filter((p) => p.id !== id)
    this.сохранить()
  }

  удалить(id: number): boolean {
    if (this.список.length <= 1) return false
    this.убратьФайл(this.найти(id)?.avatar)
    this.список = this.список.filter((p) => p.id !== id)
    this.сохранить()
    return true
  }

  // Сохранение из формы. Проверяем всё здесь, а не доверяем странице: форма — это HTML в чужом процессе.
  // Секреты (parol/totp/proxyParol) сюда не попадают — их обрабатывает мост через Секреты. Возвращает ошибку текстом или профиль.
  изФормы(в: ПрофильВвод): Профиль | string {
    const имя = короткая(в.name, 40).trim()
    if (!имя) return слово('m.profiles.nuzhnoImyaProfilya')
    if (в.mode !== 'privatnost' && в.mode !== 'profili') return слово('m.profiles.nevernyyRezhim')
    let proxy: Профиль['proxy']
    const px = в.proxy
    // ВПН профиля: host и port у него служебные — настоящий порт появляется, когда туннель поднимется (main/vpn.ts).
    // Проверяем только имя конфига, остальное не от страницы.
    if (px && px.tip === 'vpn') {
      const имяВпн = короткая(px.vpn ?? '', 32).trim()
      if (!/^[A-Za-zА-Яа-я0-9 _-]{1,32}$/.test(имяВпн)) return слово('m.profiles.nevernoeImyaVpn')
      proxy = { tip: 'vpn', host: '127.0.0.1', port: 0, vpn: имяВпн }
    } else if (px && px.tip !== 'net') {
      if (px.tip !== 'http' && px.tip !== 'socks5') return слово('m.profiles.nevernyyTipProksi')
      const host = String(px.host ?? '').trim()
      if (!/^[A-Za-z0-9.-]{1,253}$/.test(host)) return слово('m.profiles.nevernyyHostProksi')
      if (!Number.isInteger(px.port) || px.port < 1 || px.port > 65535) return слово('m.profiles.portProksi165535')
      proxy = { tip: px.tip, host, port: px.port, ...(px.login ? { login: короткая(px.login, 200) } : {}), ...(Number.isInteger(px.bibId) ? { bibId: px.bibId } : {}) }
    }
    const f = в.fp
    const fp = f && {
      ...(f.languages?.length ? { languages: f.languages.filter((s) => /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/.test(s)).slice(0, 5) } : {}),
      ...(f.cores ? { cores: Math.min(32, Math.max(1, Math.floor(f.cores))) } : {}),
      ...(f.memory ? { memory: [1, 2, 4, 8, 16].includes(f.memory) ? f.memory : 8 } : {}),
      ...(f.screen ? { screen: { width: Math.floor(f.screen.width), height: Math.floor(f.screen.height) } } : {}),
      ...(f.gpu !== undefined && f.gpu !== null ? { gpu: Math.floor(f.gpu) } : {}),
      ...(поясВалиден(f.timezone) ? { timezone: f.timezone } : {}),
    }
    const есть = в.id !== undefined ? this.найти(в.id) : undefined
    if (в.id !== undefined && !есть) return слово('m.profiles.profilNeNayden')
    const p = есть ?? { id: this.следующийId++, seed: новоеЗерно() } as Профиль
    // Метка: цвет проходит нормализацию и /^[0-9a-f]{6}$/, тип и прозрачность — белый список и границы.
    const metka = чистаяМетка(в.metka, есть?.metka ?? меткаПо(p.id - 1))
    // Гео прокси храним, только пока прокси есть; иначе оно говорило бы о чужом IP
    const proxyGeo = proxy ? чистоеГео(в.proxyGeo) : undefined
    Object.assign(p, { name: имя, mode: в.mode, proxy, proxyGeo, fp, notes: короткая(в.notes, 500), gruppa: короткая(в.gruppa, 40).trim() || undefined, metka, sinhroPoyas: в.sinhroPoyas !== false, sinhroYazyk: в.sinhroYazyk !== false, skrytWebrtc: в.skrytWebrtc !== false, geoPoStrane: в.geoPoStrane !== false, clientHints: в.clientHints !== false })
    // Какие общие значения человек тронул: только известные ключи; у старого профиля без svoi подписей нет
    if (Array.isArray(в.svoi)) p.svoi = в.svoi.filter((к) => КЛЮЧИ_ОБЩИХ.includes(к))
    // Ротация прокси и «не вести историю» — простые флаги профиля; храним только когда включены, чтобы не раздувать файл
    if (в.koshelek) p.koshelek = true; else delete p.koshelek
    if (в.proxyRotaciya) p.proxyRotaciya = true; else delete p.proxyRotaciya
    if (в.bezIstorii) p.bezIstorii = true; else delete p.bezIstorii
    // Загрузки: папка только абсолютная и НЕ общая с другим профилем (общая папка смешала бы то, что мы разделяем); спрашивать — флаг
    const папка = typeof в.skachPapka === 'string' ? в.skachPapka.trim() : ''
    if (папка) {
      if (!isAbsolute(папка) || папка.length > 260 || /[\u0000-\u001f]/.test(папка)) return слово('m.profiles.papkaZagruzokNuzhenPolnyy')
      const норм = (x: string) => x.replace(/[\\/]+$/, '').toLowerCase()
      const чужой = this.список.find((x) => x.id !== p.id && x.skachPapka && норм(x.skachPapka) === норм(папка))
      if (чужой) return слово('m.profiles.papkaZagruzokUzheU', { name: String(чужой.name) })
      p.skachPapka = папка
    } else delete p.skachPapka
    if (в.skachSprashivat === true) p.skachSprashivat = true; else delete p.skachSprashivat
    // Зерно из «Сгенерировать новый отпечаток»: поля уже были показаны до сохранения, здесь оно только фиксируется
    if (Number.isInteger(в.seed) && (в.seed as number) > 0 && (в.seed as number) < 2 ** 31) p.seed = в.seed as number
    // Картинка: страница присылает уже ужатый PNG (128×128, десятки КБ). Проверяем подпись и размер, пишем файлом —
    // base64 в profiles.json не кладём: фото с телефона на 6 МБ полезло бы в память при каждом чтении списка.
    if (в.avatarPng) {
      const b = Buffer.from(в.avatarPng)
      if (b.length > 512 * 1024 || b.subarray(0, 4).toString('hex') !== '89504e47') return слово('m.profiles.kartinkaNePodoshlaNuzhen')
      const имяФайла = `${p.id}-${randomInt(1, 2 ** 31)}.png` // новое имя на каждую замену: так кэш страницы не держит старую
      writeFileSync(join(this.каталогКартинок, имяФайла), b)
      this.убратьФайл(p.avatar)
      p.avatar = имяФайла
    } else if (в.убратьАватар) {
      this.убратьФайл(p.avatar)
      delete p.avatar
    }
    if (!есть) this.список.push(p)
    this.сохранить()
    return p
  }

  avatarsUrl(): string { return pathToFileURL(this.каталогКартинок).href + '/' }
  следующаяМетка() { return меткаПо(this.следующийId - 1) }
  private убратьФайл(имя?: string): void {
    // проверка имени: значение из JSON не должно выводить за каталог картинок
    if (имя && /^[\w-]+\.png$/.test(имя)) try { unlinkSync(join(this.каталогКартинок, имя)) } catch { /* файла уже нет */ }
  }

  // Масштаб страницы по домену — настройка профиля (а не вкладки): тот же сайт в новой вкладке открывается в том же масштабе.
  // 100% не храним (это умолчание); число доменов ограничено, чтобы файл не рос без предела.
  задатьМасштаб(id: number, хост: string, процент: number): void {
    const p = this.найти(id)
    if (!p || !/^[A-Za-z0-9.:\[\]-]{1,253}$/.test(хост)) return
    const м = { ...(p.масштаб ?? {}) }
    if (процент === 100) delete м[хост]
    else if (Object.keys(м).length < 1000 || хост in м) м[хост] = процент
    if (Object.keys(м).length) p.масштаб = м; else delete p.масштаб
    this.сохранить()
  }
  // Время последнего входа в профиль (для сортировки в менеджере и автоочистки кэша спящих)
  отметитьВход(id: number): void {
    const p = this.найти(id)
    if (p) { p.poslednijVhod = Date.now(); this.сохранить() }
  }

  /**
   * Следующий прокси из библиотеки (ротация). Берём ПО КРУГУ от текущего: так профиль не возвращается на тот же
   * адрес, пока не обойдёт остальные. Если прокси был вписан вручную (не из библиотеки) — встаём на первый по списку.
   * Возвращает запись, на которую встали, или null (библиотека пуста).
   */
  следующийПрокси(id: number, список: Array<{ id: number; tip: Прокси['tip']; host: string; port: number; login?: string }>): { id: number; host: string; port: number } | null {
    const p = this.найти(id)
    if (!p || !список.length) return null
    const было = p.proxy?.bibId
    const i = было === undefined ? -1 : список.findIndex((з) => з.id === было)
    const з = список[(i + 1) % список.length]
    this.задатьПроксиИзБиблиотеки(id, з)
    return { id: з.id, host: з.host, port: з.port }
  }

  /** Результат проверки прокси профиля: по нему подставляются пояс, язык и геолокация. Пишет и массовая проверка IP. */
  записатьГео(id: number, гео: Гео): void {
    const p = this.найти(id)
    if (!p || !p.proxy) return
    p.proxyGeo = гео
    this.сохранить()
  }

  /**
   * Массовые правки из менеджера: группа и прокси из библиотеки. Отдельно от изФормы — та перезапускает вкладки
   * профиля и ждёт ПОЛНУЮ форму, а здесь меняется одно поле у десятков профилей сразу.
   * Прокси ставим ссылкой на запись библиотеки (bibId): пароль остаётся в библиотеке, в профиль он не копируется.
   */
  /** Отпечаток и заметки одним полем — нужно импорту (bridge-import.ts): он создаёт профиль и доливает в него данные. */
  задатьОтпечаток(id: number, fp: Профиль['fp']): void {
    const p = this.найти(id)
    if (!p) return
    if (fp && Object.keys(fp).length) p.fp = fp; else delete p.fp
    this.сохранить()
  }
  задатьЗаметки(id: number, текст: string): void {
    const p = this.найти(id)
    if (!p) return
    const т = текст.slice(0, 500)
    if (т) p.notes = т; else delete p.notes
    this.сохранить()
  }

  /** Пометить профиль разовым: при выходе он удаляется целиком. Ставится сразу после создания (tabs.создатьРазовый). */
  пометитьРазовым(id: number): void {
    const p = this.найти(id)
    if (!p) return
    p.razovyj = true
    this.сохранить()
  }
  разовые(): number[] { return this.список.filter((p) => p.razovyj).map((p) => p.id) }

  задатьГруппу(id: number, группа: string): void {
    const p = this.найти(id)
    if (!p) return
    const г = группа.trim().slice(0, 40)
    if (г) p.gruppa = г; else delete p.gruppa
    this.сохранить()
  }
  задатьПроксиИзБиблиотеки(id: number, з: { id: number; tip: Прокси['tip']; host: string; port: number; login?: string } | null): void {
    const p = this.найти(id)
    if (!p) return
    if (!з) { delete p.proxy; delete p.proxyGeo }
    else {
      p.proxy = { tip: з.tip, host: з.host, port: з.port, ...(з.login ? { login: з.login } : {}), bibId: з.id }
      delete p.proxyGeo // гео было от прошлого прокси: новая страна выяснится первой же проверкой
    }
    this.сохранить()
  }

  /** Какие расширения выключены именно в этом профиле (пути). Хранится в профиле: это его свойство, а не общая настройка. */
  выключенныеРасширения(id: number): string[] {
    const p = this.найти(id)
    return Array.isArray(p?.rasshVykl) ? p!.rasshVykl.filter((п) => typeof п === 'string') : []
  }
  /** Закреплённые в шапке расширения этого профиля (id расширений). */
  закреплённыеРасширения(id: number): string[] {
    const p = this.найти(id)
    return Array.isArray(p?.rasshZakrep) ? p!.rasshZakrep.filter((и) => typeof и === 'string') : []
  }
  задатьЗакреплённыеРасширения(id: number, иды: string[]): void {
    const p = this.найти(id)
    if (!p) return
    // Потолок в шапке: больше восьми значков в неё просто не влезет, а молча терять закрепление нельзя — обрезаем явно.
    const чистые = [...new Set(иды.filter((и) => typeof и === 'string' && /^[a-z]{1,64}$/.test(и)))].slice(0, 8)
    if (чистые.length) p.rasshZakrep = чистые; else delete p.rasshZakrep
    this.сохранить()
  }
  задатьВыключенныеРасширения(id: number, пути: string[]): void {
    const p = this.найти(id)
    if (!p) return
    const чистые = пути.filter((п) => typeof п === 'string' && п).slice(0, 50)
    if (чистые.length) p.rasshVykl = чистые; else delete p.rasshVykl
    this.сохранить()
  }

  переименовать(id: number, name: string): void {
    const p = this.найти(id)
    if (p && name.trim()) { p.name = name.trim(); this.сохранить() }
  }

  // Список профилей изменился: создан, удалён, переименован, правлен. Подставляет index.ts, он рассылает об этом всем нашим
  // страницам. Без рассылки удалённый профиль пропадал только на той странице, где его удалили, а в другом окне, в меню и в
  // менеджере висел до перезагрузки — человек видел профиль, которого уже нет.
  приИзменении: (() => void) | null = null

  private сохранить(): void {
    writeFileSync(this.файл, JSON.stringify(this.список, null, 2))
    this.приИзменении?.()
  }
}