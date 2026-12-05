// MOTIF "galaxy": a spiral galaxy, BLACK AND WHITE: color in the interface lives only on profile marks.
//  - Shape: a logarithmic spiral r = a*e^(b*theta), arms shifted by 360/N degrees; a point lies on an arm plus a Gaussian cross spread,
//    sigma grows from the center to the edge (at the core the arms are narrow, toward the edge they smear). The disk is tilted: vertically squeezed to 0.38, an ellipse.
//    The center is shifted to (0.42 of the width, 0.46 of the height), so the composition is not symmetric.
//  - Density falls from the center outward exponentially (in the core the points almost merge), plus a halo of single points outside the disk.
//  - Color: white with different transparency, the far layers have a barely noticeable cold steel tint (the theme's --steel). There are no colored points.
//  - Five depth layers: far ones 1-2 px, blurred and dim (alpha ~0.08), near ones 3-5 px, sharp and bright (~0.9). The blur is BAKED
//    into sprites in an OffscreenCanvas, there are no filters in the frame. The core and central points are drawn in 'lighter' mode (light adds up).
//  - Nebula: three very blurred white spots along the arms (alpha 0.04).
//  - Motion: a rigid rotation of the whole system ~0.015 rad/s (we do not take differential: the arms would unwind in a minute) and a light
//    parallax after the cursor: far layers almost stand, near ones shift by 10-14 px. No jerks and no point flicker.
//  - Links: thin lines (0.5 px, alpha 0.06) between neighboring points of the near layers and only within the core radius.
//  - A ceiling of 1200 points; a frame longer than ~20 ms (< 50 fps): the share of points drops by 15% down to 25%, it does not grow back up.
MOTIFS.galaxy = { create(c, nn, oo) {
  const g = c.getContext('2d')
  const TOTAL2 = Math.min(1200, Math.max(100, nn.dots ?? 1200)), ARMS = nn.arms ?? 3, SPEED = (nn.speed ?? 0.015)
  const PARALLAX = nn.parallax ?? 0.5, BRIGHTNESS = nn.glow ?? 1, LINKS = nn.links !== false
  const quietly = matchMedia('(prefers-reduced-motion: reduce)').matches
  const TEXT = oo.text || themeColor('--text', '#f2f2f5'), STEEL = oo.steel || themeColor('--steel', '#8e8e96')
  const hex = (ss) => { const x = ss.length === 4 ? '#' + [1, 2, 3].map((i) => ss[i] + ss[i]).join('') : ss; return [parseInt(x.slice(1, 3), 16), parseInt(x.slice(3, 5), 16), parseInt(x.slice(5, 7), 16)] }
  const white = hex(TEXT), steel = hex(STEEL)
  const bb = 0.22 // the log-spiral coefficient: a twist angle of ~12.4 degrees, about 2.5 turns from the core to the edge

  let W = 0, H = 0, cx = 0, cy = 0, Rx = 0, Ry = 0
  let share = 1, rotation = 0
  let mx = 0, mouseY = 0, px2 = 0, py = 0 // the target and smoothed parallax offset, -1..1

  // Layers 0 (far) ... 4 (near): point radius, baked blur, alpha, share of points, parallax shift in px, steel admixture
  const LAYERS = [
    { rr: 1.0, bl: 1.2, a: .08, weight: .44, pp: 0.5, markStyle: .8 }, { rr: 1.5, bl: .8, a: .2, weight: .29, pp: 3, markStyle: .55 }, { rr: 2.2, bl: .4, a: .4, weight: .15, pp: 6, markStyle: .3 },
    { rr: 3.2, bl: 0, a: .68, weight: .08, pp: 10, markStyle: .1 }, { rr: 4.4, bl: 0, a: .9, weight: .04, pp: 14, markStyle: 0 },
  ]
  // The point sprite: a soft halo, denser inside. White with a steel admixture for far ones. The blur is baked once.
  const sprite = (sl) => {
    const S = Math.ceil((sl.rr * 4 + sl.bl * 6)) | 1, o = new OffscreenCanvas(S, S), og = o.getContext('2d')
    const cc = mixture(white, steel, sl.markStyle)
    const grp = og.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2)
    grp.addColorStop(0, `rgba(${cc},1)`); grp.addColorStop(Math.min(.8, (sl.rr / (S / 2)) * 0.75), `rgba(${cc},.85)`); grp.addColorStop(1, `rgba(${cc},0)`)
    if (sl.bl) og.filter = `blur(${sl.bl}px)`
    og.fillStyle = grp; og.fillRect(0, 0, S, S)
    return o
  }
  function mixture(a, b2, k) { return a.map((v, i) => Math.round(v + (b2[i] - v) * k)) }
  const sprites = LAYERS.map(sprite)
  // A soft spot for the core and nebula (white, radial, large: the blur is in the gradient itself)
  const spot = (S, bright) => {
    const o = new OffscreenCanvas(S, S), og = o.getContext('2d'), grp = og.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2)
    grp.addColorStop(0, `rgba(${white},${bright})`); grp.addColorStop(.25, `rgba(${white},${bright * .45})`); grp.addColorStop(.6, `rgba(${white},${bright * .1})`); grp.addColorStop(1, `rgba(${white},0)`)
    og.fillStyle = grp; og.fillRect(0, 0, S, S); return o
  }
  const coreBody = spot(256, 1), fog = spot(256, 1)

  // --- nodes in the disk's polar coordinates (r is a share of the radius, theta is the angle without rotation)
  const gauss = () => (Math.random() + Math.random() + Math.random() + Math.random() - 2) / 0.58 // ≈ N(0,1)
  const K = 2.6 // the rate of the exponential density decay: e^(-K*r)
  const spiral = (r) => Math.log(r) / bb // theta(r) for a log spiral at R=1 at the edge
  const layers = LAYERS.map(() => [])
  const nHalo = Math.round(TOTAL2 * 0.05)
  for (let i = 0; i < TOTAL2; i++) {
    let k = Math.random(), ll = 0
    for (; ll < 4; ll++) { if (k < LAYERS[ll].weight) break; k -= LAYERS[ll].weight }
    let r, th
    if (i < nHalo) {
      ll = Math.random() < 0.7 ? 0 : 1 // the halo is only far dim layers, without bright large points
 // the halo: single points outside the disk and at its edge, not tied to arms
      r = 0.9 + Math.random() * 0.7; th = Math.random() * Math.PI * 2
    } else {
      // the inverse function of the exponential distribution: density falls from the center outward
      r = Math.max(0.025, -Math.log(1 - Math.random() * (1 - Math.exp(-K))) / K)
      const arm = i % ARMS
      // the cross spread: sigma is narrow at the core, wide at the edge (in angle; across an arm it is sigma-theta*r)
      th = spiral(r) + (arm / ARMS) * Math.PI * 2 + gauss() * (0.07 + 0.34 * r)
    }
    layers[ll].push({ r, th, x: 0, y: 0, few: false })
  }
  // Links: the near layers (3, 4), only within the core radius, only neighbors (up to 2 neighbors)
  const links = [[], []]
  if (LINKS) for (let k = 0; k < 2; k++) {
    const uu = layers[3 + k]
    for (let i = 0; i < uu.length; i++) {
      if (uu[i].r > 0.3) continue
      let found = 0
      for (let j = i + 1; j < uu.length && found < 2; j++) {
        if (uu[j].r > 0.3) continue
        const ax = uu[i].r * Math.cos(uu[i].th) - uu[j].r * Math.cos(uu[j].th), ay = uu[i].r * Math.sin(uu[i].th) - uu[j].r * Math.sin(uu[j].th)
        if (ax * ax + ay * ay < 0.06 * 0.06) { links[k].push([i, j]); found++ }
      }
    }
  }
  // Nebula: three spots along the arms
  const clouds = [0, 1, 2].map((i) => { const r = 0.28 + 0.2 * i; return { r, th: spiral(r) + (i / 3) * Math.PI * 2, s: 0.5 + i * 0.12 } })

  function size() {
    W = c.width = c.clientWidth || innerWidth; H = c.height = c.clientHeight || innerHeight
    cx = W * 0.42; cy = H * 0.46 // the center is shifted: the composition is asymmetric
    Rx = W * 0.5; Ry = Rx * 0.38 // the disk is tilted: vertically 0.38 of the width
    if (quietly) frame(0, 0)
  }

  function frame(t, dt) {
    g.clearRect(0, 0, W, H)
    if (!quietly) {
      rotation += SPEED * dt * (oo.slow() ? 0.25 : 1)
      px2 += (mx - px2) * Math.min(1, dt * 2.5); py += (mouseY - py) * Math.min(1, dt * 2.5) // smoothly, without jerks
    }
    const cs = Math.cos(rotation), sn = Math.sin(rotation)
    const pos = (r, th) => { const a = th + rotation; return [Math.cos(a) * r * Rx, Math.sin(a) * r * Ry] } // a rigid rotation of the disk, then the vertical is already squeezed by Ry
    g.globalCompositeOperation = 'source-over'
    // nebula
    g.globalAlpha = 0.04 * BRIGHTNESS
    for (const o2 of clouds) { const [x, y] = pos(o2.r, o2.th), S = Rx * o2.s; g.drawImage(fog, cx + x - S / 2, cy + y - S * 0.2, S, S * 0.4) }
    for (let ll = 0; ll < 5; ll++) {
      const sl = LAYERS[ll], uu = layers[ll], n = Math.floor(uu.length * share), spr = sprites[ll], sizeS = spr.width
      const ox = cx + px2 * sl.pp, oy = cy + py * sl.pp * 0.7
      for (let i = 0; i < n; i++) {
        const u = uu[i], [x, y] = pos(u.r, u.th)
        u.x = ox + x; u.y = oy + y
        // core: central points add by light ('lighter'): it gives a white glow; the rest are ordinary
        const inCore = u.r < 0.14 && ll < 3 // light adds up for far and middle layers; near large ones stay sharp
        g.globalCompositeOperation = inCore ? 'lighter' : 'source-over'
        g.globalAlpha = Math.min(1, sl.a * BRIGHTNESS * (inCore ? 0.7 : 1))
        g.drawImage(spr, u.x - sizeS / 2, u.y - sizeS / 2)
      }
      if (ll >= 3 && links[ll - 3].length) {
        g.globalCompositeOperation = 'source-over'
        g.globalAlpha = 0.06; g.lineWidth = 0.5; g.strokeStyle = TEXT
        g.beginPath()
        for (const [i, j] of links[ll - 3]) { if (i >= n || j >= n) continue; g.moveTo(uu[i].x, uu[i].y); g.lineTo(uu[j].x, uu[j].y) }
        g.stroke()
      }
    }
    // Core: a big white glow, 'lighter'
    g.globalCompositeOperation = 'lighter'
    g.globalAlpha = 0.85 * Math.min(1.3, BRIGHTNESS)
    const Sya = Rx * 0.34; g.drawImage(coreBody, cx + px2 * 4 - Sya / 2, cy + py * 3 - Sya * 0.2, Sya, Sya * 0.4)
    g.globalAlpha = 0.5 * Math.min(1.3, BRIGHTNESS); const Sm = Rx * 0.12; g.drawImage(coreBody, cx + px2 * 4 - Sm / 2, cy + py * 3 - Sm / 2, Sm, Sm)
    g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1
  }

  const dv = (e) => { mx = (e.clientX / innerWidth - 0.5) * 2; mouseY = (e.clientY / innerHeight - 0.5) * 2 }
  if (!quietly && !oo.thumbnail) addEventListener('pointermove', dv)
  addEventListener('resize', size)
  size()
  const loop = startLoop(c, frame, { slowly: oo.slow, thresholdMs: 20, onDip: () => { if (share > 0.25) share = Math.max(0.25, share * 0.85) } })
  return {
    stop() { loop.stop(); removeEventListener('pointermove', dv); removeEventListener('resize', size) },
    resize() { size() },
    get dots2() { return layers.reduce((s, uu) => s + Math.floor(uu.length * share), 0) },
  }
} }
