// Our own value slider instead of <input type=range>. The native thumb is drawn by Windows: it does not listen to tokens, changes with screen scale
// and breaks the black glass. Here a div[role=slider], the look entirely from tokens (settings.css/base.css -> .sld).
// Behavior: drags with the mouse (pointer capture), the wheel (while in focus: otherwise the wheel over the slider would hinder scrolling the window),
// arrows from the keyboard (a step), Shift is a fine step (1/10 of a step), PageUp/PageDown is ten steps, Home/End are the edges, a double click is the factory
// value, the current number beside (optional). Compatible with input[type=range] by the .value property (a string) and the 'input' event.
// Two ways: slider({ min, max, step, value, factory, on, number }) to build; <div class="sld" data-min data-max data-value ...>
// in the markup is "upgraded" on load (this is how the mark sliders in settings.html and profile.html are made).
const decimals = (step) => (String(step).split('.')[1] || '').length
function animateSlider(el, oo = {}) {
  const minVal = +(oo.minVal ?? el.dataset.min ?? 0), maxVal = +(oo.maxVal ?? el.dataset.max ?? 100), step = +(oo.step ?? el.dataset.step ?? 1)
  // Keyboard and wheel steps: for an integer scale (hue 0-360, percents) the usual step is 5 divisions, Shift is one; for a fractional one the usual is a step, Shift is a tenth
  const whole2 = Number.isInteger(step)
  const large = whole2 ? step * 5 : step, small = whole2 ? step : step / 10
  const signsCount = decimals(step) + (whole2 ? 0 : 1)
  const factory = +(oo.factory ?? el.dataset.default ?? oo.value ?? el.dataset.value ?? minVal)
  let val = Math.min(maxVal, Math.max(minVal, +(oo.value ?? el.dataset.value ?? minVal)))
  el.classList.add('sld'); el.tabIndex = 0; el.setAttribute('role', 'slider')
  el.setAttribute('aria-valuemin', minVal); el.setAttribute('aria-valuemax', maxVal)
  el.replaceChildren()
  const lane = document.createElement('span'); lane.className = 'sld-track'
  const fill2 = document.createElement('i'); fill2.className = 'sld-fill'
  const thumb = document.createElement('b'); thumb.className = 'sld-thumb'
  lane.append(fill2, thumb); el.append(lane)
  const num = oo.num ? Object.assign(document.createElement('output'), { className: 'sld-number' }) : null
  if (num) el.append(num)
  const roundIt = (v) => +Math.min(maxVal, Math.max(minVal, v)).toFixed(signsCount)
  const draw = () => {
    const share = maxVal > minVal ? (val - minVal) / (maxVal - minVal) : 0
    el.style.setProperty('--p', String(share)); el.setAttribute('aria-valuenow', val)
    if (num) num.textContent = oo.format ? oo.format(val) : String(val)
  }
  const set = (vv, event = true) => {
    const nn = roundIt(vv); if (nn === val) return
    val = nn; draw()
    if (event) { el.dispatchEvent(new Event('input', { bubbles: true })); oo.on2?.(val) }
  }
  const byMouse = (e) => {
    const rr = lane.getBoundingClientRect(), bb = thumb.offsetWidth || 18
    const share = Math.min(1, Math.max(0, (e.clientX - rr.left - bb / 2) / Math.max(1, rr.width - bb)))
    // to the nearest step, so the mouse does not give fractions that are not in the scale
    set(minVal + Math.round((share * (maxVal - minVal)) / step) * step)
  }
  el.addEventListener('pointerdown', (e) => { if (el.getAttribute('aria-disabled') === 'true' || e.button !== 0) return; el.setPointerCapture(e.pointerId); el.classList.add('dragging'); el.focus({ focusVisible: false }); byMouse(e) })
  el.addEventListener('pointermove', (e) => { if (el.hasPointerCapture(e.pointerId)) byMouse(e) })
  const release = (e) => { el.classList.remove('dragging'); if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId) }
  el.addEventListener('pointerup', release); el.addEventListener('pointercancel', release)
  el.addEventListener('dblclick', () => { if (el.getAttribute('aria-disabled') !== 'true') set(factory) })
  el.addEventListener('keydown', (e) => {
    const mm = e.shiftKey ? small : large
    const dd = { ArrowRight: mm, ArrowUp: mm, ArrowLeft: -mm, ArrowDown: -mm, PageUp: step * 10, PageDown: -step * 10 }[e.key]
    if (dd !== undefined) { e.preventDefault(); set(val + dd) }
    else if (e.key === 'Home') { e.preventDefault(); set(minVal) } else if (e.key === 'End') { e.preventDefault(); set(maxVal) }
  })
  el.addEventListener('wheel', (e) => {
    if (document.activeElement !== el) return // not in focus: the wheel scrolls the window, as before
    e.preventDefault(); set(val + (e.deltaY < 0 ? 1 : -1) * (e.shiftKey ? small : large))
  }, { passive: false })
  // Compatibility with input[type=range]: .value is a string, writing sends no event (as with input)
  Object.defineProperty(el, 'value', { get: () => String(val), set: (vv) => { val = roundIt(+vv); draw() }, configurable: true })
  Object.defineProperty(el, 'disabled', { get: () => el.getAttribute('aria-disabled') === 'true', set: (vv) => el.setAttribute('aria-disabled', String(!!vv)), configurable: true })
  draw()
  return el
}
function sliderEl(oo) { return animateSlider(document.createElement('div'), oo) }
for (const el of document.querySelectorAll('.sld[data-min]')) animateSlider(el)
