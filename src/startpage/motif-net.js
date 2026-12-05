// MOTIF "net": just a background without animation, for weak machines. One static frame per resize: a soft vignette of color tone and (optionally)
// a sparse dot grid. No loop, no particles: the processor does not work at all.
MOTIFS.net = { create(c, nn, oo) {
  const g = c.getContext('2d')
  const tone = nn.tone || oo.steel || themeColor('--steel', '#8e8e96'), GRID = nn.grid !== false
  function size() {
    const W = c.width = c.clientWidth || innerWidth, H = c.height = c.clientHeight || innerHeight
    g.clearRect(0, 0, W, H)
    const grp = g.createRadialGradient(W / 2, H * 0.4, 0, W / 2, H * 0.4, Math.max(W, H) * 0.7)
    grp.addColorStop(0, tone + '2e'); grp.addColorStop(1, tone + '00') // #rrggbb + an alpha byte; the tone arrives normalized (#rrggbb)
    g.fillStyle = grp; g.fillRect(0, 0, W, H)
    if (GRID) {
      const step = oo.thumbnail ? 14 : 36
      g.fillStyle = tone + '33'
      for (let y = step / 2; y < H; y += step) for (let x = step / 2; x < W; x += step) g.fillRect(x, y, 1.2, 1.2)
    }
  }
  addEventListener('resize', size); size()
  return { stop() { removeEventListener('resize', size) }, resize() { size() } }
} }
