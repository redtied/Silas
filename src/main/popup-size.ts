// Treat only explicit width/height tokens as dimensions. Electron parses
// comma-separated window features; the last occurrence of a key takes precedence.
// Other presentation or security-related options are not interpreted here.
export function popupWindowSize(features: string | null | undefined): { width: number; height: number } {
  let width = 500, height = 700
  for (const token of (features ?? '').split(',')) {
    const separator = token.indexOf('=')
    if (separator < 0) continue
    const key = token.slice(0, separator).trim().toLowerCase()
    if (key !== 'width' && key !== 'height') continue
    const raw = token.slice(separator + 1).trim()
    // Accept positive decimal integers only. Keep the existing default for
    // missing, zero and malformed values, and clamp every valid size.
    const requested = /^[0-9]+$/.test(raw) ? Number(raw) : 0
    if (key === 'width') width = Math.min(900, Math.max(360, requested || 500))
    else height = Math.min(900, Math.max(400, requested || 700))
  }
  return { width, height }
}
