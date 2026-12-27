import { serviceURL, localServiceURL } from './service-endpoint'

export type TranslationSettings = { server: string; key?: string; language: string }
export type TranslationService = { kind: 'google' | 'deepl' | 'libre'; url: string; language: string; key?: string; maxChars: number }

export function translationService(settings: TranslationSettings): TranslationService {
  const url = serviceURL(settings.server)
  if (!url) throw new Error('tr.badServer')
  const key = settings.key?.trim()
  const common = { language: settings.language || 'ru', key, maxChars: 4000 }
  if (['translate.google.com', 'translate.googleapis.com'].includes(url.hostname)) {
    return { ...common, kind: 'google', url: 'https://translate.google.com/translate_a/t', maxChars: 1500 }
  }
  if (url.hostname === 'deepl.com' || url.hostname.endsWith('.deepl.com')) {
    if (!key) throw new Error('tr.needKey')
    return { ...common, kind: 'deepl', url: key.endsWith(':fx') ? 'https://api-free.deepl.com/v2/translate' : 'https://api.deepl.com/v2/translate' }
  }
  if (url.protocol !== 'https:' && !localServiceURL(url)) throw new Error('tr.badServer')
  url.search = ''
  url.hash = ''
  const path = url.pathname.replace(/\/+$/, '')
  url.pathname = path.endsWith('/translate') ? path : path + '/translate'
  return { ...common, kind: 'libre', url: url.href }
}

export function translationBatches(texts: string[], maxChars: number): Array<Array<{ index: number; text: string }>> {
  const batches: Array<Array<{ index: number; text: string }>> = []
  let batch: Array<{ index: number; text: string }> = [], size = 0
  for (const [index, original] of texts.entries()) {
    const characters = Array.from(original)
    for (let offset = 0; offset < characters.length; offset += maxChars) {
      const text = characters.slice(offset, offset + maxChars).join('')
      if (batch.length && (batch.length >= 50 || size + text.length > maxChars)) {
        batches.push(batch); batch = []; size = 0
      }
      batch.push({ index, text }); size += text.length
    }
  }
  if (batch.length) batches.push(batch)
  return batches
}

export function translationRequest(service: TranslationService, lines: string[]): { url: string; method: 'GET' | 'POST'; body?: string } {
  if (service.kind === 'google') {
    const url = new URL(service.url)
    url.search = new URLSearchParams({ client: 'dict-chrome-ex', sl: 'auto', tl: service.language }).toString()
    for (const line of lines) url.searchParams.append('q', line)
    return { url: url.href, method: 'GET' }
  }
  const target: Record<string, string> = { en: 'EN-US', pt: 'PT-PT', zh: 'ZH' }
  const body = service.kind === 'deepl'
    ? { text: lines, target_lang: target[service.language] ?? service.language.toUpperCase() }
    : { q: lines, source: 'auto', target: service.language, format: 'text', ...(service.key ? { api_key: service.key } : {}) }
  return { url: service.url, method: 'POST', body: JSON.stringify(body) }
}

export function translatedLines(kind: TranslationService['kind'], response: unknown, count: number): string[] {
  let lines: unknown
  if (kind === 'google') {
    lines = Array.isArray(response) ? response.map((item) => typeof item === 'string' ? item : Array.isArray(item) ? item[0] : undefined) : undefined
  } else {
    const data = response as { translatedText?: unknown; translations?: Array<{ text?: unknown }> } | null
    lines = kind === 'deepl' ? data?.translations?.map((item) => item.text) : data?.translatedText
    if (typeof lines === 'string') lines = [lines]
  }
  if (!Array.isArray(lines) || lines.length !== count || !lines.every((line) => typeof line === 'string' && line.trim())) throw new Error('tr.badAnswer')
  return lines as string[]
}
