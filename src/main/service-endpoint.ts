/** Validate a configured service before deciding if it may bypass a profile
 * proxy. URL credentials must not be interpreted as a local hostname. */
export function serviceURL(raw: string): URL | null {
  try {
    const url = new URL(raw)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null
    return url
  } catch { return null }
}

export function localServiceURL(url: URL): boolean {
  return ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
}

export function modelEndpoint(raw: string): { url: string; local: boolean } | null {
  const parsed = serviceURL(raw)
  if (!parsed || parsed.search || parsed.hash) return null
  const local = localServiceURL(parsed)
  if (!local && parsed.protocol !== 'https:') return null
  return { url: parsed.href.replace(/\/+$/, '') + '/chat/completions', local }
}
