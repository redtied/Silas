import { statSync } from 'node:fs'
import { isAbsolute } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export function localHtmlAddress(value: string): string | undefined {
  try {
    const url = /^file:/i.test(value) ? new URL(value) : undefined
    if (url?.hostname) return undefined
    const file = url ? fileURLToPath(url) : value
    if (!isAbsolute(file) || /^[\\/]{2}/.test(file) || !/\.html?$/i.test(file) || !statSync(file).isFile()) return undefined
    return pathToFileURL(file).href
  } catch { return undefined }
}

export function systemAddress(value: string): string | undefined {
  if (/^https?:\/\//i.test(value)) {
    try { return new URL(value).href } catch { return undefined }
  }
  return localHtmlAddress(value)
}
