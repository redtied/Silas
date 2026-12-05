// Page translation. A header button translates the visible text of the active tab and returns the original on a second press.
//
// THE MAIN DECISION IS WHERE THE TEXT GOES, AND IT IS THE ONLY HONEST ONE FOR A PRIVACY BROWSER.
// Translation is in principle impossible without someone reading the page text. There were three options:
//   1) a ready free Google endpoint, as in Chrome, i.e. silently sending the user's page content to Google.
//      For a browser sold as privacy this is a direct lie to the buyer. Rejected;
//   2) on-device translation: models of hundreds of megabytes and a processor we do not have (8 GB, i3). Out of the project;
//   3) a BYO server: the user enters the address of their own (or a public one they chose) LibreTranslate, and the text goes
//      exactly there. Same as BYO-WireGuard in the VPN and signing in with their own login in the AI panel: the same rule across the whole product.
// The third was chosen. Until a server is entered, the button sends NOTHING: it explains what is needed and opens settings.
//
// THROUGH THE PROFILE PROXY. The request goes with the profile's session, not the shared one: otherwise an anti-detect profile sitting behind its own proxy
// would expose the home address to the translation server (and get two different addresses in one working session).
//
// NOTHING IS LEFT IN THE PAGE. No global variables, no marker attributes: a global variable like
// window.__silasTranslation is a ready sign by which a site recognizes our browser, and we build the whole product on
// the opposite. So the text is collected and replaced by the SAME DOM walk by index, and the originals lie in main.
import { net, type Session, type WebContents } from 'electron'
import type { Settings } from './settings'

const MAX_NODES = 400 // there is no point translating more than one "page of text": that is a book, not a page
const MAX_CHARS_AT_ONCE = 4000
const WAIT_MS = 20_000

/**
 * Collect the visible page text. A self-contained function: it goes into executeJavaScript as a string, so it can have no outside variables.
 * The node selection MUST NOT depend on content (only "has a non-whitespace character"), otherwise after
 * the replacement the same walk would give another order, and restoring the original would mix up the rows.
 */
function collectTexts(limit: number): string[] {
  const badOnes = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'CODE', 'PRE', 'SVG', 'CANVAS'])
  const output: string[] = []
  if (!document.body) return output
  const walk2 = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(n: Node): number {
      const p = (n as Text).parentElement
      if (!p || badOnes.has(p.tagName.toUpperCase())) return NodeFilter.FILTER_REJECT
      return n.nodeValue && /\S/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
    },
  })
  while (walk2.nextNode() && output.length < limit) output.push(walk2.currentNode.nodeValue ?? '')
  return output
}

/** Substitute the texts by index with the same walk. Returns how many nodes were replaced. */
function applyTexts(texts: Array<string | null>): number {
  const badOnes = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'CODE', 'PRE', 'SVG', 'CANVAS'])
  if (!document.body) return 0
  const walk2 = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
    acceptNode(n: Node): number {
      const p = (n as Text).parentElement
      if (!p || badOnes.has(p.tagName.toUpperCase())) return NodeFilter.FILTER_REJECT
      return n.nodeValue && /\S/.test(n.nodeValue) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
    },
  })
  let i = 0, done2 = 0
  while (walk2.nextNode() && i < texts.length) {
    const tt = texts[i++]
    if (tt !== null && tt !== undefined) { walk2.currentNode.nodeValue = tt; done2++ }
  }
  return done2
}

export class Translation {
  // Originals of translated pages: by tab id. We keep them in main, not in the page, so that no traces of ours
  // remain in the page itself. Gone when the tab closes and on any navigation (the address changes: translation loses meaning).
  // Together with the originals we store the ADDRESS: the tab may have gone to another page, and substituting the "originals" of the previous
  // page into the new one would just mix up its text. We compare the address: if it does not match, we consider it must be translated anew.
  private originals = new Map<number, { url: string; texts: string[] }>()

  constructor(private settings: Settings) {}

  /** Whether a translation server is configured. If not, the button explains and sends to settings, but sends nothing. */
  configured(): boolean { return !!this.settings.get().translation?.server }

  translatedOne(wc: WebContents): boolean {
    const zz = this.originals.get(wc.id)
    return !!zz && zz.url === this.address(wc)
  }

  /** The tab closed: the originals of the former page are no longer needed. */
  forget(id: number): void { this.originals.delete(id) }

  private address(wc: WebContents): string { try { return wc.isDestroyed() ? '' : wc.getURL() } catch { return '' } }

  async toggle(wc: WebContents, ses: Session): Promise<{ ok: true; returned?: true } | { error: string } | { configure: true }> {
    if (this.translatedOne(wc)) return this.giveBack(wc)
    this.originals.delete(wc.id) // a record from the previous page of this same tab
    if (!this.configured()) return { configure: true }
    return this.translateIt(wc, ses)
  }

  private async giveBack(wc: WebContents): Promise<{ ok: true; returned: true } | { error: string }> {
    const was = this.originals.get(wc.id)?.texts ?? []
    this.originals.delete(wc.id)
    try {
      await wc.executeJavaScript(`(${applyTexts.toString()})(${JSON.stringify(was)})`, true)
      return { ok: true, returned: true }
    } catch { return { error: 'tr.pageGone' } }
  }

  private async translateIt(wc: WebContents, ses: Session): Promise<{ ok: true } | { error: string }> {
    const nn = this.settings.get().translation!
    let texts: string[] = []
    try {
      const rr = await wc.executeJavaScript(`(${collectTexts.toString()})(${MAX_NODES})`, true)
      if (Array.isArray(rr)) texts = rr.filter((ss): ss is string => typeof ss === 'string')
    } catch { return { error: 'tr.pageGone' } }
    if (!texts.length) return { error: 'tr.nothing' }

    // We cut into parts by volume: public servers refuse on large bodies, and four requests are better than none
    const parts: string[][] = []
    let current: string[] = [], volume = 0
    for (const tt of texts) {
      if (current.length && volume + tt.length > MAX_CHARS_AT_ONCE) { parts.push(current); current = []; volume = 0 }
      current.push(tt); volume += tt.length
    }
    if (current.length) parts.push(current)

    const translated: Array<string | null> = []
    for (const ch of parts) {
      const rr = await this.request(ses, nn, ch)
      if ('error' in rr) return rr
      // The server may return fewer rows than given: we leave the missing ones as is (null = do not touch the node)
      for (let i = 0; i < ch.length; i++) translated.push(typeof rr.lines[i] === 'string' ? rr.lines[i] : null)
    }
    if (!translated.some((ss) => ss !== null)) return { error: 'tr.empty' }

    this.originals.set(wc.id, { url: this.address(wc), texts })
    try {
      await wc.executeJavaScript(`(${applyTexts.toString()})(${JSON.stringify(translated)})`, true)
    } catch { this.originals.delete(wc.id); return { error: 'tr.pageGone' } }
    return { ok: true }
  }

  /**
   * A request to the translation server (LibreTranslate protocol: POST /translate). Goes with the PROFILE SESSION, so through its
   * proxy. The key (if the server requires one) goes only there and does not appear in the page.
   */
  private request(ses: Session, nn: { server: string; key?: string; language: string }, lines: string[]): Promise<{ lines: string[] } | { error: string }> {
    let url = ''
    let deepl = false
    try {
      const u = new URL(nn.server)
      // DeepL is not a LibreTranslate server: its page address is no API. A DeepL address (api.deepl.com, www.deepl.com...) switches to ITS protocol, which needs the user's own key
      // (a free one exists: its key ends with :fx and goes to api-free). Nothing else changes: the text still goes only where the user pointed, and through the profile proxy.
      if (/(^|\.)deepl\.com$/i.test(u.hostname)) { deepl = true; if (!nn.key) return Promise.resolve({ error: 'tr.needKey' }) }
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return Promise.resolve({ error: 'tr.badServer' })
      url = deepl ? (nn.key?.endsWith(':fx') ? 'https://api-free.deepl.com/v2/translate' : 'https://api.deepl.com/v2/translate') : u.origin + (u.pathname.replace(/\/+$/, '') || '') + '/translate'
    } catch { return Promise.resolve({ error: 'tr.badServer' }) }

    const DEEPL_TARGET: Record<string, string> = { en: 'EN-US', pt: 'PT-PT', zh: 'ZH' }
    const lang = nn.language || 'ru'
    const bodyData = deepl ? JSON.stringify({ text: lines, target_lang: DEEPL_TARGET[lang] ?? lang.toUpperCase() }) : JSON.stringify({ q: lines, source: 'auto', target: nn.language || 'ru', format: 'text', ...(nn.key ? { api_key: nn.key } : {}) })
    return new Promise((done) => {
      let closed = false
      const finish = (rr: { lines: string[] } | { error: string }) => { if (!closed) { closed = true; done(rr) } }
      const req = net.request({ method: 'POST', url, session: ses, useSessionCookies: false })
      req.setHeader('Content-Type', 'application/json')
      if (deepl && nn.key) req.setHeader('Authorization', 'DeepL-Auth-Key ' + nn.key)
      const timer = setTimeout(() => { try { req.abort() } catch { /* already */ } finish({ error: 'tr.noAnswer' }) }, WAIT_MS)
      timer.unref?.()
      req.on('response', (oo) => {
        const chunks: Buffer[] = []
        oo.on('data', (dd) => { if (chunks.reduce((ss, kk) => ss + kk.length, 0) < 2_000_000) chunks.push(dd) })
        oo.on('end', () => {
          clearTimeout(timer)
          if (oo.statusCode < 200 || oo.statusCode >= 300) { finish({ error: oo.statusCode === 403 || oo.statusCode === 401 ? 'tr.needKey' : 'tr.serverSaidNo' }); return }
          try {
            const j = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { translatedText?: unknown; translations?: Array<{ text?: unknown }> }
            if (deepl) { const out = (j.translations ?? []).map((x) => (typeof x.text === 'string' ? x.text : '')); finish(out.length ? { lines: out } : { error: 'tr.badAnswer' }); return }
            const tt = j.translatedText
            // LibreTranslate answers an array with an array, and a single string with a string
            const output = Array.isArray(tt) ? tt.map((ss) => (typeof ss === 'string' ? ss : '')) : typeof tt === 'string' ? [tt] : []
            finish(output.length ? { lines: output } : { error: 'tr.badAnswer' })
          } catch { finish({ error: 'tr.badAnswer' }) }
        })
        oo.on('error', () => { clearTimeout(timer); finish({ error: 'tr.noAnswer' }) })
      })
      req.on('error', () => { clearTimeout(timer); finish({ error: 'tr.noServer' }) })
      req.write(bodyData)
      req.end()
    })
  }
}
