// A glass lens like voidcode's: backdrop-filter: url(#filter) with an SVG feDisplacementMap.
// The displacement map is drawn in a canvas once per element (by its size), per channel R/G/B a different
// scale (34/37/40) gives a light chromatic aberration along the edge.
//
// WHY a filter per element and not one shared: scale in feDisplacementMap is pixels, and
// the map is stretched over the whole element; a shared map for a button and for a wide search row would distort
// the edge differently. We know the sizes, so we build an exact map for each.
// WHY only on the start page: the filter is recomputed on every frame of what is under it. In the header
// it would run on every site scroll; here under the glass there is the logo field, and in the "slow" mode
// (the .slow class on <html>) the lens is turned off entirely: ordinary glass remains.
(() => {
  if (!CSS.supports('backdrop-filter', 'url(#x)')) return // the fallback is ordinary glass from CSS
  // Not on Mac: on Metal/Retina the displacement filter drew coloured blocks inside the search field and the profile cards, and it cost ~10% GPU (live check, 2026-12-05).
  if (/Mac/i.test(navigator.platform)) return
  document.documentElement.classList.add('lens-ok')

  const NS = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.style.position = 'absolute'
  const defs = document.createElementNS(NS, 'defs')
  svg.append(defs); document.body.append(svg)
  let bill = 0

  function card(w, h, slant) {
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h
    const x = cv.getContext('2d'), im = x.createImageData(w, h), d = im.data
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const l = i, r = w - 1 - i, t = j, b = h - 1 - j
      // at the edge the displacement grows quadratically to the edge, in the middle 128 (= "do not move")
      const ex = l < slant ? (slant - l) / slant : r < slant ? -(slant - r) / slant : 0
      const ey = t < slant ? (slant - t) / slant : b < slant ? -(slant - b) / slant : 0
      const k = (j * w + i) * 4
      d[k] = 128 + 127 * ex * Math.abs(ex); d[k + 1] = 128 + 127 * ey * Math.abs(ey); d[k + 2] = 128; d[k + 3] = 255
    }
    x.putImageData(im, 0, 0)
    return cv.toDataURL()
  }

  const channel = (id, scale, m, res) => `<feDisplacementMap in="SourceGraphic" in2="m" scale="${scale}" xChannelSelector="R" yChannelSelector="G" result="d${id}"/>` +
    `<feColorMatrix in="d${id}" type="matrix" values="${m}" result="${res}"/>`

  function assemble(el) {
    const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight)
    if (!w || !h) return
    const id = el.dataset.lensId || (el.dataset.lensId = 'lens-' + ++bill)
    document.getElementById(id)?.remove()
    defs.insertAdjacentHTML('beforeend',
      `<filter id="${id}" x="0" y="0" width="${w}" height="${h}" filterUnits="userSpaceOnUse" color-interpolation-filters="sRGB">` +
      `<feImage href="${card(w, h, Math.min(26, h / 2.2))}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="m"/>` +
      channel('r', 34, '1 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 1 0', 'r') +
      channel('g', 37, '0 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 1 0', 'g') +
      channel('b', 40, '0 0 0 0 0  0 0 0 0 0  0 0 1 0 0  0 0 0 1 0', 'b') +
      '<feBlend in="r" in2="g" mode="screen" result="rg"/><feBlend in="rg" in2="b" mode="screen"/></filter>')
    el.style.setProperty('--lensf', `url(#${id}) blur(2px) brightness(1.08)`)
  }

  // The element size changes (window, appearance): we rebuild the map, but no more than once per frame.
  const waitingList = new Set()
  const ro = new ResizeObserver((es) => {
    for (const e of es) waitingList.add(e.target)
    requestAnimationFrame(() => { for (const el of waitingList) assemble(el); waitingList.clear() })
  })
  window.LENS = { add: (el) => { el.classList.add('lens'); ro.observe(el) }, remove: (el) => ro.unobserve(el) }
  document.querySelectorAll('[data-lens]').forEach((el) => window.LENS.add(el))
})()
