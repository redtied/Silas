// Bridge of the find-in-page plate (a separate transparent view over the tab). The page has nothing else.
import { contextBridge, ipcRenderer } from 'electron'
import { attachLayerLeave, withReport } from './layer'
import { CH, type FindApi, type SearchState, type SearchEvent } from '../shared/ipc'
import type { Theme } from '../shared/theme'
import { applyTheme } from '../shared/theme-apply'

const api: FindApi = {
  onState: (cb) => { const dd = withReport(cb); ipcRenderer.on(CH.findState, (_e, s: SearchState) => dd(s)) },
  event: (e: SearchEvent) => ipcRenderer.send(CH.findEvent, e),
}
contextBridge.exposeInMainWorld('silasFind', api)

let theme: Theme = ipcRenderer.sendSync(CH.themeSync)
const mediaBase: string = ipcRenderer.sendSync(CH.themeMedia)
const place = () => { if (document.documentElement) applyTheme(theme, document.documentElement, mediaBase) }
place()
document.addEventListener('DOMContentLoaded', place)
ipcRenderer.on(CH.theme, (_e, tt: Theme) => { theme = tt; place() })
attachLayerLeave() // the layer exit is played by the page, removed by main (main/layer.ts)
