// Motif "Neon": a night city in three kinds. Drawn only by code (canvas 2D), without pictures.
//   rain    - neon rain: layered skyscrapers, blinking windows, slanting rain, wet asphalt with reflected lights;
//   tokyo   - a night street: vertical signs, bokeh lights, a light layer parallax;
//   synthwave - synthwave: a gradient sky, a striped sun, mountains and a grid receding to the horizon.
// Lightness for an i3: the background (sky, houses) is drawn once into a blank; in the frame one drawImage of the blank and small things on top: up to ~160 drops, a couple of dozen
// windows and bokeh. Pause in a hidden window and "slow the background" are handled by the shared loop (motif.js -> startLoop).
// Settings (shared/theme.ts -> MOTIF_SETTINGS.neon): kind, colors sky/horizon/neon1/neon2/neon3, speed 0.2...2, density 0.2...1.5.
MOTIFS.neon = { create(c, nn, oo) {
  const g = c.getContext('2d')
  const col = (kk, req) => (typeof nn[kk] === 'string' && /^#[0-9a-f]{6}$/i.test(nn[kk]) ? nn[kk] : req)
  const LOOK2 = ['rain', 'tokyo', 'synthwave'].includes(nn.kind) ? nn.kind : 'rain'
  const SKY = col('sky', '#07040f'), HORIZON = col('horizon', '#2a0f4a'), N1 = col('neon1', '#ff2bd6'), N2 = col('neon2', '#18f0ff'), N3 = col('neon3', '#ffd23f')
  const SPD = Math.min(2, Math.max(0.2, nn.speed ?? 1)), DENS = Math.min(1.5, Math.max(0.2, nn.density ?? 1))
  const mini = !!oo.thumbnail
  let W = 0, H = 0, background = null, loop = null, horizonY = 0
  let drops = [], windows = [], bokeh = [], signs2 = []

  // pseudo-randomness by seed: the same city at every resize, without "blinking" of a new layout
  const RNG = (seed) => { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
  const rgba = (hex, a) => { const p = (i) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16); return `rgba(${p(0)},${p(1)},${p(2)},${a})` }

  function houses(s, r, layer, color, minB, maxB, windowColors) {
    let x = -20
    while (x < W + 20) {
      const w = (28 + r() * 70) * (1 + layer * 0.35), h = H * (minB + r() * (maxB - minB))
      s.fillStyle = color; s.fillRect(x, horizonY - h, w, h + H * 0.2)
      if (windowColors) for (let wy = horizonY - h + 10; wy < horizonY - 6; wy += 11) for (let wx = x + 5; wx < x + w - 6; wx += 9) {
        if (r() < 0.22) { s.fillStyle = rgba(windowColors[Math.floor(r() * windowColors.length)], 0.35 + r() * 0.5); s.fillRect(wx, wy, 4, 5) }
      }
      x += w + r() * 8
    }
  }

  function drawBackground() {
    background = new OffscreenCanvas(W, H)
    const s = background.getContext('2d'), r = RNG(LOOK2 === 'rain' ? 11 : LOOK2 === 'tokyo' ? 22 : 33)
    horizonY = LOOK2 === 'synthwave' ? H * 0.62 : H * 0.7
    const sky = s.createLinearGradient(0, 0, 0, horizonY)
    sky.addColorStop(0, SKY); sky.addColorStop(1, HORIZON)
    s.fillStyle = sky; s.fillRect(0, 0, W, H)
    if (LOOK2 === 'synthwave') {
      // the sun with cut-out stripes and a glow
      const sx = W / 2, sy = horizonY - H * 0.1, R = Math.min(W, H) * 0.2
      const sv = s.createRadialGradient(sx, sy, R * 0.6, sx, sy, R * 2.6); sv.addColorStop(0, rgba(N1, 0.35)); sv.addColorStop(1, rgba(N1, 0))
      s.fillStyle = sv; s.fillRect(0, 0, W, H)
      const sun = s.createLinearGradient(0, sy - R, 0, sy + R); sun.addColorStop(0, N3); sun.addColorStop(1, N1)
      s.fillStyle = sun; s.beginPath(); s.arc(sx, sy, R, 0, 7); s.fill()
      s.globalCompositeOperation = 'destination-out'
      for (let i = 0; i < 6; i++) { const y = sy + R * (0.05 + i * 0.16), h = 2 + i * 1.6; s.fillRect(sx - R, y, R * 2, h) }
      s.globalCompositeOperation = 'source-over'
      // mountains as a silhouette
      s.fillStyle = '#0a0414'; s.beginPath(); s.moveTo(0, horizonY)
      for (let x = 0; x <= W; x += W / 40) s.lineTo(x, horizonY - (Math.abs(Math.sin(x * 0.011 + 1.3)) * 0.8 + 0.2 * Math.sin(x * 0.047)) * H * 0.11 * (0.4 + 0.6 * Math.abs(Math.sin(x / W * 5 + 0.4))))
      s.lineTo(W, horizonY); s.fill()
      s.fillStyle = '#0b0416'; s.fillRect(0, horizonY, W, H - horizonY)
    } else {
      // three layers of houses: far ones lighter and smaller, near ones darker and bigger
      houses(s, r, 0, rgba(HORIZON, 0.9), 0.1, 0.32, null)
      houses(s, r, 1, '#0a0715', 0.12, 0.42, [N2, N3, '#ffffff'])
      houses(s, r, 2, '#05030b', 0.1, 0.5, [N1, N2, N3])
      // a wet street: a gradient downward and a sky glint
      const street = s.createLinearGradient(0, horizonY, 0, H); street.addColorStop(0, '#0b0816'); street.addColorStop(1, '#030208')
      s.fillStyle = street; s.fillRect(0, horizonY, W, H - horizonY)
      // reflections of lights: blurred vertical stripes in the color of the signs
      for (let i = 0; i < 14; i++) { const x = r() * W, color = [N1, N2, N3][i % 3]; const ll = s.createLinearGradient(0, horizonY, 0, H); ll.addColorStop(0, rgba(color, 0.3)); ll.addColorStop(1, rgba(color, 0)); s.fillStyle = ll; s.fillRect(x, horizonY, 2 + r() * 5, (H - horizonY) * (0.5 + r() * 0.5)) }
    }
    // dynamic entities are recreated from the size
    const r2 = RNG(99)
    drops = Array.from({ length: Math.round((mini ? 40 : 150) * DENS) }, () => ({ x: r2() * W, y: r2() * H, v: 500 + r2() * 600, ll: 8 + r2() * 14 }))
    windows = LOOK2 === 'synthwave' ? [] : Array.from({ length: Math.round(18 * DENS) }, () => ({ x: r2() * W, y: horizonY - r2() * H * 0.4, ff: r2() * 6, cc: [N1, N2, N3][Math.floor(r2() * 3)] }))
    bokeh = LOOK2 === 'tokyo' ? Array.from({ length: Math.round(22 * DENS) }, () => ({ x: r2() * W, y: horizonY - r2() * H * 0.5, rr: 8 + r2() * 26, cc: [N1, N2, N3][Math.floor(r2() * 3)], ff: r2() * 6 })) : []
    signs2 = LOOK2 === 'tokyo' ? Array.from({ length: 5 }, (_, i) => ({ x: W * (0.12 + i * 0.19) + r2() * 30, y: H * (0.12 + r2() * 0.2), h: 70 + r2() * 90, cc: [N1, N2, N3][i % 3], ff: r2() * 6 })) : []
  }

  function frame(ms) {
    const t = (ms / 1000) * SPD
    g.drawImage(background, 0, 0)
    if (LOOK2 === 'synthwave') {
      // the grid: horizontals accelerate toward the viewer (perspective), verticals fan out from the vanishing point
      const sx = W / 2
      g.strokeStyle = rgba(N2, 0.55); g.lineWidth = 1
      for (let i = 0; i < 16; i++) { const k = ((i + (t * 1.1) % 1) / 16), y = horizonY + (H - horizonY) * k * k; g.globalAlpha = 0.15 + 0.7 * k; g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke() }
      g.globalAlpha = 0.55
      for (let i = -14; i <= 14; i++) { g.beginPath(); g.moveTo(sx + i * 6, horizonY); g.lineTo(sx + i * W * 0.11, H); g.stroke() }
      g.globalAlpha = 1
      return
    }
    // blinking windows and signs
    for (const o2 of windows) { const ya = 0.35 + 0.65 * Math.max(0, Math.sin(t * 1.6 + o2.ff)); g.fillStyle = rgba(o2.cc, ya * 0.8); g.fillRect(o2.x, o2.y, 5, 6) }
    for (const vv of signs2) {
      const ya = 0.6 + 0.4 * Math.sin(t * 2.1 + vv.ff) * Math.sin(t * 0.7 + vv.ff)
      g.shadowColor = vv.cc; g.shadowBlur = 22; g.fillStyle = rgba(vv.cc, ya); g.fillRect(vv.x, vv.y, 5, vv.h); g.shadowBlur = 0
      g.fillStyle = rgba(vv.cc, ya * 0.14); g.fillRect(vv.x - 16, vv.y - 8, 37, vv.h + 16)
    }
    for (const bb of bokeh) { const ya = 0.18 + 0.14 * Math.sin(t * 0.9 + bb.ff); g.fillStyle = rgba(bb.cc, ya); g.beginPath(); g.arc(bb.x + Math.sin(t * 0.2 + bb.ff) * 6, bb.y, bb.rr, 0, 7); g.fill() }
    // slanting rain
    g.strokeStyle = 'rgba(190,220,255,0.28)'; g.lineWidth = 1; g.beginPath()
    for (const kk of drops) { const y = (kk.y + t * kk.v) % (H + 40) - 20, x = (kk.x - (t * kk.v) * 0.16) % W; const xx = x < 0 ? x + W : x; g.moveTo(xx, y); g.lineTo(xx - 2, y + kk.ll) }
    g.stroke()
  }

  function size() {
    W = c.width = c.clientWidth || innerWidth; H = c.height = c.clientHeight || innerHeight
    drawBackground(); frame(2000)
  }
  size(); addEventListener('resize', size)
  if (!mini && !matchMedia('(prefers-reduced-motion: reduce)').matches) loop = startLoop(c, (t) => frame(t), { slowly: oo.slow || (() => false) })
  return { stop() { loop?.stop(); removeEventListener('resize', size) }, resize() { size() } }
} }
