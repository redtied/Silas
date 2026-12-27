import { net, type Session, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import type { Settings } from './settings'
import { translationDom } from './translation-dom'
import { translationService, translationBatches, translationRequest, translatedLines, type TranslationService } from './translation-service'

type TranslationResult = { ok: true; returned?: true } | { error: string } | { configure: true }
const WORLD = 1070

export class Translation {
  private originals = new Map<number, { url: string; token: string }>()
  private pending = new Map<number, Promise<TranslationResult>>()
  private watched = new WeakSet<WebContents>()
  private cancellations = new Set<() => void>()
  private featureGeneration = 0

  constructor(private settings: Settings) {}

  featuresChanged(): void {
    if (this.settings.enabled('translation')) return
    this.featureGeneration++
    for (const cancel of this.cancellations) cancel()
  }

  configured(): boolean { return !!this.settings.get().translation?.server }
  private address(wc: WebContents): string { try { return wc.isDestroyed() ? '' : wc.getURL() } catch { return '' } }
  translatedOne(wc: WebContents): boolean { return this.originals.get(wc.id)?.url === this.address(wc) }
  forget(id: number): void { this.originals.delete(id) }

  toggle(wc: WebContents, ses: Session): Promise<TranslationResult> {
    if (!this.settings.enabled('translation')) return Promise.resolve({ error: 'features.disabled' })
    const existing = this.pending.get(wc.id)
    if (existing) return existing
    if (!this.watched.has(wc)) {
      this.watched.add(wc)
      wc.on('did-start-navigation', (event) => { if (event.isMainFrame && !event.isSameDocument) this.forget(wc.id) })
      wc.once('destroyed', () => this.forget(wc.id))
    }
    const operation = this.run(wc, ses).catch((): TranslationResult => ({ error: 'tr.pageGone' }))
    this.pending.set(wc.id, operation)
    void operation.finally(() => this.pending.delete(wc.id))
    return operation
  }

  private dom(wc: WebContents, action: 'collect' | 'apply' | 'restore', token: string, texts?: string[]): Promise<string[] | number> {
    return wc.executeJavaScriptInIsolatedWorld(WORLD, [{
      code: '(' + translationDom.toString() + ')(' + [JSON.stringify(action), JSON.stringify(token), JSON.stringify(texts ?? [])].join(',') + ')',
    }])
  }

  private async run(wc: WebContents, ses: Session): Promise<TranslationResult> {
    const generation = this.featureGeneration
    const previous = this.originals.get(wc.id)
    const url = this.address(wc)
    if (previous?.url === url) {
      const changed = await this.dom(wc, 'restore', previous.token)
      this.originals.delete(wc.id)
      return changed ? { ok: true, returned: true } : { error: 'tr.pageGone' }
    }
    this.originals.delete(wc.id)
    if (!this.configured()) return { configure: true }
    let service: TranslationService
    try { service = translationService(this.settings.get().translation!) }
    catch (error) { return { error: error instanceof Error ? error.message : 'tr.badServer' } }
    const token = randomUUID()
    const texts = await this.dom(wc, 'collect', token)
    if (!Array.isArray(texts) || !texts.length) return { error: 'tr.nothing' }
    const translated = texts.map(() => '')
    for (const batch of translationBatches(texts, service.maxChars)) {
      if (generation !== this.featureGeneration || !this.settings.enabled('translation')) return { error: 'features.disabled' }
      if (this.address(wc) !== url) return { error: 'tr.pageGone' }
      const result = await this.request(ses, service, batch.map((part) => part.text))
      if ('error' in result) return result
      for (const [index, part] of batch.entries()) translated[part.index] += result.lines[index]
    }
    if (this.address(wc) !== url) return { error: 'tr.pageGone' }
    if (generation !== this.featureGeneration || !this.settings.enabled('translation')) return { error: 'features.disabled' }
    const changed = await this.dom(wc, 'apply', token, translated)
    if (!changed) return { error: 'tr.pageGone' }
    this.originals.set(wc.id, { url, token })
    return { ok: true }
  }

  private request(ses: Session, service: TranslationService, lines: string[]): Promise<{ lines: string[] } | { error: string }> {
    const request = translationRequest(service, lines)
    return new Promise((resolve) => {
      let completed = false
      let cancel = () => {}
      const finish = (result: { lines: string[] } | { error: string }) => {
        if (completed) return
        completed = true
        clearTimeout(timer)
        this.cancellations.delete(cancel)
        resolve(result)
      }
      const req = net.request({ method: request.method, url: request.url, session: ses, useSessionCookies: false, redirect: 'error' })
      if (request.body) req.setHeader('Content-Type', 'application/json')
      if (service.kind === 'deepl' && service.key) req.setHeader('Authorization', 'DeepL-Auth-Key ' + service.key)
      const timer = setTimeout(() => { finish({ error: 'tr.noAnswer' }); req.abort() }, 20_000)
      timer.unref?.()
      cancel = () => { finish({ error: 'features.disabled' }); req.abort() }
      this.cancellations.add(cancel)
      req.on('response', (response) => {
        const chunks: Buffer[] = []
        let size = 0
        response.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > 2_000_000) { finish({ error: 'tr.badAnswer' }); req.abort(); return }
          chunks.push(chunk)
        })
        response.on('error', () => finish({ error: 'tr.noAnswer' }))
        response.on('aborted', () => finish({ error: 'tr.noAnswer' }))
        response.on('end', () => {
          if ([401, 403].includes(response.statusCode)) { finish({ error: service.kind === 'google' ? 'tr.serverSaidNo' : 'tr.needKey' }); return }
          if (response.statusCode === 429) { finish({ error: 'tr.rateLimit' }); return }
          if (response.statusCode < 200 || response.statusCode >= 300) { finish({ error: 'tr.serverSaidNo' }); return }
          try { finish({ lines: translatedLines(service.kind, JSON.parse(Buffer.concat(chunks).toString('utf8')), lines.length) }) }
          catch { finish({ error: 'tr.badAnswer' }) }
        })
      })
      req.on('error', () => finish({ error: 'tr.noServer' }))
      req.on('abort', () => finish({ error: 'tr.noAnswer' }))
      if (request.body) req.write(request.body)
      req.end()
    })
  }
}
