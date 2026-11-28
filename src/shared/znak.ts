// ЗНАК Silas для Svelte-шапки: настоящая S из Unbounded 700 с наклонными бороздками (вариант «C»).
// Тот же код, что в src/startpage/znak.js (стартовая автономна и модулей не импортирует — там дубль);
// перенесён из design/proba-znak.html, геометрию, кегль 0.84 и поправку базлайна 0.53 не трогать.
// ПЕРЕД отрисовкой обязателен `await document.fonts.load('700 100px Unbounded', 'S')` — иначе canvas
// молча возьмёт системный шрифт. В шапке знак мелкий (<90px): бороздки реже и толще, как в пробе.
export const загрузитьШрифтЗнака = () => document.fonts.load('700 100px Unbounded', 'S')

const ХРОМ: Array<[number, string]> = [[0, '#8f8f99'], [.26, '#e9e9f0'], [.45, '#ffffff'], [.51, '#babac5'], [.66, '#6e6e78'], [.85, '#d4d4dc'], [1, '#7a7a84']]

function хром(g: CanvasRenderingContext2D, р: number): CanvasGradient {
  const гр = g.createLinearGradient(0, р * .08, 0, р * .94)
  // ЗНАК НЕ КРАСИТСЯ ТЕМОЙ. Раньше он брал --steel/--steel-hi/--text, и в «Терминале» получалась зелёная буква S —
  // это уже не наш знак, а просто зелёная буква. Марка у продукта одна и та же при любой теме, как на иконке
  // приложения: хромовый градиент. Тема меняет всё вокруг, но не марку.
  for (const [п, ц] of ХРОМ) гр.addColorStop(п, ц)
  return гр
}

function букву(g: CanvasRenderingContext2D, р: number): void {
  g.font = `700 ${р * 0.84}px Unbounded`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText('S', р / 2, р * 0.53)
}

export function знак(р: number, вариант: 'A' | 'C', цвет?: string | CanvasGradient, рамка = false): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = c.height = р
  const g = c.getContext('2d')!
  const s = р / 100
  const краска = цвет || хром(g, р)
  const мелкий = р < 90

  if (вариант === 'A') { g.fillStyle = краска; букву(g, р); return c }

  g.strokeStyle = краска
  g.lineCap = 'round'
  g.lineWidth = (мелкий ? 3.4 : 2.6) * s
  const шаг = (мелкий ? 10 : 6.5) * s
  for (let y = -2 * s; y < р + 2 * s; y += шаг) {
    g.beginPath(); g.moveTo(-2 * s, y); g.lineTo(р + 2 * s, y + 3 * s); g.stroke()
  }
  g.globalCompositeOperation = 'destination-in'
  g.fillStyle = '#fff'
  букву(g, р)
  g.globalCompositeOperation = 'source-over'

  if (рамка) {
    g.strokeStyle = краска; g.lineWidth = 2.4 * s
    g.beginPath(); g.arc(р / 2, р / 2, 47 * s, 0, 6.283); g.stroke()
  }
  return c
}