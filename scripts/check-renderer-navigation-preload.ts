
import { contextBridge, ipcRenderer } from 'electron'
import { LOOK_FACTORY, lookCopy } from '../src/shared/look'
import { applyTheme } from '../src/shared/theme-apply'
import { STEEL } from '../src/shared/theme'
const send = (name: string, ...args: unknown[]) => ipcRenderer.send('qa-action', name, args)
const noop = () => {}
contextBridge.exposeInMainWorld('__silasLanguage','en')
contextBridge.exposeInMainWorld('silas',{
  kind: () => lookCopy(LOOK_FACTORY), onLook: noop, onAddressFocus: noop, onHeaderEdit: noop, onToast: noop, onDownloadFlight: noop,
  onState: (cb: (s: unknown)=>void) => ipcRenderer.on('qa-header-state',(_e,s)=>cb(s)), heightPx: noop, headerReady: noop,
  select: (id:number)=>send('select',id), close: (id:number)=>send('close',id), tabsMenu:(id:number,x:number,y:number)=>send('tabsMenu',id,x,y),
  moveTabOut: (id:number)=>send('moveTabOut',id), reorderTab:(id:number,n:number)=>send('reorderTab',id,n), windowUnderCursor:async()=>null,
  dotColors:()=>({}),
})
contextBridge.exposeInMainWorld('silasCtx',{
 onState:(cb:(s:unknown)=>void)=>ipcRenderer.on('qa-context-state',(_e,s)=>cb(s)),
 action:(id:string,profile?:number)=>send('context',id,profile), close:()=>send('contextClose'),
})
document.addEventListener('DOMContentLoaded',()=>applyTheme(STEEL,document.documentElement),{once:true})
