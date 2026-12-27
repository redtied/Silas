// Only an empty HTTP error document needs Silas's own error screen. Never replace a site-provided error or challenge.
export function isHttpErrorStatus(status: number): boolean {
  return Number.isInteger(status) && status >= 400 && status <= 599
}

export function externalHttpAddress(address: string): string | null {
  try {
    const u = new URL(address)
    if (!['http:', 'https:'].includes(u.protocol) || !u.hostname || u.username || u.password) return null
    return u.href
  } catch { return null }
}

// Executed in a separate isolated world, read-only. Exclude active scripts,
// redirects, frames, custom markup, and content with its own UI, even if hidden.
export const EMPTY_HTTP_BODY = `(() => {
  if (document.readyState !== 'complete' || !document.body || !['text/html', 'text/plain'].includes(document.contentType)) return false;
  if (document.querySelector('script, iframe, frame, meta[http-equiv], link[rel~=stylesheet i], style, svg, canvas, object, embed')) return false;
  const body = document.body;
  // An error document with no text or children can still display author-owned
  // artwork through inline root/background attributes. Do not replace it.
  // Apply this only to HTML; Chromium generates its own plain-text markup.
  if (document.contentType === 'text/html' && [document.documentElement, body].some(root =>
    ['style', 'background', 'bgcolor'].some(name => root.hasAttribute(name)))) return false;
  if (body.textContent.trim()) return false;
  if (!body.childElementCount) return true;
  return document.contentType === 'text/plain' && body.childElementCount === 1 && body.firstElementChild.tagName === 'PRE' && !body.firstElementChild.childElementCount;
})()`
