// Background motifs: separate modules with ONE contract, so a second theme does not require rewriting the first.
//   MOTIFS.<name>.create(canvas, settings, { slow: () => bool, thumbnail?: bool }) -> { stop(), resize() }
// Shared rules (for all motifs): sprites are drawn in advance (OffscreenCanvas), blur is baked into the sprite rather than enabled
// in the frame; pause in a hidden window; prefers-reduced-motion is one static frame; "slow the background" is ~24 fps and 4 times
// slower; if a frame is heavy (on average above the threshold), the point count lowers by itself, it does not grow back.
const MOTIFS = {}

// The shared loop: pause in a hidden window, slowing, frame measuring. Returns { stop(), quiet }.
function startLoop(canvas, frame, { slowly, onDip, thresholdMs = 20, win = 60 }) {
  const quietly = matchMedia('(prefers-reduced-motion: reduce)').matches
  let running = true, raf = 0, previousOne2 = 0, sum = 0, n = 0
  // Measured on a MacBook Air M3 (2026-12-05): the idle start page cost ~40% CPU, stopping the loop took it to ~0. So: 30 fps on Mac (Retina glass is expensive),
  // and the loop sleeps when nothing has touched the page for 20 s (a window without focus, an overlay on top, the user away) and wakes on any input.
  const frameGap = /Mac/i.test(navigator.platform) ? 33 : 15
  let lastActivity = performance.now(), asleep = false
  const wake = () => { lastActivity = performance.now(); if (asleep && running && !quietly && !document.hidden) { asleep = false; raf = requestAnimationFrame(step) } }
  for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'focus']) addEventListener(ev, wake, { passive: true })
  const step = (t) => {
    if (!running) return
    if (!canvas.isConnected) { stop(); return } // the canvas was removed from the page (a theme card closed): we stop ourselves
    if (t - lastActivity > 20000) { asleep = true; raf = 0; previousOne2 = 0; return } // nobody is looking: stop drawing until the next input
    raf = requestAnimationFrame(step)
    const slowish = slowly()
    if (slowish && t - previousOne2 < 41) return // in slow mode we also cut the frame rate (~24 fps)
    if (!slowish && previousOne2 && t - previousOne2 < frameGap) return // never above ~60 fps (30 on Mac): on 120 Hz screens the glass would be recomputed twice as often for nothing
    const ms = previousOne2 ? t - previousOne2 : 16
    previousOne2 = t
    frame(t, Math.min(0.1, ms / 1000))
    if (slowish) { sum = n = 0; return } // in slow mode we do not measure: there a drop is not about load
    sum += ms
    if (++n === win) { if (sum / win > thresholdMs && onDip) onDip(); sum = n = 0 }
  }
  const pause = () => { cancelAnimationFrame(raf); raf = 0; previousOne2 = 0 }
  const visibility = () => { if (document.hidden) pause(); else if (running && !quietly && !raf) raf = requestAnimationFrame(step) }
  function stop() { running = false; pause(); document.removeEventListener('visibilitychange', visibility); for (const ev of ['pointermove', 'pointerdown', 'keydown', 'wheel', 'focus']) removeEventListener(ev, wake) }
  document.addEventListener('visibilitychange', visibility)
  if (!quietly) raf = requestAnimationFrame(step)
  return { stop, quietly }
}

// The color of a CSS variable (the theme palette p1..p6 arrives here via :root)
// "Dots by accent": the motif's main color is taken from the theme accent (--steel-hi) instead of text/steel
const themeColor = (nameText, reserve) => {
  const kk = document.documentElement
  if (kk.dataset.dots === 'accent' && (nameText === '--text' || nameText === '--steel')) nameText = '--steel-hi'
  return getComputedStyle(kk).getPropertyValue(nameText).trim() || reserve
}

// The loader for the page: one active motif on the canvas, switching on theme change, "slow" from the user and battery.
const MOTIF = (() => {
  let canvas = null, currentOne = null, theme = null, slowDown = false, onBattery = false
  const slowly = () => slowDown || onBattery
  const label = () => document.documentElement.classList.toggle('slow', slowly()) // the lens is turned off in slow mode
  if (navigator.getBattery) navigator.getBattery().then((b) => {
    const refresh = () => { onBattery = !b.charging; label() }
    b.addEventListener('chargingchange', refresh); refresh()
  }).catch(() => {})

  function launch(tt) {
    currentOne?.stop(); currentOne = null
    theme = tt
    if (!canvas) return
    // If there is a background file, it is the background: the motif is turned off together with the canvas (preview thumbnails in settings bypass this branch)
    if (typeof BG !== 'undefined' && BG.applyIt(tt)) { canvas.style.display = 'none'; return }
    canvas.style.display = ''
    canvas.dataset.motif = tt.motif // The CSS darkening mask under the content depends on the motif
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height)
    const mm = MOTIFS[tt.motif] || MOTIFS.net
    currentOne = mm.create(canvas, tt.settingsMotif || {}, { slow: slowly })
  }
  return {
    start(canvas2) {
      canvas = canvas2
      const tt = window.silasTheme?.current?.()
      if (!tt) return
      launch(tt)
      window.silasTheme.onChangeCall((nn) => launch(nn))
    },
    slowIt(v) { slowDown = !!v; label() },
    // The wave across the field of signs on profile change: only the "signs" motif has it, for the others the call simply does nothing
    wave() { currentOne?.wave?.() },
    instance: () => currentOne, // for checking (the point count and so on)
    // For theme card previews: an independent instance on its own canvas (does not touch the main one)
    thumbnail(canvas2, tt) { return (MOTIFS[tt.motif] || MOTIFS.net).create(canvas2, tt.settingsMotif || {}, { slow: () => slowDown, thumbnail: true, palette: [1, 2, 3, 4, 5, 6].map((i) => tt.tokens['p' + i]), text: tt.tokens.text, steel: tt.tokens.steel }) },
  }
})()
