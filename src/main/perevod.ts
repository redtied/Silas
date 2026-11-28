// Перевод страницы. Кнопка в шапке переводит видимый текст активной вкладки и возвращает оригинал второй нажатием.
//
// ГЛАВНОЕ РЕШЕНИЕ — КУДА УХОДИТ ТЕКСТ, И ОНО ЕДИНСТВЕННОЕ ЧЕСТНОЕ ДЛЯ БРАУЗЕРА ПРИВАТНОСТИ.
// Перевод в принципе невозможен без того, чтобы текст страницы кто-то прочитал. Вариантов было три:
//   1) готовый бесплатный эндпоинт Google, как в Chrome, — то есть молча слать содержимое страниц человека в Google.
//      Для браузера, который продаётся как приватность, это прямое вранье покупателю. Забраковано;
//   2) перевод на устройстве — модели на сотни мегабайт и процессор, которого у нас нет (8 ГБ, i3). Вне проекта;
//   3) BYO-сервер: человек сам вписывает адрес своего (или выбранного им публичного) LibreTranslate, и текст уходит
//      ровно туда. Так же, как BYO-WireGuard в VPN и вход своим логином в панели ИИ, — то же правило во всём продукте.
// Выбран третий. Пока сервер не вписан, кнопка НИЧЕГО не отправляет: она объясняет, что нужно, и открывает настройки.
//
// ЧЕРЕЗ ПРОКСИ ПРОФИЛЯ. Запрос идёт сессией профиля, а не общей: иначе антидетект-профиль, сидящий через свой прокси,
// засветил бы домашний адрес на сервере перевода (и получил бы два разных адреса в одном сеансе работы).
//
// В СТРАНИЦЕ НЕ ОСТАЁТСЯ НИЧЕГО. Ни глобальных переменных, ни атрибутов-метчиков: глобальная переменная вроде
// window.__silasПеревод — это готовый признак, по которому сайт узнаёт наш браузер, а мы весь продукт строим на
// обратном. Поэтому текст собирается и подменяется ОДИНАКОВЫМ обходом DOM по индексу, а оригиналы лежат в main.
import { net, type Session, type WebContents } from 'electron'
import type { Настройки } from './settings'

const МАКС_УЗЛОВ = 400 // больше одной «страницы текста» переводить незачем: это уже книга, а не страница
const МАКС_ЗНАКОВ_ЗА_РАЗ = 4000
const ЖДАТЬ_МС = 20_000

/**
 * Собрать видимый текст страницы. Самодостаточная функция: уходит в executeJavaScript строкой, внешних переменных у
 * неё быть не может. Отбор узлов ДОЛЖЕН не зависеть от содержимого (только «есть непробельный знак»), иначе после
 * подмены тот же обход дал бы другой порядок, и возврат оригинала перепутал бы строки.
 */
function собратьТексты(предел: number): string[] {
  const плохие = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'CODE', 'PRE', 'SVG', 'CANVAS'])
  const вых: string[] = []
  if (!document.body) return вых
  const обход = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(n: Node): number {
      const p = (n as Text).parentElement
      if (!p || плохие.has(p.tagName.toUpperCase())) return NodeFilter.FILTER_REJECT
      return n.nodeValue && /\S/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
    },
  })
  while (обход.nextNode() && вых.length < предел) вых.push(обход.currentNode.nodeValue ?? '')
  return вых
}

/** Подставить тексты по индексу тем же обходом. Возвращает, сколько узлов заменено. */
function применитьТексты(тексты: Array<string | null>): number {
  const плохие = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'CODE', 'PRE', 'SVG', 'CANVAS'])
  if (!document.body) return 0
  const обход = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(n: Node): number {
      const p = (n as Text).parentElement
      if (!p || плохие.has(p.tagName.toUpperCase())) return NodeFilter.FILTER_REJECT
      return n.nodeValue && /\S/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
    },
  })
  let i = 0, сделано = 0
  while (обход.nextNode() && i < тексты.length) {
    const т = тексты[i++]
    if (т !== null && т !== undefined) { обход.currentNode.nodeValue = т; сделано++ }
  }
  return сделано
}

export class Перевод {
  // Оригиналы переведённых страниц: по id вкладки. Держим в main, а не в странице, чтобы в самой странице не
  // оставалось наших следов. Уходит при закрытии вкладки и при любом переходе (adres меняется — перевод теряет смысл).
  // Вместе с оригиналами храним АДРЕС: вкладка могла уйти на другую страницу, и подстановка «оригиналов» прошлой
  // страницы в новую просто перемешала бы ей текст. Сверяем адрес — не совпал, считаем, что переводить надо заново.
  private оригиналы = new Map<number, { url: string; тексты: string[] }>()

  constructor(private настройки: Настройки) {}

  /** Настроен ли сервер перевода. Нет — кнопка объяснит и отправит в настройки, но ничего не пошлёт. */
  настроен(): boolean { return !!this.настройки.получить().перевод?.сервер }

  переведена(wc: WebContents): boolean {
    const з = this.оригиналы.get(wc.id)
    return !!з && з.url === this.адрес(wc)
  }

  /** Вкладка закрылась: оригиналы прежней страницы больше не нужны. */
  забыть(id: number): void { this.оригиналы.delete(id) }

  private адрес(wc: WebContents): string { try { return wc.isDestroyed() ? '' : wc.getURL() } catch { return '' } }

  async переключить(wc: WebContents, ses: Session): Promise<{ ok: true; вернули?: true } | { ошибка: string } | { настроить: true }> {
    if (this.переведена(wc)) return this.вернуть(wc)
    this.оригиналы.delete(wc.id) // запись от прошлой страницы этой же вкладки
    if (!this.настроен()) return { настроить: true }
    return this.перевести(wc, ses)
  }

  private async вернуть(wc: WebContents): Promise<{ ok: true; вернули: true } | { ошибка: string }> {
    const было = this.оригиналы.get(wc.id)?.тексты ?? []
    this.оригиналы.delete(wc.id)
    try {
      await wc.executeJavaScript(`(${применитьТексты.toString()})(${JSON.stringify(было)})`, true)
      return { ok: true, вернули: true }
    } catch { return { ошибка: 'tr.pageGone' } }
  }

  private async перевести(wc: WebContents, ses: Session): Promise<{ ok: true } | { ошибка: string }> {
    const н = this.настройки.получить().перевод!
    let тексты: string[] = []
    try {
      const р = await wc.executeJavaScript(`(${собратьТексты.toString()})(${МАКС_УЗЛОВ})`, true)
      if (Array.isArray(р)) тексты = р.filter((с): с is string => typeof с === 'string')
    } catch { return { ошибка: 'tr.pageGone' } }
    if (!тексты.length) return { ошибка: 'tr.nothing' }

    // Режем на части по объёму: публичные сервера отказывают на больших телах, и лучше четыре запроса, чем ни один
    const части: string[][] = []
    let текущая: string[] = [], объём = 0
    for (const т of тексты) {
      if (текущая.length && объём + т.length > МАКС_ЗНАКОВ_ЗА_РАЗ) { части.push(текущая); текущая = []; объём = 0 }
      текущая.push(т); объём += т.length
    }
    if (текущая.length) части.push(текущая)

    const переведено: Array<string | null> = []
    for (const ч of части) {
      const р = await this.запрос(ses, н, ч)
      if ('ошибка' in р) return р
      // Сервер может вернуть меньше строк, чем дали: недостающие оставляем как есть (null = не трогать узел)
      for (let i = 0; i < ч.length; i++) переведено.push(typeof р.строки[i] === 'string' ? р.строки[i] : null)
    }
    if (!переведено.some((с) => с !== null)) return { ошибка: 'tr.empty' }

    this.оригиналы.set(wc.id, { url: this.адрес(wc), тексты })
    try {
      await wc.executeJavaScript(`(${применитьТексты.toString()})(${JSON.stringify(переведено)})`, true)
    } catch { this.оригиналы.delete(wc.id); return { ошибка: 'tr.pageGone' } }
    return { ok: true }
  }

  /**
   * Запрос к серверу перевода (протокол LibreTranslate: POST /translate). Идёт СЕССИЕЙ ПРОФИЛЯ — значит, через его
   * прокси. Ключ (если сервер его требует) уходит только туда и в странице не появляется.
   */
  private запрос(ses: Session, н: { сервер: string; ключ?: string; язык: string }, строки: string[]): Promise<{ строки: string[] } | { ошибка: string }> {
    let url = ''
    try {
      const u = new URL(н.сервер)
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return Promise.resolve({ ошибка: 'tr.badServer' })
      url = u.origin + (u.pathname.replace(/\/+$/, '') || '') + '/translate'
    } catch { return Promise.resolve({ ошибка: 'tr.badServer' }) }

    const тело = JSON.stringify({ q: строки, source: 'auto', target: н.язык || 'ru', format: 'text', ...(н.ключ ? { api_key: н.ключ } : {}) })
    return new Promise((готово) => {
      let закрыто = false
      const кончить = (р: { строки: string[] } | { ошибка: string }) => { if (!закрыто) { закрыто = true; готово(р) } }
      const зап = net.request({ method: 'POST', url, session: ses, useSessionCookies: false })
      зап.setHeader('Content-Type', 'application/json')
      const таймер = setTimeout(() => { try { зап.abort() } catch { /* уже */ } кончить({ ошибка: 'tr.noAnswer' }) }, ЖДАТЬ_МС)
      таймер.unref?.()
      зап.on('response', (о) => {
        const куски: Buffer[] = []
        о.on('data', (д) => { if (куски.reduce((с, к) => с + к.length, 0) < 2_000_000) куски.push(д) })
        о.on('end', () => {
          clearTimeout(таймер)
          if (о.statusCode < 200 || о.statusCode >= 300) { кончить({ ошибка: о.statusCode === 403 || о.statusCode === 401 ? 'tr.needKey' : 'tr.serverSaidNo' }); return }
          try {
            const j = JSON.parse(Buffer.concat(куски).toString('utf8')) as { translatedText?: unknown }
            const т = j.translatedText
            // LibreTranslate на массив отвечает массивом, на одну строку — строкой
            const вых = Array.isArray(т) ? т.map((с) => (typeof с === 'string' ? с : '')) : typeof т === 'string' ? [т] : []
            кончить(вых.length ? { строки: вых } : { ошибка: 'tr.badAnswer' })
          } catch { кончить({ ошибка: 'tr.badAnswer' }) }
        })
        о.on('error', () => { clearTimeout(таймер); кончить({ ошибка: 'tr.noAnswer' }) })
      })
      зап.on('error', () => { clearTimeout(таймер); кончить({ ошибка: 'tr.noServer' }) })
      зап.write(тело)
      зап.end()
    })
  }
}
