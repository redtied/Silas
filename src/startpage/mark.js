// The Silas MARK is a real S from Unbounded 700 cut by slanted grooves (variant "C", chosen by the owner).
// Carried over from design/proba-mark.html AS IS: do not touch the geometry, the 0.84 size and the 0.53 baseline correction,
// everything was picked by eye. Why not geometry: an S built from arcs read three times in a row as a "2":
// the letter's silhouette must be drawn by a font designer, not by a formula. Details are in design/design.md.
//
// IMPORTANT: before ANY drawing you must `await document.fonts.load('700 100px Unbounded', 'S')`, otherwise canvas
// silently draws with the system font (with no error!). The duplicate for the Svelte header is src/shared/mark.ts.
//   mark(p, 'A') is a solid S: the FIELD on the start page (grooves at small size turn into noise)
//   mark(p, 'C') is with grooves: the header and the start page
//   mark(p, 'C', color, true) is the same in a round frame: the app icon and favicon
const CHROME = [[0, '#8f8f99'], [.26, '#e9e9f0'], [.45, '#ffffff'], [.51, '#babac5'], [.66, '#6e6e78'], [.85, '#d4d4dc'], [1, '#7a7a84']]
function chrome(g, rr) {
  const grp = g.createLinearGradient(0, rr * .08, 0, rr * .94)
  // THE MARK IS NOT COLORED BY THE THEME (the same rule as in shared/mark.ts). In "Terminal" it came out green: the product's mark
  // must not be recolored along with the interface, otherwise it is no longer a mark but a styling element.
  for (const [pp, cc] of CHROME) grp.addColorStop(pp, cc)
  return grp
}
// The letter as a mask: we draw it in the center of the canvas at a size of 0.84 of the dimension.
function letter(g, rr) {
  g.font = `700 ${rr * 0.84}px Unbounded`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  // The Unbounded em box sits slightly above the optical center: correction 0.53
  g.fillText('S', rr / 2, rr * 0.53)
}
function mark(rr, variant, color, frame2) {
  const c = document.createElement('canvas')
  c.width = c.height = rr
  const g = c.getContext('2d')
  const s = rr / 100
  const paintIt = color || chrome(g, rr)
  const small = rr < 90

  if (variant === 'A') { // just a letter
    g.fillStyle = paintIt; letter(g, rr); return c
  }

  // C is a pattern of slanted lines cut by the letter
  g.strokeStyle = paintIt
  g.lineCap = 'round'
  g.lineWidth = (small ? 3.4 : 2.6) * s
  const step = (small ? 10 : 6.5) * s
  for (let y = -2 * s; y < rr + 2 * s; y += step) {
    g.beginPath(); g.moveTo(-2 * s, y); g.lineTo(rr + 2 * s, y + 3 * s); g.stroke()
  }
  g.globalCompositeOperation = 'destination-in'
  g.fillStyle = '#fff'
  letter(g, rr)
  g.globalCompositeOperation = 'source-over'

  if (frame2) { // a monogram in a circle
    g.strokeStyle = paintIt; g.lineWidth = 2.4 * s
    g.beginPath(); g.arc(rr / 2, rr / 2, 47 * s, 0, 6.283); g.stroke()
  }
  return c
}