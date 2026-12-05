// Browser hotkeys. Caught via before-input-event on EVERY tab WebContents (and the header), not via globalShortcut:
// that one grabs keys system-wide even when our window is inactive, and would take Ctrl+T and Ctrl+W away from other programs.
// We swallow our combinations (preventDefault by the caller) so the site does not see them: otherwise the page would take Ctrl+F or Ctrl+W for itself.
// Everything else (Ctrl+C/V/X/A/Z/Y, typing) we do NOT touch and leave to the page and input fields.
//
// We parse by the key's PHYSICAL code (code: KeyT), not by character: on a Russian layout the same physical key is still Ctrl+T.
// For the same reason the user's own combination is stored by code: 'Ctrl+Shift+KeyT', not by a layout-dependent character.
//
// A table instead of a chain of conditions (2026-11-20): combinations became data because users must be able to reassign them.
// Exactly two places stay fixed, and deliberately:
//   - Ctrl+1...9: the number is taken from the key itself, nothing to reassign;
//   - Esc: it is not a "hotkey" but depends on what is going on: close the search, otherwise stop loading, otherwise give it to the page.

export interface Input { type: string; code: string; key?: string; control: boolean; shift: boolean; alt: boolean; meta: boolean; isAutoRepeat: boolean }

export interface KeyActions {
  newOne(): void // necessarily IN THE CURRENT PROFILE: a tab in another profile means signing in to an account from the wrong IP
  closeCurrent(): void
  reopenClosed(): void
  shift(on: number): void // by the order of the profile's tabs, not by time of use (as in Chrome)
  byNumber(n: number | 'last'): void
  focusAddress(): void
  refresh(bypassCache: boolean): void
  stopIfLoading(): boolean
  back(): boolean
  zoom(direction: 1 | -1 | 0): void // Ctrl +/−/0
  downloads(): void // Ctrl+J: downloads panel
  find(): void // Ctrl+F: find in page (find-bar.ts)
  closeSearch(): boolean // Esc with the search plate open closes it (and clears the highlight) instead of stopping loading
  forward(): boolean
  aiPanel(): void // AI panel to the right of the page (ai-panel.ts)
  extensionsPanel(): void // extension panel: its interface and wallet confirmations (ext-panel.ts)
  print(): boolean // print the current page with the system dialog
  panic(): void // close the browser instantly and do not restore tabs at the next start
  bookmark(): void // bookmark the current page (or remove the bookmark)
  history(): void // open the profile history
}

export type Group = 'tabs' | 'navigation' | 'search' | 'zoom' | 'downloads' | 'paneli'

export interface Action {
  uid: string
  group: Group
  nameText: string // dictionary key: the page shows the label
  factory: string[] // several combinations for one action are normal (Ctrl+R and F5)
  noRepeat?: boolean // holding a key must not spawn tabs
  run(dd: KeyActions): boolean // true means the key is ours and must be swallowed
}

// Defined before ACTIONS: the factory combinations below depend on the platform.
const isMac = process.platform === 'darwin'
export const ACTIONS: Action[] = [
  { uid: 'new', group: 'tabs', nameText: 'hotkey.newTab', factory: ['Ctrl+KeyT'], noRepeat: true, run: (dd) => { dd.newOne(); return true } },
  { uid: 'close', group: 'tabs', nameText: 'hotkey.closeTab', factory: ['Ctrl+KeyW', 'Ctrl+F4'], noRepeat: true, run: (dd) => { dd.closeCurrent(); return true } },
  { uid: 'restore', group: 'tabs', nameText: 'hotkey.reopenClosedTab', factory: ['Ctrl+Shift+KeyT'], noRepeat: true, run: (dd) => { dd.reopenClosed(); return true } },
  { uid: 'next', group: 'tabs', nameText: 'hotkey.nextTab', factory: ['Ctrl+Tab', 'Ctrl+PageDown'], run: (dd) => { dd.shift(1); return true } },
  { uid: 'previous', group: 'tabs', nameText: 'hotkey.previousTab', factory: ['Ctrl+Shift+Tab', 'Ctrl+PageUp'], run: (dd) => { dd.shift(-1); return true } },

  { uid: 'back', group: 'navigation', nameText: 'hotkey.back', factory: isMac ? ['Ctrl+BracketLeft'] : ['Alt+ArrowLeft'], run: (dd) => dd.back() },
  { uid: 'forward', group: 'navigation', nameText: 'hotkey.forward', factory: isMac ? ['Ctrl+BracketRight'] : ['Alt+ArrowRight'], run: (dd) => dd.forward() },
  { uid: 'reload', group: 'navigation', nameText: 'hotkey.reload', factory: ['Ctrl+KeyR', 'F5'], run: (dd) => { dd.refresh(false); return true } },
  { uid: 'reloadZhestko', group: 'navigation', nameText: 'hotkey.reloadIgnoringCache', factory: ['Ctrl+Shift+KeyR', 'Ctrl+F5'], run: (dd) => { dd.refresh(true); return true } },
  { uid: 'address', group: 'navigation', nameText: 'hotkey.focusAddressBar', factory: isMac ? ['Ctrl+KeyL', 'F6'] : ['Ctrl+KeyL', 'Alt+KeyD', 'F6'], run: (dd) => { dd.focusAddress(); return true } },

  { uid: 'find', group: 'search', nameText: 'hotkey.find', factory: ['Ctrl+KeyF'], run: (dd) => { dd.find(); return true } },

  // "+" lives on the "=" key, with and without Shift: both entries are factory defaults, otherwise zoom-in would not work on some layouts
  { uid: 'zoomBolshe', group: 'zoom', nameText: 'hotkey.zoomBolshe', factory: ['Ctrl+Equal', 'Ctrl+Shift+Equal', 'Ctrl+NumpadAdd'], run: (dd) => { dd.zoom(1); return true } },
  { uid: 'zoomMenshe', group: 'zoom', nameText: 'hotkey.zoomOut', factory: ['Ctrl+Minus', 'Ctrl+NumpadSubtract'], run: (dd) => { dd.zoom(-1); return true } },
  { uid: 'zoomSbros', group: 'zoom', nameText: 'hotkey.zoomSbros', factory: ['Ctrl+Digit0', 'Ctrl+Numpad0'], run: (dd) => { dd.zoom(0); return true } },

  { uid: 'downloads', group: 'downloads', nameText: 'hotkey.downloads', factory: ['Ctrl+KeyJ'], run: (dd) => { dd.downloads(); return true } },

  // AI panel. Ctrl+Shift+A is free: plain Ctrl+A is taken by text editing (and forbidden to assign), while with Shift it is not.
  { uid: 'panelII', group: 'paneli', nameText: 'hotkey.panelII', factory: ['Ctrl+Shift+KeyA'], noRepeat: true, run: (dd) => { dd.aiPanel(); return true } },
  // Extension panel (for a wallet it also holds the transfer confirmation). Ctrl+Shift+X is free and next to its neighbor in meaning.
  { uid: 'panelExtensions', group: 'paneli', nameText: 'hotkey.extensionPanel', factory: ['Ctrl+Shift+KeyX'], noRepeat: true, run: (dd) => { dd.extensionsPanel(); return true } },
  // PANIC. One key and the screen shows nothing: windows go dark, tabs are not restored at the next start.
  // The combination is deliberately awkward to press by accident (three modifiers), but it is visible in the key list and can be changed.
  { uid: 'panic', group: 'paneli', nameText: 'hotkey.panicCloseEverythingOnce', factory: ['Ctrl+Alt+Shift+KeyQ'], noRepeat: true, run: (dd) => { dd.panic(); return true } },
  // Print is Ctrl+P, as everywhere. We draw no dialog of our own: printing is the system's, it knows about printers
  { uid: 'print', group: 'navigation', nameText: 'hotkey.printPage', factory: ['Ctrl+KeyP'], noRepeat: true, run: (dd) => dd.print() },
  // Bookmarks and history are where Chrome has them: people already have the muscle memory, no reason to break it
  { uid: 'bookmark', group: 'paneli', nameText: 'hotkey.bookmark', factory: ['Ctrl+KeyD'], noRepeat: true, run: (dd) => { dd.bookmark(); return true } },
  { uid: 'history', group: 'paneli', nameText: 'hotkey.history', factory: isMac ? ['Ctrl+KeyY'] : ['Ctrl+KeyH'], noRepeat: true, run: (dd) => { dd.history(); return true } },
]

// Combinations that cannot be taken. Some are grabbed by the system (the user would be left without closing the window and decide the browser
// is broken), some are text editing, and without it neither the address bar nor a field on a site works.
export const FORBIDDEN = new Set([
  'Alt+F4', 'Ctrl+Alt+Delete', 'Ctrl+Shift+Escape', 'Alt+Tab', 'Alt+Shift+Tab', 'Ctrl+Escape',
  'Ctrl+KeyC', 'Ctrl+KeyV', 'Ctrl+KeyX', 'Ctrl+KeyA', 'Ctrl+KeyZ', 'Ctrl+KeyY', 'Ctrl+Shift+KeyZ',
])

// Keys that do not need a modifier: they do not type a character anyway
// Escape is deliberately NOT here: it is reserved for leaving fullscreen and closing the search (see below).
// If the user assigned it to their own action, there would be nothing to leave fullscreen with.
const SELF_SUFFICIENT = /^(F[1-9]|F1[0-2]|Pause|Insert|Home|End|PageUp|PageDown)$/

/** A custom combination: is it acceptable at all. '' means "no combination", which is allowed. */
export function checkShortcut(ss: string): boolean {
  if (ss === '') return true
  if (FORBIDDEN.has(ss)) return false
  const parts = ss.split('+')
  const code = parts[parts.length - 1]
  if (!code || !/^[A-Za-z0-9]+$/.test(code)) return false
  const has = (mm: string) => parts.includes(mm)
  for (const mm of parts.slice(0, -1)) if (mm !== 'Ctrl' && mm !== 'Alt' && mm !== 'Shift') return false
  // A bare letter or digit without Ctrl/Alt is not allowed: the user could not type anything
  if (!has('Ctrl') && !has('Alt') && !SELF_SUFFICIENT.test(code)) return false
  return true
}

/** Key press -> combination string in our modifier order. An empty string is a press we are not interested in. */
// On macOS the Command key plays the role Ctrl plays elsewhere (Cmd+T, Cmd+W, Cmd+L...), and a real Ctrl still counts too, so Ctrl+Tab keeps working.
// A real Ctrl on macOS is NOT the primary key (Ctrl+A/E/D/F/P/H/K are the system's text-editing keys); only Cmd is, plus Ctrl+Tab and Ctrl+PageUp/PageDown, which every Mac browser keeps.
const primary = (i: Input): boolean => (isMac ? (i.meta && !i.control) || (i.control && !i.meta && /^(Tab|PageUp|PageDown)$/.test(i.code)) : i.control)

export function shortcutFrom(i: Input): string {
  // code is the physical key; it can be empty for programmatically sent events (tests, sendInputEvent): then we derive it from key
  const c = i.code || (i.key && i.key.length === 1 ? (/[0-9]/.test(i.key) ? 'Digit' + i.key : 'Key' + i.key.toUpperCase()) : i.key === '+' || i.key === '=' ? 'Equal' : i.key === '-' || i.key === '_' ? 'Minus' : i.key === 'Left' ? 'ArrowLeft' : i.key === 'Right' ? 'ArrowRight' : i.key === 'Esc' ? 'Escape' : i.key || '')
  if (!c) return ''
  return (primary(i) ? 'Ctrl+' : '') + (i.alt ? 'Alt+' : '') + (i.shift ? 'Shift+' : '') + c
}

// The user's own combinations. Supplied by bridge-hotkeys.ts; until it is connected, the factory ones work.
let own: Record<string, string> = {}
export function setOwn(nn: Record<string, string>): void { own = nn ?? {} }
export function takeOwn(): Record<string, string> { return own }

/** Current combinations of an action: the user's own if set (empty means removed), otherwise the factory ones. */
export function shortcutsOfAction(dd: Action, nn: Record<string, string> = own): string[] {
  const ss = nn[dd.uid]
  if (ss === undefined) return dd.factory
  return ss ? [ss] : []
}

function card(nn: Record<string, string>): Map<string, Action> {
  const mm = new Map<string, Action>()
  for (const dd of ACTIONS) for (const ss of shortcutsOfAction(dd, nn)) if (!mm.has(ss)) mm.set(ss, dd)
  return mm
}

// true means the key is ours and must be swallowed; false means leave as is
export function handleKey(i: Input, dd: KeyActions): boolean {
  if (process.env.SILAS_KEYS_DEBUG && i.type === 'keyDown') console.log('[keys]', JSON.stringify({ code: i.code, ctrl: i.control, meta: i.meta, alt: i.alt, shift: i.shift, rep: i.isAutoRepeat, combo: shortcutFrom(i) }))
  if (i.type !== 'keyDown' || (i.meta && !isMac)) return false
  const ss = shortcutFrom(i)
  if (!ss) return false

  const action = card(own).get(ss)
  if (action) {
    if (action.noRepeat && i.isAutoRepeat) return true // holding does not spawn tabs, but we swallow the key anyway
    return action.run(dd)
  }

  // --- Fixed, not reassignable ---
  // Ctrl+1...9: the number is in the key itself. Nine is the last tab, as in Chrome.
  if (primary(i) && !i.alt && !i.shift && /^Digit[1-9]$/.test(ss.slice(5))) {
    const n = Number(ss.slice(-1))
    dd.byNumber(n === 9 ? 'last' : n)
    return true
  }
  // Esc depends on what is going on: search open: close it; loading: stop it; otherwise the key is needed by the page
  // (to close its own dialog, to leave fullscreen).
  if (ss === 'Escape') return dd.closeSearch() || dd.stopIfLoading()
  return false
}

/**
 * What is HARD-CODED and cannot be reassigned. On screen it is shown alongside the rest, but without capturing
 * a combination: the user looks in the list for "how do I reset zoom" and must not have to find out that some keys just did not make it into the list.
 * The pseudo-codes Digit1to9 and Wheel are drawn by the page as "1...9" and "wheel": no such real keys exist.
 */
export const FIXED: Array<{ uid: string; group: Group; nameText: string; shortcut: string }> = [
  { uid: 'fix-byNomeru', group: 'tabs', nameText: 'hotkey.tabNumber', shortcut: 'Ctrl+Digit1to9' },
  { uid: 'fix-last', group: 'tabs', nameText: 'hotkey.lastTab', shortcut: 'Ctrl+Digit9' },
  { uid: 'fix-esc', group: 'navigation', nameText: 'hotkey.esc', shortcut: 'Escape' },
  { uid: 'fix-findDalshe', group: 'search', nameText: 'hotkey.findDalshe', shortcut: 'Enter' },
  { uid: 'fix-findBack', group: 'search', nameText: 'hotkey.findBack', shortcut: 'Shift+Enter' },
  { uid: 'fix-zoomKolesom', group: 'zoom', nameText: 'hotkey.zoomWheelRememberedPerSite', shortcut: 'Ctrl+Wheel' },
]

/**
 * For the settings screen: what to show and what of it the user changed. The group is given as a WHOLE DICTIONARY KEY
 * ("hotkey.group.tabs"), not a group code: the page labels it via the dictionary and need not know our internal codes.
 */
export function listForScreen(nn: Record<string, string> = own): Array<{ uid: string; group: string; nameText: string; shortcut: string; factory: string; ownThing: boolean; fix: boolean }> {
  const own_ = ACTIONS.map((dd) => ({
    uid: dd.uid,
    group: 'hotkey.group.' + dd.group,
    nameText: dd.nameText,
    shortcut: shortcutsOfAction(dd, nn)[0] ?? '',
    factory: dd.factory[0],
    ownThing: nn[dd.uid] !== undefined,
    fix: false,
  }))
  const fix = FIXED.map((ff) => ({ uid: ff.uid, group: 'hotkey.group.' + ff.group, nameText: ff.nameText, shortcut: ff.shortcut, factory: ff.shortcut, ownThing: false, fix: true }))
  // Fixed ones go IN THEIR OWN groups, not as a separate section: the user looks for an action, not for the reason it does not change
  const order = ['tabs', 'navigation', 'search', 'zoom', 'downloads', 'paneli'].map((gg) => 'hotkey.group.' + gg)
  return [...own_, ...fix].sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group))
}

/** Who already holds this combination (other than the action itself). An empty string means free. */
export function whoTook(ss: string, except: string, nn: Record<string, string> = own): string {
  if (!ss) return ''
  for (const dd of ACTIONS) {
    if (dd.uid === except) continue
    if (shortcutsOfAction(dd, nn).includes(ss)) return dd.uid
  }
  return ''
}
