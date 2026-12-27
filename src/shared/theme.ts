import { STATIC_TOKENS } from './tokens'
// The theme contract. A theme is JSON and nothing more: a token palette + a background motif name + this motif's numbers/colors.
// WHY so strict: a theme able to call an external resource (url(), @import, an external font) leaks the fact of the browser launch and the IP
// of whoever installed it: this is a hole of exactly the kind a privacy browser is sold against. So the check on IMPORT
// (not trust in the file): a field whitelist, colors strictly #rgb/#rrggbb, numbers with a ceiling, strings with a length; everything else
// is rejected with an explanation. There can be no CSS text or JS in a theme: there is simply no field to put them in.

import { checkLook, type Look } from './look'

export type Motif ='signs' | 'galaxy' | 'net' | 'rain' | 'ship' | 'neon' | 'liquid'
export const MOTIFS: Motif[] = ['signs', 'galaxy', 'net', 'rain', 'ship', 'neon', 'liquid']

// Token keys: all are colors. Everything else (transparencies, gradients, glow) is built from them in code, and does not lie in the theme.
export const TOKEN_KEYS = [
  'background', 'panel', 'panelBottom', 'text', 'steel', 'steelHi', 'chromeDark', 'chromeMedium', 'chromeLight', 'glow', 'edge', 'danger',
  'p1', 'p2', 'p3', 'p4', 'p5', 'p6',
] as const
export type TokenKey = (typeof TOKEN_KEYS)[number]
// Optional tokens (old themes without them stay valid): the default value is substituted on application
export const OPTIONAL_TOKENS = { success: '#4ee08a', attention: '#e0c24e', glass: '' } as const // glass '' means glass color = text color
export type OptionalKey = keyof typeof OPTIONAL_TOKENS

// Shape, motion and scroll parameters. All optional: no field means the factory value.
export interface Parameters {
  radius: number // 0 (sharp) ... 1 (round); the factory is 0.5
  glassAlpha: number // glass fill transparency, 0.02...0.2
  speedAnim: number // animation speed multiplier 0.5...1.5
  withoutMotion: boolean // turn off motion
  scrollbar: 'thin' | 'regular'
  scrollbarAlways: boolean // the scroll thumb is always visible (otherwise it disappears at rest)
  fontHeading: 'unbounded' | 'onest' | 'mono' // heading font only from those built into the app (there are no external fonts)
  fontText: 'onest' | 'unbounded' | 'mono'
  sizeText: 's' | 'm' | 'l' // the base text size of Silas pages (settings, start page); the header is not scaled
  letterHeading: number // heading letter spacing, em
  edge: 'thin' | 'regular' | 'thick' // the edge thickness of cards, fields and panels
  icons: 'thin' | 'regular' // the icon line thickness
  cursor: 'net' | 'sparks' | 'stars' // the cursor effect on OUR pages (there is none on sites): a torch or stardust
  dotsMotif: 'white' | 'accent' // the color of the motif's dots/marks: neutral or by the theme accent
}
export const PARAMS_FACTORY: Parameters = { radius: 0.5, glassAlpha: 0.055, speedAnim: 1, withoutMotion: false, scrollbar: 'thin', scrollbarAlways: false, fontHeading: 'unbounded', fontText: 'onest', sizeText: 'm', letterHeading: -0.03, edge: 'regular', icons: 'regular', dotsMotif: 'white', cursor: 'net' }
const PARAM_RULES: Record<keyof Parameters, Rule | { t: 'choiceOf'; from: string[] }> = {
  radius: { t: 'number', min: 0, max: 1 }, glassAlpha: { t: 'number', min: 0.02, max: 0.2 }, speedAnim: { t: 'number', min: 0.5, max: 1.5 },
  withoutMotion: { t: 'bool' }, scrollbar: { t: 'choiceOf', from: ['thin', 'regular'] }, scrollbarAlways: { t: 'bool' },
  fontHeading: { t: 'choiceOf', from: ['unbounded', 'onest', 'mono'] }, fontText: { t: 'choiceOf', from: ['onest', 'unbounded', 'mono'] }, sizeText: { t: 'choiceOf', from: ['s', 'm', 'l'] },
  letterHeading: { t: 'number', min: -0.06, max: 0.1 }, edge: { t: 'choiceOf', from: ['thin', 'regular', 'thick'] }, icons: { t: 'choiceOf', from: ['thin', 'regular'] },
  dotsMotif: { t: 'choiceOf', from: ['white', 'accent'] }, cursor: { t: 'choiceOf', from: ['net', 'sparks', 'stars'] },
}
const FONTS = { unbounded: "'Unbounded', system-ui, 'Segoe UI', sans-serif", onest: "'Onest', system-ui, 'Segoe UI', sans-serif", mono: "'JetBrains Mono', ui-monospace, Consolas, monospace" }
const EDGE_THICKNESS = { thin: '1px', regular: '1px', thick: '2px' }

// The page background from a file: a picture or video, lies in userData/themes/media. The theme holds only the file NAME by a strict pattern
// (no paths, schemes or slashes): a network address cannot be put here, and a background over the network would leak the IP of whoever installed the theme.
export interface PageBackground {
  file: string
  mode: 'cover' | 'contain' | 'tile' // tile is only for pictures
  x: number // horizontal position, 0...100 %
  y: number
  dim: number // 0...80 %, the factory is 35: on a busy picture the text is otherwise unreadable
  blur: number // 0…20 px
  // "Live picture" (only for a still picture): a shader animates it: clouds breathe, the sea goes in waves, the ship
  // rocks in place. All optional; no live means an ordinary picture. The numbers are fractions of the picture (0...1), not pixels.
  live?: number // effect strength 0...1
  horizon?: number // where the sky ends and the sea begins (a fraction of the height); 1 means no sea
  kx?: number // the ship's pivot point (hull at the water): x, y
  ky?: number
  kr?: number // the rocking radius around the ship; 0 means no ship
  effect?: 'candle' | 'rays' | 'twinkle' // extra light: candle flicker and dust motes / warm rays from above
  zoom?: number // zoom: 0 is the whole picture, 0.3 is 1.3 times closer (the position is set by x and y)
}
export const BACKGROUND_FACTORY: Omit<PageBackground, 'file'> = { mode: 'cover', x: 50, y: 50, dim: 35, blur: 0 }
export const BACKGROUND_FILE_NAME = /^[A-Za-z0-9_-]{1,60}\.(jpg|jpeg|png|webp|gif|mp4|webm)$/i
export const IS_VIDEO = (file: string): boolean => /\.(mp4|webm)$/i.test(file)

// An element surface: what it is filled with and what shows through it. A "window into the background" is low transparency + blur: through a card the shared
// page background (motif, picture, video) shows without a separate video layer per card: in resources it costs nothing.
// Data only (#rrggbb colors and numbers): cards and panels have no pictures or video deliberately, eight video layers would put the machine down.
// matte is for elements with no page pixels under them (windows over a tab, the header): transparency + a light darkening + noise.
// picture is one file from userData/themes/media (sf-*), then an ordinary background-image: it does not affect resources however many cards there are.
export const SURFACE_TYPES = ['solid', 'gradient', 'metallic', 'glass', 'window', 'matte', 'picture'] as const
export type SurfaceType = (typeof SURFACE_TYPES)[number]
export const SURFACE_ITEMS = ['card', 'search', 'panel', 'button', 'header'] as const
export type SurfaceItem = (typeof SURFACE_ITEMS)[number]
// Backdrop blur is possible only where pixels of the same page lie under the element (the start page). The settings/profile/manager windows are
// a separate layer over a tab, the header is a separate window: they do not see a page under themselves, and we do not fake a page snapshot (it goes stale, eats memory).
export const BACKDROP_BLUR: readonly SurfaceItem[] = ['card', 'search']
export interface Surface { type: SurfaceType; color: string; color2: string; angle: number; alpha: number; blur: number; file: string; mode: 'cover' | 'contain' | 'tile'; x: number; y: number; dim: number }
export const SURFACE_FACTORY: Surface = { type: 'glass', color: '#ffffff', color2: '#8e8e96', angle: 135, alpha: 0.08, blur: 12, file: '', mode: 'cover', x: 50, y: 50, dim: 0 }
export const OPACITY_BY_TYPE: Record<SurfaceType, number> = { solid: 1, gradient: 0.9, metallic: 0.5, glass: 0.08, window: 0.04, matte: 0.6, picture: 1 }
export const DIMMING_BY_TYPE: Record<SurfaceType, number> = { solid: 0, gradient: 0, metallic: 0, glass: 0, window: 0, matte: 0.2, picture: 0.35 }
export const THEME_PICTURE_FILE = /^[A-Za-z0-9_-]{1,60}\.(jpg|jpeg|png|webp|gif)$/i

// Per-element colors: a local override of a token for ONE element (text color, background, edge, glow). Lives in the theme;
// for one changed in the editor there is "back to shared". Only #rgb/#rrggbb and a whitelist of elements: CSS rules from this are built by our code.
export const DOT_ITEMS = ['header', 'mark', 'nav', 'address', 'shield', 'chip', 'caption', 'search', 'card', 'panel', 'button'] as const
export type DotItem = (typeof DOT_ITEMS)[number]
export const DOT_KEYS = ['text', 'background', 'edge', 'glow'] as const
export type DotKey = (typeof DOT_KEYS)[number]
export type Dots = Partial<Record<DotItem, Partial<Record<DotKey, string>>>>

export interface Theme {
  name: string
  author: string
  version: string
  tokens: Record<TokenKey, string> & Partial<Record<OptionalKey, string>>
  params?: Partial<Parameters>
  motif: Motif
  settingsMotif: Record<string, number | string | boolean>
  backgroundPage?: PageBackground
  surfaces?: Partial<Record<SurfaceItem, Surface>>
  spot?: Dots
  layout?: Look // the arrangement of header and start page blocks is part of the theme (it used to live in settings.json)
}

// Motif settings: type, bounds. Any field outside this table is an import error.
type Rule = { t: 'number'; min: number; max: number; integer?: boolean } | { t: 'color' } | { t: 'bool' } | { t: 'choiceOf'; from: string[] } // choice is a pick from a list (the motif kind)
export const MOTIF_SETTINGS: Record<Motif, Record<string, Rule>> = {
  signs: { signs: { t: 'number', min: 30, max: 180, integer: true }, minimum: { t: 'number', min: 30, max: 180, integer: true } },
  galaxy: {
    dots: { t: 'number', min: 100, max: 1200, integer: true }, // a ceiling of 1200 on this machine
    arms: { t: 'number', min: 2, max: 5, integer: true },
    speed: { t: 'number', min: 0, max: 0.1 }, // rad/s
    parallax: { t: 'number', min: 0, max: 1 },
    glow: { t: 'number', min: 0.2, max: 2 },
    links: { t: 'bool' },
    core: { t: 'color' },
  },
  net: { grid: { t: 'bool' }, tone: { t: 'color' } },
  ship: { sky: { t: 'color' }, horizon: { t: 'color' }, light: { t: 'color' }, hull: { t: 'color' }, more: { t: 'color' }, waves: { t: 'number', min: 0.2, max: 1.6 }, speed: { t: 'number', min: 0.2, max: 2 }, stars: { t: 'bool' } },
  neon: { kind: { t: 'choiceOf', from: ['rain', 'tokyo', 'synthwave'] }, sky: { t: 'color' }, horizon: { t: 'color' }, neon1: { t: 'color' }, neon2: { t: 'color' }, neon3: { t: 'color' }, speed: { t: 'number', min: 0.2, max: 2 }, density: { t: 'number', min: 0.2, max: 1.5 } },
  liquid: { kind: { t: 'choiceOf', from: ['chrome', 'aurora', 'ink'] }, background: { t: 'color' }, color1: { t: 'color' }, color2: { t: 'color' }, color3: { t: 'color' }, speed: { t: 'number', min: 0.2, max: 2 }, contrast: { t: 'number', min: 0.5, max: 1.5 } },
  rain: { density: { t: 'number', min: 0.15, max: 1 }, speed: { t: 'number', min: 0.2, max: 2 }, brightness: { t: 'number', min: 0.2, max: 1.5 } }, // "Terminal": the column share, the speed multiplier, the brightness
}

const COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/
// Any hint of an external resource or code in theme strings is a refusal (url(), @import, javascript:, tags, escaping)
const BAN_PATTERN = /url\s*\(|@import|javascript:|expression\s*\(|<|>|\\|\/\*|data:|https?:|\/\//i

export type CheckResult = { theme: Theme } | { errors: string[] }

const TOP = ['name', 'author', 'version', 'tokens', 'motif', 'settingsMotif', 'params', 'backgroundPage', 'surfaces', 'spot', 'layout']

export function checkTheme(rawValue: unknown): CheckResult {
  const oo: string[] = []
  if (!rawValue || typeof rawValue !== 'object' || Array.isArray(rawValue)) return { errors: ['A theme must be a JSON object'] }
  const tt = rawValue as Record<string, unknown>
  for (const kk of Object.keys(tt)) if (!TOP.includes(kk)) oo.push(`Field "${kk}" is not in the list (allowed: ${TOP.join(', ')})`)

  const line = (nameText: string, maxVal: number, required: boolean, template?: RegExp): string => {
    const vv = tt[nameText]
    if (vv === undefined) { if (required) oo.push(`Missing field "${nameText}»`); return '' }
    if (typeof vv !== 'string') { oo.push(`«${nameText}" must be a string`); return '' }
    if (vv.length > maxVal) { oo.push(`«${nameText}" is longer than ${maxVal} characters`); return '' }
    if (required && !vv.trim()) { oo.push(`«${nameText}" is empty`); return '' }
    if (BAN_PATTERN.test(vv) || /[\u0000-\u001f]/.test(vv)) { oo.push(`«${nameText}": forbidden content (url(), links, tags, control characters)`); return '' }
    if (template && vv && !template.test(vv)) { oo.push(`«${nameText}" has the wrong format`); return '' }
    return vv.trim()
  }
  const name = line('name', 40, true), author = line('author', 40, false), version = line('version', 16, false, /^[0-9A-Za-z.+-]*$/)

  const tokens: Partial<Record<TokenKey, string>> = {}
  const tk = tt.tokens
  if (!tk || typeof tk !== 'object' || Array.isArray(tk)) o_push(oo, 'No "tokens" object')
  else {
    const typing = tk as Record<string, unknown>
    const allowed = [...TOKEN_KEYS, ...Object.keys(OPTIONAL_TOKENS)] as string[]
    for (const kk of Object.keys(typing)) if (!allowed.includes(kk)) oo.push(`tokens.${kk}: no such token (allowed: ${allowed.join(', ')})`)
    for (const kk of [...TOKEN_KEYS, ...(Object.keys(OPTIONAL_TOKENS) as OptionalKey[])]) {
      const vv = typing[kk]
      if (vv === undefined) { if (!(kk in OPTIONAL_TOKENS)) oo.push(`tokens.${kk}: no value`); continue }
      if (typeof vv !== 'string' || !COLOR.test(vv)) oo.push(`tokens.${kk}: a color must be #rgb or #rrggbb (got: ${typeof vv === 'string' ? vv.slice(0, 30) : typeof vv})`)
      else (tokens as Record<string, string>)[kk] = normalColor(vv)
    }
  }

  const rawMotif = tt.motif
  let motif: Motif = 'net'
  if (typeof rawMotif !== 'string' || !(MOTIFS as string[]).includes(rawMotif)) oo.push(`motif: must be one of ${MOTIFS.join(', ')}`)
  else motif = rawMotif as Motif

  const setup: Record<string, number | string | boolean> = {}
  const nm = tt.settingsMotif
  if (nm !== undefined) {
    if (!nm || typeof nm !== 'object' || Array.isArray(nm)) oo.push('motifSettings must be an object')
    else {
      const rules = MOTIF_SETTINGS[motif]
      for (const [kk, vv] of Object.entries(nm as Record<string, unknown>)) {
        const pp = rules[kk]
        if (!pp) { oo.push(`settingsMotif.${kk}: the motif has no such setting "${motif}" (available: ${Object.keys(rules).join(', ')})`); continue }
        if (pp.t === 'number') {
          if (typeof vv !== 'number' || !Number.isFinite(vv) || vv < pp.min || vv > pp.max || (pp.integer && !Number.isInteger(vv))) oo.push(`settingsMotif.${kk}: ${pp.integer ? 'integer ' : ''}a number from ${pp.min} to ${pp.max}`)
          else setup[kk] = vv
        } else if (pp.t === 'bool') {
          if (typeof vv !== 'boolean') oo.push(`settingsMotif.${kk}: true or false`); else setup[kk] = vv
        } else if (pp.t === 'choiceOf') {
          if (typeof vv !== 'string' || !pp.from.includes(vv)) oo.push(`settingsMotif.${kk}: one of ${pp.from.join(', ')}`); else setup[kk] = vv
        } else if (typeof vv !== 'string' || !COLOR.test(vv)) oo.push(`settingsMotif.${kk}: a color #rgb or #rrggbb`)
        else setup[kk] = normalColor(vv)
      }
    }
  }
  // Shape/motion/scroll parameters: a whitelist, bounds
  const par: Partial<Parameters> = {}
  const pr = tt.params
  if (pr !== undefined) {
    if (!pr || typeof pr !== 'object' || Array.isArray(pr)) oo.push('params must be an object')
    else for (const [kk, vv] of Object.entries(pr as Record<string, unknown>)) {
      const pp = (PARAM_RULES as Record<string, Rule | { t: 'choiceOf'; from: string[] } | undefined>)[kk]
      if (!pp) { oo.push(`params.${kk}: no such parameter (available: ${Object.keys(PARAM_RULES).join(', ')})`); continue }
      if (pp.t === 'number') { if (typeof vv !== 'number' || !Number.isFinite(vv) || vv < pp.min || vv > pp.max) oo.push(`params.${kk}: a number from ${pp.min} to ${pp.max}`); else (par as Record<string, unknown>)[kk] = vv }
      else if (pp.t === 'bool') { if (typeof vv !== 'boolean') oo.push(`params.${kk}: true or false`); else (par as Record<string, unknown>)[kk] = vv }
      else if (pp.t === 'choiceOf') { if (typeof vv !== 'string' || !pp.from.includes(vv)) oo.push(`params.${kk}: one of ${pp.from.join(', ')}`); else (par as Record<string, unknown>)[kk] = vv }
    }
  }
  // Page background: the file name strictly by pattern, the rest are numbers with bounds, the mode from a list
  let background: PageBackground | undefined
  const fv = tt.backgroundPage
  if (fv !== undefined) {
    if (!fv || typeof fv !== 'object' || Array.isArray(fv)) oo.push('pageBackground must be an object')
    else {
      const ff = fv as Record<string, unknown>
      for (const kk of Object.keys(ff)) if (!['file', 'mode', 'x', 'y', 'dim', 'blur', 'live', 'horizon', 'kx', 'ky', 'kr', 'zoom', 'effect'].includes(kk)) oo.push(`backgroundPage.${kk}: no such field`)
      const numberVal = (kk: string, minVal: number, maxVal: number): number => {
        const vv = ff[kk]
        if (vv === undefined) return (BACKGROUND_FACTORY as Record<string, number | string>)[kk] as number
        if (typeof vv !== 'number' || !Number.isFinite(vv) || vv < minVal || vv > maxVal) { oo.push(`backgroundPage.${kk}: a number from ${minVal} to ${maxVal}`); return minVal }
        return vv
      }
      if (typeof ff.file !== 'string' || !BACKGROUND_FILE_NAME.test(ff.file)) oo.push('pageBackground.file: only a file name from the media folder (letters, digits, _ and -; jpg, png, webp, gif, mp4, webm): paths and links are not allowed')
      const rr = ff.mode === undefined ? BACKGROUND_FACTORY.mode : ff.mode
      if (rr !== 'cover' && rr !== 'contain' && rr !== 'tile') oo.push('pageBackground.mode: cover, contain or tile')
      const x = numberVal('x', 0, 100), y = numberVal('y', 0, 100), dim = numberVal('dim', 0, 80), once = numberVal('blur', 0, 20)
      if (typeof ff.file === 'string' && BACKGROUND_FILE_NAME.test(ff.file) && (rr === 'cover' || rr === 'contain' || rr === 'tile')) {
        background = { file: ff.file, mode: IS_VIDEO(ff.file) && rr === 'tile' ? 'cover' : rr, x, y, dim: dim, blur: once }
        if (ff.effect !== undefined) { if (ff.effect === 'candle' || ff.effect === 'rays' || ff.effect === 'twinkle') background.effect = ff.effect; else oo.push('pageBackground.effect: candle, rays or twinkle') }
        // Optional "live picture" numbers: taken only if present and only within bounds
        for (const kk of ['live', 'horizon', 'kx', 'ky', 'kr', 'zoom'] as const) {
          if (ff[kk] === undefined) continue
          const vv = ff[kk]
          if (typeof vv !== 'number' || !Number.isFinite(vv) || vv < 0 || vv > 1) oo.push(`backgroundPage.${kk}: a number from 0 to 1`)
          else background[kk] = vv
        }
      }
    }
  }
  // Surfaces: a whitelist of elements and types, #rgb/#rrggbb colors, numbers with bounds
  const surf: Partial<Record<SurfaceItem, Surface>> = {}
  const pv = tt.surfaces
  if (pv !== undefined) {
    if (!pv || typeof pv !== 'object' || Array.isArray(pv)) oo.push('surfaces must be an object')
    else for (const [ee, val] of Object.entries(pv as Record<string, unknown>)) {
      if (!(SURFACE_ITEMS as readonly string[]).includes(ee)) { oo.push(`surfaces.${ee}: no such element (available: ${SURFACE_ITEMS.join(', ')})`); continue }
      if (!val || typeof val !== 'object' || Array.isArray(val)) { oo.push(`surfaces.${ee}: must be an object`); continue }
      const zz = val as Record<string, unknown>, err0 = oo.length
      for (const kk of Object.keys(zz)) if (!['type', 'color', 'color2', 'angle', 'alpha', 'blur', 'file', 'mode', 'x', 'y', 'dim'].includes(kk)) oo.push(`surfaces.${ee}.${kk}: no such field`)
      const rawType = zz.type
      if (typeof rawType !== 'string' || !(SURFACE_TYPES as readonly string[]).includes(rawType)) o_push(oo, `surfaces.${ee}.type: one of ${SURFACE_TYPES.join(', ')}`)
      const col = (kk: 'color' | 'color2'): string => {
        const vv = zz[kk]
        if (vv === undefined) return SURFACE_FACTORY[kk]
        if (typeof vv !== 'string' || !COLOR.test(vv)) { oo.push(`surfaces.${ee}.${kk}: a color #rgb or #rrggbb`); return SURFACE_FACTORY[kk] }
        return normalColor(vv)
      }
      const cs = (kk: 'angle' | 'alpha' | 'blur' | 'x' | 'y' | 'dim', minVal: number, maxVal: number, fac: number): number => {
        const vv = zz[kk]
        if (vv === undefined) return fac
        if (typeof vv !== 'number' || !Number.isFinite(vv) || vv < minVal || vv > maxVal) { oo.push(`surfaces.${ee}.${kk}: a number from ${minVal} to ${maxVal}`); return fac }
        return vv
      }
      const c1 = col('color'), c2 = col('color2'), uu = cs('angle', 0, 360, 135)
      const type = (SURFACE_TYPES as readonly string[]).includes(rawType as string) ? (rawType as SurfaceType) : 'glass'
      const pr = cs('alpha', 0.02, 1, OPACITY_BY_TYPE[type]), rz = cs('blur', 0, 30, SURFACE_FACTORY.blur)
      const fx = cs('x', 0, 100, 50), fy = cs('y', 0, 100, 50), zt = cs('dim', 0, 0.8, DIMMING_BY_TYPE[type])
      const rj = zz.mode === undefined ? 'cover' : zz.mode
      if (rj !== 'cover' && rj !== 'contain' && rj !== 'tile') oo.push(`surfaces.${ee}.mode: cover, contain or tile`)
      // file is only a name from the media folder by a strict pattern (links and paths cannot be); for a picture it is mandatory
      const ff = zz.file === undefined ? '' : zz.file
      if (typeof ff !== 'string' || (ff !== '' && !THEME_PICTURE_FILE.test(ff))) oo.push(`surfaces.${ee}.file: only a picture name from the media folder (jpg, png, webp, gif), without paths and links`)
      else if (type === 'picture' && !ff) oo.push(`surfaces.${ee}: the picture type needs a file`)
      if (oo.length === err0) surf[ee as SurfaceItem] = { type: type, color: c1, color2: c2, angle: uu, alpha: pr, blur: rz, file: type === 'picture' ? (ff as string) : '', mode: rj as Surface['mode'], x: fx, y: fy, dim: zt }
    }
  }
  // Per-element colors: only known elements and keys, values are colors
  const dot: Dots = {}
  const tch = tt.spot
  if (tch !== undefined) {
    if (!tch || typeof tch !== 'object' || Array.isArray(tch)) oo.push('spot must be an object')
    else for (const [ee, val] of Object.entries(tch as Record<string, unknown>)) {
      if (!(DOT_ITEMS as readonly string[]).includes(ee)) { oo.push(`spot.${ee}: no such element (available: ${DOT_ITEMS.join(', ')})`); continue }
      if (!val || typeof val !== 'object' || Array.isArray(val)) { oo.push(`spot.${ee}: must be an object`); continue }
      const one: Partial<Record<DotKey, string>> = {}
      for (const [kk, vv] of Object.entries(val as Record<string, unknown>)) {
        if (!(DOT_KEYS as readonly string[]).includes(kk)) o_push(oo, `spot.${ee}.${kk}: no such color (available: ${DOT_KEYS.join(', ')})`)
        else if (typeof vv !== 'string' || !COLOR.test(vv)) o_push(oo, `spot.${ee}.${kk}: a color #rgb or #rrggbb`)
        else one_set(one, kk as DotKey, normalColor(vv))
      }
      if (Object.keys(one).length) dot[ee as DotItem] = one
    }
  }
  // Layout: passes the same check as when read from settings (numbers with bounds, file names by pattern, texts <= 400 characters)
  let layout2: Look | undefined
  if (tt.layout !== undefined) {
    if (!tt.layout || typeof tt.layout !== 'object' || Array.isArray(tt.layout)) o_push(oo, 'layout must be an object')
    else layout2 = checkLook(tt.layout)
  }
  if (oo.length) return { errors: oo }
  return { theme: { name, author, version, tokens: tokens as Theme['tokens'], ...(Object.keys(par).length ? { params: par } : {}), motif: motif, settingsMotif: setup, ...(background ? { backgroundPage: background } : {}), ...(Object.keys(surf).length ? { surfaces: surf } : {}), ...(Object.keys(dot).length ? { spot: dot } : {}), ...(layout2 ? { layout: layout2 } : {}) } }
}
const o_push = (oo: string[], ss: string) => { oo.push(ss) }
const one_set = (oo: Partial<Record<DotKey, string>>, kk: DotKey, vv: string) => { oo[kk] = vv }

// #abc -> #aabbcc, lowercase: the color is then handled uniformly
export const normalColor = (ss: string): string => {
  const hh = ss.toLowerCase()
  return hh.length === 4 ? '#' + hh[1] + hh[1] + hh[2] + hh[2] + hh[3] + hh[3] : hh
}
const rgba = (hex: string, aa: number): string => {
  const nn = normalColor(hex)
  return `rgba(${parseInt(nn.slice(1, 3), 16)}, ${parseInt(nn.slice(3, 5), 16)}, ${parseInt(nn.slice(5, 7), 16)}, ${aa})`
}

// Surfaces -> variables --pv-<element>-bg / -blur. We do not issue unset ones: CSS takes the factory value via var(--pv-..., fallback).
// Metallic is built from the theme's chrome tokens with transparency, and does not lie in the theme as a ready gradient.
// Noise for "matte": a static SVG texture (fractalNoise) from our code, not from the theme; drawn once and tiled
const NOISE = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='140' height='140'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='.85' numOctaves='2' stitchTiles='stitch'/%3E%3CfeColorMatrix values='0 0 0 0 1 0 0 0 0 1 0 0 0 0 1 0 0 0 .07 0'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E")`
const dimming = (zz: number) => `linear-gradient(rgba(0,0,0,${zz}), rgba(0,0,0,${zz}))`

// base is the file:// URL of the media folder (only main knows it; the page gets it via preload). Without a base, picture surfaces are skipped.
function surfaceVariables(tt: Theme, base2 = '', overrides: Record<string, string> = {}): Record<string, string> {
  const rr: Record<string, string> = {}
  for (const [ee, pp] of Object.entries(tt.surfaces ?? {}) as Array<[SurfaceItem, Surface]>) {
    const kk = tt.tokens, aa = pp.alpha
    let background: string
    if (pp.type === 'picture') {
      if (!base2 || !pp.file) continue
      const size = pp.mode === 'tile' ? 'auto' : pp.mode, repeat = pp.mode === 'tile' ? 'repeat' : 'no-repeat'
      background = `${dimming(pp.dim)}, url("${overrides[ee] ?? base2 + pp.file}") ${pp.x}% ${pp.y}% / ${size} ${repeat}`
    } else if (pp.type === 'matte') background = `${dimming(pp.dim)}, ${NOISE}, ${rgba(pp.color, aa)}`
    else if (pp.type === 'solid') background = normalColor(pp.color)
    else if (pp.type === 'gradient') background = `linear-gradient(${pp.angle}deg, ${rgba(pp.color, aa)}, ${rgba(pp.color2, aa)})`
    else if (pp.type === 'metallic') background = `linear-gradient(${pp.angle}deg, ${rgba(kk.chromeDark, aa)} 0%, ${rgba(kk.steelHi, aa)} 30%, ${rgba(kk.chromeLight, aa)} 50%, ${rgba(kk.steel, aa)} 70%, ${rgba(kk.chromeMedium, aa)} 100%)`
    else background = rgba(pp.color, aa) // glass and window
    rr[`--pv-${ee}-bg`] = background
    // backdrop blur only where there is something to blur (see BACKDROP_BLUR); the others have no slider and no variable either
    if ((pp.type === 'glass' || pp.type === 'window') && BACKDROP_BLUR.includes(ee)) rr[`--pv-${ee}-blur`] = `blur(${pp.blur}px)`
  }
  return rr
}

// Theme tokens -> CSS variable values on :root. Everything that is not a color directly (glass, lines, chrome gradient, glow, ring)
// is built here from the theme colors, so the theme file stays bare data.
export function themeVariables(tt: Theme, mediaBase = '', overrides: Record<string, string> = {}): Record<string, string> {
  const kk = tt.tokens, pp = { ...PARAMS_FACTORY, ...(tt.params ?? {}) }
  const glass = kk.glass || kk.text
  const mm = pp.radius * 2 // 0.5 -> x1 (factory), 0 -> sharp, 1 -> x2
  // the system's "reduce motion" is stronger than the theme setting: an inline variable would override the media query, so we check here
  const quietly = pp.withoutMotion || (typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches)
  const ms = (baseA: number) => (quietly ? '0ms' : Math.round(baseA / pp.speedAnim) + 'ms')
  return {
    ...STATIC_TOKENS, '--r-xs': Math.round(4 * mm) + 'px', '--r-sm': Math.round(8 * mm) + 'px', '--r': Math.round(12 * mm) + 'px', '--r-lg': Math.round(18 * mm) + 'px',
    '--t-tap': ms(120), '--t': ms(200), '--t-panel': ms(320),
    ...surfaceVariables(tt, mediaBase, overrides),
    '--font-h': FONTS[pp.fontHeading], '--font': FONTS[pp.fontText], '--ls-h': pp.letterHeading + 'em', '--bw': EDGE_THICKNESS[pp.edge],
    '--sb-w': pp.scrollbar === 'regular' ? '9px' : '5px', '--sb-always': pp.scrollbarAlways ? '1' : '0',
    '--ok': kk.success || OPTIONAL_TOKENS.success, '--warn': kk.attention || OPTIONAL_TOKENS.attention,
    '--bg': kk.background, '--bg-raised': kk.panel, '--bg-sunken': kk.panelBottom, '--raised': kk.panel, '--sunken': kk.panelBottom,
    '--text': kk.text, '--dim': rgba(kk.text, 0.62), '--dim-2': rgba(kk.text, 0.52),
    '--glass': rgba(glass, pp.glassAlpha), '--glass-hi': rgba(glass, Math.min(0.4, pp.glassAlpha * 1.8)), '--line': rgba(kk.text, 0.09), '--line-hi': rgba(kk.text, 0.16),
    '--steel': kk.steel, '--steel-hi': kk.steelHi,
    '--chrome': `linear-gradient(135deg, ${kk.chromeDark} 0%, ${kk.steelHi} 26%, ${kk.chromeLight} 44%, ${kk.steel} 58%, ${kk.chromeMedium} 76%, ${kk.chromeDark} 100%)`,
    '--glow': `radial-gradient(closest-side, ${rgba(kk.glow, 0.13)}, ${rgba(kk.glow, 0.04)} 60%, transparent)`,
    '--ring': rgba(kk.edge, 0.5), '--ring-soft': rgba(kk.edge, 0.12),
    '--on-chrome': kk.background, // the text on the chrome button is the theme's background color
    '--danger': kk.danger,
    '--p-1': kk.p1, '--p-2': kk.p2, '--p-3': kk.p3, '--p-4': kk.p4, '--p-5': kk.p5, '--p-6': kk.p6,
  }
}

// ---- built-in themes (also data, passing the same check) ----
export const STEEL: Theme = {
  name: 'Steel', author: 'Silas', version: '1.0',
  tokens: {
    background: '#000000', panel: '#07070b', panelBottom: '#0b0b11', text: '#f2f2f5', steel: '#8e8e96', steelHi: '#c9c9d2',
    chromeDark: '#5c5c66', chromeMedium: '#d7d7de', chromeLight: '#ffffff', glow: '#ffffff', edge: '#ffffff', danger: '#d8565f',
    p1: '#4ea3ff', p2: '#35d6a4', p3: '#ff9f43', p4: '#ff6b8a', p5: '#b58cff', p6: '#e4d04b',
  },
  motif: 'signs', settingsMotif: { signs: 180, minimum: 90 },
}
export const LIGHT: Theme = {
  name: 'Light', author: 'Silas', version: '1.0',
  tokens: {
    background: '#f5f6f7', panel: '#ffffff', panelBottom: '#e7eaed', text: '#20252a',
    steel: '#38414a', steelHi: '#505b66', chromeDark: '#242b32', chromeMedium: '#424d57',
    chromeLight: '#606b76', glow: '#53616c', edge: '#65727e', danger: '#b52431',
    p1: '#176bb5', p2: '#167359', p3: '#a34d12', p4: '#af3162', p5: '#6b43a2', p6: '#806500',
    success: '#167359', attention: '#8a5300',
  },
  params: { radius: 0.3, edge: 'thin', glassAlpha: 0.04, withoutMotion: true },
  motif: 'net', settingsMotif: { grid: false },
}

export const initialThemeName = (systemDark: boolean): string => systemDark ? STEEL.name : LIGHT.name

export const GALAXY: Theme = {
  name: 'Galaxy', author: 'Silas', version: '1.0',
  tokens: {
    background: '#02030a', panel: '#070918', panelBottom: '#0b0e22', text: '#eef1ff', steel: '#8a93c0', steelHi: '#c6cdf0',
    chromeDark: '#4a5388', chromeMedium: '#c3cbf2', chromeLight: '#f4f6ff', glow: '#7c9bff', edge: '#a9bbff', danger: '#e0607a',
    p1: '#5ab0ff', p2: '#3be0b4', p3: '#ffb24d', p4: '#ff6fa0', p5: '#b78cff', p6: '#f0dc5a',
  },
  motif: 'galaxy', settingsMotif: { dots: 1200, arms: 3, speed: 0.015, parallax: 0.5, glow: 1, links: true, core: '#ffffff' },
}
// "Terminal": an almost black background and ONE toxic accent, green (#39ff7a), which we keep everywhere: edges, glow, motif symbols. Profile marks
// p1...p6 stay as before (they are the only thing that must differ in color). The font is the built-in monospace JetBrains Mono, not a file from the theme.
export const TERMINAL: Theme = {
  name: 'Terminal', author: 'Silas', version: '1.0',
  tokens: {
    background: '#020403', panel: '#050906', panelBottom: '#07100a', text: '#c9f5d6', steel: '#4f9a69', steelHi: '#7dffa5',
    chromeDark: '#1c5a34', chromeMedium: '#5fe58d', chromeLight: '#b8ffd0', glow: '#39ff7a', edge: '#39ff7a', danger: '#ff4d5e',
    p1: '#4ea3ff', p2: '#35d6a4', p3: '#ff9f43', p4: '#ff6b8a', p5: '#b58cff', p6: '#e4d04b',
  },
  // The text size is one step below usual: JetBrains Mono is noticeably wider than Onest at the same size, and in boxes
  // designed for Onest (buttons, settings rows, cards) captions start hitting the edges and wrapping.
  params: { fontHeading: 'mono', fontText: 'mono', sizeText: 's', radius: 0.12, edge: 'thin', glassAlpha: 0.04, letterHeading: 0, dotsMotif: 'accent' },
  motif: 'rain', settingsMotif: { density: 0.45, speed: 0.6, brightness: 0.7 },
}
// "The Last Supper": Leonardo da Vinci, 1495-1498 (public domain). Chiaroscuro and warm gold.
export const SUPPER: Theme = {
  name: 'Last Supper', author: 'Silas', version: '1.0',
  tokens: { background: '#0a0604', panel: '#120b07', panelBottom: '#190f09', text: '#f0e2c6', steel: '#a8895c', steelHi: '#e2b866', chromeDark: '#5a3f1c', chromeMedium: '#d9a95a', chromeLight: '#fff1cf', glow: '#e8b45a', edge: '#e2b866', danger: '#d8565f', p1: '#4ea3ff', p2: '#35d6a4', p3: '#ff9f43', p4: '#ff6b8a', p5: '#b58cff', p6: '#e4d04b', },
  params: { radius: 0.2, edge: 'thin', glassAlpha: 0.07, letterHeading: 0.02, dotsMotif: 'accent', cursor: 'sparks' },
  backgroundPage: { file: 'bg-supper.jpg', mode: 'cover', x: 50, y: 50, dim: 30, blur: 0 },
  motif: 'net', settingsMotif: { grid: false },
}
// "The School of Athens": Raphael, 1509-1511 (public domain). Ancient sages under vaults.
export const SCHOOL_OF_ATHENS: Theme = {
  name: 'School of Athens', author: 'Silas', version: '1.0',
  tokens: { background: '#0a0907', panel: '#13110d', panelBottom: '#1a1712', text: '#f4ead8', steel: '#a39a86', steelHi: '#e6c98a', chromeDark: '#4a4130', chromeMedium: '#d8c08a', chromeLight: '#fff6e2', glow: '#e6c98a', edge: '#d7bb7c', danger: '#d8565f', p1: '#4ea3ff', p2: '#35d6a4', p3: '#ff9f43', p4: '#ff6b8a', p5: '#b58cff', p6: '#e4d04b', },
  params: { radius: 0.2, edge: 'thin', glassAlpha: 0.07, letterHeading: 0.02, dotsMotif: 'accent', cursor: 'stars' },
  backgroundPage: { file: 'bg-athens-school.jpg', mode: 'cover', x: 50, y: 40, dim: 52, blur: 0 },
  motif: 'net', settingsMotif: { grid: false },
}
// "Starry Night Over the Rhone": Van Gogh, 1888 (public domain). The stars twinkle, the lights tremble in the water.
export const STARRY_NIGHT: Theme = {
  name: 'Starry Night', author: 'Silas', version: '1.0',
  tokens: { background: '#03060f', panel: '#070c1a', panelBottom: '#0a1224', text: '#eaf0ff', steel: '#7f93c0', steelHi: '#f2cf5c', chromeDark: '#1f2f5e', chromeMedium: '#8fa6e0', chromeLight: '#fff3c4', glow: '#f2cf5c', edge: '#e8c457', danger: '#e0605a', p1: '#4ea3ff', p2: '#35d6a4', p3: '#ff9f43', p4: '#ff6b8a', p5: '#b58cff', p6: '#e4d04b', },
  params: { radius: 0.2, edge: 'thin', glassAlpha: 0.07, letterHeading: 0.02, dotsMotif: 'accent' },
  backgroundPage: { file: 'bg-starry-noch.jpg', x: 50, y: 50, dim: 32, live: 0.95, horizon: 0.44, effect: 'twinkle', mode: 'cover', blur: 0 },
  motif: 'net', settingsMotif: { grid: false },
}
// "The Great Wave off Kanagawa": Hokusai, about 1831 (public domain). Better not distort the print much: the wave moves softly.
export const WAVE: Theme = {
  name: 'Great Wave', author: 'Silas', version: '1.0',
  tokens: { background: '#050f1c', panel: '#0a1828', panelBottom: '#0e2034', text: '#f4efe3', steel: '#8fa6bd', steelHi: '#e9dcb4', chromeDark: '#1e3a5a', chromeMedium: '#9db8d4', chromeLight: '#fff8e6', glow: '#e9dcb4', edge: '#d9c999', danger: '#e0605a', p1: '#4ea3ff', p2: '#35d6a4', p3: '#ff9f43', p4: '#ff6b8a', p5: '#b58cff', p6: '#e4d04b', },
  params: { radius: 0.2, edge: 'thin', glassAlpha: 0.07, letterHeading: 0.02, dotsMotif: 'accent' },
  backgroundPage: { file: 'bg-great-volna.jpg', x: 50, y: 50, dim: 38, live: 0.55, horizon: 0.62, mode: 'cover', blur: 0 },
  motif: 'net', settingsMotif: { grid: false },
}
// "Impression, Sunrise": Monet, 1872 (public domain; the signature on the canvas is cropped). Haze, the sun and a boat on the water.
export const SUNRISE: Theme = {
  name: 'Sunrise', author: 'Silas', version: '1.0',
  tokens: { background: '#061014', panel: '#0b191e', panelBottom: '#102228', text: '#eef3f2', steel: '#8aa6a8', steelHi: '#ff9a6a', chromeDark: '#1f4a4f', chromeMedium: '#7fb5b0', chromeLight: '#fff0e6', glow: '#ff8a5c', edge: '#ff9a6a', danger: '#e0605a', p1: '#4ea3ff', p2: '#35d6a4', p3: '#ff9f43', p4: '#ff6b8a', p5: '#b58cff', p6: '#e4d04b', },
  params: { radius: 0.2, edge: 'thin', glassAlpha: 0.07, letterHeading: 0.02, dotsMotif: 'accent' },
  backgroundPage: { file: 'bg-sunrise.jpg', x: 50, y: 50, dim: 30, live: 0.9, horizon: 0.58, kx: 0.46, ky: 0.85, kr: 0.1, mode: 'cover', blur: 0 },
  motif: 'net', settingsMotif: { grid: false },
}
// "The Brig Mercury": Aivazovsky, 1848 (public domain). A live picture: the ship rocks and sails, the moon path plays on the waves.
export const BRIG: Theme = {
  name: 'Brig', author: 'Silas', version: '1.0',
  tokens: { background: '#04070f', panel: '#0a1018', panelBottom: '#0e1620', text: '#eaf0f6', steel: '#8a9bb0', steelHi: '#cfdcea', chromeDark: '#2a3a52', chromeMedium: '#9fb4cc', chromeLight: '#f4f8fc', glow: '#bcd2ee', edge: '#a9c0e0', danger: '#e0605a', p1: '#4ea3ff', p2: '#35d6a4', p3: '#ff9f43', p4: '#ff6b8a', p5: '#b58cff', p6: '#e4d04b', },
  params: { radius: 0.2, edge: 'thin', glassAlpha: 0.07, letterHeading: 0.02, dotsMotif: 'accent' },
  backgroundPage: { file: 'bg-mercury.jpg', mode: 'cover', x: 9, y: 100, dim: 30, blur: 0, live: 0.9, horizon: 0.775, kx: 0.635, ky: 0.79, kr: 0.2, zoom: 0.3 },
  motif: 'net', settingsMotif: { grid: false },
}
export const BUILT_IN: Theme[] = [STEEL, GALAXY, TERMINAL, BRIG, SUPPER, SCHOOL_OF_ATHENS, LIGHT]
