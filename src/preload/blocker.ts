import { ipcRenderer, webFrame } from 'electron'
import { scriptletSource } from '../shared/blocker-scripts'

export function attachBlocker(): void {
  if (!/^https?:$/.test(location.protocol)) return
  const scripts: unknown = ipcRenderer.sendSync('silas:blocker-document-start')
  if (!Array.isArray(scripts) || !scripts.every((script) => typeof script === 'string') || !scripts.length) return
  void webFrame.executeJavaScript(scriptletSource(scripts)).catch((error: unknown) => {
    console.error('[blocker] document-start injection failed:', error instanceof Error ? error.message : String(error))
  })
}
