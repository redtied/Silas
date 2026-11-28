// Своя подсказка при наведении — ОДНА на приложение (общий код для шапки, меню, панелей и внутренних страниц: каждое окно — свой процесс,
// поэтому код общий, а экземпляр свой). Системная подсказка из title — это нативный контрол Windows: серый прямоугольник виндовым шрифтом
// на нашем чёрном стекле. Поэтому на первом же наведении title снимается и становится data-tip, и системная подсказка не успевает
// появиться (она выходит позже, чем мы забираем атрибут). Весь код, который уже ставит title, продолжает работать как был.
//
// Правила (plan: «Подсказки»): появление через 500 мс ПОСЛЕ ОСТАНОВКИ курсора, исчезновение сразу; у края переворачивается;
// pointer-events: none; гаснет при прокрутке, нажатии, потере фокуса и скрытии окна; по клавиатуре появляется на focus-visible.
const ЗАДЕРЖКА_МС = 500
const ОТСТУП = 8 // от элемента
const КРАЙ = 6 // от края окна

let el: HTMLDivElement | null = null
let таймер = 0
let хозяин: Element | null = null

// Забираем title в data-tip (и сохраняем доступность: у значка без текста title был единственной подписью)
function текст(х: Element): string {
  const t = х.getAttribute('title')
  if (t !== null) {
    if (t.trim()) {
      (х as HTMLElement).dataset.tip = t
      if (!х.hasAttribute('aria-label') && !(х.textContent ?? '').trim()) х.setAttribute('aria-label', t)
    }
    х.removeAttribute('title')
  }
  const д = (х as HTMLElement).dataset?.tip
  if (д) return д
  // Значок без текста: его единственная подпись — aria-label, она же и подсказка (иначе человек не знает, что это, и не нажмёт)
  const а = х.getAttribute('aria-label')
  return а && !(х.textContent ?? '').trim() && х.matches('button,a,[role=button],[role=checkbox]') ? а : ''
}
const найти = (ц: EventTarget | null): Element | null => (ц instanceof Element ? ц.closest('[data-tip],[title],button[aria-label],a[aria-label],[role=button][aria-label]') : null)

function слой(): HTMLDivElement {
  if (el) return el
  const с = document.createElement('style')
  // Токены темы лежат на :root у каждой нашей страницы; движение — по design/animacii.md (вход мягко тормозит, выход мгновенный)
  с.textContent = `.silas-tip{position:fixed;left:0;top:0;z-index:2147483647;max-width:280px;padding:6px 10px;border-radius:var(--r-sm);background:var(--bg-sunken);border:var(--bw,1px) solid var(--line-hi);color:var(--text);font:500 12px/1.35 var(--font);pointer-events:none;user-select:none;opacity:0;transform:translateY(2px);visibility:hidden}.silas-tip.on{opacity:1;transform:none;visibility:visible;transition:opacity var(--t) var(--ease),transform var(--t) var(--ease)}`
  ;(document.head ?? document.documentElement).append(с)
  el = document.createElement('div'); el.className = 'silas-tip'; el.setAttribute('role', 'tooltip')
  document.body.append(el)
  return el
}

function спрятать(): void {
  clearTimeout(таймер); таймер = 0; хозяин = null
  if (el) el.classList.remove('on') // сразу, без выхода: уходящее не должно мешать
}

/**
 * Запретная зона страницы: прямоугольник «x,y,w,h» в data-tip-zapret у <html>.
 *
 * ЗАЧЕМ. Кнопки окна (свернуть/развернуть/закрыть) в Windows рисует САМА СИСТЕМА поверх нашей страницы
 * (titleBarOverlay). Наша подсказка — обычный div внутри страницы, и она физически не может лечь выше них: в шапке
 * высотой 84 px подсказка от нижнего ряда переворачивается вверх и уезжает ровно под эти кнопки. Снаружи это
 * выглядит как «подпись прячется за кнопкой свернуть» — так оно и есть. Поэтому страница объявляет зону, куда
 * класть подсказку нельзя, а мы её обходим: сначала вбок, потом вниз.
 */
function запрет(): { л: number; в: number; п: number; н: number } | null {
  const с = document.documentElement?.dataset?.tipZapret
  if (!с) return null
  const [x, y, w, h] = с.split(',').map(Number)
  if (![x, y, w, h].every((n) => Number.isFinite(n)) || w <= 0 || h <= 0) return null
  return { л: x, в: y, п: x + w, н: y + h }
}
const пересекает = (x: number, y: number, w: number, h: number, з: { л: number; в: number; п: number; н: number }): boolean =>
  x < з.п && x + w > з.л && y < з.н && y + h > з.в

function показать(х: Element): void {
  const т = текст(х)
  if (!т || !х.isConnected) return
  const э = слой()
  э.textContent = т
  const р = х.getBoundingClientRect(), w = э.offsetWidth, h = э.offsetHeight
  let y = р.bottom + ОТСТУП
  if (y + h > innerHeight - КРАЙ) y = р.top - ОТСТУП - h // внизу нет места — над элементом (шапка — тонкое окно, подсказки снизу в ней не помещаются)
  y = Math.max(КРАЙ, y)
  const вРамках = (v: number) => Math.min(Math.max(КРАЙ, v), Math.max(КРАЙ, innerWidth - w - КРАЙ))
  let x = вРамках(р.left + р.width / 2 - w / 2)
  const з = запрет()
  if (з && пересекает(x, y, w, h, з)) {
    // 1) уводим влево от зоны (кнопки окна всегда в правом верхнем углу)
    const слева = з.л - КРАЙ - w
    if (слева >= КРАЙ) x = слева
    // 2) не поместилось вбок — роняем подсказку ПОД зону, если там есть место в окне
    else if (з.н + ОТСТУП + h <= innerHeight - КРАЙ) y = з.н + ОТСТУП
    // 3) совсем некуда: оставляем как было, видимая подсказка лучше спрятанной
  }
  э.style.left = x + 'px'; э.style.top = y + 'px'
  э.classList.add('on')
}

function запланировать(х: Element): void {
  clearTimeout(таймер); хозяин = х
  таймер = window.setTimeout(() => показать(х), ЗАДЕРЖКА_МС)
}

export function включитьПодсказки(): void {
  if ((window as unknown as { __silasTip?: boolean }).__silasTip) return
  ;(window as unknown as { __silasTip?: boolean }).__silasTip = true
  // pointerover снимает title на первом заходе; pointermove перезапускает отсчёт, пока подсказка ещё не показана («после остановки»)
  document.addEventListener('pointerover', (e) => { const х = найти(e.target); if (!х) { спрятать(); return } текст(х); if (х !== хозяин) спрятать(); запланировать(х) }, true)
  document.addEventListener('pointermove', (e) => { const х = найти(e.target); if (х && х === хозяин && !el?.classList.contains('on')) запланировать(х) }, true)
  document.addEventListener('pointerout', (e) => { if (!e.relatedTarget) спрятать() }, true)
  for (const ev of ['pointerdown', 'wheel', 'keydown', 'contextmenu', 'dragstart']) document.addEventListener(ev, спрятать, true)
  document.addEventListener('scroll', спрятать, true)
  window.addEventListener('blur', спрятать)
  document.addEventListener('visibilitychange', спрятать)
  // с клавиатуры: только когда кольцо фокуса и правда показывается (focus-visible), не после клика мышью
  document.addEventListener('focusin', (e) => { const х = найти(e.target); if (х && (e.target as Element).matches(':focus-visible')) запланировать(х) }, true)
  document.addEventListener('focusout', спрятать, true)
}
