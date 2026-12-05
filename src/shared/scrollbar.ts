// Own scrollbar: one for the whole app (start page, settings, profile panel, manager, dropdowns, dialogs).
// The native bar is hidden everywhere (scrollbar-width:none + ::-webkit-scrollbar), instead a track OVER the content at the right
// edge: it takes no width, so the column does not jump when it appears. The mouse wheel, keys and touchpad are NOT intercepted and are not
// "improved" with inertia: scrolling stays native. Appearing/fading is only opacity (animacii.md: entry decelerates gently).
// Wiring: the class `js-scrollbar` on a scrollable container (picked up for ones added later too) or Scrollbar.attach(el).
// The content height is taken from the container's scrollHeight: in a virtualized list (the profile manager) it holds
// a full-height spacer, so the thumb corresponds to the WHOLE list length, not the rendered rows.
const REST_MS = 900
const MIN_HEIGHT = 36

const variable = (nameText: string, reserve: string): string => getComputedStyle(document.documentElement).getPropertyValue(nameText).trim() || reserve

function style(): void {
  if (document.getElementById('strip-style')) return
  const s = document.createElement('style'); s.id = 'strip-style'
  s.textContent = `
    * { scrollbar-width: none !important; }
    *::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
    .strip { position: fixed; z-index: 2147483000; width: var(--sb-w, 6px); padding: 0; border-radius: 999px; opacity: 0; pointer-events: none;
      transition: opacity var(--t, 200ms) var(--ease, cubic-bezier(.22,1,.36,1)); }
    .strip.visible { opacity: 1; pointer-events: auto; }
    .strip .scrollbar { position: absolute; left: 0; right: 0; border-radius: 999px; background: var(--steel, #8e8e96); opacity: .7;
      transition: background var(--t-tap, 120ms) var(--ease, ease), opacity var(--t-tap, 120ms) var(--ease, ease); }
    .strip.over .scrollbar, .strip.drag .scrollbar { background: var(--chrome, linear-gradient(#c9c9d2, #8e8e96)); opacity: 1; }
  `
  document.head.append(s)
}

// theme-apply.ts sets style.zoom on the root (text size 0.92 / 1.1). getBoundingClientRect and clientY give screen pixels,
// while left/top/height of the track inside this root are multiplied by the zoom once more, so it drifted from the edge (at 0.92 by ~8%).
// We compute the geometry in screen pixels and write it into styles divided by the zoom.
const zoom = (): number => parseFloat(getComputedStyle(document.documentElement).zoom) || 1

class Track {
  private track = document.createElement('div')
  private thumb = document.createElement('div')
  private timer: ReturnType<typeof setTimeout> | undefined
  private dragging = false
  private offset = 0
  private above = false
  // Observers used to be created and never disconnected: a container removed from the document stayed alive in memory together with them.
  private ro: ResizeObserver
  private byWindow = () => this.layout()
  private shot = false

  constructor(private el: HTMLElement) {
    this.track.className = 'strip'; this.thumb.className = 'scrollbar'; this.track.append(this.thumb)
    document.body.append(this.track)
    el.addEventListener('scroll', () => this.show(), { passive: true })
    // Hovering the container's right edge shows the thumb (the track is pointer-events:none itself while hidden)
    el.addEventListener('pointermove', (e) => { const rr = el.getBoundingClientRect(); if (e.clientX > rr.right - 16) this.show(); })
    this.track.addEventListener('pointerenter', () => { this.above = true; this.track.classList.add('over'); clearTimeout(this.timer) })
    this.track.addEventListener('pointerleave', () => { this.above = false; if (!this.dragging) { this.track.classList.remove('over'); this.deferHide() } })
    this.thumb.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation()
      this.dragging = true; this.track.classList.add('drag')
      this.offset = e.clientY - this.thumb.getBoundingClientRect().top
      this.thumb.setPointerCapture(e.pointerId)
    })
    this.thumb.addEventListener('pointermove', (e) => { if (this.dragging) this.carryOver(e.clientY - this.offset) })
    const end = () => { if (!this.dragging) return; this.dragging = false; this.track.classList.remove('drag'); if (!this.above) this.track.classList.remove('over'); this.deferHide() }
    this.thumb.addEventListener('pointerup', end); this.thumb.addEventListener('pointercancel', end)
    // A click on the track moves the page: the thumb's center goes under the cursor
    this.track.addEventListener('pointerdown', (e) => { if (e.target === this.track) this.carryOver(e.clientY - (this.thumb.offsetHeight * zoom()) / 2) })
    this.ro = new ResizeObserver(() => this.layout()); this.ro.observe(el)
    addEventListener('resize', this.byWindow)
    this.layout()
  }

  // The thumb's vertical position by scroll: the size is proportional to the visible share, at least 36 px
  private sizes() {
    const rr = this.el.getBoundingClientRect(), full = this.el.scrollHeight, visible2 = this.el.clientHeight
    const trackHeight = rr.height - 8
    const heightB = Math.max(MIN_HEIGHT, Math.min(trackHeight, trackHeight * (visible2 / Math.max(1, full))))
    return { rr, full, visible2, trackHeight, heightB, turn: Math.max(1, trackHeight - heightB), scroll: Math.max(1, full - visible2) }
  }
  private carryOver(thumbTop: number): void {
    const { rr, turn, scroll } = this.sizes()
    const share = Math.min(1, Math.max(0, (thumbTop - (rr.top + 4)) / turn))
    this.el.scrollTop = share * scroll
  }
  layout(): void {
    if (!this.el.isConnected) { this.detach(); return }
    const { rr, full, visible2, trackHeight, heightB, turn, scroll } = this.sizes()
    const isNeeded = full > visible2 + 1 && rr.width > 0 && rr.height > 0 && getComputedStyle(this.el).display !== 'none'
    this.track.style.display = isNeeded ? '' : 'none'
    if (!isNeeded) return
    const zz = zoom()
    this.track.style.left = (rr.right / zz - this.track.offsetWidth - 3) + 'px'
    this.track.style.top = (rr.top + 4) / zz + 'px'; this.track.style.height = trackHeight / zz + 'px'
    this.thumb.style.height = heightB / zz + 'px'
    this.thumb.style.top = ((this.el.scrollTop / scroll) * turn) / zz + 'px'
  }
  // Turns off everything that was attached: the observer, the window listener, the timer and the track itself; safe to call again
  detach(): void {
    if (this.shot) return
    this.shot = true
    this.ro.disconnect(); removeEventListener('resize', this.byWindow); clearTimeout(this.timer); this.track.remove()
    hooked.delete(this.el); live.delete(this)
  }
  hung(): boolean { return this.el.isConnected }
  show(): void {
    this.layout()
    this.track.classList.add('visible')
    clearTimeout(this.timer)
    if (!this.dragging && !this.above) this.deferHide()
  }
  private deferHide(): void {
    clearTimeout(this.timer)
    // "Always visible" is a setting (--sb-always: 1): then we do not fade it
    if (variable('--sb-always', '0') === '1') return
    this.timer = setTimeout(() => { if (!this.dragging && !this.above) this.track.classList.remove('visible') }, REST_MS)
  }
}

const hooked = new WeakMap<HTMLElement, Track>()
// A WeakMap cannot be iterated, and removed containers must be found and cleaned, so a live set sits beside it
const live = new Set<Track>()
export const Scrollbar = {
  // Returns a function to turn off: call it when the container leaves the document
  hang(el: HTMLElement): () => void {
    style()
    if (!hooked.has(el)) { const dd = new Track(el); hooked.set(el, dd); live.add(dd) }
    return () => hooked.get(el)?.detach()
  },
  refresh(el?: HTMLElement): void { if (el) hooked.get(el)?.layout() },
}

// Auto-pickup: the class js-scrollbar on existing ones and on ones added later (overlays are redrawn, dropdowns created on the fly)
function pickUp(root: ParentNode): void { for (const el of root.querySelectorAll<HTMLElement>('.js-strip')) Scrollbar.hang(el) }
function start(): void {
  style(); pickUp(document)
  // Removed containers are cleaned here at once: otherwise the track stays hanging in body until someone accidentally calls layout()
  new MutationObserver((ms) => {
    for (const mm of ms) {
      for (const n of m_added(mm)) { if (n.classList.contains('js-strip')) Scrollbar.hang(n); pickUp(n) }
      if (mm.removedNodes.length) for (const dd of [...live]) if (!dd.hung()) dd.detach()
    }
  }).observe(document.documentElement, { childList: true, subtree: true })
}
const m_added = (mm: MutationRecord): HTMLElement[] => [...mm.addedNodes].filter((n): n is HTMLElement => n instanceof HTMLElement)
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start()
;(window as unknown as { Scrollbar: typeof Scrollbar }).Scrollbar = Scrollbar
