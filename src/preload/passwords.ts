// Менеджер паролей со стороны страницы. Живёт в preload (изолированный мир), поэтому сайт его функций не видит и позвать
// не может: у страницы нет ни моста, ни ipcRenderer. Решает всё main (main/passwords.ts), здесь только две простые работы —
// заметить введённую пару «логин + пароль» и подставить сохранённую.
//
// ПОЧЕМУ НЕ ТОЛЬКО submit. Половина сайтов входит без отправки формы: кнопка, fetch, переход. Поэтому пару мы собираем
// ещё и по нажатию на кнопку, похожую на вход, и при уходе со страницы. Повторно про одну и ту же пару не спрашиваем.
//
// ПАРОЛЬ НИКУДА БОЛЬШЕ НЕ УХОДИТ. Он отправляется одним каналом в main и там либо получает согласие человека, либо
// выбрасывается. Ни в консоль, ни в window, ни в другие каналы он не попадает.
import type { IpcRenderer } from 'electron'

const ХОРОШИЕ_ТИПЫ = new Set(['text', 'email', 'tel', 'username', ''])

const видимое = (э: HTMLElement): boolean => {
  const r = э.getBoundingClientRect()
  if (r.width < 2 || r.height < 2) return false
  const s = getComputedStyle(э)
  return s.visibility !== 'hidden' && s.display !== 'none'
}

/** Поле логина для этого поля пароля: ближайшее текстовое ПЕРЕД ним в том же контейнере (как это делает хром). */
function полеЛогина(пароль: HTMLInputElement): HTMLInputElement | null {
  const корень: ParentNode = пароль.form ?? document
  const все = [...корень.querySelectorAll('input')] as HTMLInputElement[]
  const i = все.indexOf(пароль)
  for (let j = (i < 0 ? все.length : i) - 1; j >= 0; j--) {
    const п = все[j]
    if (п.type === 'password') break // два пароля рядом — это смена пароля, логина между ними нет
    if (ХОРОШИЕ_ТИПЫ.has(п.type) && п.value.trim() && видимое(п)) return п
  }
  // Логина перед паролем нет (бывает: сначала спросили почту, на втором шаге пароль) — ищем после
  for (let j = (i < 0 ? -1 : i) + 1; j < все.length; j++) {
    const п = все[j]
    if (ХОРОШИЕ_ТИПЫ.has(п.type) && п.value.trim() && видимое(п)) return п
  }
  return null
}

const ПОХОЖЕ_НА_ВХОД = /(вой|вход|логин|log\s?in|sign\s?in|submit|continue|продолж|далее|next)/i

export function подключитьПароли(ipcRenderer: IpcRenderer, каналПредложить: string, каналДляСтраницы: string, каналПодставить: string, каналСпроситьВыбор: string): void {
  const спрошено = new Set<string>()

  function предложить(): void {
    const пароли = ([...document.querySelectorAll('input[type=password]')] as HTMLInputElement[]).filter((п) => п.value && видимое(п))
    if (пароли.length !== 1) return // ни одного или это форма смены пароля: там спрашивать не о чем
    const п = пароли[0]
    const л = полеЛогина(п)
    const логин = л?.value.trim() ?? ''
    const ключ = логин + '\u0000' + п.value
    if (спрошено.has(ключ)) return
    спрошено.add(ключ)
    ipcRenderer.send(каналПредложить, логин, п.value)
  }

  // submit — основной путь; остальные два добирают сайты, которые входят без формы
  document.addEventListener('submit', () => предложить(), true)
  document.addEventListener('click', (e) => {
    const э = e.target as HTMLElement | null
    const к = э?.closest?.('button, input[type=submit], [role=button], a')
    if (!к) return
    const текст = (к.textContent || (к as HTMLInputElement).value || к.getAttribute('aria-label') || '').slice(0, 60)
    if (ПОХОЖЕ_НА_ВХОД.test(текст)) setTimeout(предложить, 250) // после нажатия поля ещё заполнены
  }, true)
  // Enter в поле пароля — тот же вход
  document.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') setTimeout(предложить, 250) }, true)
  window.addEventListener('pagehide', () => предложить())

  // --- автозаполнение ---
  let ждёмТычок = false // на этом сайте логинов несколько: спросим, какой подставить, когда человек ткнёт в поле

  async function заполнить(): Promise<void> {
    type Ответ = { login?: string; пароль?: string; несколько?: boolean } | null
    let з: Ответ = null
    try { з = (await ipcRenderer.invoke(каналДляСтраницы)) as Ответ } catch { return }
    // Логинов несколько — плашку не показываем, пока человек не полез во вход: иначе она всплывала бы на каждом заходе
    if (з?.несколько) { ждёмТычок = true; следитьЗаПолем(); return }
    подставить(з && з.пароль ? { login: з.login ?? '', пароль: з.пароль } : null)
  }

  // Поля могут появиться позже, поэтому слушаем на документе, а не на самих полях.
  // Три события, а не одно: щелчок мышью, установка фокуса (с клавиатуры или сайтом) и первое нажатие клавиши.
  // На сайтах, где во вход ведёт своя кнопка, фокус ставит скрипт — одного click было бы мало.
  let следим = false
  function следитьЗаПолем(): void {
    if (!ждёмТычок || следим) return
    следим = true
    const тычок = (e: Event) => {
      const э = e.target as HTMLElement | null
      if (!(э instanceof HTMLInputElement)) return
      if (э.type !== 'password' && !ХОРОШИЕ_ТИПЫ.has(э.type)) return
      if (!ждёмТычок) return
      ждёмТычок = false
      for (const имя of ['focusin', 'click', 'keydown']) document.removeEventListener(имя, тычок, true)
      ipcRenderer.send(каналСпроситьВыбор)
    }
    for (const имя of ['focusin', 'click', 'keydown']) document.addEventListener(имя, тычок, true)
  }

  // Логинов на сайте было несколько, человек выбрал один в плашке шапки — main присылает его сюда.
  // Прислать такое может только main (канал в изолированном мире, сайту он недоступен).
  ipcRenderer.on(каналПодставить, (_e, з: { login: string; пароль: string } | null) => подставить(з))

  function подставить(з: { login: string; пароль: string } | null): void {
    if (!з || !з.пароль) return
    const пароли = ([...document.querySelectorAll('input[type=password]')] as HTMLInputElement[]).filter(видимое)
    const п = пароли[0]
    if (!п || п.value) return // человек уже что-то набрал — не перебиваем
    const л = полеЛогина(п) ?? (() => {
      const корень: ParentNode = п.form ?? document
      const все = [...корень.querySelectorAll('input')] as HTMLInputElement[]
      return все.slice(0, Math.max(0, все.indexOf(п))).reverse().find((x) => ХОРОШИЕ_ТИПЫ.has(x.type) && видимое(x)) ?? null
    })()
    // Значение ставим через нативный сеттер и шлём input/change: иначе React и Vue не замечают подстановку и считают поле пустым
    поставить(п, з.пароль)
    if (л && !л.value && з.login) поставить(л, з.login)
    // Пометка на будущее: пару, которую подставили сами, второй раз предлагать к сохранению незачем
    спрошено.add((з.login || '') + '\u0000' + з.пароль)
  }
  function поставить(поле: HTMLInputElement, значение: string): void {
    const сеттер = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    if (сеттер) сеттер.call(поле, значение); else поле.value = значение
    поле.dispatchEvent(new Event('input', { bubbles: true }))
    поле.dispatchEvent(new Event('change', { bubbles: true }))
  }

  const старт = () => { void заполнить() }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', старт, { once: true })
  else старт()
  // Поля часто появляются позже (вход рисуется скриптом). Смотрим ещё дважды, а не держим наблюдателя: MutationObserver на
  // всю страницу на слабой машине стоит дороже, чем две отложенные попытки.
  setTimeout(старт, 1200)
  setTimeout(старт, 3500)
}
