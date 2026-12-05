// Header geometry calculation: a pure function without DOM: easier to test and the same when showing and when dragging.
// Input: the block layout (shared/look.ts -> HeaderBlock), the window width, the measured natural width of "by content" blocks.
// Output: left/width of every visible block. Calculation order: widths -> positions (an anchor or an "after/before" link) -> "to the next block"
// (address bar width = free space to the nearest block on the right) -> a soft return into the window.
import { HEADER_ITEMS, HEADER_GAP, HEADER_MIN_WIDTH, type HeaderBlock, type HeaderItem } from './look'

export interface Geom { left: number; width: number }
export type HeaderGeometry = Partial<Record<HeaderItem, Geom>>
const FIELD = 8 // the margin from the window edges for "to the next block" if there are no blocks on the right

export const minWidth = (id: HeaderItem): number => (id === 'address' ? HEADER_MIN_WIDTH.address : HEADER_MIN_WIDTH.others)

export function headerCalc(
  blocks: Record<HeaderItem, HeaderBlock>, W: number,
  natural: Partial<Record<HeaderItem, number>>, drag?: { id: HeaderItem; left: number },
): HeaderGeometry {
  const visible = HEADER_ITEMS.filter((ee) => !blocks[ee].hide)
  const has = new Set<HeaderItem>(visible)
  const w: Partial<Record<HeaderItem, number>> = {}
  for (const ee of visible) {
    const sh = blocks[ee].width, mm = minWidth(ee)
    w[ee] = sh.mode === 'fix' ? Math.min(Math.max(sh.px, mm), W) : sh.mode === 'share' ? Math.min(Math.max(Math.round(W * sh.share / 100), mm), W)
      : sh.mode === 'do-neighbor' ? mm : natural[ee] ?? 0
  }
  // The window is narrower than all blocks together: without this the overlap resolution below hits the left edge and blocks go off it
  // or climb onto each other. We hide (width 0) by priority, the most important ones (address and profile) are left last.
  // While dragging we do not hide: the user edits the layout by hand. Nothing changes in the data: widen the window and the blocks are back.
  if (!drag) {
    const HIDE_PRIORITY: HeaderItem[] = ['mark', 'shield', 'nav'] // the logo goes first, then the shield, then navigation
    const needed2 = () => { const row = visible.filter((ee) => (w[ee] ?? 0) > 0); return row.reduce((ss, ee) => ss + w[ee]!, 0) + Math.max(0, row.length - 1) * HEADER_GAP }
    for (const ee of HIDE_PRIORITY) { if (needed2() <= W) break; if (has.has(ee)) w[ee] = 0 }
  }
  const left: Partial<Record<HeaderItem, number>> = {}
  const count = (ee: HeaderItem, pathName: Set<HeaderItem>): number => {
    if (left[ee] !== undefined) return left[ee]!
    const bb = blocks[ee], pr = bb.link, widthPx = w[ee] ?? 0
    let ll: number
    if (drag && drag.id === ee) ll = drag.left
    else if (pr && has.has(pr.id) && !pathName.has(pr.id)) {
      const base = count(pr.id, new Set([...pathName, ee]))
      ll = pr.side === 'after' ? base + (w[pr.id] ?? 0) + HEADER_GAP : base - HEADER_GAP - widthPx
    } else ll = bb.ax === 'l' ? bb.dx : bb.ax === 'r' ? W - bb.dx - widthPx : W / 2 + bb.dx - widthPx / 2
    return (left[ee] = ll)
  }
  for (const ee of visible) count(ee, new Set())

  // Who depends on a block (the chain of links): their position follows its width
  const dependent = (ee: HeaderItem): Set<HeaderItem> => {
    const rr = new Set<HeaderItem>()
    let changed = true
    while (changed) {
      changed = false
      for (const dd of visible) if (!rr.has(dd) && !(drag && drag.id === dd)) { const pp = blocks[dd].link?.id; if (pp && (pp === ee || rr.has(pp))) { rr.add(dd); changed = true } }
    }
    return rr
  }
  // "To the next block": width = space to the nearest block on the right (not counting those that stand after it itself)
  for (const ee of [...visible].filter((x) => blocks[x].width.mode === 'do-neighbor').sort((a, b) => left[a]! - left[b]!)) {
    const fac = dependent(ee), mm = minWidth(ee)
    let limit = W - FIELD
    for (const dd of visible) if (dd !== ee && !fac.has(dd) && (w[dd] ?? 0) > 0 && left[dd]! >= left[ee]! + mm) limit = Math.min(limit, left[dd]! - HEADER_GAP)
    w[ee] = Math.max(mm, limit - left[ee]!)
    for (const dd of fac) delete left[dd]
    for (const dd of fac) count(dd, new Set())
  }
  // Overlap resolution: the window was narrowed, and blocks that stood tightly would overlap. We go left to right and push right,
  // then right to left and squeeze left from the right edge. Nothing changes in the data: widen the window back and everything is in place.
  // While dragging we do not resolve: the user decides where to put it, and on release the place is chosen separately.
  if (!drag) {
    const row = visible.filter((ee) => (w[ee] ?? 0) > 0).sort((a, b) => left[a]! - left[b]!)
    for (let i = 1; i < row.length; i++) { const mm = left[row[i - 1]]! + w[row[i - 1]]! + HEADER_GAP; if (left[row[i]]! < mm) left[row[i]] = mm }
    if (row.length) { const pp = row[row.length - 1]; if (left[pp]! + w[pp]! > W) left[pp] = Math.max(0, W - w[pp]!) }
    for (let i = row.length - 2; i >= 0; i--) { const mm = left[row[i + 1]]! - HEADER_GAP - w[row[i]]!; if (left[row[i]]! > mm) left[row[i]] = mm }
  }
  // A soft return into the window (in the data it stays as placed: widen the window back and the block is in place)
  const rr: HeaderGeometry = {}
  for (const ee of visible) {
    const widthPx = w[ee] ?? 0
    rr[ee] = { left: drag && drag.id === ee ? left[ee]! : Math.min(Math.max(left[ee]!, 0), Math.max(0, W - widthPx)), width: widthPx }
  }
  return rr
}

// Blocks linked to X directly or through others ("after/before"): when X is dragged they move together with it
export function chain(blocks: Record<HeaderItem, HeaderBlock>, ee: HeaderItem): Set<HeaderItem> {
  const rr = new Set<HeaderItem>()
  let changed = true
  while (changed) {
    changed = false
    for (const dd of HEADER_ITEMS) if (!rr.has(dd)) { const pp = blocks[dd].link?.id; if (pp && (pp === ee || rr.has(pp))) { rr.add(dd); changed = true } }
  }
  return rr
}

// Whether the rectangle [left, left+width) intersects other blocks (empty ones, width 0, are not counted)
export function intersection(gg: HeaderGeometry, except: HeaderItem, left: number, width: number): HeaderItem | null {
  for (const ee of HEADER_ITEMS) {
    const dd = gg[ee]; if (!dd || ee === except || d_empty(dd)) continue
    if (left < dd.left + dd.width && left + width > dd.left) return ee
  }
  return null
}
const d_empty = (dd: Geom) => dd.width <= 0

// The nearest free place for a block: we shift toward the neighbor we intersected, left or right, whichever is nearer; no room means null
export function freeSpace(gg: HeaderGeometry, id: HeaderItem, left: number, width: number, W: number): number | null {
  const bounds = (ll: number) => Math.min(Math.max(ll, 0), Math.max(0, W - width))
  let ll = bounds(left)
  for (let i = 0; i < 6; i++) {
    const ss = intersection(gg, id, ll, width)
    if (!ss) return ll
    const dd = gg[ss]!
    const right = bounds(dd.left + dd.width + HEADER_GAP), leftSide = bounds(dd.left - HEADER_GAP - width)
    ll = Math.abs(right - left) <= Math.abs(leftSide - left) ? right : leftSide
    if (intersection(gg, id, ll, width) === ss) return null // we hit the edge: no room
  }
  return intersection(gg, id, ll, width) ? null : ll
}
