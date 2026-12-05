// Free arrangement of start page blocks. An anchor + offset is stored, not coordinates (see shared/look.ts -> Placement): on release
// the block snaps to the nearest window edge or to the center on each axis, and when the window size changes it stays where it was put.
// Editing by mouse (pointer events), snapping: a 4 px grid + edges/centers of the window and neighboring blocks, Alt means no snapping.
// Went past the boundary after a resize: we softly return it inside on display (in the data it stays as put), the menu has "Put back".
const LAYOUT_CONST = (() => {
  const main = document.querySelector('main')
  const THRESHOLD = 6, GRID = 4, MIN = 0.5, MAX = 2.5
  let kind = null, blocks = {}, edit = false, snapshot = null, chosen = null
  const NAMES = { mark: tr('rask.logo'), caption: tr('rask.silasWordmark'), search: tr('rask.search'), cards: tr('rask.cards') }
  const ELEMENT_COLORS = { mark: 'mark', caption: 'caption', search: 'search', cards: 'card' } // block id -> an element of per-element colors
  const backup = (oo) => JSON.parse(JSON.stringify(oo))
  const dist = () => (kind.start.arrangement ||= {})
  const visible = () => Object.entries(blocks).filter(([, ee]) => ee.isConnected && getComputedStyle(ee).display !== 'none')

  // ---- how the placement looks in CSS ----
  const CLEAR_ALL = ['left', 'right', 'top', 'bottom', 'translate', 'scale', 'z-index', 'margin-left', 'margin-top', 'transform-origin']
  function style2(ee, rr) {
    // the anchor may have changed (c -> r on dragging): the former left/right/margin must be removed, otherwise they override the new ones
    for (const ss of ['left', 'right', 'top', 'bottom', 'margin-left', 'margin-top']) ee.style.removeProperty(ss)
    ee.classList.add('free')
    ee.style.zIndex = String(5 + (rr.layer || 0))
    ee.style.translate = `${rr.ax === 'c' ? '-50%' : '0'} ${rr.ay === 'c' ? '-50%' : '0'}`
    if (rr.ax === 'l') ee.style.left = rr.dx + 'px'; else if (rr.ax === 'r') ee.style.right = rr.dx + 'px'; else { ee.style.left = '50%'; ee.style.marginLeft = rr.dx + 'px' }
    if (rr.ay === 't') ee.style.top = rr.dy + 'px'; else if (rr.ay === 'b') ee.style.bottom = rr.dy + 'px'; else { ee.style.top = '50%'; ee.style.marginTop = rr.dy + 'px' }
    ee.style.scale = String(rr.zoom || 1)
    ee.style.transformOrigin = `${rr.ax === 'l' ? '0%' : rr.ax === 'r' ? '100%' : '50%'} ${rr.ay === 't' ? '0%' : rr.ay === 'b' ? '100%' : '50%'}`
  }
  function detach(ee) { ee.classList.remove('free'); for (const ss of CLEAR_ALL) ee.style.removeProperty(ss); delete ee.dataset.outside }

  // From a rectangle on screen -> anchor and offset (on each axis its own nearest "snap": an edge or the center)
  function fromRect(rr, previousOne) {
    const mm = main.getBoundingClientRect(), W = mm.width, H = mm.height
    const cx = (rr.left + rr.right) / 2 - mm.left, cy = (rr.top + rr.bottom) / 2 - mm.top
    const ax = cx < W / 3 ? 'l' : cx > W * 2 / 3 ? 'r' : 'c', ay = cy < H / 3 ? 't' : cy > H * 2 / 3 ? 'b' : 'c'
    const rounded = (vv) => Math.round(vv)
    return {
      ax, ay,
      dx: rounded(ax === 'l' ? rr.left - mm.left : ax === 'r' ? mm.right - rr.right : cx - W / 2),
      dy: rounded(ay === 't' ? rr.top - mm.top : ay === 'b' ? mm.bottom - rr.bottom : cy - H / 2),
      zoom: previousOne?.zoom ?? 1, layer: previousOne?.layer ?? 0,
    }
  }

  // ---- display ----
  function applyIt(vv, bb) {
    kind = vv; blocks = bb
    for (const [id, ee] of Object.entries(blocks)) { detach(ee); const rr = dist()[id]; if (rr) style2(ee, rr) }
    fitHeight()
    requestAnimationFrame(() => { fitHeight(); returnInside() })
    if (edit) refreshPanel()
  }
  // Blocks live in the scrollable content and move with it (only the settings button is pressed to the window). But a block out of flow does not set the
  // content height: a block anchored to the bottom, thirty cards tall, would go above the start of the page. So the main height is
  // no less than what the "longest" block itself needs: from the top (t), from the bottom (b) or from the center (c).
  function fitHeight() {
    let needed2 = 0
    for (const [id, ee] of visible()) {
      const rr = dist()[id]; if (!rr) continue
      const h = ee.getBoundingClientRect().height
      needed2 = Math.max(needed2, rr.ay === 'c' ? h + 2 * Math.abs(rr.dy) : h + Math.max(0, rr.dy))
    }
    main.style.minHeight = needed2 > 0 ? `max(100%, ${Math.ceil(needed2)}px)` : ''
  }
  // A block stuck out of the window (resize): we shift it inside on screen, the data is untouched: widen the window back and the block is where it was put
  function returnInside() {
    const mm = main.getBoundingClientRect()
    for (const [id, ee] of visible()) {
      const rr = dist()[id]; if (!rr) continue
      delete ee.dataset.outside
      const bb = ee.getBoundingClientRect()
      let scx = 0, scy = 0
      if (bb.left < mm.left) scx = mm.left - bb.left; else if (bb.right > mm.right) scx = Math.min(0, mm.right - bb.right)
      if (bb.top < mm.top) scy = mm.top - bb.top; else if (bb.bottom > mm.bottom) scy = Math.min(0, mm.bottom - bb.bottom)
      if (!scx && !scy) continue
      const zz = { ...rr }
      zz.dx += zz.ax === 'r' ? -scx : scx; zz.dy += zz.ay === 'b' ? -scy : scy
      style2(ee, zz); ee.dataset.outside = '1'
    }
  }
  addEventListener('resize', () => { if (kind) applyIt(kind, blocks) })

  // ---- arrangement mode ----
  const panel = makeEl('div'); panel.id = 'pr-panel'; panel.hidden = true
  const l1 = makeEl('div'), l2 = makeEl('div'), l3 = makeEl('div', 'pr-hidden')
  const tooltip = makeEl('div', 'pr-tooltip', tr('rask.hint'))
  const btn = (text, on2, cls) => { const bb = makeEl('button', class_(cls), text); bb.type = 'button'; bb.onclick = on2; return bb }
  const class_ = (kk) => 'pr-kn' + (kk ? ' ' + kk : '')
  l1.append(tooltip)
  l2.append(btn(tr('rask.resetAll'), reset), btn(tr('rask.cancel'), cancel), btn(tr('rask.done'), done, 'main'))
  panel.append(l1, l2, l3); document.body.append(panel)
  const handle = makeEl('div', 'pr-handle'); handle.hidden = true; handle.title = tr('rask.scale'); document.body.append(handle)
  const lx = makeEl('div', 'pr-line pr-x'), ly = makeEl('div', 'pr-line pr-y'); lx.hidden = ly.hidden = true; document.body.append(lx, ly)
  const menu = makeEl('div'); menu.id = 'pr-menu'; menu.hidden = true; document.body.append(menu)

  function refreshPanel() {
    l3.replaceChildren()
    const hiddenOnes = Object.keys(blocks).filter((id) => kind.start.display[id] === false)
    if (!hiddenOnes.length) return
    l3.append(makeEl('span', 'pr-pod', tr('rask.hidden')))
    for (const id of hiddenOnes) l3.append(btn('+ ' + (NAMES[id] || (kind.start.own.find((x) => x.id === id)?.type === 'picture' ? tr('rask.image') : tr('rask.text'))), () => { kind.start.display[id] = true; save(); redraw() }))
  }
  const save = () => window.silasKind.set(kind)
  const redraw = () => { applyIt(kind, blocks); refreshHandle() }

  function signIn() {
    if (edit || !window.silasKind) return
    kind = backup(window.silasKind.currentOne()); snapshot = backup(kind)
    edit = true; main.classList.add('pr-on'); panel.hidden = false
    reapplyLook()
  }
  function signOut() { edit = false; main.classList.remove('pr-on'); panel.hidden = true; handle.hidden = true; lx.hidden = ly.hidden = true; menu.hidden = true; chosen = null }
  // Redrawing blocks from the local copy of the look (in app.js applyLook recreates its own blocks and calls us itself)
  const reapplyLook = () => window.silasApplyLook?.(kind)
  function done() { signOut(); window.silasKind.finish2() }
  function cancel() { kind = backup(snapshot); save(); reapplyLook(); signOut(); window.silasKind.finish2() }
  function reset() {
    const ss = kind.start, own = ss.own.map((bb) => bb.id)
    ss.arrangement = {}; ss.order = ['mark', 'caption', 'search', 'cards', ...own]; ss.display = { mark: true, caption: true, search: true, cards: true }
    save(); reapplyLook()
  }
  window.silasKind?.toEdit((turnOn) => (turnOn ? signIn() : signOut()))
  addEventListener('keydown', (e) => { if (edit && e.key === 'Escape') { e.preventDefault(); done() } })

  // ---- dragging ----
  const blockBy = (target) => { for (const [id, ee] of visible()) if (ee === target || ee.contains(target)) return [id, ee]; return null }
  function fix2(id) {
    const ee = blocks[id]; if (!dist()[id]) { dist()[id] = fromRect(ee.getBoundingClientRect(), null); style2(ee, dist()[id]) }
    return dist()[id]
  }
  function lines2(except) {
    const mm = main.getBoundingClientRect(), x = [mm.left, (mm.left + mm.right) / 2, mm.right], y = [mm.top, (mm.top + mm.bottom) / 2, mm.bottom]
    for (const [id, ee] of visible()) { if (id === except) continue; const rr = ee.getBoundingClientRect(); x.push(rr.left, (rr.left + rr.right) / 2, rr.right); y.push(rr.top, (rr.top + rr.bottom) / 2, rr.bottom) }
    return { x, y }
  }
  // Picking the shift on an axis: the nearest line within the threshold, otherwise a 4 px grid from the window edge
  function snapping(start2, length, lines_, axis0, without) {
    if (without) return { begin: start2, lin: null }
    let best2 = null
    for (const offset of [0, length / 2, length]) for (const ll of lines_) { const dd = ll - (start2 + offset); if (Math.abs(dd) <= THRESHOLD && (best2 === null || Math.abs(dd) < Math.abs(best2.dd))) best2 = { dd, ll } }
    if (best2) return { begin: start2 + best2.dd, lin: best2.ll }
    return { begin: axis0 + Math.round((start2 - axis0) / GRID) * GRID, lin: null }
  }

  let drag = null
  document.addEventListener('pointerdown', (e) => {
    if (!edit) return
    if (!menu.contains(e.target)) menu.hidden = true
    if (e.target === handle) { beginZoom(e); return }
    if (e.button !== 0 || panel.contains(e.target) || menu.contains(e.target)) return
    const bb = blockBy(e.target); if (!bb) { chosen = null; refreshHandle(); return }
    e.preventDefault()
    const [id, ee] = bb
    chosen = id
    const rr = fix2(id), begin = ee.getBoundingClientRect()
    drag = { id, ee, x: e.clientX, y: e.clientY, begin, rr: { ...rr }, ll: lines2(id) }
    ee.setPointerCapture?.(e.pointerId)
    refreshHandle()
  })
  document.addEventListener('pointermove', (e) => {
    if (!drag) return
    const { id, begin, ll } = drag, ee = blocks[id], mm = main.getBoundingClientRect()
    if (!ee) return // the block was recreated (own blocks are drawn anew on every look change): we take a fresh one from the registry
    const without = e.altKey, w = begin.width, h = begin.height
    const sx2 = snapping(begin.left + e.clientX - drag.x, w, ll.x, mm.left, without), scy = snapping(begin.top + e.clientY - drag.y, h, ll.y, mm.top, without)
    lx.hidden = sx2.lin === null; if (sx2.lin !== null) lx.style.left = sx2.lin + 'px'
    ly.hidden = scy.lin === null; if (scy.lin !== null) ly.style.top = scy.lin + 'px'
    const fresh = fromRect({ left: sx2.begin, right: sx2.begin + w, top: scy.begin, bottom: scy.begin + h }, dist()[id])
    dist()[id] = fresh; style2(ee, fresh); refreshHandle()
  })
  // Dropped beyond the window edge: we return inside already in the data (not only on screen): otherwise the block would lie "outside" and wait for the window to widen.
  // We count by the data, not the screen: the allowed offset range follows from the block and window size.
  function press(id) {
    const ee = blocks[id], rr = dist()[id]; if (!ee || !rr) return
    const bb = ee.getBoundingClientRect(), mm = main.getBoundingClientRect()
    const lim = (anchor, offset, size, win) => {
      const reserve = Math.max(0, win - size)
      return anchor === 'c' ? Math.min(reserve / 2, Math.max(-reserve / 2, offset)) : Math.min(reserve, Math.max(0, offset))
    }
    rr.dx = Math.round(lim(rr.ax, rr.dx, bb.width, mm.width)); rr.dy = Math.round(lim(rr.ay, rr.dy, bb.height, mm.height))
    style2(ee, rr)
  }
  const release = () => {
    if (!drag) return
    const { id } = drag; drag = null; lx.hidden = ly.hidden = true
    press(id); fitHeight(); save(); refreshHandle()
  }
  document.addEventListener('pointerup', release); document.addEventListener('pointercancel', release)

  // ---- scale: a handle at the bottom right corner of the selected block ----
  function refreshHandle() {
    const ee = chosen && blocks[chosen]
    if (!edit || !ee || !ee.isConnected) { handle.hidden = true; return }
    const rr = ee.getBoundingClientRect(); handle.hidden = false
    handle.style.left = rr.right - 8 + 'px'; handle.style.top = rr.bottom - 8 + 'px'
    for (const [, x] of Object.entries(blocks)) x.classList.remove('pr-selected'); ee.classList.add('pr-selected')
  }
  function beginZoom(e) {
    e.preventDefault(); const id = chosen, ee = blocks[id]; if (!ee) return
    const r0 = fix2(id), w0 = ee.getBoundingClientRect().width, m0 = r0.zoom || 1, x0 = e.clientX
    handle.setPointerCapture?.(e.pointerId)
    const dv = (ev) => {
      const mm = Math.min(MAX, Math.max(MIN, Math.round(m0 * (w0 + ev.clientX - x0) / w0 * 20) / 20))
      dist()[id] = { ...dist()[id], zoom: mm }; style2(ee, dist()[id]); refreshHandle()
    }
    const end = () => { removeEventListener('pointermove', dv); removeEventListener('pointerup', end); save(); requestAnimationFrame(returnInside) }
    addEventListener('pointermove', dv); addEventListener('pointerup', end)
  }

  // ---- element menu (right click) ----
  document.addEventListener('contextmenu', (e) => {
    if (!edit) return
    e.preventDefault()
    const bb = blockBy(e.target); if (!bb) { menu.hidden = true; return }
    const [id] = bb; chosen = id; refreshHandle()
    const layer = (dd) => { const rr = fix2(id); rr.layer = Math.max(-20, Math.min(20, (rr.layer || 0) + dd)); save(); redraw(); menu.hidden = true }
    const items = [
      [tr('rask.forward'), () => layer(1)], [tr('rask.back'), () => layer(-1)],
      [tr('rask.size100'), () => { const rr = fix2(id); rr.zoom = 1; save(); redraw(); menu.hidden = true }],
      [tr('rask.putBack'), () => { delete dist()[id]; save(); redraw(); menu.hidden = true }],
      [tr('rask.hide'), () => { kind.start.display[id] = false; save(); reapplyLook(); menu.hidden = true }],
    ]
    if (ELEMENT_COLORS[id]) items.push([tr('rask.colors'), () => { menu.hidden = true; done(); window.silasKind.colors(ELEMENT_COLORS[id]) }])
    menu.replaceChildren(...items.map(([tt, ff]) => btn(tt, ff)))
    menu.hidden = false; menu.style.left = Math.min(e.clientX, innerWidth - 190) + 'px'; menu.style.top = Math.min(e.clientY, innerHeight - 220) + 'px'
  })

  return { applyIt, signIn, signOut, mode: () => edit, returnInside }
})()
