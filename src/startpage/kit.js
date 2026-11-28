// Общее для страниц-оверлеев (settings.html — настройки приложения, profile.html — панель профиля): мост и строители разметки.
// Каждая страница сама определяет отметить(): что делать, когда поле изменили (панель профиля показывает «Сохранить»).
const мост = window.silasStart

// ---- строители разметки (всё через textContent, ничего из данных не попадает в innerHTML)
function блок(заг, опис, ...дети) {
  const b = элем('div', 'blok')
  if (заг) b.append(элем('h3', '', заг))
  if (опис) b.append(элем('p', 'opis', опис))
  b.append(...дети.flat().filter(Boolean))
  return b
}
function строка(имя, пояснение, ...контролы) {
  const s = элем('div', 'stroka'), л = элем('div', 'levo')
  л.append(элем('div', 'nm', имя)); if (пояснение) л.append(элем('div', 'pod', пояснение))
  s.append(л, ...контролы.flat().filter(Boolean))
  return s
}
function поле(значение, при, { ширина = 240, тип = 'text', placeholder = '', max } = {}) {
  const i = элем('input', 'pole'); i.type = тип; i.value = значение ?? ''; i.placeholder = placeholder; i.style.width = typeof ширина === 'number' ? ширина + 'px' : ширина
  i.spellcheck = false; i.autocomplete = 'off'; if (max) i.maxLength = max
  i.addEventListener('input', () => { при(i.value); отметить() })
  return i
}
// Кнопка-значок: inline-SVG вместо символа (↑ ↓ ↺ × — шрифтовые глифы, на разных шрифтах разные); подпись — в aria-label и в подсказку при наведении
function кнопкаИкона(путь, подпись, при, класс = '') { const b = элем('button', 'knopka ikona ' + класс); b.type = 'button'; b.append(svg(путь, 14, 2)); b.setAttribute('aria-label', подпись); b.dataset.tip = подпись; b.onclick = при; return b }
const ИКОНА = { вверх: 'M12 19V5M6 11l6-6 6 6', вниз: 'M12 5v14M6 13l6 6 6-6', вернуть: 'M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4' }
function кнопка(текст, при, класс = '') { const b = элем('button', 'knopka ' + класс, текст); b.type = 'button'; b.onclick = при; return b }

// ---- иконки разделов
const ПУТИ = {
  akkaunt: 'M12 11.4a3.4 3.4 0 1 0 0-6.8 3.4 3.4 0 0 0 0 6.8zM5 20c.7-3.6 3.5-5.4 7-5.4s6.3 1.8 7 5.4',
  otpechatok: 'M12 4a6 6 0 0 0-6 6v3M12 4a6 6 0 0 1 6 6v6M9 10a3 3 0 0 1 6 0v8M12 10v9M6 17v2',
  set: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM4 12h16M12 4c2.2 2.3 2.2 13.7 0 16M12 4c-2.2 2.3-2.2 13.7 0 16',
  akkaunty: 'M12 11.4a3.4 3.4 0 1 0 0-6.8 3.4 3.4 0 0 0 0 6.8zM5 20c.7-3.6 3.5-5.4 7-5.4s6.3 1.8 7 5.4',
  o: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 11v5M12 8v.01',
  povedenie: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2',
  kopii: 'M12 4v10M8 10l4 4 4-4M5 18h14',
  klavishi: 'M3.5 7.5h17v9h-17zM7 11h.01M10.5 11h.01M14 11h.01M17.5 11h.01M8 14h8',
  sajty: 'M4 6h7v5H4zM13 13h7v5h-7zM11 8.5h2.5V15M13.5 15.5H13',
  poisk: 'M11 4.6a6.4 6.4 0 1 0 0 12.8 6.4 6.4 0 0 0 0-12.8zM16 16l4 4',
  privat: 'M12 3.5 5 6.5v5c0 4.4 3 7.7 7 9 4-1.3 7-4.6 7-9v-5l-7-3z',
  biblio: 'M5.5 5h13a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM5.5 13h13a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2z',
  vid: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 4a8 8 0 0 1 0 16z',
  pro: 'M12 3.5 14.3 9l5.7.4-4.4 3.8 1.4 5.6L12 15.8 7 18.8l1.4-5.6L4 9.4 9.7 9 12 3.5z',
  // Расширения: модуль, который вставляется в браузер — блок с двумя выводами слева. Пазл в линиях на 16 px превращается в кашу.
  rasshireniya: 'M9 6h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9V6zM9 9.5H4M9 14.5H4',
  // Импорт профилей: стрелка внутрь коробки — «переехать сюда»
  importprofiley: 'M12 4v9M8.5 9.5l3.5 3.5 3.5-3.5M5 16v3h14v-3',
}

