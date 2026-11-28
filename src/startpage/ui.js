// Общие мелочи внутренних страниц (стартовая и окно настроек). Нужен color.js (метка профиля).
// Всё, что вводит человек, кладём через textContent/value/атрибуты — никогда не innerHTML.
const $ = (id) => document.getElementById(id)
function элем(тег, класс, текст) {
  const e = document.createElement(тег)
  if (класс) e.className = класс
  if (текст !== undefined) e.textContent = текст
  return e
}
// База координат нужна параметром: часть наших значков нарисована в сетке 16×16 (шапка панели, чат), и в поле 24×24
// они оказывались втрое мельче и в левом верхнем углу — на снимке это выглядело как грязь, а не как кнопки.
const svg = (путь, размер = 14, толщина = 1.8, поле = 24) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  s.setAttribute('viewBox', `0 0 ${поле} ${поле}`); s.setAttribute('width', размер); s.setAttribute('height', размер); s.setAttribute('fill', 'none')
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  p.setAttribute('d', путь); p.setAttribute('stroke', 'currentColor'); p.setAttribute('stroke-width', толщина); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round')
  s.append(p)
  return s
}
const ШЕВРОН = 'M6 9l6 6 6-6'

// Метка профиля: заливка по типу в <i>, кромка и свечение ВСЕГДА цветом (видимый) — и при картинке тоже. Буквы нет.
function оформитьАву(el, метка, url, размер) {
  const м = чистаяМетка(метка, { cvet: ПРЕСЕТЫ[0], tip: 'solid' })
  el.className = 'ava'; el.replaceChildren()
  el.style.setProperty('--kromka', видимый(м.cvet)); el.style.setProperty('--zalivka', заливка(м.cvet, м.tip, м.alpha))
  if (размер) el.style.setProperty('--s', размер + 'px')
  el.append(document.createElement('i'))
  if (url) { const im = document.createElement('img'); im.alt = ''; im.src = url; el.append(im) }
  return el
}
// Имя файла из JSON не доверяем: только [\w-]+.png — нельзя вывести путь за каталог картинок
const урлАвы = (база, файл) => (файл && /^[\w-]+\.png$/.test(файл) ? база + файл : '')

// --- Выпадающий список (кнопка + список) вместо нативного <select>. Список position:fixed от кнопки: тело окна скроллится
// и обрезало бы выпадашку у нижнего края. Возвращает { el, set(значение), get() }.
let открытый = null
function закрытьСписок() {
  if (!открытый) return
  открытый.classList.remove('open')
  const сп = открытый.__список
  // Список на время показа живёт в body (см. ниже, почему) — возвращаем его домой, иначе второй показ не найдёт его
  if (сп) { сп.classList.remove('open'); if (сп.parentElement !== открытый) открытый.append(сп) }
  открытый = null
}
// «Щёлкнули мимо» — это мимо И кнопки, И самого списка: список теперь живёт в body, и проверка только по .dd
// закрывала бы его раньше, чем нажатие дойдёт до пункта (пункт перестал бы выбираться вовсе)
const вНашем = (ц) => !!открытый && ц instanceof Node && (открытый.contains(ц) || !!открытый.__список?.contains(ц))
document.addEventListener('mousedown', (e) => { if (открытый && !вНашем(e.target)) закрытьСписок() })
// Escape закрывает сначала список, а не всё окно (capture + stopImmediatePropagation опережает общий обработчик)
addEventListener('keydown', (e) => { if (e.key === 'Escape' && открытый) { закрытьСписок(); e.stopImmediatePropagation() } }, true)
// Прокрутка ПОДЛОЖКИ закрывает список (он fixed и поплыл бы от кнопки), а прокрутка самого списка колесом — нет.
// Раньше закрывалась любая: колесо над длинным списком (видеокарты) закрывало его на первом же шаге.
document.addEventListener('scroll', (e) => { if (открытый && !вНашем(e.target)) закрытьСписок() }, true)

function выпадашка(опции, значение, при) {
  let текущее = значение
  const корень = элем('div', 'dd')
  const кн = элем('button', 'vybor'); кн.type = 'button'
  const метка = элем('span', 'dd-v')
  кн.append(метка, svg(ШЕВРОН, 11, 2.2))
  const список = элем('div', 'dd-list js-polosa')
  корень.append(кн, список)
  const перерисовать = () => {
    const о = опции.find(([v]) => v === текущее)
    метка.textContent = о ? о[1] : String(текущее ?? '')
    список.replaceChildren(...опции.map(([v, т]) => {
      const it = элем('button', 'dd-it' + (v === текущее ? ' on' : ''), т); it.type = 'button'
      it.onclick = () => { текущее = v; перерисовать(); закрытьСписок(); if (при) при(v) }
      return it
    }))
  }
  корень.__список = список
  кн.onclick = () => {
    const был = открытый === корень
    закрытьСписок()
    if (был) return
    корень.classList.add('open'); открытый = корень
    // СПИСОК ПОКАЗЫВАЕМ ИЗ BODY, А НЕ ИЗ САМОЙ ВЫПАДАШКИ. Окно настроек можно таскать мышью, и оно сдвигается через
    // CSS-свойство translate. Любой сдвинутый предок превращает position: fixed из «от окна» в «от этого предка» —
    // список уезжал мимо экрана, и человек видел, что кнопка «не работает» (жалоба хозяина 27.11.2026). В body
    // сдвинутых предков нет, поэтому fixed снова значит fixed.
    document.body.append(список)
    список.classList.add('open')
    const р = кн.getBoundingClientRect()
    список.style.minWidth = Math.max(р.width, 160) + 'px'
    // Размеры меряем ПОСЛЕ того, как список стал видимым: у display:none они нулевые
    const ш = список.offsetWidth, в = список.offsetHeight, КРАЙ = 8
    // По горизонтали прижимаем к правому краю кнопки, но держим в окне: выпадашки настроек стоят у правого края,
    // и список шириной 230 просто вылезал за экран
    let x = р.left
    if (x + ш > innerWidth - КРАЙ) x = р.right - ш
    список.style.left = Math.max(КРАЙ, Math.min(x, innerWidth - ш - КРАЙ)) + 'px'
    const снизу = innerHeight - р.bottom - КРАЙ
    let y = снизу >= в || снизу >= р.top ? р.bottom + 4 : р.top - в - 4
    список.style.top = Math.max(КРАЙ, Math.min(y, innerHeight - в - КРАЙ)) + 'px'
  }
  перерисовать()
  return { el: корень, set(v) { текущее = v; перерисовать() }, get: () => текущее }
}

// Тумблер из макета (design/proba-nastroyki.html): button[aria-pressed]
function тумблер(значение, при) {
  const b = элем('button', 'tumbler'); b.type = 'button'; b.setAttribute('aria-pressed', String(!!значение))
  b.onclick = () => { const н = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(н)); if (при) при(н) }
  return b
}