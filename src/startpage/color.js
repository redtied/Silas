// The profile mark for the standalone start page. A duplicate of src/shared/color.ts (the explanations are there): change there, change here too.
// Carried over from design/proba-color.html as is. The color goes into a CSS variable: only /^[0-9a-f]{6}$/ after normalization.
// AN EXCEPTION TO THE RULE "colors only by tokens", confirmed 2026-11-15: this is DATA for choosing a profile mark (a preset palette), not interface
// styling. Do not "polish" it to theme tokens: the mark must stay the same under any theme.
const PRESETS = ['#4ea3ff', '#7de2ff', '#35d6a4', '#e4d04b', '#ff9f43', '#ff6b8a', '#b58cff']
const TYPES = ['solid', 'metal', 'gradient', 'glass']
const TYPE_NAMES = { solid: tr('mark.tipSolid'), metal: tr('mark.metallic'), gradient: tr('mark.tipGradient'), glass: tr('mark.tipGlass') }

function parse(zz) {
  let s = zz.trim().replace(/^#/, '').toLowerCase()
  if (/^[0-9a-f]{3}$/.test(s)) s = s.split('').map((c) => c + c).join('')
  return /^[0-9a-f]{6}$/.test(s) ? '#' + s : null
}
function toHexColor(h, s, l) {
  s /= 100; l /= 100
  const k = (n) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return '#' + [f(0), f(8), f(4)].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')
}
function toHsl(cc) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(cc.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2
  let h = 0
  if (d) {
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    h *= 60
  }
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0
  return [Math.round(h), Math.round(s * 100), Math.round(l * 100)]
}
// k > 0 mixes in white, k < 0 darkens
const tone = (cc, k) => '#' + [1, 3, 5].map((i) => {
  const v = parseInt(cc.slice(i, i + 2), 16)
  return Math.round(k > 0 ? v + (255 - v) * k : v * (1 + k)).toString(16).padStart(2, '0')
}).join('')
// A dark color on black vanishes: we raise the edge and glow to a 0.22 threshold, while the profile stores what was entered.
function visibleOne2(cc) {
  const ll = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(cc.slice(i, i + 2), 16) / 255)
  const ya = 0.2126 * ll(r) + 0.7152 * ll(g) + 0.0722 * ll(b)
  return ya >= 0.22 ? cc : tone(cc, Math.min(0.75, 0.22 / Math.max(ya, 0.02) - 1))
}
function fill2(color, type, alphaVal = 0.6) {
  if (type === 'metal') return `linear-gradient(135deg, ${tone(color, -0.6)} 0%, ${tone(color, 0.35)} 26%, #fff 44%, ${tone(color, -0.2)} 58%, ${tone(color, 0.5)} 76%, ${tone(color, -0.6)} 100%)`
  if (type === 'gradient') return `linear-gradient(135deg, ${tone(color, 0.2)}, ${tone(color, -0.65)})`
  if (type === 'glass') {
    const a = Math.round(alphaVal * 255).toString(16).padStart(2, '0')
    return `linear-gradient(135deg, ${color}${a}, ${tone(color, -0.5)}${a})`
  }
  return `radial-gradient(120% 120% at 30% 18%, ${tone(color, 0.12)}, ${tone(color, -0.45)} 86%)`
}
// A mark from anywhere -> a safe one (invalid is replaced with a fallback value)
function cleanLabel(mm, fallback) {
  const x = mm || {}
  const color = typeof x.color === 'string' ? parse(x.color) : null
  const type = TYPES.includes(x.type) ? x.type : 'solid'
  const a = Number(x.alpha)
  return { color: color || fallback.color, type, ...(type === 'glass' ? { alpha: Math.min(1, Math.max(0.05, Number.isFinite(a) && a > 0 ? a : 0.6)) } : {}) }
}