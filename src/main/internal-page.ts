import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { START_PAGES, isTrustedFilePage } from '../shared/trusted-page'

const START_ROOT = pathToFileURL(join(__dirname, '../startpage')).href + '/'
const RENDER_ROOT = pathToFileURL(join(__dirname, '../renderer')).href + '/'
const RENDER_PAGES = ['index.html', 'menu.html', 'ctx.html', 'find.html', 'dl.html', 'plate.html']
export const INTERNAL_PAGE_ARG = '--silas-internal-root=' + encodeURIComponent(START_ROOT)

export const isTrustedStartURL = (url: string): boolean => isTrustedFilePage(url, START_ROOT, START_PAGES)

export const isTrustedRendererURL = (url: string): boolean => isTrustedFilePage(url, RENDER_ROOT, RENDER_PAGES)

type Sender = { senderFrame?: { url: string; parent?: unknown } | null }
export function isTrustedStartSender(e: Sender, names: readonly string[] = START_PAGES): boolean {
  const frame = e.senderFrame
  return !!frame && !frame.parent && isTrustedFilePage(frame.url, START_ROOT, names)
}
export function isTrustedRendererSender(e: Sender): boolean {
  const frame = e.senderFrame
  return !!frame && !frame.parent && isTrustedFilePage(frame.url, RENDER_ROOT, RENDER_PAGES)
}
