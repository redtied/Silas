// Bridge of the context menu layer (a separate transparent view over the tab). The page has nothing else.
import { contextBridge, ipcRenderer } from 'electron'
import { attachLayerLeave, withReport } from './layer'
import { CH, type ContextApi, type ContextState } from '../shared/ipc'
import type { Theme } from '../shared/theme'
import { applyTheme } from '../shared/theme-apply'

const api: ContextApi = {
  onState: (cb) => { const dd = withReport(cb); ipcRenderer.on(CH.ctxState, (_e, s: ContextState) => dd(s)) },
  action: (id, profile) => ipcRenderer.send(CH.ctxAction, { id, profile }),
  close: () => ipcRenderer.send(CH.ctxClose),
}
contextBridge.exposeInMainWorld('silasCtx', api)

// Window theme: on :root before the first frame and on the fly (as in the profile menu)
let theme: Theme = ipcRenderer.sendSync(CH.themeSync)
const mediaBase: string = ipcRenderer.sendSync(CH.themeMedia)
const place = () => { if (document.documentElement) applyTheme(theme, document.documentElement, mediaBase) }
place()
document.addEventListener('DOMContentLoaded', place)
ipcRenderer.on(CH.theme, (_e, tt: Theme) => { theme = tt; place() })
attachLayerLeave() // the layer exit is played by the page, removed by main (main/layer.ts)
