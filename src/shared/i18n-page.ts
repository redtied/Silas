// Тот же словарь для статических страниц каталога startpage (они без бандлера): собирается в dist/startpage/i18n.js, глобальная слово().
import { слово, ЯЗЫК_ИНТЕРФЕЙСА } from './i18n'
;(globalThis as unknown as { слово: typeof слово }).слово = слово

// Статичная разметка (заголовки, подписи кнопок, <title>) не может звать слово() сама, а ставить каждую надпись из JS
// значит плодить по строке кода на кусок разметки. Поэтому надпись помечается атрибутом, а проход ниже подставляет
// перевод. Скрипт стоит в конце <body> перед остальными: к его запуску вся разметка выше уже разобрана, а код
// страниц ещё ничего не нарисовал и не успеет показать русский текст при английском интерфейсе.
//   data-t="ключ"       — textContent (годится и для <title>)
//   data-t-html="ключ"  — innerHTML: только для строк НАШЕГО словаря с разметкой; данных человека сюда не кладём
//   data-t-ph / data-t-title / data-t-aria — placeholder, title, aria-label
function подставить(): void {
  const д = document
  д.documentElement.lang = ЯЗЫК_ИНТЕРФЕЙСА()
  for (const [атр, как] of [
    ['data-t', (э: Element, с: string) => { э.textContent = с }],
    ['data-t-html', (э: Element, с: string) => { э.innerHTML = с }],
    ['data-t-ph', (э: Element, с: string) => э.setAttribute('placeholder', с)],
    ['data-t-title', (э: Element, с: string) => э.setAttribute('title', с)],
    ['data-t-aria', (э: Element, с: string) => э.setAttribute('aria-label', с)],
  ] as const) {
    for (const э of д.querySelectorAll(`[${атр}]`)) как(э, слово(э.getAttribute(атр) || ''))
  }
}
подставить()
