// The cursor effect for OUR pages (start page, settings). On sites it is absent and cannot be: a layer over a foreign page
// is visible to its scripts and gives the browser away. Turned on by the theme parameter "cursor" (personalization -> "Cursor effect"):
//   sparks  - tiny warm sparks fly out behind a moving cursor, nothing at rest (for "The Last Supper");
//   stars   - stardust trails behind the cursor, neighboring sparks are joined by thin lines, like a constellation ("The School of Athens").
// Off by default for all themes except two where it is part of the image. One canvas for the whole window, pointer-events: none, inside at
// half the screen (enough for a weak machine, and soft edges are only prettier), paused in a hidden window, and with
// prefers-reduced-motion it does not start at all.
const CURSOR = (() => {
  const root = document.documentElement
  let canvas = null, g = null, raf = 0, kind = 'net', mouse = { x: -999, y: -999, vx: 0, vy: 0, has: false }, lightness = { x: 0, y: 0, a: 0 }
  let particles = [], previousOne2 = 0
  const zoom = 0.5
  const quietly = () => matchMedia('(prefers-reduced-motion: reduce)').matches

  function size() { if (!canvas) return; canvas.width = Math.max(2, Math.round(innerWidth * zoom)); canvas.height = Math.max(2, Math.round(innerHeight * zoom)) }
  function moving(e) {
    const dx = e.clientX - mouse.x, dy = e.clientY - mouse.y
    mouse.vx = mouse.has ? dx : 0; mouse.vy = mouse.has ? dy : 0
    mouse.x = e.clientX; mouse.y = e.clientY; mouse.has = true
    if (kind === 'stars' && mouse.vx * mouse.vx + mouse.vy * mouse.vy > 9) {
      for (let i = 0; i < 1; i++) particles.push({ x: mouse.x + (Math.random() - .5) * 6, y: mouse.y + (Math.random() - .5) * 8, vx: (Math.random() - .5) * .35 - mouse.vx * .01, vy: (Math.random() - .5) * .35 + .12, life: 1, size: .7 + Math.random() * 1.2, flicker: Math.random() * 6.28 })
      if (particles.length > 40) particles.splice(0, particles.length - 40)
    }
  }
  const left2 = () => { mouse.has = false }

  // Sparks: tiny warm dots, born ONLY while the cursor moves and fading within half a second. No darkening and no
  // glow (the former "torch" covered the picture and hindered seeing what is under the cursor); at rest there is nothing on screen.
  function sparkFrame(t, dt) {
    const w = canvas.width, h = canvas.height, s = zoom
    g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, w, h)
    if (mouse.has && Math.abs(mouse.vx) + Math.abs(mouse.vy) > 3 && Math.random() < .7) {
      particles.push({ x: mouse.x + (Math.random() - .5) * 6, y: mouse.y + (Math.random() - .5) * 6, vx: (Math.random() - .5) * 14, vy: -(6 + Math.random() * 14), life: 1, size: .5 + Math.random() * .7 })
    }
    mouse.vx = mouse.vy = 0 // the next movement will set it anew; without this "speed" would stick while the mouse stands still
    if (particles.length > 40) particles.splice(0, particles.length - 40)
    particles = particles.filter((p) => (p.life -= dt * 2.2) > 0)
    g.globalCompositeOperation = 'lighter'
    for (const p of particles) {
      p.x += p.vx * dt; p.y += p.vy * dt
      g.fillStyle = `rgba(255,${150 + Math.round(p.life * 70)},80,${Math.min(1, p.life * 1.1)})`
      g.beginPath(); g.arc(p.x * s, p.y * s, Math.max(.6, p.size), 0, 7); g.fill()
    }
  }

  function starFrame(t, dt) {
    const w = canvas.width, h = canvas.height, s = zoom
    g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, w, h)
    g.globalCompositeOperation = 'lighter'
    particles = particles.filter((p) => (p.life -= dt * 1.4) > 0)
    for (const p of particles) { p.x += p.vx * dt * 60; p.y += p.vy * dt * 60 }
    // constellation: sparks close to each other are joined by a thread, the transparency by the lesser of the lives
    g.lineWidth = 1
    for (let i = 0; i < particles.length; i++) for (let j = i + 1; j < particles.length; j++) {
      const a = particles[i], b = particles[j], d = Math.hypot(a.x - b.x, a.y - b.y)
      if (d > 48) continue
      g.strokeStyle = `rgba(240,205,130,${(1 - d / 48) * .4 * Math.min(a.life, b.life)})`
      g.beginPath(); g.moveTo(a.x * s, a.y * s); g.lineTo(b.x * s, b.y * s); g.stroke()
    }
    for (const p of particles) {
      const flick = .65 + .35 * Math.sin(t * 5 + p.flicker), r = p.size * s * 1.6 * (.6 + .4 * p.life), x = p.x * s, y = p.y * s
      g.fillStyle = `rgba(255,226,160,${p.life * flick})`
      g.beginPath() // a four-ray star: a rhombus with concave sides
      g.moveTo(x, y - r * 2); g.quadraticCurveTo(x, y, x + r * 2, y); g.quadraticCurveTo(x, y, x, y + r * 2); g.quadraticCurveTo(x, y, x - r * 2, y); g.quadraticCurveTo(x, y, x, y - r * 2); g.fill()
    }
  }

  function loop(ms) {
    raf = requestAnimationFrame(loop)
    const dt = Math.min(.05, previousOne2 ? (ms - previousOne2) / 1000 : .016)
    if (ms - previousOne2 < 30) return // ~30 frames a second: the effect is background, 60 is of no use to a weak machine
    previousOne2 = ms
    if (kind === 'sparks') sparkFrame(ms / 1000, dt); else starFrame(ms / 1000, dt)
  }

  function stopFn() {
    cancelAnimationFrame(raf); raf = 0
    removeEventListener('pointermove', moving); document.removeEventListener('pointerleave', left2); removeEventListener('resize', size)
    canvas?.remove(); canvas = null; g = null; particles = []; mouse.has = false; lightness.a = 0
  }
  function start() {
    stopFn()
    const wanted = root.dataset.cursor
    if ((wanted !== 'sparks' && wanted !== 'stars') || quietly()) { kind = 'net'; return }
    kind = wanted
    canvas = document.createElement('canvas')
    canvas.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147483000'
    g = canvas.getContext('2d'); size()
    document.body.append(canvas)
    addEventListener('pointermove', moving, { passive: true }); document.addEventListener('pointerleave', left2); addEventListener('resize', size)
    previousOne2 = 0; raf = requestAnimationFrame(loop)
  }
  // The theme is changed on the fly: we rebuild the effect when the attribute changes. A hidden window pauses.
  new MutationObserver(start).observe(root, { attributes: true, attributeFilter: ['data-cursor'] })
  document.addEventListener('visibilitychange', () => { if (document.hidden) { cancelAnimationFrame(raf); raf = 0 } else if (kind !== 'net' && !raf) raf = requestAnimationFrame(loop) })
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start()
  // A manual frame for the test bench check: for a window covered by others requestAnimationFrame does not fire at all
  const byHand = (ms) => { if (kind === 'sparks') sparkFrame(ms / 1000, .03); else if (kind === 'stars') starFrame(ms / 1000, .03) }
  return { start, byHand, moving, kind: () => kind }
})()
