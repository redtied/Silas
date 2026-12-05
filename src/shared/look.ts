// The app look (layout), stored in settings.json: it is the app's look, not a property of an account/profile.
// WHY slots and not free coordinates: arbitrary positions cannot be repaired when the window size changes, and any change
// of the interface would break other people's layouts. The header is three slots (left / center / right), elements are rearranged between them and inside.
import { ON_MAC } from './tokens'
export type HeaderItem = 'mark' | 'nav' | 'address' | 'shield' | 'chip'
export const HEADER_ITEMS: HeaderItem[] = ['mark', 'nav', 'address', 'shield', 'chip']
// The header is a free arrangement of the same model as on the start page (anchor + offset), but along one axis: blocks lie in one row.
// Width: each block has its own mode: by content / fixed px / window share / "to the next block" (the address bar).
// The "after/before block X" link is needed so the factory layout does not run over itself: the profile chip has a variable width
// (the name length), and the shield standing "before the chip" moves together with it. Drag a block by hand and the link is removed, then only the anchor.
export type WidthMode = 'auto' | 'fix' | 'share' | 'do-neighbor'
export interface HeaderBlock {
  ax: 'l' | 'c' | 'r'
  dx: number // l/r: the offset from the edge inward, c: the offset from the center
  width: { mode: WidthMode; px: number; share: number } // px is for fix, share (5...100 %) is for share
  layer: number
  hide: boolean
  link?: { id: HeaderItem; side: 'after' | 'before' }
}
export const HEADER_MIN_WIDTH = { address: 120, others: 24 } // the address bar cannot be squeezed to zero and lost
export const HEADER_GAP = 6
export type HeaderSlot = 'left' | 'center' | 'right' // only for migrating the old layout from settings.json

export type StartItem = 'mark' | 'caption' | 'search' | 'cards'
export const START_ITEMS: StartItem[] = ['mark', 'caption', 'search', 'cards']
export type CardSize = 's' | 'm' | 'l'

// Own blocks on the start page: text or a picture. Data only: the text is output via textContent, the picture is a file name from the media folder
// (a pattern like the theme background, no paths or links). They live in `order` next to the built-in blocks under their own id.
export interface OwnBlock {
  id: string // s + 4...10 characters [a-z0-9]
  type: 'text' | 'picture'
  text: string // for type=text, up to 400 characters
  file: string // for type=picture
  size: CardSize
  align: 'left' | 'center' | 'right'
}
export const MAX_OWN = 12
export const MAX_TEXT = 400
export const OWN_ID = /^s[a-z0-9]{4,10}$/
export const PICTURE_FILE = /^[A-Za-z0-9_-]{1,60}\.(jpg|jpeg|png|webp|gif)$/i

// Free placement of a start page block. Stored not as absolute coordinates but as an anchor + offset: on release the block snaps
// to the nearest window edge or to the center (per axis), then the offset is remembered, so when the window size changes it stays where it was put.
// dx/dy: for the anchor l/t and r/b the offset from that edge INTO the window, for c the offset from the center. No record means the block is in ordinary flow (the factory place).
export interface Placement {
  ax: 'l' | 'c' | 'r'
  ay: 't' | 'c' | 'b'
  dx: number
  dy: number
  zoom: number // 0.5...2.5, scale from the anchor point
  layer: number // -20...20: "forward / back"
}
export const ZOOM_MIN = 0.5, ZOOM_MAX = 2.5

export interface Look {
  header: Record<HeaderItem, HeaderBlock>
  start: { display: Record<string, boolean>; order: string[]; sizeCard: CardSize; own: OwnBlock[]; arrangement: Record<string, Placement> }
}

const auto = { mode: 'auto' as WidthMode, px: 120, share: 30 }
export const HEADER_FACTORY: Record<HeaderItem, HeaderBlock> = {
  mark: { ax: 'l', dx: 8, width: { ...auto }, layer: 0, hide: false },
  nav: { ax: 'l', dx: 0, width: { ...auto }, layer: 0, hide: false, link: { id: 'mark', side: 'after' } },
  // On a Mac the address bar is a neat pill in the middle (about 44% of the window), as in Safari, not a strip across the whole window.
  address: ON_MAC
    ? { ax: 'c', dx: 0, width: { mode: 'share', px: 480, share: 44 }, layer: 0, hide: false }
    : { ax: 'l', dx: 0, width: { mode: 'do-neighbor', px: 400, share: 40 }, layer: 0, hide: false, link: { id: 'nav', side: 'after' } },
  shield: { ax: 'r', dx: 0, width: { ...auto }, layer: 0, hide: false, link: { id: 'chip', side: 'before' } },
  chip: { ax: 'r', dx: 10, width: { ...auto }, layer: 0, hide: false },
}
export const LOOK_FACTORY: Look = {
  header: JSON.parse(JSON.stringify(HEADER_FACTORY)),
  start: { display: { mark: true, caption: true, search: true, cards: true }, order: ['mark', 'caption', 'search', 'cards'], sizeCard: 'm', own: [], arrangement: {} },
}
export const lookCopy = (vv: Look): Look => JSON.parse(JSON.stringify(vv))

// Migration: the old three-slot layout -> the new one. We keep the left-to-right order: everything before the address bar is chained "after" each other
// from the left edge, the address bar stretches to the neighbor, everything after it is chained "before" each other from the right edge.
// A user who configured the header before the update sees the same order, not the factory look.
function fromSlots(sh: Record<string, unknown>): Record<HeaderItem, HeaderBlock> {
  const order: HeaderItem[] = [], seenOnes = new Set<string>()
  for (const slot of ['left', 'center', 'right'] as const) {
    for (const ee of Array.isArray(sh[slot]) ? (sh[slot] as unknown[]) : []) if (typeof ee === 'string' && (HEADER_ITEMS as string[]).includes(ee) && !seenOnes.has(ee)) { seenOnes.add(ee); order.push(ee as HeaderItem) }
  }
  for (const ee of HEADER_ITEMS) if (!seenOnes.has(ee)) order.push(ee) // missing ones go to the end (the address bar will not be lost)
  const rr = JSON.parse(JSON.stringify(HEADER_FACTORY)) as Record<HeaderItem, HeaderBlock>
  const ii = order.indexOf('address')
  order.forEach((ee, i) => {
    const bb = rr[ee]; delete bb.link
    if (ee === 'address') { bb.width = { mode: 'do-neighbor', px: 400, share: 40 }; if (i === 0) { bb.ax = 'l'; bb.dx = 8 } else bb.link = { id: order[i - 1], side: 'after' }; return }
    if (i < ii) { if (i === 0) { bb.ax = 'l'; bb.dx = 8 } else bb.link = { id: order[i - 1], side: 'after' } }
    else if (i === order.length - 1) { bb.ax = 'r'; bb.dx = 10 } else bb.link = { id: order[i + 1], side: 'before' }
    bb.width = { mode: 'auto', px: 120, share: 30 }
  })
  return rr
}

// The new-format header: numbers with bounds, links only to known blocks without cycles; a missing block goes to the factory place
function checkHeader(sh: Record<string, any>): Record<HeaderItem, HeaderBlock> {
  const rr = JSON.parse(JSON.stringify(HEADER_FACTORY)) as Record<HeaderItem, HeaderBlock>
  const numberVal = (vv: unknown, minVal: number, maxVal: number, fac: number) => (typeof vv === 'number' && Number.isFinite(vv) ? Math.min(maxVal, Math.max(minVal, vv)) : fac)
  for (const ee of HEADER_ITEMS) {
    const zz = sh[ee]; if (!zz || typeof zz !== 'object') continue
    const fac = HEADER_FACTORY[ee], w2 = zz.width && typeof zz.width === 'object' ? zz.width : {}
    const mode: WidthMode = ['auto', 'fix', 'share', 'do-neighbor'].includes(w2.mode) ? w2.mode : fac.width.mode
    const bb: HeaderBlock = {
      ax: zz.ax === 'c' || zz.ax === 'r' ? zz.ax : 'l', dx: numberVal(zz.dx, -5000, 5000, fac.dx),
      width: { mode: mode, px: numberVal(w2.px, HEADER_MIN_WIDTH[ee === 'address' ? 'address' : 'others'], 4000, fac.width.px), share: numberVal(w2.share, 5, 100, fac.width.share) },
      layer: Math.round(numberVal(zz.layer, -20, 20, 0)), hide: zz.hide === true,
    }
    const pr = zz.link
    if (pr && typeof pr === 'object' && (HEADER_ITEMS as string[]).includes(pr.id) && pr.id !== ee && (pr.side === 'after' || pr.side === 'before')) bb.link = { id: pr.id, side: pr.side }
    rr[ee] = bb
  }
  // link cycles (A after B, B after A) break the position calculation: for a block whose chain closes, we remove the link
  for (const ee of HEADER_ITEMS) {
    const pathName = new Set<string>([ee]); let tt = rr[ee].link?.id
    while (tt) { if (pathName.has(tt)) { delete rr[ee].link; break } pathName.add(tt); tt = rr[tt as HeaderItem].link?.id }
  }
  return rr
}

// A check of foreign JSON (settings.json or a page): the unknown is discarded, the missing returned to the factory place,
// each element appears exactly once: a layout cannot lose a header element (for example the address bar).
export function checkLook(rawValue: unknown): Look {
  const rr = lookCopy(LOOK_FACTORY)
  const vv = (rawValue && typeof rawValue === 'object' ? rawValue : {}) as Record<string, any>
  const sh = vv.header && typeof vv.header === 'object' ? (vv.header as Record<string, unknown>) : null
  if (sh) rr.header = Array.isArray(sh.left) || Array.isArray(sh.center) || Array.isArray(sh.right) ? fromSlots(sh) : checkHeader(sh)
  const ss = vv.start && typeof vv.start === 'object' ? (vv.start as Record<string, any>) : null
  if (ss) {
    // own blocks: unknown fields are discarded, broken ones entirely; a repeated id and the excess over the limit are dropped
    const own: OwnBlock[] = []
    if (Array.isArray(ss.own)) for (const bb of ss.own) {
      if (own.length >= MAX_OWN || !bb || typeof bb !== 'object' || typeof bb.id !== 'string' || !OWN_ID.test(bb.id) || own.some((x) => x.id === bb.id)) continue
      const type = bb.type === 'picture' ? 'picture' : 'text'
      const file = typeof bb.file === 'string' && PICTURE_FILE.test(bb.file) ? bb.file : ''
      if (type === 'picture' && !file) continue
      own.push({
        id: bb.id, type, file: type === 'picture' ? file : '', text: type === 'text' && typeof bb.text === 'string' ? bb.text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').slice(0, MAX_TEXT) : '',
        size: bb.size === 's' || bb.size === 'l' ? bb.size : 'm', align: bb.align === 'left' || bb.align === 'right' ? bb.align : 'center',
      })
    }
    rr.start.own = own
    const known = [...(START_ITEMS as string[]), ...own.map((bb) => bb.id)]
    // showing and placement only for known blocks; numbers with bounds, everything else is discarded. A new block after an update
    // (it is absent from someone else's arrangement) stays in the flow at the factory place and breaks nothing.
    for (const ee of known) if (ss.display && typeof ss.display[ee] === 'boolean') rr.start.display[ee] = ss.display[ee]
    const dist: Record<string, Placement> = {}
    if (ss.arrangement && typeof ss.arrangement === 'object') for (const ee of known) {
      const zz = (ss.arrangement as Record<string, any>)[ee]
      if (!zz || typeof zz !== 'object') continue
      const numberVal = (vv: unknown, minVal: number, maxVal: number, fac: number) => (typeof vv === 'number' && Number.isFinite(vv) ? Math.min(maxVal, Math.max(minVal, vv)) : fac)
      dist[ee] = {
        ax: zz.ax === 'l' || zz.ax === 'r' ? zz.ax : 'c', ay: zz.ay === 'b' || zz.ay === 'c' ? zz.ay : 't',
        dx: numberVal(zz.dx, -5000, 5000, 0), dy: numberVal(zz.dy, -5000, 5000, 0),
        zoom: numberVal(zz.zoom, ZOOM_MIN, ZOOM_MAX, 1), layer: Math.round(numberVal(zz.layer, -20, 20, 0)),
      }
    }
    rr.start.arrangement = dist
    if (Array.isArray(ss.order) || own.length) {
      const kind = new Set<string>(), pp: string[] = []
      for (const ee of Array.isArray(ss.order) ? ss.order : []) if (known.includes(ee) && !kind.has(ee)) { kind.add(ee); pp.push(ee) }
      for (const ee of known) if (!kind.has(ee)) pp.push(ee)
      rr.start.order = pp
    }
    if (ss.sizeCard === 's' || ss.sizeCard === 'm' || ss.sizeCard === 'l') rr.start.sizeCard = ss.sizeCard
  }
  return rr
}
