// The shared part of the overlay layers' preload: the page plays the exit at main's request and says "gone" (main/layer.ts). The exit is the css class leaving on <html>
// (the rule in tokens.css), the duration is the token --t / 1.5, i.e. one and a half times faster than entry; with "reduce motion" the token is 0 and the exit is instant.
import { ipcRenderer, webFrame } from 'electron'
import { CH } from '../shared/ipc'

// The interface language for ALL overlays (profile menu, context menu, downloads, search, plate). Before, only the header (ui.ts) took it, and the profile menu
// showed in English with a Russian interface: the overlay bundle has no language, and the default is English (shared/i18n.ts).
// All these preloads include layer.ts, so one insertion here cures them all.
let language: 'en' | 'ru' = 'en'
try {
  language = ipcRenderer.sendSync(CH.languageSync) === 'ru' ? 'ru' : 'en'
  webFrame.executeJavaScript(`window.__silasLanguage = ${JSON.stringify(language)}`).catch(() => {})
} catch { /* without a language the overlay stays in English: no reason to crash preload */ }
// These five preloads are for internal browser layers, not website documents.
const placeLanguage = () => { if (document.documentElement) document.documentElement.lang = language }
placeLanguage()
document.addEventListener('DOMContentLoaded', placeLanguage, { once: true })

// Report "the layer is drawn" for main (main/layer.ts, the watchdog): a layer silent for 3 seconds is removed from the window, because an invisible
// whole-window layer eats mouse and keyboard and looks like a hung browser. We wrap the state handler: it ran without error,
// the page threw no exception in the following moments and there is something in #app: "ready"; otherwise "failure", and main removes the layer at once.
// We check by timer, not by frame: in a minimized window frames do not run, and a live page would pass for a dead one.
let pageError = ''
window.addEventListener('error', (e) => { pageError = e.message || 'page error' })
window.addEventListener('unhandledrejection', (e) => { pageError = String((e.reason as { message?: string } | undefined)?.message ?? e.reason ?? 'rejected promise') })
export function withReport<T>(cb: (s: T) => unknown): (s: T) => void {
  const failure = (text: string) => ipcRenderer.send(CH.layerFailed, text.slice(0, 300))
  return (s) => {
    pageError = ''
    try { void Promise.resolve(cb(s)).catch((e: unknown) => failure(String((e as Error)?.message ?? e))) } catch (e) { failure(String((e as Error)?.message ?? e)); return }
    setTimeout(() => {
      if (pageError) failure(pageError)
      else if (!document.getElementById('app')?.childElementCount) failure('the page is empty')
      else ipcRenderer.send(CH.layerReady)
    }, 40)
  }
}

export function attachLayerLeave(): void {
  let timer: ReturnType<typeof setTimeout> | undefined
  ipcRenderer.on(CH.layerLeave2, () => {
    document.documentElement.classList.add('leave')
    const tt = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--t')) || 0
    clearTimeout(timer)
    timer = setTimeout(() => ipcRenderer.send(CH.layerLeft), Math.round(tt / 1.5) + 20)
  })
  ipcRenderer.on(CH.layerEntry, () => { clearTimeout(timer); document.documentElement.classList.remove('leave') })
}
