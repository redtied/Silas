// Расширения Chrome в профилях. Нужны ради кошельков: MetaMask, Phantom и прочие — это расширения, и своего кошелька мы не пишем
// (хранить чужие сиды — другой уровень ответственности, чем прятать отпечаток).
//
// ЧТО ПРОВЕРЕНО ОПЫТОМ (Electron 45.3.2, свой пробник по манифесту v3, 20.11.2026) — не по документации:
//   работает: сервис-воркер как фон, chrome.runtime (sendMessage, ДОЛГИЕ порты connect/onConnect), chrome.storage.local
//   и .session, chrome.tabs.query/sendMessage, chrome.action.setBadgeText, впрыск в ГЛАВНЫЙ мир страницы (world: MAIN),
//   собственные страницы расширения (chrome-extension://…/popup.html) со своими chrome.* и портом к воркеру;
//   НЕ работает: chrome.windows.create, chrome.alarms, chrome.notifications, chrome.idle, chrome.scripting,
//   chrome.webRequest, chrome.offscreen.
// Отсюда честная граница для кошельков: встроиться в страницу и держать сейф они смогут, а СВОЁ окно подтверждения открыть
// нет — его открывает chrome.windows.create. Значит, окно подтверждения обязаны открывать мы сами (панелью), иначе подпись
// транзакции повиснет. Пока панели нет, об этом сказано прямо на экране настроек.
//
// Грабли Electron, обе проверены: распакованные папки, .crx не берёт; загружать надо на КАЖДЫЙ запуск (расширения не
// запоминаются) и только в постоянную партицию (в память — ошибка). Наши профили как раз постоянные.
import { app, dialog, session, type BaseWindow, type Session } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Настройки } from './settings'
import { слово } from '../shared/i18n'

/** Расширение, загруженное в партицию, и адрес его собственной страницы (пусто — своей страницы у него нет). */
export interface СтраницаРасширения { ид: string; имя: string; адрес: string; значок: string; преграда: string }

/**
 * ЧТО В ЭТОМ ДВИЖКЕ РАСШИРЕНИЕ НЕ СМОЖЕТ — проверено живьём на Phantom 26.42 (27.11.2026), и сначала на ГОЛОМ
 * Electron, без единой строчки Silas, чтобы не чинить чужое в своём коде.
 *
 *  1. Служебный воркер как ES-МОДУЛЬ ("background": { "type": "module" }) не регистрируется вообще:
 *     «Service worker registration failed. Status code: 15». Тот же манифест с ОБЫЧНЫМ воркером поднимается и
 *     отвечает на сообщения — значит, дело именно в модуле. У Phantom воркер модульный, 57 статических импортов по
 *     кускам; переписать его за него мы не можем и не будем: это кошелёк, а не наша игрушка.
 *  2. Прав, которых Electron не знает, он не даёт: на загрузке честно пишет «Permission 'identity' is unknown».
 *     Phantom на запуске зовёт chrome.identity.getRedirectURL() — исключение валит сборку интерфейса, и popup
 *     остаётся пустым прямоугольником. Самое простое из identity мы дописываем сами (preload/page.ts), но весь
 *     разум кошелька всё равно живёт в воркере из пункта 1.
 *
 * Поэтому: такие расширения мы не делаем вид, что открываем. Браузер говорит, чего именно не хватает, — это
 * правило проекта («не работает — сказать прямо»), и человеку сразу понятно, что чинить нечего.
 */
const ПРАВА_ЭЛЕКТРОНА = new Set([
  'activeTab', 'alarms', 'clipboardRead', 'clipboardWrite', 'contextMenus', 'cookies', 'declarativeNetRequest',
  'declarativeNetRequestFeedback', 'declarativeNetRequestWithHostAccess', 'management', 'scripting', 'storage',
  'tabs', 'unlimitedStorage', 'webNavigation', 'webRequest', 'webRequestBlocking',
])

export interface ЗаписьРасширения {
  путь: string
  имя: string
  версия: string
  /** Пустая строка — загрузилось; иначе текст, почему нет (папки нет, манифест битый, Electron отказался). */
  беда: string
  /** Манифест v2 Chrome уже не принимает, и у нас он тоже скорее мусор, чем расширение. */
  манифест: number
  /** Чего этому расширению не хватит в этом движке (ключ словаря, после `|` — подробности). Пусто — всё при нём. */
  преграда: string
}

export class Расширения {
  private загружено = new WeakSet<Session>()
  private состояние = new Map<string, ЗаписьРасширения>() // путь → что с ним
  приИзменении: (() => void) | null = null

  constructor(private настройки: Настройки) {}

  /** Пути, которые человек добавил. Хранятся в общих настройках, а не рядом с профилем: расширение ставится на браузер. */
  пути(): string[] { return this.настройки.получить().расширения ?? [] }

  /**
   * Что РЕАЛЬНО загружено в эту партицию и какую страницу у него открывать панелью (main/ext-panel.ts).
   * Порядок поиска страницы — как в хроме: всплывающее окно кнопки, потом страница настроек. Нет ни той, ни другой —
   * открывать нечего, и мы скажем это прямо, а не покажем пустоту.
   */
  страницы(ses: Session): СтраницаРасширения[] {
    let список: Electron.Extension[] = []
    try { список = ses.extensions.getAllExtensions() } catch { return [] }
    return список.map((р) => {
      const м = (р.manifest ?? {}) as { action?: { default_popup?: string }; browser_action?: { default_popup?: string }; options_ui?: { page?: string }; options_page?: string }
      const стр = м.action?.default_popup ?? м.browser_action?.default_popup ?? м.options_ui?.page ?? м.options_page ?? ''
      return {
        ид: р.id, имя: р.name || р.id.slice(0, 8),
        адрес: стр ? `chrome-extension://${р.id}/${стр.replace(/^\//, '')}` : '',
        значок: this.значок(р), преграда: преградаПоМанифесту(р.manifest as Record<string, unknown>),
      }
    })
  }

  // --- Значок расширения для шапки ---
  // Берём НАСТОЯЩУЮ иконку из манифеста, как в Chrome: своя заглушка на все расширения превратила бы ряд кнопок в ряд
  // одинаковых квадратов, по которым ничего не найти. Файл читаем один раз на расширение и держим data-адресом:
  // шапка — отдельный процесс, и отдать ей путь на диске нельзя, а по chrome-extension:// она ходить не может.
  private значки = new Map<string, string>()
  private значок(р: Electron.Extension): string {
    const готов = this.значки.get(р.id)
    if (готов !== undefined) return готов
    let итог = ''
    try {
      const м = (р.manifest ?? {}) as { icons?: Record<string, string>; action?: { default_icon?: string | Record<string, string> }; browser_action?: { default_icon?: string | Record<string, string> } }
      const ди = м.action?.default_icon ?? м.browser_action?.default_icon
      const набор: Record<string, string> = { ...(м.icons ?? {}), ...(typeof ди === 'object' ? ди : {}), ...(typeof ди === 'string' ? { 32: ди } : {}) }
      // Ближайший к 32: мельче мылится на экране с масштабом, крупнее незачем тащить в data-адрес
      const размеры = Object.keys(набор).map(Number).filter((n) => Number.isFinite(n) && n > 0).sort((a, b) => Math.abs(a - 32) - Math.abs(b - 32))
      const файл = размеры.length ? набор[String(размеры[0])] : ''
      if (файл) {
        const путь = join(р.path, файл.replace(/^\//, ''))
        if (existsSync(путь)) {
          const тип = путь.endsWith('.svg') ? 'image/svg+xml' : путь.endsWith('.webp') ? 'image/webp' : путь.endsWith('.jpg') || путь.endsWith('.jpeg') ? 'image/jpeg' : 'image/png'
          итог = `data:${тип};base64,${readFileSync(путь).toString('base64')}`
        }
      }
    } catch { /* нет иконки — шапка нарисует первую букву имени */ }
    this.значки.set(р.id, итог)
    return итог
  }

  /** Прочитать имя и версию из манифеста, не загружая расширение (для экрана настроек, когда загрузка ещё не нужна). */
  private изМанифеста(путь: string): ЗаписьРасширения {
    const м = join(путь, 'manifest.json')
    if (!existsSync(м)) return { путь, имя: путь.split(/[\\/]/).pop() ?? путь, версия: '', беда: слово('m.extensions.netManifestJson'), манифест: 0, преграда: '' }
    try {
      const j = JSON.parse(readFileSync(м, 'utf8')) as { name?: string; version?: string; manifest_version?: number }
      return {
        путь, имя: String(j.name ?? '').slice(0, 60) || (путь.split(/[\\/]/).pop() ?? путь),
        версия: String(j.version ?? '').slice(0, 20), беда: '', манифест: Number(j.manifest_version) || 0,
        преграда: преградаПоМанифесту(j as Record<string, unknown>),
      }
    } catch {
      return { путь, имя: путь.split(/[\\/]/).pop() ?? путь, версия: '', беда: слово('m.extensions.manifestNeChitaetsya'), манифест: 0, преграда: '' }
    }
  }

  список(): ЗаписьРасширения[] {
    return this.пути().map((п) => this.состояние.get(п) ?? this.изМанифеста(п))
  }

  /**
   * Загрузить все расширения в сессию профиля. Зовётся при подъёме первой вкладки профиля — как и блокировщик.
   * Ошибка одного расширения не мешает остальным и не мешает вкладке открыться: браузер без расширения работает, а
   * без вкладки — нет.
   */
  подключить(ses: Session, профиль = 0): void {
    if (this.загружено.has(ses)) return
    const выкл = профиль ? this.выключенныеВПрофиле(профиль) : []
    const пути = this.пути().filter((п) => !выкл.some((в) => нормПуть(в) === нормПуть(п)))
    if (!пути.length) return
    this.загружено.add(ses)
    void (async () => {
      for (const путь of пути) {
        const зап = this.изМанифеста(путь)
        if (зап.беда) { this.состояние.set(путь, зап); continue }
        try {
          this.выгрузитьПоПути(ses, путь)
          const р = await ses.extensions.loadExtension(путь)
          this.состояние.set(путь, { ...зап, имя: р.name || зап.имя, версия: р.version || зап.версия, манифест: Number((р.manifest as { manifest_version?: number })?.manifest_version) || зап.манифест, беда: '' })
        } catch (e) {
          const текст = e instanceof Error ? e.message : слово('m.extensions.neZagruzilos')
          console.error('[расширения] не загрузилось:', путь, текст)
          this.состояние.set(путь, { ...зап, беда: текст.slice(0, 160) })
        }
      }
      this.приИзменении?.()
    })()
  }

  /** Добавить распакованную папку. Окно нужно для диалога: без него он открывается не над браузером. */
  async добавить(окно?: BaseWindow): Promise<ЗаписьРасширения | { ошибка: string }> {
    const р = await (окно ? dialog.showOpenDialog(окно, { properties: ['openDirectory'], title: слово('m.extensions.papkaRaspakovannogoRasshireniy') }) : dialog.showOpenDialog({ properties: ['openDirectory'] }))
    if (р.canceled || !р.filePaths[0]) return { ошибка: 'otmena' }
    const путь = р.filePaths[0]
    const зап = this.изМанифеста(путь)
    if (зап.беда) return { ошибка: зап.беда }
    // Манифест v2 Chrome больше не принимает, и Electron его поддерживает ровно настолько же плохо: лучше сказать сразу,
    // чем оставить человека с «поставил, а не работает».
    if (зап.манифест !== 3) return { ошибка: слово('m.extensions.manifestVersiya', { v: String(зап.манифест || '?') }) }
    const было = this.пути()
    if (было.includes(путь)) return { ошибка: слово('m.extensions.uzheDobavleno') }
    if (было.length >= 20) return { ошибка: слово('m.extensions.bolsheDvadtsatiNeBerem') }
    this.настройки.задать({ расширения: [...было, путь] })
    this.состояние.set(путь, зап)
    this.приИзменении?.()
    return зап
  }

  /**
   * Убрать расширение. Из УЖЕ поднятых сессий снимаем сразу, чтобы не ждать перезапуска: расширение видит всё, что
   * происходит в профиле, и «уберу, когда перезапустится» для него плохой ответ.
   */
  убрать(путь: string): void {
    this.настройки.задать({ расширения: this.пути().filter((п) => п !== путь) })
    this.состояние.delete(путь)
    for (const p of this.профилиСПартициями()) {
      const ses = session.fromPartition(`persist:profile-${p}`)
      for (const р of ses.extensions.getAllExtensions()) {
        // Сверяем по пути установки: имя и id могут совпасть у двух копий одной папки
        if ((р as { path?: string }).path && нормПуть((р as { path?: string }).path as string) === нормПуть(путь)) {
          try { ses.extensions.removeExtension(р.id) } catch { /* сессия уже закрыта */ }
        }
      }
    }
    this.приИзменении?.()
  }

  /**
   * Включить или выключить расширение В ОДНОМ профиле. Перезапуска профиля не требует: в Electron проверено, что
   * removeExtension и loadExtension на живой сессии работают — ими же мы снимаем расширение при удалении.
   * Иначе пришлось бы перезагружать все вкладки профиля из-за одной галочки.
   */
  // loadExtension для уже загруженного расширения бросает ошибку (повторное включение, перезагрузка после правки кода),
  // поэтому старую копию с тем же путём выгружаем заранее
  private выгрузитьПоПути(ses: Electron.Session, путь: string): void {
    for (const р of ses.extensions.getAllExtensions()) {
      const п = (р as { path?: string }).path
      if (п && нормПуть(п) === нормПуть(путь)) { try { ses.extensions.removeExtension(р.id) } catch { /* уже выгружено */ } }
    }
  }
  async вПрофиле(профиль: number, путь: string, включить: boolean): Promise<void> {
    if (!профиль || !this.пути().some((п) => нормПуть(п) === нормПуть(путь))) return
    const было = this.выключенныеВПрофиле(профиль).filter((п) => нормПуть(п) !== нормПуть(путь))
    this.задатьВыключенные(профиль, включить ? было : [...было, путь])
    const ses = session.fromPartition(`persist:profile-${профиль}`)
    if (включить) {
      // В сессию, которая расширения ещё не поднимала, грузить рано: это сделает подключить() при первой вкладке
      if (!this.загружено.has(ses)) return
      try { this.выгрузитьПоПути(ses, путь); await ses.extensions.loadExtension(путь) } catch (e) { console.error('[расширения] включить в профиле не вышло:', путь, e instanceof Error ? e.message : e) }
    } else {
      for (const р of ses.extensions.getAllExtensions()) {
        const п = (р as { path?: string }).path
        if (п && нормПуть(п) === нормПуть(путь)) { try { ses.extensions.removeExtension(р.id) } catch { /* сессия уже закрыта */ } }
      }
    }
    this.приИзменении?.()
  }

  // Какие партиции могли уже поднять расширения. Берём из настроек профилей не мы, а тот, кто нас создал, поэтому
  // список профилей приходит снаружи: подставляется в index.ts.
  профилиСПартициями: () => number[] = () => []
  // Выключенные в профиле пути живут в самом профиле (profiles.json), а не в общих настройках: это свойство профиля.
  // Доступ к списку профилей тоже подставляется снаружи — здесь мы не хотим знать про их хранилище.
  выключенныеВПрофиле: (профиль: number) => string[] = () => []
  задатьВыключенные: (профиль: number, пути: string[]) => void = () => {}
}

const нормПуть = (п: string) => п.replace(/[\\/]+$/, '').toLowerCase()

/**
 * Чего этому расширению здесь не хватит. Пусто — преград нет. Строка — ключ словаря и, через `|`, подробности.
 * Считаем по манифесту, а не по тому, «сломалось или нет»: сказать заранее честнее, чем показать пустое окно.
 */
export function преградаПоМанифесту(м: Record<string, unknown> | undefined): string {
  if (!м) return ''
  const фон = м.background as { service_worker?: string; type?: string } | undefined
  if (фон?.service_worker && фон.type === 'module') return 'ext.beda.swModule'
  const права = Array.isArray(м.permissions) ? (м.permissions as unknown[]).map(String) : []
  const чужие = права.filter((п) => !ПРАВА_ЭЛЕКТРОНА.has(п))
  // Пропущенное право ломает не всякое расширение: многие проверяют наличие API и обходятся. Поэтому это
  // предупреждение со списком, а не приговор, — и решает человек, пользоваться им или нет.
  return чужие.length ? 'ext.beda.prava|' + чужие.slice(0, 6).join(', ') : ''
}
export const папкаРасширений = (): string => join(app.getPath('userData'), 'extensions')
