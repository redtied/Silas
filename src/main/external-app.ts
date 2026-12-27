const APP_SCHEMES = new Set(['tg:', 'mailto:', 'tel:', 'discord:', 'spotify:', 'steam:', 'slack:', 'whatsapp:', 'viber:', 'skype:', 'zoommtg:', 'msteams:', 'magnet:'])
const BROWSER_SCHEMES = new Set(['http:', 'https:', 'file:', 'about:', 'blob:', 'data:', 'javascript:', 'chrome:', 'chrome-extension:', 'devtools:', 'view-source:'])

type ExternalLink = { url: string; scheme: string; destination: string }
type Link = { kind: 'browser' | 'blocked' } | { kind: 'external'; link: ExternalLink }

/** Ordinary browser navigation is unchanged; unrecognized external schemes are
 * consumed rather than handed to the OS or to Electron's protocol fallback. */
export function classifyExternalLink(raw: string): Link {
  let url: URL
  try { url = new URL(raw) } catch {
    const scheme = /^[a-z][a-z0-9+.-]*:/i.exec(raw.trim())?.[0].toLowerCase()
    return { kind: scheme && !BROWSER_SCHEMES.has(scheme) ? 'blocked' : 'browser' }
  }
  if (BROWSER_SCHEMES.has(url.protocol)) return { kind: 'browser' }
  if (!APP_SCHEMES.has(url.protocol) || raw.length > 2048 || raw !== raw.trim() || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(raw)) return { kind: 'blocked' }
  // Avoid displaying credentials, arbitrary query content or control characters
  // in the native dialog. The warning makes clear the app receives the full link.
  const destination = (url.host || url.pathname).slice(0, 160)
  return { kind: 'external', link: { url: raw, scheme: url.protocol, destination } }
}

/** A background-tab request must not prompt for an external application.
 * Ordinary browser URLs continue through the existing popup/tab handling. */
export function handleExternalWindowOpen(url: string, disposition: string, request: (url: string) => boolean): boolean {
  if (disposition === 'background-tab' && classifyExternalLink(url).kind !== 'browser') return true
  return request(url)
}

/** Auxiliary pages do not own an external-app consent UI. Keep browser-native
 * navigation intact, but consume external and unknown protocols at the source. */
export function guardAuxiliaryExternalNavigation(wc: Pick<Electron.WebContents, 'on'>): void {
  const guard = (event: { url: string; preventDefault(): void }) => {
    if (classifyExternalLink(event.url).kind !== 'browser') event.preventDefault()
  }
  wc.on('will-navigate', guard)
  wc.on('will-frame-navigate', guard)
  wc.on('will-redirect', guard)
}

export function handleAuxiliaryWindowOpen(url: string, forward: (url: string) => void): { action: 'deny' } {
  if (classifyExternalLink(url).kind === 'browser') forward(url)
  return { action: 'deny' }
}

export class ExternalAppConsent {
  private pending = new Set<number>()
  private lastPrompt = new Map<number, number>()

  constructor(private ask: (link: ExternalLink) => Promise<boolean>, private dispatch: (url: string) => Promise<unknown>, private now = Date.now) {}

  /** Synchronously consume external navigation. The only dispatch happens
   * after a native confirmation and a second check of the originating view. */
  handle(id: number, raw: string, current: () => boolean): boolean {
    const result = classifyExternalLink(raw)
    if (result.kind === 'browser') return false
    if (result.kind !== 'external' || !current() || this.pending.has(id)) return true
    const now = this.now(), last = this.lastPrompt.get(id)
    if (last !== undefined && now - last < 3000) return true
    this.pending.add(id)
    this.lastPrompt.set(id, now)
    void this.confirm(id, result.link, current)
    return true
  }

  private async confirm(id: number, link: ExternalLink, current: () => boolean): Promise<void> {
    try { if (current() && await this.ask(link) && current()) await this.dispatch(link.url) }
    catch { /* a closed window or unavailable application must not launch anything */ }
    finally { this.pending.delete(id); if (this.lastPrompt.has(id)) this.lastPrompt.set(id, this.now()) }
  }

  forget(id: number): void { this.lastPrompt.delete(id) }
}
