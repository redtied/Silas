// Common small things of internal pages (the start page and settings window). color.js is needed (the profile mark).
// Everything the user enters we put via textContent/value/attributes, never innerHTML.
const $ = (id) => document.getElementById(id)
function makeEl(tag, cls, text) {
  const e = document.createElement(tag)
  if (cls) e.className = cls
  if (text !== undefined) e.textContent = text
  return e
}
// The coordinate base is needed as a parameter: some of our icons are drawn in a 16x16 grid (the panel header, chat), and in a 24x24 field
// they ended up three times smaller and in the top left corner: in the screenshot it looked like dirt, not like buttons.
const svg = (pathName, size = 14, thickness = 1.8, field = 24) => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  s.setAttribute('viewBox', `0 0 ${field} ${field}`); s.setAttribute('width', size); s.setAttribute('height', size); s.setAttribute('fill', 'none')
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  p.setAttribute('d', pathName); p.setAttribute('stroke', 'currentColor'); p.setAttribute('stroke-width', thickness); p.setAttribute('stroke-linecap', 'round'); p.setAttribute('stroke-linejoin', 'round')
  s.append(p)
  return s
}
const CHEVRON = 'M6 9l6 6 6-6'

// The profile mark: the fill by type in <i>, the edge and glow ALWAYS in color (visible), with a picture too. There is no letter.
function styleAvatar(el, label, url, size) {
  const mm = cleanLabel(label, { color: PRESETS[0], type: 'solid' })
  el.className = 'avatar'; el.replaceChildren()
  el.style.setProperty('--edge', visibleOne2(mm.color)); el.style.setProperty('--fill', fill2(mm.color, mm.type, mm.alpha))
  if (size) el.style.setProperty('--s', size + 'px')
  el.append(document.createElement('i'))
  if (url) { const im = document.createElement('img'); im.alt = ''; im.src = url; el.append(im) }
  return el
}
// We do not trust a file name from JSON: only [\w-]+.png: the path cannot be led outside the pictures directory
const avatarUrl = (base2, file) => (file && /^[\w-]+\.png$/.test(file) ? base2 + file : '')

// --- A dropdown list (a button + a list) instead of the native <select>. The list is position:fixed from the button: the window body scrolls
// and would clip the dropdown at the bottom edge. Returns { el, set(value), get() }.
let openOne = null
function closeList() {
  if (!openOne) return
  openOne.classList.remove('open')
  const sp = openOne.__list
  // For the time of showing the list lives in body (see below why): we return it home, otherwise the second showing will not find it
  if (sp) { sp.classList.remove('open'); if (sp.parentElement !== openOne) openOne.append(sp) }
  openOne = null
}
// "Clicked outside" means outside BOTH the button and the list itself: the list now lives in body, and a check only by .dd
// would close it before the press reaches the item (the item would stop being selectable at all)
const inOurs = (cc) => !!openOne && cc instanceof Node && (openOne.contains(cc) || !!openOne.__list?.contains(cc))
document.addEventListener('mousedown', (e) => { if (openOne && !inOurs(e.target)) closeList() })
// Escape closes the list first, not the whole window (capture + stopImmediatePropagation outruns the common handler)
addEventListener('keydown', (e) => { if (e.key === 'Escape' && openOne) { closeList(); e.stopImmediatePropagation() } }, true)
// Scrolling the BACKDROP closes the list (it is fixed and would drift away from the button), while scrolling the list itself with the wheel does not.
// Before, any closed it: the wheel over a long list (GPUs) closed it on the very first step.
document.addEventListener('scroll', (e) => { if (openOne && !inOurs(e.target)) closeList() }, true)

function dropdown(options, value, on2) {
  let currentOne2 = value
  const root = makeEl('div', 'dd')
  const btn = makeEl('button', 'choice'); btn.type = 'button'
  const label = makeEl('span', 'dd-v')
  btn.append(label, svg(CHEVRON, 11, 2.2))
  const list = makeEl('div', 'dd-list js-strip')
  root.append(btn, list)
  const redraw = () => {
    const oo = options.find(([v]) => v === currentOne2)
    label.textContent = oo ? oo[1] : String(currentOne2 ?? '')
    list.replaceChildren(...options.map(([v, tt]) => {
      const it = makeEl('button', 'dd-it' + (v === currentOne2 ? ' on' : ''), tt); it.type = 'button'
      it.onclick = () => { currentOne2 = v; redraw(); closeList(); if (on2) on2(v) }
      return it
    }))
  }
  root.__list = list
  btn.onclick = () => {
    const previous = openOne === root
    closeList()
    if (previous) return
    root.classList.add('open'); openOne = root
    // WE SHOW THE LIST FROM BODY, NOT FROM THE DROPDOWN ITSELF. The settings window can be dragged with the mouse, and it shifts via the
    // CSS property translate. Any shifted ancestor turns position: fixed from "from the window" into "from this ancestor":
    // the list flew off the screen, and the user saw that the button "does not work" (the owner's complaint 2026-11-27). In body
    // there are no shifted ancestors, so fixed again means fixed.
    document.body.append(list)
    list.classList.add('open')
    const rr = btn.getBoundingClientRect()
    list.style.minWidth = Math.max(rr.width, 160) + 'px'
    // We measure sizes AFTER the list became visible: with display:none they are zero
    const sh = list.offsetWidth, vv = list.offsetHeight, EDGE = 8
    // Horizontally we press to the right edge of the button, but keep within the window: the settings dropdowns stand at the right edge,
    // and a list 230 wide simply spilled off the screen
    let x = rr.left
    if (x + sh > innerWidth - EDGE) x = rr.right - sh
    list.style.left = Math.max(EDGE, Math.min(x, innerWidth - sh - EDGE)) + 'px'
    const fromBelow = innerHeight - rr.bottom - EDGE
    let y = fromBelow >= vv || fromBelow >= rr.top ? rr.bottom + 4 : rr.top - vv - 4
    list.style.top = Math.max(EDGE, Math.min(y, innerHeight - vv - EDGE)) + 'px'
  }
  redraw()
  return { el: root, set(v) { currentOne2 = v; redraw() }, get: () => currentOne2 }
}

// The toggle from the mockup (design/proba-settings.html): button[aria-pressed]
function switchEl(value, on2) {
  const b = makeEl('button', 'toggle'); b.type = 'button'; b.setAttribute('aria-pressed', String(!!value))
  b.onclick = () => { const nn = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', String(nn)); if (on2) on2(nn) }
  return b
}