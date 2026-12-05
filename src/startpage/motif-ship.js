// Motif "Ship": a carrack on waves under a sky with a sun or moon. Drawn ENTIRELY in code (outlines and smooth curves),
// not a single picture: a picture in a theme is a file on disk and a risk of a network address, while a drawn silhouette weighs nothing.
// The same code gives three different themes ("Caravel", "Night frigate", "Storm"): they differ by colors and wave strength.
//
// How it is made to run on an i3:
//  - the sky with the sun and stars are drawn ONCE into a blank canvas, in the frame one drawImage;
//  - the ship is a blank too: in the frame only rotation and rocking (rocking is sines, not physics);
//  - waves are three strips by sines with a 12 px step, the far one lighter and slower, the near one overlaps the hull;
//  - readability: the CSS mask at #c[data-motif=ship] darkens the middle where the search and cards stand.
// Settings (shared/theme.ts -> MOTIF_SETTINGS.ship): sky/horizon are the sky colors at the top and at the horizon, light is the color
// of the sun or moon, hull is the ship silhouette, sea is the water color; waves 0.2...1.6 is the wave height, speed 0.2...2, stars are the stars.
MOTIFS.ship = { create(c, nn, oo) {
  const g = c.getContext('2d')
  const quietly = matchMedia('(prefers-reduced-motion: reduce)').matches
  const col = (kk, req) => (typeof nn[kk] === 'string' && /^#[0-9a-f]{6}$/i.test(nn[kk]) ? nn[kk] : req)
  const SKY = col('sky', '#1a1630'), HORIZON = col('horizon', '#e8935a'), LUMINARY = col('light', '#ffd9a0'), HULL = col('hull', '#0b0810'), SEA = col('more', '#141226')
  const WAVES = Math.min(1.6, Math.max(0.2, nn.waves ?? 0.7)), SPEED = Math.min(2, Math.max(0.2, nn.speed ?? 0.8)), STARS = nn.stars !== false
  let W = 0, H = 0, sky = null, ship = null, loop = null, horizonLineY = 0, zoom = 1

  // A mix of two #rrggbb: needed for the haze at the horizon and the glint on the water, the theme has no colors for this
  const mixture = (a, b, t) => {
    const p = (s, i) => parseInt(s.slice(1 + i * 2, 3 + i * 2), 16)
    return '#' + [0, 1, 2].map((i) => Math.round(p(a, i) + (p(b, i) - p(a, i)) * t).toString(16).padStart(2, '0')).join('')
  }

  function drawSky() {
    sky = new OffscreenCanvas(W, H)
    const s = sky.getContext('2d')
    const grp = s.createLinearGradient(0, 0, 0, horizonLineY)
    grp.addColorStop(0, SKY); grp.addColorStop(1, HORIZON)
    s.fillStyle = grp; s.fillRect(0, 0, W, H)
    if (STARS) { // deterministic "stars": the same sky at every resize
      let x = 12345
      const rnd = () => ((x = (x * 1664525 + 1013904223) >>> 0) / 4294967296)
      s.fillStyle = '#ffffff'
      for (let i = 0; i < 90; i++) { s.globalAlpha = 0.15 + rnd() * 0.5; s.fillRect(rnd() * W, rnd() * horizonLineY * 0.8, 1.4, 1.4) }
      s.globalAlpha = 1
    }
    const sx = W * 0.3, sy = horizonLineY - H * 0.11, r = Math.min(W, H) * 0.055
    const halo = s.createRadialGradient(sx, sy, r * 0.4, sx, sy, r * 7)
    halo.addColorStop(0, LUMINARY + '88'); halo.addColorStop(1, LUMINARY + '00')
    s.fillStyle = halo; s.fillRect(0, 0, W, H)
    s.fillStyle = LUMINARY; s.beginPath(); s.arc(sx, sy, r, 0, 7); s.fill()
  }

  // A carrack: a hull with a high stern, three masts, square and lateen sails, a pennant. Coordinates in "units" 0...100 across the width.
  function drawShip() {
    const sh = Math.round(Math.min(W * 0.42, H * 0.62) * 1.0), vv = Math.round(sh * 0.95)
    ship = new OffscreenCanvas(sh, vv)
    const s = ship.getContext('2d'), u = sh / 100
    s.fillStyle = HULL; s.strokeStyle = HULL; s.lineCap = 'round'
    const PP = (...tt) => { s.beginPath(); tt.forEach(([x, y], i) => (i ? s.lineTo(x * u, y * u) : s.moveTo(x * u, y * u))); s.closePath(); s.fill() }
    // hull: a sharp bow on the left, a high stern on the right
    s.beginPath(); s.moveTo(4 * u, 66 * u); s.quadraticCurveTo(10 * u, 84 * u, 30 * u, 88 * u)
    s.lineTo(78 * u, 88 * u); s.quadraticCurveTo(92 * u, 86 * u, 96 * u, 62 * u); s.lineTo(96 * u, 54 * u); s.lineTo(84 * u, 54 * u)
    s.lineTo(84 * u, 62 * u); s.lineTo(18 * u, 62 * u); s.lineTo(4 * u, 60 * u); s.closePath(); s.fill()
    s.lineWidth = 1.1 * u
    for (const [x, top] of [[27, 8], [49, 2], [70, 14]]) { s.beginPath(); s.moveTo(x * u, 62 * u); s.lineTo(x * u, top * u); s.stroke() } // masts
    s.lineWidth = 0.7 * u
    s.beginPath(); s.moveTo(4 * u, 60 * u); s.lineTo(-2 * u, 50 * u); s.stroke() // bowsprit
    // sails: billowed in an arc forward; a background silhouette, so one color
    const sail = (x0, x1, y0, y1, inflate) => {
      s.beginPath(); s.moveTo(x0 * u, y0 * u); s.lineTo(x1 * u, y0 * u)
      s.quadraticCurveTo((x1 + inflate) * u, ((y0 + y1) / 2) * u, x1 * u, y1 * u)
      s.lineTo(x0 * u, y1 * u); s.quadraticCurveTo((x0 + inflate) * u, ((y0 + y1) / 2) * u, x0 * u, y0 * u); s.fill()
    }
    sail(14, 40, 12, 34, 5); sail(15, 39, 38, 58, 4)
    sail(36, 62, 6, 30, 6); sail(37, 61, 34, 56, 5)
    PP([70, 18], [92, 40], [70, 56]) // a lateen sail on the mizzen
    PP([49, 2], [49, -1], [57, 0.5]) // a pennant on the main mast
    return
  }

  function size() {
    W = c.width = c.clientWidth || innerWidth; H = c.height = c.clientHeight || innerHeight
    horizonLineY = H * 0.68; zoom = H / 800
    drawSky(); drawShip()
    frame(2500) // a frame at once: without it the canvas is empty until the first rAF (and for a window covered by another rAF does not happen at all)
  }

  const wave = (x, t, A, L, v, ff) => Math.sin(x / L + t * v + ff) * A + Math.sin(x / (L * 0.53) - t * v * 1.3 + ff * 2) * A * 0.45
  function stripe(t, y0, A, L, v, ff, color) {
    g.fillStyle = color; g.beginPath(); g.moveTo(0, H)
    for (let x = 0; x <= W + 12; x += 12) g.lineTo(x, y0 + wave(x, t, A * zoom, L, v, ff))
    g.lineTo(W, H); g.closePath(); g.fill()
  }

  function frame(ms) {
    const t = (ms / 1000) * SPEED
    g.drawImage(sky, 0, 0)
    // far water: lighter and calmer, mixed with the horizon color: a "haze"
    const haze = mixture(SEA, HORIZON, 0.35)
    stripe(t, horizonLineY, 4 * WAVES, 90, 0.7, 0, haze)
    // the ship on the middle strip: rocking and drift up and down along the wave under it
    const kx = W * 0.64, ky = horizonLineY + 22 * zoom + wave(kx, t, 7 * WAVES * zoom, 120, 0.9, 1.2)
    const angle = Math.sin(t * 0.9) * 0.022 * WAVES + Math.sin(t * 0.37) * 0.012
    g.save(); g.translate(kx, ky); g.rotate(angle); g.drawImage(ship, -ship.width * 0.5, -ship.height * 0.86); g.restore()
    stripe(t, horizonLineY + 40 * zoom, 9 * WAVES, 140, 1.0, 2, mixture(SEA, HORIZON, 0.12))
    stripe(t, horizonLineY + 90 * zoom, 14 * WAVES, 200, 1.25, 4, SEA)
  }

  size()
  addEventListener('resize', size)
  if (!quietly && !oo.thumbnail) {
    loop = startLoop(c, (t) => frame(t), { slowly: oo.slow || (() => false) })
  } else if (oo.thumbnail) frame(2000)
  return { stop() { loop?.stop(); removeEventListener('resize', size) }, resize() { size() } }
} }
