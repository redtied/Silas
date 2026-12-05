// MOTIF "signs" (the field of signs): a 3D camera flight (voidcode.pro, design.md "Motion") with DEPTH SIGNS from design.md "Field of signs".
// Each sign has its own z, the scale is ~ 1/z, the camera moves forward, a sign that flew past the camera respawns in the distance on a
// random track. The edges are raised: the field bulges as a hill, and does not lie like wallpaper.
//
// Five depth layers (size/blur/transparency from design.md, do not change by eye):
//   20 / 30 / 46 / 70 / 104 px,  blur 0 / 0 / 0.6 / 2.2 / 5 px,  transparency 0.10-0.20 ... 0.44-0.72.
// A sign's layer is determined by its z: while it flies toward the camera, it moves from a far layer to a near one (and grows).
//
// WHY it is built so (gotchas already stepped on):
//  - Signs in the field are SOLID (variant A). With grooves a small figure turns into noise.
//  - The blur of near ones is PRINTED INTO A SPRITE once at generation. ctx.filter in every frame on an i3 kills the frame rate.
//    Without blur the field is flat: depth of field gives the volume.
//  - The transparency of far ones is not below 0.10: at 0.035-0.2 the field vanished entirely.
//  - The Unbounded font must be awaited BEFORE generating sprites, otherwise canvas draws the S with the system font.
//  - 180 signs (design.md). If a frame is heavy, the count lowers BY ITSELF; it never grows back.
MOTIFS.signs = { create(c, setup, opts) {
  const g = c.getContext('2d')
  const LANES = 48, Z_NEAR = 0.78, Z_FAR = 4.9, WIDTH = 2.55, LIFT = 0.5
  const START = setup.signs ?? 180, MINIMUM = Math.min(START, setup.minimum ?? 90)
  let N = START

  // size is the sign size, b is blur, a is the transparency range, upTo is the layer's upper z bound (layers go from far to near
  // by ascending index: 0 is the farthest). The z bounds are chosen so that the layer width in z gives
  // "many far ones, a few near ones" without separate distribution.
  const layers = [
    { rr: 20, b: 0, a: [.10, .20], since: 3.6 }, { rr: 30, b: 0, a: [.16, .30], since: 2.5 }, { rr: 46, b: .6, a: [.26, .44], since: 1.7 },
    { rr: 70, b: 2.2, a: [.36, .58], since: 1.1 }, { rr: 104, b: 5, a: [.44, .72], since: 0 },
  ]
  // the center of each layer's z strip: the sprite's "native" size is tied to it
  const center = layers.map((ss, i) => ((i === 4 ? Z_NEAR : ss.since) + (i === 0 ? Z_FAR : layers[i - 1].since)) / 2)
  const layerByZ = (z) => { for (let i = 0; i < 4; i++) if (z >= layers[i].since) return i; return 4 }
  let sprites = null, loop = null, alive2 = true

  const quietly = matchMedia('(prefers-reduced-motion: reduce)').matches
  const mousePresent = !quietly && !opts.thumbnail && matchMedia('(hover: hover) and (pointer: fine)').matches
  let mx = -1e4, mouseY = -1e4
  const listeners = []
  if (mousePresent) {
    const dv = (e) => { mx = e.clientX; mouseY = e.clientY }, uh = () => { mx = mouseY = -1e4 }
    addEventListener('pointermove', dv); document.addEventListener('mouseleave', uh)
    listeners.push(() => { removeEventListener('pointermove', dv); document.removeEventListener('mouseleave', uh) })
  }

  let W, H, scaleX
  function size() {
    W = c.width = c.clientWidth || innerWidth; H = c.height = c.clientHeight || innerHeight
    scaleX = (W * 0.5 * 1.6) / WIDTH // at z=1.6 the field edge is exactly at the screen edge
    if (quietly && sprites) frame(0, 0)
  }

  function reset2(p, first2) {
    const lane = (Math.random() * LANES) | 0
    p.xw = (((lane + Math.random()) / LANES) * 2 - 1) * WIDTH
    p.e = 0.59 + Math.random() * 0.12
    p.z = first2 ? Z_NEAR + Math.pow(Math.random(), 0.8) * (Z_FAR - Z_NEAR) : Z_FAR + Math.random() * 0.1
    p.k = Math.random() // the share inside the layer's transparency range is constant for a sign
    p.ff = Math.random() * 6.28; p.ss = 0.25 + Math.random() * 0.45
    p.ox = p.oy = p.vx = p.vy = 0
  }
  const pieces = Array.from({ length: START }, () => { const p = {}; reset2(p, true); return p })

  // THE WAVE ON PROFILE CHANGE (design.md "Field of signs"): the field rolls from left to right over ~600 ms, signs on the crest
  // brighter and larger. The meaning is literal: the profile changed, the fingerprint was rebuilt, and the field of signs shows it.
  // The wave is not a separate animation on top but a multiplier inside the frame: a separate layer on an i3 would cost one more pass.
  let waveFrom = 0
  const WAVE_MS = 600
  function wave() { waveFrom = performance.now() }

  function frame(t, dt) {
    g.clearRect(0, 0, W, H)
    const v = dt * 1.04 * (opts.slow() ? 0.25 : 1)
    const fadeOut = Math.exp(-dt * 5)
    // The crest position: from -0.15 to 1.15 of the screen width, so the wave enters and leaves past the edge rather than appearing within it
    const share = waveFrom ? (performance.now() - waveFrom) / WAVE_MS : 2
    const crest = share <= 1 ? (-0.15 + share * 1.3) * W : null
    if (share > 1) waveFrom = 0
    // Drawing order: from far to near (by descending z), otherwise near blurred signs would lie under far ones.
    // We sort only the first N: at 180 items it is pennies.
    for (let i = 0; i < N; i++) {
      const p = pieces[i]
      p.z -= v
      if (p.z < Z_NEAR) reset2(p, false)
    }
    const order = pieces.slice(0, N).sort((a, b) => b.z - a.z)
    for (const p of order) {
      const z = p.z
      const ll = layerByZ(z), sl = layers[ll], sp = sprites[ll]
      // the size grows smoothly with 1/z inside a layer; the blur step at the layer boundary is hidden by low transparency
      const dw = sp.width * (center[ll] / z)
      const tilt = p.xw / WIDTH
      let sx = W / 2 + (p.xw / z) * scaleX
      let sy = (0.31 + (p.e - tilt * tilt * LIFT) / z) * H

      if (mousePresent) {
        const dx = sx + p.ox - mx, dy = sy + p.oy - mouseY, d2 = dx * dx + dy * dy
        if (d2 < 3025 && d2 > 1) { const d = Math.sqrt(d2); p.vx = (dx / d) * 320; p.vy = (dy / d) * 320 }
        p.ox = (p.ox + p.vx * dt) * fadeOut; p.oy = (p.oy + p.vy * dt) * fadeOut
        p.vx *= fadeOut; p.vy *= fadeOut
        sx += p.ox; sy += p.oy
      }
      if (sx < -dw || sx > W + dw || sy > H + dw) continue

      let a = sl.a[0] + p.k * (sl.a[1] - sl.a[0])
      if (z > 4.5) a *= Math.max(0, (Z_FAR - z) / 0.4) // appears from the distance and does not pop out
      else if (z < 1.05) a *= (z - Z_NEAR) / 0.27 // dissolves at the camera
      let zoom = 1
      if (crest !== null) {
        // A Gaussian hump ~W/6 wide: a sign at the crest becomes brighter and larger, the others are not touched at all
        const dd = (sx - crest) / (W / 6)
        const hump = Math.exp(-dd * dd)
        a = Math.min(1, a * (1 + 1.6 * hump))
        zoom = 1 + 0.22 * hump
      }
      g.globalAlpha = a * (0.82 + 0.18 * Math.sin((t / 1000) * p.ss + p.ff))
      const rw = dw * zoom
      g.drawImage(sp, sx - rw / 2, sy - rw / 2, rw, rw)
    }
    g.globalAlpha = 1
  }

  async function start() {
    await document.fonts.load('700 100px Unbounded', 'S') // without this canvas draws the S with the system font
    // Sprites: a solid sign + blur baked once. The canvas field with a margin of b*3 on each side so the blur is not clipped.
    sprites = layers.map((ss) => {
      const o = document.createElement('canvas')
      o.width = o.height = ss.rr + ss.b * 6
      const og = o.getContext('2d')
      if (ss.b) og.filter = `blur(${ss.b}px)`
      og.drawImage(mark(ss.rr, 'A', opts.text || themeColor('--text', '#f2f2f5')), ss.b * 3, ss.b * 3)
      return o
    })
    if (quietly) frame(0, 0)
    else loop = startLoop(c, frame, { slowly: opts.slow, thresholdMs: 26, win: 90, onDip: () => { if (N > MINIMUM) N = Math.max(MINIMUM, (N * 0.8) | 0) } })
    if (!alive2) loop?.stop()
  }

  addEventListener('resize', size)
  size()
  start()
  return {
    stop() { alive2 = false; loop?.stop(); listeners.forEach((ff) => ff()); removeEventListener('resize', size) },
    resize() { size() },
    // Called on profile change (app.js). Other motifs have no such method: the call goes via "?."
    wave() { if (!quietly) wave() },
  }
} }