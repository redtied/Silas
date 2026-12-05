// Our own hover tooltip: ONE per app (shared code for the header, menu, panels and internal pages: each window is its own process,
// so the code is shared but the instance is its own). The system tooltip from title is a native Windows control: a grey rectangle in a Windows font
// on our black glass. So on the very first hover title is removed and becomes data-tip, and the system tooltip does not manage
// to appear (it comes later than we take the attribute). All the code that already sets title keeps working as it was.
//
// Rules (plan: "Tooltips"): it appears 500 ms AFTER THE CURSOR STOPS, disappears at once; at an edge it flips;
// pointer-events: none; it fades on scroll, press, focus loss and window hiding; from the keyboard it appears on focus-visible.
const DELAY_MS = 500
const INDENT = 8 // from the element
const EDGE = 6 // from the window edge

let el: HTMLDivElement | null = null
let timer = 0
let owner: Element | null = null

// We take title into data-tip (and keep accessibility: for an icon without text title was the only caption)
function text(hh: Element): string {
  const t = hh.getAttribute('title')
  if (t !== null) {
    if (t.trim()) {
      (hh as HTMLElement).dataset.tip = t
      if (!hh.hasAttribute('aria-label') && !(hh.textContent ?? '').trim()) hh.setAttribute('aria-label', t)
    }
    hh.removeAttribute('title')
  }
  const dd = (hh as HTMLElement).dataset?.tip
  if (dd) return dd
  // An icon without text: its only caption is aria-label, which is also the tooltip (otherwise the user does not know what it is and will not press)
  const aa = hh.getAttribute('aria-label')
  return aa && !(hh.textContent ?? '').trim() && hh.matches('button,a,[role=button],[role=checkbox]') ? aa : ''
}
const find = (cc: EventTarget | null): Element | null => (cc instanceof Element ? cc.closest('[data-tip],[title],button[aria-label],a[aria-label],[role=button][aria-label]') : null)

function layer(): HTMLDivElement {
  if (el) return el
  const ss = document.createElement('style')
  // The theme tokens lie on :root on each of our pages; motion is per design/animacii.md (entry decelerates gently, exit is instant)
  ss.textContent = `.silas-tip{position:fixed;left:0;top:0;z-index:2147483647;max-width:280px;padding:6px 10px;border-radius:var(--r-sm);background:var(--bg-sunken);border:var(--bw,1px) solid var(--line-hi);color:var(--text);font:500 12px/1.35 var(--font);pointer-events:none;user-select:none;opacity:0;transform:translateY(2px);visibility:hidden}.silas-tip.on{opacity:1;transform:none;visibility:visible;transition:opacity var(--t) var(--ease),transform var(--t) var(--ease)}`
  ;(document.head ?? document.documentElement).append(ss)
  el = document.createElement('div'); el.className = 'silas-tip'; el.setAttribute('role', 'tooltip')
  document.body.append(el)
  return el
}

function hideIt(): void {
  clearTimeout(timer); timer = 0; owner = null
  if (el) el.classList.remove('on') // at once, without an exit: the leaving one must not get in the way
}

/**
 * The page's forbidden zone: a rectangle "x,y,w,h" in data-tip-forbidden on <html>.
 *
 * WHY. The window buttons (minimize/maximize/close) in Windows are drawn by the SYSTEM ITSELF over our page
 * (titleBarOverlay). Our tooltip is an ordinary div inside the page, and it physically cannot lie above them: in the header
 * 84 px tall a tooltip from the bottom row flips up and goes exactly under these buttons. From outside this
 * looks like "the caption hides behind the minimize button", and that is just what it is. So the page declares a zone where
 * a tooltip must not go, and we go around it: first sideways, then down.
 */
function ban(): { ll: number; vv: number; pp: number; nn: number } | null {
  const ss = document.documentElement?.dataset?.tipForbidden
  if (!ss) return null
  const [x, y, w, h] = ss.split(',').map(Number)
  if (![x, y, w, h].every((n) => Number.isFinite(n)) || w <= 0 || h <= 0) return null
  return { ll: x, vv: y, pp: x + w, nn: y + h }
}
const crosses = (x: number, y: number, w: number, h: number, zz: { ll: number; vv: number; pp: number; nn: number }): boolean =>
  x < zz.pp && x + w > zz.ll && y < zz.nn && y + h > zz.vv

function show(hh: Element): void {
  const tt = text(hh)
  if (!tt || !hh.isConnected) return
  const ee = layer()
  ee.textContent = tt
  const rr = hh.getBoundingClientRect(), w = ee.offsetWidth, h = ee.offsetHeight
  let y = rr.bottom + INDENT
  if (y + h > innerHeight - EDGE) y = rr.top - INDENT - h // no room below: above the element (the header is a thin window, tooltips from below do not fit in it)
  y = Math.max(EDGE, y)
  const withinBounds = (v: number) => Math.min(Math.max(EDGE, v), Math.max(EDGE, innerWidth - w - EDGE))
  let x = withinBounds(rr.left + rr.width / 2 - w / 2)
  const zz = ban()
  if (zz && crosses(x, y, w, h, zz)) {
    // 1) we move left away from the zone (the window buttons are always in the top right corner)
    const leftSide = zz.ll - EDGE - w
    if (leftSide >= EDGE) x = leftSide
    // 2) it did not fit sideways: we drop the tooltip UNDER the zone if there is room in the window
    else if (zz.nn + INDENT + h <= innerHeight - EDGE) y = zz.nn + INDENT
    // 3) nowhere at all: we leave it as it was, a visible tooltip is better than a hidden one
  }
  ee.style.left = x + 'px'; ee.style.top = y + 'px'
  ee.classList.add('on')
}

function schedule(hh: Element): void {
  clearTimeout(timer); owner = hh
  timer = window.setTimeout(() => show(hh), DELAY_MS)
}

export function enableTips(): void {
  if ((window as unknown as { __silasTip?: boolean }).__silasTip) return
  ;(window as unknown as { __silasTip?: boolean }).__silasTip = true
  // pointerover takes title on the first entry; pointermove restarts the countdown while the tooltip is not yet shown ("after stopping")
  document.addEventListener('pointerover', (e) => { const hh = find(e.target); if (!hh) { hideIt(); return } text(hh); if (hh !== owner) hideIt(); schedule(hh) }, true)
  document.addEventListener('pointermove', (e) => { const hh = find(e.target); if (hh && hh === owner && !el?.classList.contains('on')) schedule(hh) }, true)
  document.addEventListener('pointerout', (e) => { if (!e.relatedTarget) hideIt() }, true)
  for (const ev of ['pointerdown', 'wheel', 'keydown', 'contextmenu', 'dragstart']) document.addEventListener(ev, hideIt, true)
  document.addEventListener('scroll', hideIt, true)
  window.addEventListener('blur', hideIt)
  document.addEventListener('visibilitychange', hideIt)
  // from the keyboard: only when the focus ring is really shown (focus-visible), not after a mouse click
  document.addEventListener('focusin', (e) => { const hh = find(e.target); if (hh && (e.target as Element).matches(':focus-visible')) schedule(hh) }, true)
  document.addEventListener('focusout', hideIt, true)
}
