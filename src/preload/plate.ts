// Bridge of the link address plate (a transparent layer over the tab): accepts text, reports size. The page has nothing else.
import { contextBridge, ipcRenderer } from 'electron'
import { attachLayerLeave, withReport } from './layer'
import { CH, type PlateText } from '../shared/ipc'
import type { Theme } from '../shared/theme'
import { applyTheme } from '../shared/theme-apply'

contextBridge.exposeInMainWorld('silasPlate', {
  onText: (cb: (tt: PlateText & { maxVal?: number }) => void) => { const dd = withReport(cb); ipcRenderer.on(CH.plateText, (_e, tt) => dd(tt)) },
  size: (w: number, h: number) => ipcRenderer.send(CH.plateSize, w, h),
})

let theme: Theme = ipcRenderer.sendSync(CH.themeSync)
const mediaBase: string = ipcRenderer.sendSync(CH.themeMedia)
const place = () => { if (document.documentElement) applyTheme(theme, document.documentElement, mediaBase) }
place()
document.addEventListener('DOMContentLoaded', place)
ipcRenderer.on(CH.theme, (_e, tt: Theme) => { theme = tt; place() })
attachLayerLeave() // the layer exit is played by the page, removed by main (main/layer.ts)
