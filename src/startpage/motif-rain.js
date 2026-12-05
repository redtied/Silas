// The "Terminal" motif: a slowly crawling hexadecimal dump: address, bytes, a character column. Exactly what is seen in a hex editor
// or in a debugger, so it reads as a real tool, not as a "movie hacker". Falling letters are removed from here deliberately:
// random glyphs in columns are a screensaver from "The Matrix", and in a privacy browser it looks unserious.
//
// How it is made to run on an i3:
//  - lines are drawn INTO A STRIP (OffscreenCanvas) one at a time, and in the frame there is only ONE drawImage of this strip with a shift.
//    Drawing seven thousand glyphs every frame is not allowed: that is the difference between "background" and "fan";
//  - a line went past the edge: the strip shifts up by a line and one new one is drawn at the bottom;
//  - the bytes are not real and mean nothing: a stream from a simple generator by the line seed. There is no user data here and there cannot be.
//
// Readability is held by the CSS mask at #c[data-motif=rain] (index.html): under the search and cards the background darkens, as with "Galaxy".
// Settings (shared/theme.ts -> MOTIF_SETTINGS.rain): density 0.15...1 is the line density, speed 0.2...2, brightness 0.2...1.5.
MOTIFS.rain = { create(c, nn, oo) {
  const g = c.getContext('2d')
  const DENSITY = Math.min(1, Math.max(0.15, nn.density ?? 0.45)), SPEED = Math.min(2, Math.max(0.2, nn.speed ?? 0.6)), BRIGHTNESS = Math.min(1.5, Math.max(0.2, nn.brightness ?? 0.7))
  const quietly = matchMedia('(prefers-reduced-motion: reduce)').matches
  const DIM = oo.steel || themeColor('--steel-hi', '#4f9a69'), BRIGHT = oo.text || themeColor('--text', '#c9f5d6')
  const FONT_SIZE = oo.thumbnail ? 7 : 13
  const FONT = `400 ${FONT_SIZE}px 'JetBrains Mono', ui-monospace, Consolas, monospace`

  let W = 0, H = 0, STEP2 = 0, signWidth = 0, byteInString = 16, address = 0, shift = 0, stripe = null, pg = null, stripeHeight = 0

  // The bytes are not random from frame to frame but derived from the line number: on a redraw the dump stays the same,
  // and does not flicker with new numbers. An ordinary fast generator, no cryptography is needed here.
  const byte = (aa, i) => { let x = (aa * 2654435761 + i * 40503) >>> 0; x ^= x >>> 15; x = (x * 2246822519) >>> 0; x ^= x >>> 13; return x & 255 }
  const HEX = '0123456789ABCDEF'
  const twoDigits = (b) => HEX[b >> 4] + HEX[b & 15]
  const addressText = (aa) => { let ss = ''; for (let i = 7; i >= 0; i--) ss += HEX[(aa >>> (i * 4)) & 15]; return ss }

  // One dump line: address, bytes, a column of printable characters. All in one color, the difference is only in transparency:
  // our theme is single-accent, and there must be no colored syntax highlighting here.
  function line(aa, y) {
    pg.font = FONT; pg.textBaseline = 'top'
    let x = 0
    // The background must step back. The former 0.38/0.72/1.0 drew the dump almost in full text color: the screen turned
    // into a wall of green digits, and the search and cards drowned in it. Now it is a shadow of the dump, not the dump.
    pg.globalAlpha = 0.16 * BRIGHTNESS
    pg.fillStyle = DIM
    pg.fillText(addressText(aa * byteInString), x, y)
    x += signWidth * 10
    pg.globalAlpha = 0.3 * BRIGHTNESS
    for (let i = 0; i < byteInString; i++) {
      pg.fillText(twoDigits(byte(aa, i)), x, y)
      x += signWidth * 3
      if ((i & 7) === 7) x += signWidth // the usual gap in the middle, as in xxd
    }
    pg.globalAlpha = 0.34 * BRIGHTNESS // the character column is the most noticeable, we keep it the dimmest
    pg.fillStyle = BRIGHT
    let text = ''
    for (let i = 0; i < byteInString; i++) { const b = byte(aa, i); text += b >= 32 && b < 127 ? String.fromCharCode(b) : '.' }
    pg.fillText(text, x + signWidth, y)
    pg.globalAlpha = 1
  }

  function layout2() {
    // The canvas MUST get its size here. Without this it kept the factory 300x150 buffer, CSS stretched it over the whole
    // window, and the dump looked like giant blurry digits half a screen tall instead of small debugger text. That is how it was for the owner.
    W = c.width = c.clientWidth || innerWidth
    H = c.height = c.clientHeight || innerHeight
    if (!W || !H) return
    const probe = (stripe ?? new OffscreenCanvas(8, 8)).getContext('2d')
    probe.font = FONT
    signWidth = probe.measureText('0').width || FONT_SIZE * 0.6
    // Line step: density 1 is lines tight, 0.15 is a sparse dump with air
    STEP2 = Math.max(FONT_SIZE + 2, Math.round((FONT_SIZE + 2) / Math.max(0.35, DENSITY)))
    // How many bytes fit the width: 10 address characters + 3 per byte + a gap in the middle + the character column
    const signsCount = Math.floor(W / signWidth)
    const fits = Math.floor((signsCount - 12) / 4.1)
    byteInString = Math.max(8, Math.min(64, Math.round(fits / 8) * 8)) || 8
    stripeHeight = H + STEP2 * 2
    stripe = new OffscreenCanvas(W, stripeHeight)
    pg = stripe.getContext('2d')
    address = 0
    shift = 0
    for (let y = 0, i = 0; y < stripeHeight; y += STEP2, i++) line(address++, y)
  }

  function frame(_t, dt) {
    if (!stripe) return
    shift += STEP2 * 0.55 * SPEED * dt * (oo.slow() ? 0.25 : 1)
    while (shift >= STEP2) {
      shift -= STEP2
      // We shift the strip up by a line and draw one new one at the bottom. Self-copying is allowed in canvas:
      // the source is taken as a snapshot before the write, otherwise we would have to keep a second identical canvas.
      pg.globalCompositeOperation = 'copy'
      pg.drawImage(stripe, 0, STEP2, W, stripeHeight - STEP2, 0, 0, W, stripeHeight - STEP2)
      pg.globalCompositeOperation = 'source-over'
      pg.clearRect(0, stripeHeight - STEP2, W, STEP2)
      line(address++, stripeHeight - STEP2)
    }
    g.clearRect(0, 0, W, H)
    g.drawImage(stripe, 0, -shift)
  }

  let loop = null, closedNow = false
  const start = () => {
    if (closedNow) return
    layout2()
    if (quietly) { frame(0, 0); return } // one static frame
    loop = startLoop(c, frame, { slowly: oo.slow, onDip: () => { STEP2 = Math.round(STEP2 * 1.2); layout2() } })
  }
  // We wait for the font beforehand: without it the character width is computed from the system one, and the columns drift apart
  document.fonts.load(`400 ${FONT_SIZE}px 'JetBrains Mono'`, '0').then(start, start)
  return { stop() { closedNow = true; loop?.stop(); g.clearRect(0, 0, c.width, c.height) }, resize() { if (stripe) layout2() } }
} }
