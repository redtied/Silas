// Стеклянная линза как у voidcode: backdrop-filter: url(#фильтр) c SVG feDisplacementMap.
// Карта смещений рисуется в canvas один раз на элемент (по его размеру), по каналам R/G/B разный
// scale (34/37/40) даёт лёгкую хроматическую аберрацию по кромке.
//
// ПОЧЕМУ фильтр на каждый элемент, а не один общий: scale в feDisplacementMap — пиксели, а
// карта растягивается на весь элемент; общая карта на кнопку и на широкую строку поиска искажала
// бы кромку по-разному. Размеры у нас известны, поэтому строим точную карту под каждый.
// ПОЧЕМУ только на стартовой: фильтр пересчитывается при каждом кадре того, что под ним. В шапке
// это бы шло при каждой прокрутке сайта; здесь под стеклом поле знаков, и в «медленном» режиме
// (класс .slow на <html>) линза выключается совсем — остаётся обычное стекло.
(() => {
  if (!CSS.supports('backdrop-filter', 'url(#x)')) return // запасной вариант — обычное стекло из CSS
  document.documentElement.classList.add('lens-ok')

  const NS = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.style.position = 'absolute'
  const defs = document.createElementNS(NS, 'defs')
  svg.append(defs); document.body.append(svg)
  let счёт = 0

  function карта(w, h, скос) {
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h
    const x = cv.getContext('2d'), im = x.createImageData(w, h), d = im.data
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const l = i, r = w - 1 - i, t = j, b = h - 1 - j
      // у кромки смещение растёт квадратично к краю, в середине 128 (= «не двигать»)
      const ex = l < скос ? (скос - l) / скос : r < скос ? -(скос - r) / скос : 0
      const ey = t < скос ? (скос - t) / скос : b < скос ? -(скос - b) / скос : 0
      const k = (j * w + i) * 4
      d[k] = 128 + 127 * ex * Math.abs(ex); d[k + 1] = 128 + 127 * ey * Math.abs(ey); d[k + 2] = 128; d[k + 3] = 255
    }
    x.putImageData(im, 0, 0)
    return cv.toDataURL()
  }

  const канал = (id, scale, m, res) => `<feDisplacementMap in="SourceGraphic" in2="m" scale="${scale}" xChannelSelector="R" yChannelSelector="G" result="d${id}"/>` +
    `<feColorMatrix in="d${id}" type="matrix" values="${m}" result="${res}"/>`

  function собрать(el) {
    const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight)
    if (!w || !h) return
    const id = el.dataset.lensId || (el.dataset.lensId = 'lens-' + ++счёт)
    document.getElementById(id)?.remove()
    defs.insertAdjacentHTML('beforeend',
      `<filter id="${id}" x="0" y="0" width="${w}" height="${h}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">` +
      `<feImage href="${карта(w, h, Math.min(26, h / 2.2))}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="m"/>` +
      канал('r', 34, '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0', 'r') +
      канал('g', 37, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0', 'g') +
      канал('b', 40, '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0', 'b') +
      '<feBlend in="r" in2="g" mode="screen" result="rg"/><feBlend in="rg" in2="b" mode="screen"/></filter>')
    el.style.setProperty('--lensf', `url(#${id}) blur(2px) brightness(1.08)`)
  }

  // Размер элемента меняется (окно, появление) — перестраиваем карту, но не чаще раза за кадр.
  const ждут = new Set()
  const ро = new ResizeObserver((es) => {
    for (const e of es) ждут.add(e.target)
    requestAnimationFrame(() => { for (const el of ждут) собрать(el); ждут.clear() })
  })
  window.ЛИНЗА = { добавить: (el) => { el.classList.add('lens'); ро.observe(el) }, убрать: (el) => ро.unobserve(el) }
  document.querySelectorAll('[data-lens]').forEach((el) => window.ЛИНЗА.добавить(el))
})()
