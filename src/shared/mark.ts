// The Silas MARK for the Svelte header: a real S from Unbounded 700 with slanted grooves (variant "C").
// The same code as in src/startpage/mark.js (the start page is standalone and imports no modules, so it is duplicated there);
// carried over from design/proba-mark.html, do not touch the geometry, the 0.84 size and the 0.53 baseline correction.
// BEFORE drawing `await document.fonts.load('700 100px Unbounded', 'S')` is mandatory, otherwise canvas
// silently takes the system font. In the header the mark is small (<90px): the grooves are sparser and thicker, as in the probe.
export const loadMarkFont = () => document.fonts.load('700 100px Unbounded', 'S')

const CHROME: Array<[number, string]> = [[0, '#8f8f99'], [.26, '#e9e9f0'], [.45, '#ffffff'], [.51, '#babac5'], [.66, '#6e6e78'], [.85, '#d4d4dc'], [1, '#7a7a84']]

function chrome(g: CanvasRenderingContext2D, rr: number): CanvasGradient {
  const grp = g.createLinearGradient(0, rr * .08, 0, rr * .94)
  // THE MARK IS NOT COLORED BY THE THEME. Before, it took --steel/--steel-hi/--text, and in "Terminal" we got a green letter S:
  // that is no longer our mark but just a green letter. The product has one and the same mark under any theme, as on the app
  // icon: a chrome gradient. A theme changes everything around, but not the mark.
  for (const [pp, cc] of CHROME) grp.addColorStop(pp, cc)
  return grp
}

function letter(g: CanvasRenderingContext2D, rr: number): void {
  g.font = `700 ${rr * 0.84}px Unbounded`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText('S', rr / 2, rr * 0.53)
}

export function mark(rr: number, variant: 'A' | 'C', color?: string | CanvasGradient, frame2 = false): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = c.height = rr
  const g = c.getContext('2d')!
  const s = rr / 100
  const paintIt = color || chrome(g, rr)
  const small = rr < 90

  if (variant === 'A') { g.fillStyle = paintIt; letter(g, rr); return c }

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

  if (frame2) {
    g.strokeStyle = paintIt; g.lineWidth = 2.4 * s
    g.beginPath(); g.arc(rr / 2, rr / 2, 47 * s, 0, 6.283); g.stroke()
  }
  return c
}