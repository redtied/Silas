// Метка профиля для автономной стартовой. Дубль src/shared/color.ts (там пояснения) — меняешь там, меняй и здесь.
// Перенесено из design/proba-cvet.html как есть. Цвет уходит в CSS-переменную: только /^[0-9a-f]{6}$/ после нормализации.
// ИСКЛЮЧЕНИЕ ИЗ ПРАВИЛА «цвета только токенами», подтверждено 15.11.2026: это ДАННЫЕ для выбора метки профиля (палитра пресетов), а не оформление
// интерфейса. Не «причёсывать» под токены темы: метка должна оставаться одинаковой в любой теме.
const ПРЕСЕТЫ = ['#4ea3ff', '#7de2ff', '#35d6a4', '#e4d04b', '#ff9f43', '#ff6b8a', '#b58cff']
const ТИПЫ = ['solid', 'metal', 'gradient', 'glass']
const ИМЕНА_ТИПОВ = { solid: слово('metka.tipSolid'), metal: слово('metka.tipMetal'), gradient: слово('metka.tipGradient'), glass: слово('metka.tipGlass') }

function разобрать(з) {
  let s = з.trim().replace(/^#/, '').toLowerCase()
  if (/^[0-9a-f]{3}$/.test(s)) s = s.split('').map((c) => c + c).join('')
  return /^[0-9a-f]{6}$/.test(s) ? '#' + s : null
}
function вhex(h, s, l) {
  s /= 100; l /= 100
  const k = (n) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return '#' + [f(0), f(8), f(4)].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')
}
function вhsl(ц) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(ц.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2
  let h = 0
  if (d) {
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    h *= 60
  }
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0
  return [Math.round(h), Math.round(s * 100), Math.round(l * 100)]
}
// k > 0 — подмешать белого, k < 0 — затемнить
const тон = (ц, k) => '#' + [1, 3, 5].map((i) => {
  const v = parseInt(ц.slice(i, i + 2), 16)
  return Math.round(k > 0 ? v + (255 - v) * k : v * (1 + k)).toString(16).padStart(2, '0')
}).join('')
// Тёмный цвет на чёрном исчезает — кромку и свечение поднимаем до порога 0.22, а в профиле хранится введённое.
function видимый(ц) {
  const л = (x) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(ц.slice(i, i + 2), 16) / 255)
  const я = 0.2126 * л(r) + 0.7152 * л(g) + 0.0722 * л(b)
  return я >= 0.22 ? ц : тон(ц, Math.min(0.75, 0.22 / Math.max(я, 0.02) - 1))
}
function заливка(цвет, тип, альфа = 0.6) {
  if (тип === 'metal') return `linear-gradient(135deg, ${тон(цвет, -0.6)} 0%, ${тон(цвет, 0.35)} 26%, #fff 44%, ${тон(цвет, -0.2)} 58%, ${тон(цвет, 0.5)} 76%, ${тон(цвет, -0.6)} 100%)`
  if (тип === 'gradient') return `linear-gradient(135deg, ${тон(цвет, 0.2)}, ${тон(цвет, -0.65)})`
  if (тип === 'glass') {
    const a = Math.round(альфа * 255).toString(16).padStart(2, '0')
    return `linear-gradient(135deg, ${цвет}${a}, ${тон(цвет, -0.5)}${a})`
  }
  return `radial-gradient(120% 120% at 30% 18%, ${тон(цвет, 0.12)}, ${тон(цвет, -0.45)} 86%)`
}
// Метка откуда угодно → безопасная (невалидное заменяется запасным значением)
function чистаяМетка(м, запасной) {
  const x = м || {}
  const cvet = typeof x.cvet === 'string' ? разобрать(x.cvet) : null
  const tip = ТИПЫ.includes(x.tip) ? x.tip : 'solid'
  const a = Number(x.alpha)
  return { cvet: cvet || запасной.cvet, tip, ...(tip === 'glass' ? { alpha: Math.min(1, Math.max(0.05, Number.isFinite(a) && a > 0 ? a : 0.6)) } : {}) }
}