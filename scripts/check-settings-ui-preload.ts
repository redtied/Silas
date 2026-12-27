
import { contextBridge, ipcRenderer } from 'electron'
import { applyTheme } from '../src/shared/theme-apply'
import { LIGHT, STEEL } from '../src/shared/theme'
const lang = process.argv.includes('--qa-lang=ru') ? 'ru' : 'en'
const theme = lang === 'ru' ? LIGHT : STEEL
contextBridge.exposeInMainWorld('__silasLanguage', lang)
contextBridge.exposeInMainWorld('silasStart', {
  settings: () => ipcRenderer.invoke('qa-settings'),
  setSettings: (value: unknown) => ipcRenderer.invoke('qa-set-settings', value),
  portable: () => Promise.resolve({ enabled: false, label: process.platform === 'win32' ? 'synthetic' : '', refusal: '', windowsBuild: process.platform === 'win32' }),
  update: () => ipcRenderer.invoke('qa-update'),
  layerReady: () => ipcRenderer.send('qa-ready'),
  layerFailed: (error: string) => ipcRenderer.send('qa-failed', error),
  onSettingsState: (callback: (state: unknown) => void) => ipcRenderer.on('qa-show', (_event, state) => callback(state)),
  onCloseRequest: () => {},
  closeSettings: () => {},
})
document.addEventListener('DOMContentLoaded', () => applyTheme(theme, document.documentElement), { once: true })
