// Метка профиля: цветовая математика, перенесённая из design/proba-cvet.html КАК ЕСТЬ (подобрана и проверена):
// вhex / вhsl / тон / видимый / заливка. Дубль для автономной стартовой — src/startpage/color.js, править в паре.
// Цвет метки уходит в CSS-переменную, поэтому любая строка проходит нормализацию и проверку /^[0-9a-f]{6}$/.
import type { Метка, ТипМетки } from './ipc'

// Семь базовых: спектр от холодного к тёплому, яркость выровнена — ни один не кричит громче.
export const ПРЕСЕТЫ = ['#4ea3ff', '#7de2ff', '#35d6a4', '#e4d04b', '#ff9f43', '#ff6b8a', '#b58cff'] as const
export const ТИПЫ: ТипМетки[] = ['solid', 'metal', 'gradient', 'glass']

// Новому профилю метка по кругу из пресетов, сплошная — соседи отличаются сразу, выбирать ничего не надо.
export const пресетПо = (n: number): string => ПРЕСЕТЫ[((n % ПРЕСЕТЫ.length) + ПРЕСЕТЫ.length) % ПРЕСЕТЫ.length]
export const меткаПо = (n: number): Метка => ({ cvet: пресетПо(n), tip: 'solid' })

// Нормализация введённого: «#4EA3FF», «4ea3ff», «#abc» → '#4ea3ff'; rgb() не разбираем (для этого ползунки).
export function разобрать(з: string): string | null {
  let s = з.trim().replace(/^#/, '').toLowerCase()
  if (/^[0-9a-f]{3}$/.test(s)) s = s.split('').map((c) => c + c).join('')
  return /^[0-9a-f]{6}$/.test(s) ? '#' + s : null
}

// --- HSL — источник правды для ползунков, hex — для хранения в профиле.
export function вhex(h: number, s: number, l: number): string {
  s /= 100; l /= 100
  const k = (n: number) => (n + h / 30) % 12
  const a = s * Math.min(l, 1 - l)
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)))
  return '#' + [f(0), f(8), f(4)].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('')
}
export function вhsl(ц: string): [number, number, number] {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(ц.slice(i, i + 2), 16) / 255)
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, l = (max + min) / 2
  let h = 0
  if (d) {
    h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    h *= 60
  }
  const s = d ? d / (1 - Math.abs(2 * l - 1)) : 0
  // Оттенок 359.6 округляется в 360, а это тот же красный, что 0: приводим, чтобы ползунок не получал значение вне 0..359
  return [Math.round(h) % 360, Math.round(s * 100), Math.round(l * 100)]
}
// k > 0 — подмешать белого, k < 0 — затемнить
export const тон = (ц: string, k: number): string => '#' + [1, 3, 5].map((i) => {
  const v = parseInt(ц.slice(i, i + 2), 16)
  // Зажим 0..255: при k > 1 (или k < -1) формула уходит за диапазон, а «100» или «-5» в hex — сломанный цвет
  return Math.min(255, Math.max(0, Math.round(k > 0 ? v + (255 - v) * k : v * (1 + k)))).toString(16).padStart(2, '0')
}).join('')

// Тёмный цвет на чёрном фоне исчезает — кромку и свечение поднимаем до порога яркости 0.22,
// а в профиле хранится то, что ввёл человек (выберет тёмно-синий — не потеряет свою метку).
export function видимый(ц: string): string {
  const л = (x: number) => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(ц.slice(i, i + 2), 16) / 255)
  const я = 0.2126 * л(r) + 0.7152 * л(g) + 0.0722 * л(b)
  return я >= 0.22 ? ц : тон(ц, Math.min(0.75, 0.22 / Math.max(я, 0.02) - 1))
}

// Заливка кружка по типу. Кромка при этом ВСЕГДА цветом (видимый), при любом типе и при картинке тоже.
export function заливка(цвет: string, тип: ТипМетки, альфа = 0.6): string {
  if (тип === 'metal') {
    // хром, тонированный выбранным цветом: тот же приём, что у фирменного --chrome
    return `linear-gradient(135deg, ${тон(цвет, -0.6)} 0%, ${тон(цвет, 0.35)} 26%, #fff 44%, ${тон(цвет, -0.2)} 58%, ${тон(цвет, 0.5)} 76%, ${тон(цвет, -0.6)} 100%)`
  }
  if (тип === 'gradient') return `linear-gradient(135deg, ${тон(цвет, 0.2)}, ${тон(цвет, -0.65)})`
  if (тип === 'glass') {
    const a = Math.round(альфа * 255).toString(16).padStart(2, '0')
    return `linear-gradient(135deg, ${цвет}${a}, ${тон(цвет, -0.5)}${a})`
  }
  return `radial-gradient(120% 120% at 30% 18%, ${тон(цвет, 0.12)}, ${тон(цвет, -0.45)} 86%)`
}

// Метка, пришедшая откуда угодно (JSON профилей, форма): всё невалидное заменяется безопасным.
export function чистаяМетка(м: unknown, запасной: Метка): Метка {
  const x = (м ?? {}) as Partial<Метка>
  const cvet = typeof x.cvet === 'string' ? разобрать(x.cvet) : null
  const tip: ТипМетки = ТИПЫ.includes(x.tip as ТипМетки) ? (x.tip as ТипМетки) : 'solid'
  const a = Number(x.alpha)
  return { cvet: cvet ?? запасной.cvet, tip, ...(tip === 'glass' ? { alpha: Math.min(1, Math.max(0.05, Number.isFinite(a) && a > 0 ? a : 0.6)) } : {}) }
}

// Готовые значения для CSS: --kromka (всегда цветом) и --zalivka. Невалидная метка → пресет по номеру профиля.
export function стильМетки(м: unknown, id: number): { kromka: string; zalivka: string; steklo: boolean } {
  const { cvet, tip, alpha } = чистаяМетка(м, меткаПо(id - 1))
  return { kromka: видимый(cvet), zalivka: заливка(cvet, tip, alpha), steklo: tip === 'glass' }
}
export const цветМетки = (м: unknown, id: number): string => стильМетки(м, id).kromka