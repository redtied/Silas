// Bridge for the profile menu page (a separate transparent view over the tab). It has nothing else.
import { contextBridge, ipcRenderer } from 'electron'
import { attachLayerLeave, withReport } from './layer'
import { CH, type MenuApi, type MenuState, type MenuAction } from '../shared/ipc'

const api: MenuApi = {
  onState: (cb) => { const dd = withReport(cb); ipcRenderer.on(CH.menuState, (_e, s: MenuState) => dd(s)) },
  close: () => ipcRenderer.send(CH.menuClose),
  action: (a: MenuAction) => ipcRenderer.send(CH.menuAction, a),
}

contextBridge.exposeInMainWorld('silasMenu', api)
// Window theme: we set it on :root before the first frame and listen for changes (shared/theme.ts)
import type { Theme } from '../shared/theme'
import { applyTheme } from '../shared/theme-apply'
let theme: Theme = ipcRenderer.sendSync(CH.themeSync)
const mediaBase: string = ipcRenderer.sendSync(CH.themeMedia) // file:// of the media folder: picture surfaces of the header and menu
const place = () => { if (document.documentElement) applyTheme(theme, document.documentElement, mediaBase) }
place()
document.addEventListener('DOMContentLoaded', place)
ipcRenderer.on(CH.theme, (_e, tt: Theme) => { theme = tt; place() })
attachLayerLeave() // the layer exit is played by the page, removed by main (main/layer.ts)
