// Стартовая: логотип, появление блоков, поиск, карточки профилей. Редактор профиля и настройки приложения живут в
// окне настроек (settings.html) — здесь только выбор профиля и переходы туда. Хелперы ($, элем, оформитьАву) — в ui.js.
// Профили приходят через узкий мост window.silasStart (preload/page.ts). Откроешь файл мимо браузера — моста нет,
// показываем пустой список, а не падаем. Всё, что вводит человек (имя профиля), — через textContent.
(() => {
  const мост = window.silasStart

  // Заголовок вкладки — из словаря, а не из <title> в HTML: это ЕДИНСТВЕННЫЙ заголовок, который человек видит в
  // полосе вкладок, и при английском интерфейсе он оставался русским «Новая вкладка» (поймал стенд языка).
  document.title = слово('start.tabTitle')

  // --- Логотип: S с бороздками (вариант C), хром. Шрифт ждём до рисования — иначе canvas возьмёт системный. ---
  document.fonts.load('700 100px Unbounded', 'S').then(() => {
    const cv = $('logo')
    cv.getContext('2d').drawImage(знак(cv.width, 'C'), 0, 0)
  })

  // --- Появление блоков (IntersectionObserver + CSS-keyframes, без GSAP) ---
  const io = 'IntersectionObserver' in window
    ? new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) } }, { threshold: 0.05 })
    : null
  function появление(el, i) {
    el.classList.add('reveal'); el.style.setProperty('--i', i)
    if (io) io.observe(el); else el.classList.add('in')
  }
  document.querySelectorAll('.reveal').forEach((el) => (io ? io.observe(el) : el.classList.add('in')))

  // --- Поиск: адрес или запрос отдаём в main (мост искать). Там одна реализация — tabs.ts → перейти() — и поисковик
  // из настроек (shared/search.ts); здесь копии логики и адреса поисковика нет. ---
  $('f').addEventListener('submit', (e) => {
    e.preventDefault()
    const v = $('q').value.trim()
    if (v && мост) мост.искать(v)
  })

  // --- Настройки Silas: шестерёнка в углу ведёт в окно настроек; «замедлить фон» применяем к полю знаков ---
  $('setbtn').onclick = () => мост?.настройкиПриложения()
  // --- Вид стартовой из settings.json: что показывать, порядок блоков, размер карточек. Меняется на лету. ---
  // Размер карточек меряется пробной карточкой и кэшируется, а смонтированные карточки держат старую геометрию: без этого хука
  // смена «Маленькие/Средние/Крупные» классом на <main> ничего не двигала до перезапуска. Хук ставит блок карточек ниже.
  let пересчитатьКарточки = null, прошлыйРазмер = null
  const применитьВид = (в) => {
    const с = в.старт, блоки = { znak: $('logo'), nadpis: document.querySelector('h1'), poisk: $('f'), karty: $('karty') }
    const м = document.querySelector('main')
    // Свои блоки (текст/картинка) пересоздаём целиком: их немного, а правка идёт редко. Текст — только textContent, картинка — из папки медиа
    м.querySelectorAll('.svoy').forEach((э) => э.remove())
    for (const б of с.svoi || []) {
      const э = элем('div', 'svoy svoy-' + б.razmer + ' svoy-' + б.vyravn)
      if (б.tip === 'tekst') э.textContent = б.tekst
      else {
        const адрес = window.silasTheme?.медиа?.(б.file)
        if (!адрес) continue
        const и = document.createElement('img'); и.alt = ''; и.draggable = false; и.src = адрес; и.onerror = () => э.remove(); э.append(и)
      }
      блоки[б.id] = э; м.append(э)
    }
    с.порядок.forEach((э, i) => { if (!блоки[э]) return; блоки[э].style.order = i; блоки[э].style.display = с.показ[э] === false ? 'none' : '' })
    m_классы(м, с.razmerKart)
    if (с.razmerKart !== прошлыйРазмер) { прошлыйРазмер = с.razmerKart; пересчитатьКарточки?.() }
    РАСКЛАДКА.применить(в, блоки) // свободное размещение (якорь + смещение) поверх порядка в потоке
  }
  window.silasПрименитьВид = применитьВид // режим расстановки перерисовывает блоки из своей локальной копии вида
  const m_классы = (м, р) => { m_убрать(м); м.classList.add('rz-' + р) }
  const m_убрать = (м) => { for (const к of ['rz-s', 'rz-m', 'rz-l']) м.classList.remove(к) }
  if (window.silasVid) { применитьВид(window.silasVid.текущий()); window.silasVid.наИзменение(применитьВид) }
  МОТИВ.старт($('c')) // мотив фона из темы; смена темы переключает его на лету
  if (мост) мост.настройки().then((н) => МОТИВ.замедлить(н.замедлитьФон))
  if (!мост) return

  // --- Карточки профилей ---
  const режимы = { privatnost: слово('start.modePrivacy'), profili: слово('start.modeAntidetect') }
  const рамка = $('p')
  let avatarsUrl = ''

  function карточка(p, активный) {
    const b = элем('div', 'card' + (p.id === активный ? ' on' : '')); b.tabIndex = 0
    const г = элем('button', 'gear'); г.type = 'button'; г.title = слово('start.profileSettings'); г.setAttribute('aria-label', слово('start.profileSettings'))
    г.append(svg('M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM12 3v2.4M12 18.6V21M3 12h2.4M18.6 12H21M5.6 5.6l1.7 1.7M16.7 16.7l1.7 1.7M5.6 18.4l1.7-1.7M16.7 7.3l1.7-1.7', 15, 1.4))
    г.onclick = (e) => { e.stopPropagation(); мост.настройкиПрофиля(p.id) }
    // Цвет метки профиля отдаём всей карточке: кромка активной и её свечение — цветом ЭТОГО профиля, а не общим
    // акцентом темы. Так ряд карточек читается с одного взгляда, а не выглядит рядом одинаковых серых плиток.
    if (p.metka && p.metka.cvet) b.style.setProperty('--metka', p.metka.cvet)
    // Нижняя строка — состояние сети точкой: «без прокси» это не нейтральный факт, а главная склейка аккаунтов,
    // и человек должен видеть её боковым зрением, не вчитываясь.
    const безПрокси = !p.proxy || p.proxy.tip === 'net'
    const сост = элем('div', 'sost')
    сост.append(элем('i', безПрокси ? 'net' : 'ok'), элем('span', '', безПрокси ? слово('start.noProxy') : слово('start.proxyHost', { host: p.proxy.host })))
    // Стеклянный слой первым: он декоративный, лежит под содержимым и искажается фильтром (index.html → #steklo)
    b.append(элем('div', 'steklo'), г, оформитьАву(элем('div'), p.metka, урлАвы(avatarsUrl, p.avatar), 60), элем('div', 'nm', p.name),
      элем('div', 'md', p.id === активный ? слово('start.active') : режимы[p.mode] || ''), сост)
    b.onclick = () => { if (p.id !== активный) мост.выбрать(p.id); else $('q').focus() }
    return b
  }
  function карточкаНовый() {
    const b = элем('div', 'card add'); b.tabIndex = 0
    b.append(элем('div', 'steklo'), элем('div', 'ava', '+'), элем('div', 'nm', слово('start.newProfile')), элем('div', 'md', слово('start.createSetup')))
    b.onclick = () => мост.новыйПрофиль() // профиль создаётся сразу, откроются его настройки
    return b
  }

  // Список живой: профиль удалили, создали или переименовали — карточки обновляются сразу, без перезагрузки страницы. Удалённая уходит
  // анимацией (opacity + scale(.96), --t-tap), остальные съезжаются (FLIP, --t) по design/animacii.md. Ждать событий от main (наПрофили) мало:
  // страница в другом окне или вкладке слышит их только если main шлёт, поэтому страховка — перечитать при возврате фокуса и видимости.
  const токен = (имя) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(имя)) || 0
  // Виртуализация: «профилей сколько угодно» — в DOM лежат только карточки видимых рядов (плюс запас в ряд сверху и снизу), остальные
  // существуют лишь как данные. Раньше на 300 профилях висело 301 карточка с аватарками. Раскладка считается руками (flex-wrap с
  // центровкой последнего ряда повторён): карточки position:absolute, left/top из номера в списке, высота контейнера = число рядов.
  // Размер карточки не угадываем, а меряем пробной карточкой: он зависит от выбранного размера (rz-s/m/l) и темы.
  const ГАП = 18
  const карты = new Map() // id → { el, ключ } — только смонтированные
  let данные = [], активный = null
  const новыйEl = карточкаНовый()
  window.ЛИНЗА?.добавить(новыйEl)
  const съехать = (до) => { for (const [el, р0] of до) { if (!el.isConnected) continue; const р1 = el.getBoundingClientRect(); const dx = р0.left - р1.left, dy = р0.top - р1.top; if (dx || dy) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: токен('--t'), easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }) } }
  const снимок = () => new Map([...рамка.children].filter((e) => !e.classList.contains('uhod')).map((e) => [e, e.getBoundingClientRect()]))
  const ключКарточки = (p, акт) => JSON.stringify([p.name, p.metka, p.avatar, p.mode, p.proxy ? [p.proxy.tip, p.proxy.host] : 0, p.id === акт])
  let первый = true, размер = null, геом = null
  const замерить = () => {
    // пробная карточка скрыта и убирается сразу; меряем профильную (у «Нового профиля» текст короче, высота выравнивается принудительно)
    const пр = карточка({ id: -1, name: 'Probe', metka: { cvet: '#888888', tip: 'solid' }, mode: 'privatnost' }, -2)
    пр.style.visibility = 'hidden'; пр.style.position = 'absolute'; рамка.append(пр)
    размер = { w: пр.offsetWidth, h: пр.offsetHeight }; пр.remove()
  }
  const посчитать = () => {
    if (!размер || !размер.w) замерить()
    const W = рамка.clientWidth, n = данные.length + 1
    const кол = Math.max(1, Math.floor((W + ГАП) / (размер.w + ГАП))), рядов = Math.ceil(n / кол)
    геом = { W, кол, рядов, n }
    рамка.style.height = рядов * (размер.h + ГАП) - ГАП + 'px'
  }
  const место = (i) => {
    const { W, кол, n } = геом, р = Math.floor(i / кол), к = i % кол, вРяду = Math.min(кол, n - р * кол)
    const x0 = (W - (вРяду * размер.w + (вРяду - 1) * ГАП)) / 2
    return { left: x0 + к * (размер.w + ГАП), top: р * (размер.h + ГАП) }
  }
  const поставить = (el, i) => { const м = место(i); el.style.position = 'absolute'; el.style.width = ''; el.style.height = размер.h + 'px'; el.style.left = м.left + 'px'; el.style.top = м.top + 'px' }
  const размонтировать = (з) => { window.ЛИНЗА?.убрать?.(з.el); з.el.remove() }
  const отрисовать = () => {
    if (!геом) return
    const ск = $('sk'), верх = рамка.getBoundingClientRect().top - ск.getBoundingClientRect().top + ск.scrollTop
    const ряд = размер.h + ГАП, запас = 1
    const с = Math.max(0, Math.floor((ск.scrollTop - верх) / ряд) - запас), по = Math.floor((ск.scrollTop + ск.clientHeight - верх) / ряд) + запас
    const нужны = new Set()
    for (let i = 0; i < геом.n; i++) {
      const р = Math.floor(i / геом.кол); if (р < с || р > по) continue
      const p = данные[i]
      if (!p) { // последняя ячейка — «Новый профиль»
        нужны.add('new'); поставить(новыйEl, i); if (!новыйEl.isConnected) { рамка.append(новыйEl); if (первый) появление(новыйEl, i) }; continue
      }
      нужны.add(p.id)
      const ключ = ключКарточки(p, активный), з = карты.get(p.id)
      if (з && з.ключ === ключ) { поставить(з.el, i); continue }
      const el = карточка(p, активный); поставить(el, i)
      if (з) { з.el.replaceWith(el); window.ЛИНЗА?.убрать?.(з.el) } else { рамка.append(el); if (первый) появление(el, i + 1) }
      if (!первый) el.classList.add('in'); window.ЛИНЗА?.добавить(el)
      карты.set(p.id, { el, ключ })
    }
    for (const [id, з] of карты) if (!нужны.has(id)) { карты.delete(id); размонтировать(з) }
    if (!нужны.has('new') && новыйEl.isConnected) { window.ЛИНЗА?.убрать?.(новыйEl); новыйEl.remove() }
  }
  пересчитатьКарточки = () => {
    // Карточки пересоздаём, а не правим: ключ у них не зависит от размера, и «нетронутые» остались бы со старой шириной
    for (const [, з] of карты) размонтировать(з)
    карты.clear(); if (новыйEl.isConnected) новыйEl.remove()
    размер = null; посчитать(); отрисовать()
  }
  let кадр = 0
  const отложить = () => { if (!кадр) кадр = requestAnimationFrame(() => { кадр = 0; отрисовать() }) }
  $('sk').addEventListener('scroll', отложить, { passive: true })
  new ResizeObserver(() => { const было = геом && геом.W; if (!было || было !== рамка.clientWidth) { посчитать(); отрисовать() } }).observe(рамка)
  new ResizeObserver(отложить).observe($('sk'))
  function показать({ profiles, activeId, avatarsUrl: u }) {
    avatarsUrl = u
    const до = первый ? null : снимок()
    const есть = new Set(profiles.map((p) => p.id))
    for (const [id, з] of карты) {
      if (есть.has(id)) continue
      карты.delete(id); з.el.classList.add('uhod') // уходит сразу, и в потоке остаётся, пока играет анимация (она короткая)
      setTimeout(() => { window.ЛИНЗА?.убрать?.(з.el); з.el.remove() }, токен('--t-tap') + 20)
    }
    // Сменился активный профиль — прокатываем волну по полю знаков (design.md «Поле знаков»): отпечаток пересобрался,
    // и поле это показывает буквально. Не на первой отрисовке: при открытии страницы волне взяться неоткуда.
    if (!первый && активный !== null && activeId !== активный) МОТИВ.волна?.()
    данные = profiles; активный = activeId
    размер = null; посчитать(); отрисовать()
    if (до) съехать(до)
    первый = false
  }
  const обновить = () => мост.профили().then(показать)
  обновить()
  мост.наПрофили?.(обновить)
  addEventListener('focus', обновить)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) обновить() })})()
