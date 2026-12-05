// Sizes affecting the main process layout. Colors/glow live in CSS tokens
// (src/renderer/tokens.css): there is one place for them, per design/design.md.
// macOS has a taller toolbar row (the traffic lights and a Safari-like roomy address bar need air above and below): 56 + 38 instead of 46 + 38.
export const ON_MAC = (typeof process !== 'undefined' && process.platform === 'darwin') || (typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform))
// macOS is one Safari-like toolbar row (52); a tab row (32) is added under it ONLY while there are two or more tabs, so the base height is the bar alone.
export const MAC_TABS_HEIGHT = 32
export const HEADER_HEIGHT = ON_MAC ? 52 : 84
// The blocking plate under the bar (expands the header the same way as the profile strip: the tab covers everything on top).
export const PLATE_HEIGHT = 44
// The tab row = the height of the native window buttons (titleBarOverlay). The rest up to HEADER_HEIGHT is the address bar row.
export const TAB_ROW_HEIGHT = 38
// On the right of the tab row there is room for the native window buttons (~138 px on Windows at 100% scale).
// env(titlebar-area-width) does not arrive from a separate WebContentsView, so we set it by hand.
// macOS draws its traffic lights on the LEFT of the tab row (see windows.ts) and nothing on the right.
export const WINDOW_BUTTONS_WIDTH = ON_MAC ? 0 : 140
export const TRAFFIC_LIGHTS_WIDTH = ON_MAC ? 82 : 0

// Static tokens: independent of the theme, but needed by EVERY page (header, menu, internal pages). Issued together with the theme tokens
// (shared/theme.ts -> themeVariables), so nowhere in CSS are there bare px for font size, bare rgba for backdrops and shadows.
// The duplicate in src/renderer/tokens.css is needed only until the theme is first applied.
export const STATIC_TOKENS: Record<string, string> = {
  // Font size: a ladder instead of fractional "12.5px" in place
  '--fs-10': '10px', '--fs-11': '11px', '--fs-12': '12px', '--fs-13': '13px', '--fs-14': '14px', '--fs-15': '15px', '--fs-16': '16px', '--fs-18': '18px', '--fs-20': '20px', '--fs-26': '26px',
  // The minimum pressable area of an icon: the icon itself may be 16 px, the clickable stays 28
  '--hit': '28px',
  // Backdrops under windows and shadows (always black: a shadow on a dark theme must not depend on the palette)
  '--scrim': 'rgba(0, 0, 0, 0.6)', '--scrim-strong': 'rgba(0, 0, 0, 0.78)',
  '--shadow-pop': '0 16px 48px rgba(0, 0, 0, 0.6)', '--shadow-menu': '0 26px 60px -16px rgba(0, 0, 0, 0.95), 0 0 0 1px rgba(0, 0, 0, 0.6)',
  '--shadow-win': '0 40px 90px -30px #000', '--shadow-card': '0 24px 56px -18px #000', '--shadow-thumb': '0 2px 6px rgba(0, 0, 0, 0.7)', '--shadow-text': '0 1px 14px rgba(0, 0, 0, 0.45)',
  '--t-in': '220ms', '--t-out': '150ms', '--t-fade': '120ms', '--ease-out': 'cubic-bezier(0.4, 0, 1, 1)',
}