// ЗНАК Silas — настоящая S из Unbounded 700, прорезанная наклонными бороздками (вариант «C», выбран хозяином).
// Перенесён из design/proba-znak.html КАК ЕСТЬ: геометрию, кегль 0.84 и поправку базлайна 0.53 не трогать,
// всё подобрано глазами. Почему не геометрия: S, собранная из дуг, три раза подряд читалась как «2» —
// силуэт буквы должен рисовать дизайнер шрифта, а не формула. Подробности — design/design.md.
//
// ВАЖНО: перед ЛЮБОЙ отрисовкой надо `await document.fonts.load('700 100px Unbounded', 'S')`, иначе canvas
// молча нарисует системным шрифтом (без ошибки!). Дубль для Svelte-шапки — src/shared/znak.ts.
//   знак(р, 'A') — сплошная S: ПОЛЕ на стартовой (бороздки на мелком превращаются в шум)
//   знак(р, 'C') — с бороздками: шапка и стартовая
//   знак(р, 'C', цвет, true) — то же в круглой рамке: иконка приложения и фавикон
const ХРОМ = [[0, '#8f8f99'], [.26, '#e9e9f0'], [.45, '#ffffff'], [.51, '#babac5'], [.66, '#6e6e78'], [.85, '#d4d4dc'], [1, '#7a7a84']]
function хром(g, р) {
  const гр = g.createLinearGradient(0, р * .08, 0, р * .94)
  // ЗНАК НЕ КРАСИТСЯ ТЕМОЙ (то же правило, что в shared/znak.ts). В «Терминале» он выходил зелёным — марка продукта
  // не должна перекрашиваться вместе с интерфейсом, иначе это уже не знак, а элемент оформления.
  for (const [п, ц] of ХРОМ) гр.addColorStop(п, ц)
  return гр
}
// Буква как маска: рисуем её в центре канваса кеглем 0.84 от размера.
function букву(g, р) {
  g.font = `700 ${р * 0.84}px Unbounded`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  // em-бокс Unbounded сидит чуть выше оптического центра — поправка 0.53
  g.fillText('S', р / 2, р * 0.53)
}
function знак(р, вариант, цвет, рамка) {
  const c = document.createElement('canvas')
  c.width = c.height = р
  const g = c.getContext('2d')
  const s = р / 100
  const краска = цвет || хром(g, р)
  const мелкий = р < 90

  if (вариант === 'A') { // просто буква
    g.fillStyle = краска; букву(g, р); return c
  }

  // C — узор наклонных линий, обрезанный буквой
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

  if (рамка) { // монограмма в круге
    g.strokeStyle = краска; g.lineWidth = 2.4 * s
    g.beginPath(); g.arc(р / 2, р / 2, 47 * s, 0, 6.283); g.stroke()
  }
  return c
}