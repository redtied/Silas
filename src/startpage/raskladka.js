// Свободная расстановка блоков стартовой. Хранится якорь + смещение, а не координаты (см. shared/vid.ts → Размещение): при отпускании
// блок привязывается к ближайшему краю окна или к центру по каждой оси, и при смене размера окна остаётся там, где его положили.
// Редактирование мышью (pointer events), прилипание: сетка 4 px + края/центры окна и соседних блоков, Alt — без прилипания.
// Вышел за границу после ресайза — мягко возвращаем внутрь при показе (в данных остаётся как положили), в меню есть «Вернуть на место».
const РАСКЛАДКА = (() => {
  const main = document.querySelector('main')
  const ПОРОГ = 6, СЕТКА = 4, МИН = 0.5, МАКС = 2.5
  let вид = null, блоки = {}, правка = false, снимок = null, выбран = null
  const ИМЕНА = { znak: слово('rask.znak'), nadpis: слово('rask.nadpis'), poisk: слово('rask.poisk'), karty: слово('rask.karty') }
  const ЦВЕТА_ЭЛЕМЕНТА = { znak: 'znak', nadpis: 'nadpis', poisk: 'poisk', karty: 'karta' } // id блока → элемент точечных цветов
  const копия = (о) => JSON.parse(JSON.stringify(о))
  const расст = () => (вид.старт.rasstanovka ||= {})
  const видимые = () => Object.entries(блоки).filter(([, э]) => э.isConnected && getComputedStyle(э).display !== 'none')

  // ---- как размещение выглядит в CSS ----
  const ОЧИСТИТЬ = ['left', 'right', 'top', 'bottom', 'translate', 'scale', 'z-index', 'margin-left', 'margin-top', 'transform-origin']
  function оформить(э, р) {
    // якорь мог смениться (c → r при перетаскивании): прежние left/right/margin надо снять, иначе они перебивают новые
    for (const с of ['left', 'right', 'top', 'bottom', 'margin-left', 'margin-top']) э.style.removeProperty(с)
    э.classList.add('svobodno')
    э.style.zIndex = String(5 + (р.sloy || 0))
    э.style.translate = `${р.ax === 'c' ? '-50%' : '0'} ${р.ay === 'c' ? '-50%' : '0'}`
    if (р.ax === 'l') э.style.left = р.dx + 'px'; else if (р.ax === 'r') э.style.right = р.dx + 'px'; else { э.style.left = '50%'; э.style.marginLeft = р.dx + 'px' }
    if (р.ay === 't') э.style.top = р.dy + 'px'; else if (р.ay === 'b') э.style.bottom = р.dy + 'px'; else { э.style.top = '50%'; э.style.marginTop = р.dy + 'px' }
    э.style.scale = String(р.mashtab || 1)
    э.style.transformOrigin = `${р.ax === 'l' ? '0%' : р.ax === 'r' ? '100%' : '50%'} ${р.ay === 't' ? '0%' : р.ay === 'b' ? '100%' : '50%'}`
  }
  function снять(э) { э.classList.remove('svobodno'); for (const с of ОЧИСТИТЬ) э.style.removeProperty(с); delete э.dataset.vne }

  // Из прямоугольника на экране → якорь и смещение (по каждой оси своя ближайшая «привязка»: край или центр)
  function изПрямоугольника(р, прежний) {
    const м = main.getBoundingClientRect(), W = м.width, H = м.height
    const cx = (р.left + р.right) / 2 - м.left, cy = (р.top + р.bottom) / 2 - м.top
    const ax = cx < W / 3 ? 'l' : cx > W * 2 / 3 ? 'r' : 'c', ay = cy < H / 3 ? 't' : cy > H * 2 / 3 ? 'b' : 'c'
    const округл = (в) => Math.round(в)
    return {
      ax, ay,
      dx: округл(ax === 'l' ? р.left - м.left : ax === 'r' ? м.right - р.right : cx - W / 2),
      dy: округл(ay === 't' ? р.top - м.top : ay === 'b' ? м.bottom - р.bottom : cy - H / 2),
      mashtab: прежний?.mashtab ?? 1, sloy: прежний?.sloy ?? 0,
    }
  }

  // ---- показ ----
  function применить(в, б) {
    вид = в; блоки = б
    for (const [id, э] of Object.entries(блоки)) { снять(э); const р = расст()[id]; if (р) оформить(э, р) }
    подогнатьВысоту()
    requestAnimationFrame(() => { подогнатьВысоту(); вернутьВнутрь() })
    if (правка) обновитьПанель()
  }
  // Блоки живут в прокручиваемом содержимом и едут вместе с ним (к окну прижата только кнопка настроек). Но блок вне потока высоту
  // содержимого не задаёт: привязанный к низу блок высотой в тридцать карточек ушёл бы выше начала страницы. Поэтому высота main —
  // не меньше того, что нужно самому «длинному» блоку: от верха (t), от низа (b) или от центра (c).
  function подогнатьВысоту() {
    let нужно = 0
    for (const [id, э] of видимые()) {
      const р = расст()[id]; if (!р) continue
      const h = э.getBoundingClientRect().height
      нужно = Math.max(нужно, р.ay === 'c' ? h + 2 * Math.abs(р.dy) : h + Math.max(0, р.dy))
    }
    main.style.minHeight = нужно > 0 ? `max(100%, ${Math.ceil(нужно)}px)` : ''
  }
  // Блок вылез за окно (ресайз): сдвигаем на экране внутрь, данные не трогаем — расширил окно обратно, блок там, где положили
  function вернутьВнутрь() {
    const м = main.getBoundingClientRect()
    for (const [id, э] of видимые()) {
      const р = расст()[id]; if (!р) continue
      delete э.dataset.vne
      const б = э.getBoundingClientRect()
      let сх = 0, сy = 0
      if (б.left < м.left) сх = м.left - б.left; else if (б.right > м.right) сх = Math.min(0, м.right - б.right)
      if (б.top < м.top) сy = м.top - б.top; else if (б.bottom > м.bottom) сy = Math.min(0, м.bottom - б.bottom)
      if (!сх && !сy) continue
      const з = { ...р }
      з.dx += з.ax === 'r' ? -сх : сх; з.dy += з.ay === 'b' ? -сy : сy
      оформить(э, з); э.dataset.vne = '1'
    }
  }
  addEventListener('resize', () => { if (вид) применить(вид, блоки) })

  // ---- режим расстановки ----
  const панель = элем('div'); панель.id = 'pr-panel'; панель.hidden = true
  const л1 = элем('div'), л2 = элем('div'), л3 = элем('div', 'pr-skrytye')
  const подсказка = элем('div', 'pr-podskazka', слово('rask.hint'))
  const кн = (текст, при, класс) => { const б = элем('button', class_(класс), текст); б.type = 'button'; б.onclick = при; return б }
  const class_ = (к) => 'pr-kn' + (к ? ' ' + к : '')
  л1.append(подсказка)
  л2.append(кн(слово('rask.resetAll'), сбросить), кн(слово('rask.cancel'), отмена), кн(слово('rask.done'), готово, 'glav'))
  панель.append(л1, л2, л3); document.body.append(панель)
  const ручка = элем('div', 'pr-ruchka'); ручка.hidden = true; ручка.title = слово('rask.scale'); document.body.append(ручка)
  const лX = элем('div', 'pr-liniya pr-x'), лY = элем('div', 'pr-liniya pr-y'); лX.hidden = лY.hidden = true; document.body.append(лX, лY)
  const меню = элем('div'); меню.id = 'pr-menu'; меню.hidden = true; document.body.append(меню)

  function обновитьПанель() {
    л3.replaceChildren()
    const скрытые = Object.keys(блоки).filter((id) => вид.старт.показ[id] === false)
    if (!скрытые.length) return
    л3.append(элем('span', 'pr-pod', слово('rask.hidden')))
    for (const id of скрытые) л3.append(кн('+ ' + (ИМЕНА[id] || (вид.старт.svoi.find((x) => x.id === id)?.tip === 'kartinka' ? слово('rask.image') : слово('rask.text'))), () => { вид.старт.показ[id] = true; сохранить(); перерисовать() }))
  }
  const сохранить = () => window.silasVid.задать(вид)
  const перерисовать = () => { применить(вид, блоки); обновитьРучку() }

  function войти() {
    if (правка || !window.silasVid) return
    вид = копия(window.silasVid.текущий()); снимок = копия(вид)
    правка = true; main.classList.add('pr-vkl'); панель.hidden = false
    применитьВидЗаново()
  }
  function выйти() { правка = false; main.classList.remove('pr-vkl'); панель.hidden = true; ручка.hidden = true; лX.hidden = лY.hidden = true; меню.hidden = true; выбран = null }
  // Перерисовка блоков из локальной копии вида (в app.js применитьВид пересоздаёт свои блоки и вызывает нас же)
  const применитьВидЗаново = () => window.silasПрименитьВид?.(вид)
  function готово() { выйти(); window.silasVid.закончить() }
  function отмена() { вид = копия(снимок); сохранить(); применитьВидЗаново(); выйти(); window.silasVid.закончить() }
  function сбросить() {
    const с = вид.старт, свои = с.svoi.map((б) => б.id)
    с.rasstanovka = {}; с.порядок = ['znak', 'nadpis', 'poisk', 'karty', ...свои]; с.показ = { znak: true, nadpis: true, poisk: true, karty: true }
    сохранить(); применитьВидЗаново()
  }
  window.silasVid?.наПравку((вкл) => (вкл ? войти() : выйти()))
  addEventListener('keydown', (e) => { if (правка && e.key === 'Escape') { e.preventDefault(); готово() } })

  // ---- перетаскивание ----
  const блокПо = (цель) => { for (const [id, э] of видимые()) if (э === цель || э.contains(цель)) return [id, э]; return null }
  function зафиксировать(id) {
    const э = блоки[id]; if (!расст()[id]) { расст()[id] = изПрямоугольника(э.getBoundingClientRect(), null); оформить(э, расст()[id]) }
    return расст()[id]
  }
  function линии(кроме) {
    const м = main.getBoundingClientRect(), x = [м.left, (м.left + м.right) / 2, м.right], y = [м.top, (м.top + м.bottom) / 2, м.bottom]
    for (const [id, э] of видимые()) { if (id === кроме) continue; const р = э.getBoundingClientRect(); x.push(р.left, (р.left + р.right) / 2, р.right); y.push(р.top, (р.top + р.bottom) / 2, р.bottom) }
    return { x, y }
  }
  // Подбор сдвига по оси: ближайшая линия в пределах порога, иначе сетка 4 px от края окна
  function прилипание(начало, длина, линии_, ось0, без) {
    if (без) return { нач: начало, лин: null }
    let лучший = null
    for (const смещение of [0, длина / 2, длина]) for (const л of линии_) { const д = л - (начало + смещение); if (Math.abs(д) <= ПОРОГ && (лучший === null || Math.abs(д) < Math.abs(лучший.д))) лучший = { д, л } }
    if (лучший) return { нач: начало + лучший.д, лин: лучший.л }
    return { нач: ось0 + Math.round((начало - ось0) / СЕТКА) * СЕТКА, лин: null }
  }

  let тянут = null
  document.addEventListener('pointerdown', (e) => {
    if (!правка) return
    if (!меню.contains(e.target)) меню.hidden = true
    if (e.target === ручка) { начатьМасштаб(e); return }
    if (e.button !== 0 || панель.contains(e.target) || меню.contains(e.target)) return
    const б = блокПо(e.target); if (!б) { выбран = null; обновитьРучку(); return }
    e.preventDefault()
    const [id, э] = б
    выбран = id
    const р = зафиксировать(id), нач = э.getBoundingClientRect()
    тянут = { id, э, x: e.clientX, y: e.clientY, нач, р: { ...р }, л: линии(id) }
    э.setPointerCapture?.(e.pointerId)
    обновитьРучку()
  })
  document.addEventListener('pointermove', (e) => {
    if (!тянут) return
    const { id, нач, л } = тянут, э = блоки[id], м = main.getBoundingClientRect()
    if (!э) return // блок пересоздан (свои блоки рисуются заново при каждой смене вида) — берём свежий из реестра
    const без = e.altKey, w = нач.width, h = нач.height
    const сx = прилипание(нач.left + e.clientX - тянут.x, w, л.x, м.left, без), сy = прилипание(нач.top + e.clientY - тянут.y, h, л.y, м.top, без)
    лX.hidden = сx.лин === null; if (сx.лин !== null) лX.style.left = сx.лин + 'px'
    лY.hidden = сy.лин === null; if (сy.лин !== null) лY.style.top = сy.лин + 'px'
    const новый = изПрямоугольника({ left: сx.нач, right: сx.нач + w, top: сy.нач, bottom: сy.нач + h }, расст()[id])
    расст()[id] = новый; оформить(э, новый); обновитьРучку()
  })
  // Бросили за край окна — возвращаем внутрь уже в данных (а не только на экране): иначе блок лежал бы «снаружи» и ждал расширения окна.
  // Считаем по данным, не по экрану: допустимый диапазон смещения следует из размера блока и окна.
  function зажать(id) {
    const э = блоки[id], р = расст()[id]; if (!э || !р) return
    const б = э.getBoundingClientRect(), м = main.getBoundingClientRect()
    const лим = (якорь, смещение, размер, окно) => {
      const запас = Math.max(0, окно - размер)
      return якорь === 'c' ? Math.min(запас / 2, Math.max(-запас / 2, смещение)) : Math.min(запас, Math.max(0, смещение))
    }
    р.dx = Math.round(лим(р.ax, р.dx, б.width, м.width)); р.dy = Math.round(лим(р.ay, р.dy, б.height, м.height))
    оформить(э, р)
  }
  const отпустить = () => {
    if (!тянут) return
    const { id } = тянут; тянут = null; лX.hidden = лY.hidden = true
    зажать(id); подогнатьВысоту(); сохранить(); обновитьРучку()
  }
  document.addEventListener('pointerup', отпустить); document.addEventListener('pointercancel', отпустить)

  // ---- масштаб: ручка в правом нижнем углу выбранного блока ----
  function обновитьРучку() {
    const э = выбран && блоки[выбран]
    if (!правка || !э || !э.isConnected) { ручка.hidden = true; return }
    const р = э.getBoundingClientRect(); ручка.hidden = false
    ручка.style.left = р.right - 8 + 'px'; ручка.style.top = р.bottom - 8 + 'px'
    for (const [, x] of Object.entries(блоки)) x.classList.remove('pr-выбран'); э.classList.add('pr-выбран')
  }
  function начатьМасштаб(e) {
    e.preventDefault(); const id = выбран, э = блоки[id]; if (!э) return
    const р0 = зафиксировать(id), ш0 = э.getBoundingClientRect().width, м0 = р0.mashtab || 1, x0 = e.clientX
    ручка.setPointerCapture?.(e.pointerId)
    const дв = (ev) => {
      const м = Math.min(МАКС, Math.max(МИН, Math.round(м0 * (ш0 + ev.clientX - x0) / ш0 * 20) / 20))
      расст()[id] = { ...расст()[id], mashtab: м }; оформить(э, расст()[id]); обновитьРучку()
    }
    const конец = () => { removeEventListener('pointermove', дв); removeEventListener('pointerup', конец); сохранить(); requestAnimationFrame(вернутьВнутрь) }
    addEventListener('pointermove', дв); addEventListener('pointerup', конец)
  }

  // ---- меню элемента (правая кнопка) ----
  document.addEventListener('contextmenu', (e) => {
    if (!правка) return
    e.preventDefault()
    const б = блокПо(e.target); if (!б) { меню.hidden = true; return }
    const [id] = б; выбран = id; обновитьРучку()
    const слой = (д) => { const р = зафиксировать(id); р.sloy = Math.max(-20, Math.min(20, (р.sloy || 0) + д)); сохранить(); перерисовать(); меню.hidden = true }
    const пункты = [
      [слово('rask.forward'), () => слой(1)], [слово('rask.back'), () => слой(-1)],
      [слово('rask.size100'), () => { const р = зафиксировать(id); р.mashtab = 1; сохранить(); перерисовать(); меню.hidden = true }],
      [слово('rask.putBack'), () => { delete расст()[id]; сохранить(); перерисовать(); меню.hidden = true }],
      [слово('rask.hide'), () => { вид.старт.показ[id] = false; сохранить(); применитьВидЗаново(); меню.hidden = true }],
    ]
    if (ЦВЕТА_ЭЛЕМЕНТА[id]) пункты.push([слово('rask.colors'), () => { меню.hidden = true; готово(); window.silasVid.цвета(ЦВЕТА_ЭЛЕМЕНТА[id]) }])
    меню.replaceChildren(...пункты.map(([т, ф]) => кн(т, ф)))
    меню.hidden = false; меню.style.left = Math.min(e.clientX, innerWidth - 190) + 'px'; меню.style.top = Math.min(e.clientY, innerHeight - 220) + 'px'
  })

  return { применить, войти, выйти, режим: () => правка, вернутьВнутрь }
})()
