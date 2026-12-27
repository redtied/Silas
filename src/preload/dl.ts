// Bridge of the downloads panel (a separate transparent view over the tab). The page has nothing else.
import { contextBridge, ipcRenderer } from 'electron'
import { attachLayerLeave, withReport } from './layer'
import { CH, type DownloadsApi, type DownloadsState, type DownloadAction, type DownloadScope } from '../shared/ipc'
import type { Theme } from '../shared/theme'
import { applyTheme } from '../shared/theme-apply'

const api: DownloadsApi = {
  onState: (cb) => { const dd = withReport(cb); ipcRenderer.on(CH.downloadsState, (_e, s: DownloadsState) => dd(s)) },
  action: (a: DownloadAction, scope: DownloadScope) => ipcRenderer.send(CH.downloadsAction, a, scope),
}
contextBridge.exposeInMainWorld('silasDl', api)

let theme: Theme = ipcRenderer.sendSync(CH.themeSync)
const mediaBase: string = ipcRenderer.sendSync(CH.themeMedia)
const place = () => { if (document.documentElement) applyTheme(theme, document.documentElement, mediaBase) }
place()
document.addEventListener('DOMContentLoaded', place)
ipcRenderer.on(CH.theme, (_e, tt: Theme) => { theme = tt; place() })
attachLayerLeave() // the layer exit is played by the page, removed by main (main/layer.ts)
