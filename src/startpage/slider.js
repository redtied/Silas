// Свой ползунок значения вместо <input type=range>. Нативный бегунок рисует Windows: он не слушает токены, меняется с масштабом экрана
// и ломает чёрное стекло. Здесь div[role=slider], внешний вид целиком из токенов (settings.css/base.css → .sld).
// Поведение: тянется мышью (pointer capture), колесом (пока в фокусе — иначе колесо над ползунком мешало бы прокручивать окно),
// стрелки с клавиатуры (шаг), Shift — мелкий шаг (1/10 шага), PageUp/PageDown — десять шагов, Home/End — края, двойной клик — заводское
// значение, текущее число рядом (необязательно). Совместим с input[type=range] по свойству .value (строка) и событию 'input'.
// Два способа: слайдер({ мин, макс, шаг, значение, заводское, при, число }) — собрать; <div class="sld" data-min data-max data-value ...>
// в разметке — «обновляется» при загрузке (так устроены ползунки метки в settings.html и profile.html).
const десятичных = (шаг) => (String(шаг).split('.')[1] || '').length
function оживитьСлайдер(el, о = {}) {
  const мин = +(о.мин ?? el.dataset.min ?? 0), макс = +(о.макс ?? el.dataset.max ?? 100), шаг = +(о.шаг ?? el.dataset.step ?? 1)
  // Шаги с клавиатуры и колеса: у целочисленной шкалы (оттенок 0–360, проценты) обычный шаг — 5 делений, Shift — одно; у дробной обычный — шаг, Shift — десятая часть
  const целая = Number.isInteger(шаг)
  const крупный = целая ? шаг * 5 : шаг, мелкий = целая ? шаг : шаг / 10
  const знаков = десятичных(шаг) + (целая ? 0 : 1)
  const заводское = +(о.заводское ?? el.dataset.default ?? о.значение ?? el.dataset.value ?? мин)
  let знач = Math.min(макс, Math.max(мин, +(о.значение ?? el.dataset.value ?? мин)))
  el.classList.add('sld'); el.tabIndex = 0; el.setAttribute('role', 'slider')
  el.setAttribute('aria-valuemin', мин); el.setAttribute('aria-valuemax', макс)
  el.replaceChildren()
  const дорожка = document.createElement('span'); дорожка.className = 'sld-dor'
  const заливка = document.createElement('i'); заливка.className = 'sld-zal'
  const бегунок = document.createElement('b'); бегунок.className = 'sld-beg'
  дорожка.append(заливка, бегунок); el.append(дорожка)
  const число = о.число ? Object.assign(document.createElement('output'), { className: 'sld-chislo' }) : null
  if (число) el.append(число)
  const круглить = (v) => +Math.min(макс, Math.max(мин, v)).toFixed(знаков)
  const нарисовать = () => {
    const доля = макс > мин ? (знач - мин) / (макс - мин) : 0
    el.style.setProperty('--p', String(доля)); el.setAttribute('aria-valuenow', знач)
    if (число) число.textContent = о.формат ? о.формат(знач) : String(знач)
  }
  const задать = (в, событие = true) => {
    const н = круглить(в); if (н === знач) return
    знач = н; нарисовать()
    if (событие) { el.dispatchEvent(new Event('input', { bubbles: true })); о.при?.(знач) }
  }
  const поМыши = (e) => {
    const р = дорожка.getBoundingClientRect(), б = бегунок.offsetWidth || 18
    const доля = Math.min(1, Math.max(0, (e.clientX - р.left - б / 2) / Math.max(1, р.width - б)))
    // к ближайшему шагу, чтобы мышь не давала дробей, которых нет в шкале
    задать(мин + Math.round((доля * (макс - мин)) / шаг) * шаг)
  }
  el.addEventListener('pointerdown', (e) => { if (el.getAttribute('aria-disabled') === 'true' || e.button !== 0) return; el.setPointerCapture(e.pointerId); el.classList.add('тянут'); el.focus({ focusVisible: false }); поМыши(e) })
  el.addEventListener('pointermove', (e) => { if (el.hasPointerCapture(e.pointerId)) поМыши(e) })
  const отпустить = (e) => { el.classList.remove('тянут'); if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId) }
  el.addEventListener('pointerup', отпустить); el.addEventListener('pointercancel', отпустить)
  el.addEventListener('dblclick', () => { if (el.getAttribute('aria-disabled') !== 'true') задать(заводское) })
  el.addEventListener('keydown', (e) => {
    const м = e.shiftKey ? мелкий : крупный
    const д = { ArrowRight: м, ArrowUp: м, ArrowLeft: -м, ArrowDown: -м, PageUp: шаг * 10, PageDown: -шаг * 10 }[e.key]
    if (д !== undefined) { e.preventDefault(); задать(знач + д) }
    else if (e.key === 'Home') { e.preventDefault(); задать(мин) } else if (e.key === 'End') { e.preventDefault(); задать(макс) }
  })
  el.addEventListener('wheel', (e) => {
    if (document.activeElement !== el) return // не в фокусе — колесо листает окно, как и раньше
    e.preventDefault(); задать(знач + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? мелкий : крупный))
  }, { passive: false })
  // Совместимость с input[type=range]: .value — строка, запись не шлёт событие (как у input)
  Object.defineProperty(el, 'value', { get: () => String(знач), set: (в) => { знач = круглить(+в); нарисовать() }, configurable: true })
  Object.defineProperty(el, 'disabled', { get: () => el.getAttribute('aria-disabled') === 'true', set: (в) => el.setAttribute('aria-disabled', String(!!в)), configurable: true })
  нарисовать()
  return el
}
function слайдер(о) { return оживитьСлайдер(document.createElement('div'), о) }
for (const el of document.querySelectorAll('.sld[data-min]')) оживитьСлайдер(el)
