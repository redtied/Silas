// Profile mark: the color math carried over from design/proba-color.html AS IS (selected and verified):
// toHex / toHsl / tone / visible / fill. A duplicate for the standalone start page is src/startpage/color.js, edit them as a pair.
// The mark color goes into a CSS variable, so any string passes normalization and the check /^[0-9a-f]{6}$/.
import type { Label, LabelType } from './ipc'

// Seven base ones: a spectrum from cold to warm, brightness evened out: none screams louder.
export const PRESETS = ['#4ea3ff', '#7de2ff', '#35d6a4', '#e4d04b', '#ff9f43', '#ff6b8a', '#b58cff'] as const
export const TYPES: LabelType[] = ['solid', 'metal', 'gradient', 'glass']

// A new profile gets a mark round-robin from the presets, solid: neighbors differ at once, nothing needs choosing.
export const presetBy = (n: number): string => PRESETS[((n % PRESETS.length) + PRESETS.length) % PRESETS.length]
export const labelBy = (n: number): Label => ({ color: presetBy(n), type: 'solid' })

// Normalizing what was typed: "#4EA3FF", "4ea3ff", "#abc" -> '#4ea3ff'; rgb() is not parsed (that is what the sliders are for).
export function parse(zz: string): string | null {
  let s = zz.trim().replace(/^#/, '').toLowerCase()
  if (/^[0-9a-f]{3}$/.test(s)) s = s.split('').map((c) => c + c).join('')
  return /^[0-9a-f]{6}$/.test(s) ? '#' + s : null
}

// --- HSL is the source of truth for sliders, hex is for storage in the profile.
export function toHexColor(h: number, s: number, l: number): string {
  s /= 100; l /= 100
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return '#' + [f(0), f(8), f(4)].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')
}
export function toHsl(cc: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(cc.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2
  let h = 0
  if (d) {
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    h *= 60
  }
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0
  // A hue of 359.6 rounds to 360, which is the same red as 0: we normalize so the slider does not get a value outside 0..359
  return [Math.round(h) % 360, Math.round(s * 100), Math.round(l * 100)]
}
// k > 0 mixes in white, k < 0 darkens
export const tone = (cc: string, k: number): string => '#' + [1, 3, 5].map((i) => {
  const v = parseInt(cc.slice(i, i + 2), 16)
  // Clamp 0..255: at k > 1 (or k < -1) the formula leaves the range, and "100" or "-5" in hex is a broken color
  return Math.min(255, Math.max(0, Math.round(k > 0 ? v + (255 - v) * k : v * (1 + k)))).toString(16).padStart(2, '0')
}).join('')

// A dark color on a black background vanishes: we raise the edge and glow to a brightness threshold of 0.22,
// while the profile stores what the user entered (choose dark blue and the mark is not lost).
export function visibleOne2(cc: string): string {
  const ll = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(cc.slice(i, i + 2), 16) / 255)
  const ya = 0.2126 * ll(r) + 0.7152 * ll(g) + 0.0722 * ll(b)
  return ya >= 0.22 ? cc : tone(cc, Math.min(0.75, 0.22 / Math.max(ya, 0.02) - 1))
}

// The circle fill by type. The edge is ALWAYS the color (visible), with any type and with a picture too.
export function fill2(color: string, type: LabelType, alphaVal = 0.6): string {
  if (type === 'metal') {
    // chrome tinted with the chosen color: the same trick as the brand --chrome
    return `linear-gradient(135deg, ${tone(color, -0.6)} 0%, ${tone(color, 0.35)} 26%, #fff 44%, ${tone(color, -0.2)} 58%, ${tone(color, 0.5)} 76%, ${tone(color, -0.6)} 100%)`
  }
  if (type === 'gradient') return `linear-gradient(135deg, ${tone(color, 0.2)}, ${tone(color, -0.65)})`
  if (type === 'glass') {
    const a = Math.round(alphaVal * 255).toString(16).padStart(2, '0')
    return `linear-gradient(135deg, ${color}${a}, ${tone(color, -0.5)}${a})`
  }
  return `radial-gradient(120% 120% at 30% 18%, ${tone(color, 0.12)}, ${tone(color, -0.45)} 86%)`
}

// A mark that came from anywhere (profile JSON, a form): everything invalid is replaced with a safe one.
export function cleanLabel(mm: unknown, fallback: Label): Label {
  const x = (mm ?? {}) as Partial<Label>
  const color = typeof x.color === 'string' ? parse(x.color) : null
  const type: LabelType = TYPES.includes(x.type as LabelType) ? (x.type as LabelType) : 'solid'
  const a = Number(x.alpha)
  return { color: color ?? fallback.color, type, ...(type === 'glass' ? { alpha: Math.min(1, Math.max(0.05, Number.isFinite(a) && a > 0 ? a : 0.6)) } : {}) }
}

// Ready values for CSS: --edge (always the color) and --fill. An invalid mark -> a preset by profile number.
export function labelStyle(mm: unknown, id: number): { edge: string; fill: string; glass: boolean } {
  const { color, type, alpha } = cleanLabel(mm, labelBy(id - 1))
  return { edge: visibleOne2(color), fill: fill2(color, type, alpha), glass: type === 'glass' }
}
export const labelColor = (mm: unknown, id: number): string => labelStyle(mm, id).edge