// Applying a theme to a page (DOM). Called by window preloads: header, menu, internal pages: the renderers have nothing to rewrite.
// Separate from theme.ts: there are data and validation (no DOM), here everything that touches the document.
import { SURFACE_ITEMS, PARAMS_FACTORY, themeVariables, type DotItem, type Theme } from './theme'

let generation = 0 // the number of the last application: a late decoder answer must not override a newer theme
const blurredPictures = new Map<string, string>() // "file|px" -> blob URL: we blur once and afterwards it is an ordinary background-image

// Where every individually colorable element has its text and its "box" (what draws the background/edge/glow). The selectors are ours, not from the theme.
const ELEMENT: Record<DotItem, { root: string; box: string }> = {
  header: { root: 'header', box: 'header' },
  mark: { root: '[data-id="mark"], #logo', box: '[data-id="mark"], #logo' },
  nav: { root: '[data-id="nav"]', box: '[data-id="nav"]' },
  address: { root: '[data-id="address"]', box: '[data-id="address"] .addr' },
  shield: { root: '[data-id="shield"]', box: '[data-id="shield"] .shield' },
  chip: { root: '[data-id="chip"]', box: '[data-id="chip"] .chip' },
  caption: { root: 'h1', box: 'h1' },
  search: { root: '#q', box: '#q' },
  card: { root: '.card', box: '.card' },
  panel: { root: '.window', box: '.window' },
  button: { root: '.button, .choice', box: '.button, .choice' },
}

function dotRules(tt: Theme): string {
  const rr: string[] = []
  for (const [ee, cc] of Object.entries(tt.spot ?? {}) as Array<[DotItem, NonNullable<Theme['spot']>[DotItem]]>) {
    const ss = ELEMENT[ee]
    if (!ss || !cc) continue
    if (cc.text) {
      if (ee === 'caption') rr.push(`${ss.root} { background: none !important; -webkit-text-fill-color: ${cc.text} !important; color: ${cc.text} !important; }`)
      else rr.push(`${ss.root}, ${ss.root} * { color: ${cc.text} !important; }`)
    }
    const kk: string[] = []
    if (cc.background) kk.push(`background: ${cc.background} !important`)
    if (cc.edge) kk.push(`border-color: ${cc.edge} !important`)
    if (cc.glow) kk.push(`box-shadow: 0 0 18px -2px ${cc.glow} !important`)
    if (kk.length) rr.push(`${ss.box} { ${kk.join('; ')}; }`)
  }
  return rr.join('\n')
}

// <style> by id; head may not exist yet in preload on the first call: then the document root
function style(dock: Document, id: string, text: string): void {
  let ss = dock.getElementById(id) as HTMLStyleElement | null
  if (!text) { ss?.remove(); return }
  if (!ss) { ss = dock.createElement('style'); ss.id = id; (dock.head ?? dock.documentElement).append(ss) }
  if (ss.textContent !== text) ss.textContent = text
}

// A surface picture with blur: once we draw a blurred copy on a canvas (<=1000 px on the long side) and give it out as a blob.
// Afterwards it works as an ordinary background-image, with no extra decodes per card.
function blurred(address: string, px: number, done: (url: string) => void): void {
  const ii = new Image()
  ii.onload = () => {
    const kk = Math.min(1, 1000 / Math.max(ii.naturalWidth, ii.naturalHeight)), w = Math.max(1, Math.round(ii.naturalWidth * kk)), h = Math.max(1, Math.round(ii.naturalHeight * kk))
    const c = document.createElement('canvas'); c.width = w; c.height = h
    const x = c.getContext('2d'); if (!x) return
    const pp = px * kk, fields = Math.ceil(pp * 2) // we draw with a margin beyond the edges, otherwise at the edges the blur lightens in a stripe
    x.filter = `blur(${pp}px)`; x.drawImage(ii, -fields, -fields, w + fields * 2, h + fields * 2)
    c.toBlob((b) => { if (b) done(URL.createObjectURL(b)) }, 'image/jpeg', 0.9)
  }
  ii.src = address
}

export function applyTheme(tt: Theme, root: HTMLElement, mediaBase = ''): void {
  const my = ++generation
  const dock = root.ownerDocument
  // Color changes at once, not by animation: for a window not in focus (a hidden page) transitions stand still and values would stay old.
  // At the moment of applying we turn off the transition, then return it.
  style(dock, 'silas-theme-baza', 'html.silas-without-transition, html.silas-without-transition * { transition: none !important; }')
  root.classList.add('silas-without-transition')
  setTimeout(() => root.classList.remove('silas-without-transition'), 120)

  // a removed surface must be removed explicitly: setProperty only adds, and the old --pv-... would stay on the root
  for (const ee of SURFACE_ITEMS) { root.style.removeProperty(`--pv-${ee}-bg`); root.style.removeProperty(`--pv-${ee}-blur`) }
  const overrides: Record<string, string> = {}
  for (const [ee, pp] of Object.entries(tt.surfaces ?? {})) {
    if (pp.type !== 'picture' || !pp.file || !mediaBase || pp.blur <= 0) continue
    const key = `${pp.file}|${pp.blur}`, has = blurredPictures.get(key)
    if (has) overrides[ee] = has
    else blurred(mediaBase + pp.file, pp.blur, (url) => {
      blurredPictures.set(key, url)
      if (my === generation) for (const [nameText, value] of Object.entries(themeVariables(tt, mediaBase, { [ee]: url }))) if (nameText.startsWith(`--pv-${ee}-`)) root.style.setProperty(nameText, value)
    })
  }
  for (const [nameText, value] of Object.entries(themeVariables(tt, mediaBase, overrides))) root.style.setProperty(nameText, value)

  const pp = { ...PARAMS_FACTORY, ...(tt.params ?? {}) }
  // Not everything is expressed by a variable: text size (zoom only on Silas pages: the header height is counted in pixels and breaks from zoom),
  // the icon line (CSS overrides the svg stroke-width attribute, but only by a rule) and the motif dot color are read via a root attribute.
  const ours = typeof location !== 'undefined' && location.pathname.includes('/startpage/')
  root.style.zoom = ours ? ({ s: '0.92', m: '', l: '1.1' } as const)[pp.sizeText] : ''
  root.dataset.dots = pp.dotsMotif
  root.dataset.cursor = pp.cursor
  style(dock, 'silas-theme-icons', pp.icons === 'thin' ? 'svg, svg * { stroke-width: 1px !important; }' : '')
  style(dock, 'silas-theme-dots', dotRules(tt))
}
