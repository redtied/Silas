// Мост слоя контекстного меню (отдельный прозрачный view поверх вкладки). Больше у страницы ничего нет.
import { contextBridge, ipcRenderer } from 'electron'
import { подключитьУходСлоя, сДокладом } from './sloy'
import { КАНАЛ, type КонтекстAPI, type СостояниеКонтекста } from '../shared/ipc'
import type { Тема } from '../shared/theme'
import { применитьТему } from '../shared/theme-apply'

const api: КонтекстAPI = {
  наСостояние: (cb) => { const д = сДокладом(cb); ipcRenderer.on(КАНАЛ.ctxСостояние, (_e, s: СостояниеКонтекста) => д(s)) },
  действие: (id, профиль) => ipcRenderer.send(КАНАЛ.ctxДействие, { id, профиль }),
  закрыть: () => ipcRenderer.send(КАНАЛ.ctxЗакрыть),
}
contextBridge.exposeInMainWorld('silasCtx', api)

// Тема окна: на :root до первого кадра и на лету (как у меню профиля)
let тема: Тема = ipcRenderer.sendSync(КАНАЛ.темаСинхр)
const медиаБаза: string = ipcRenderer.sendSync(КАНАЛ.темаМедиа)
const поставить = () => { if (document.documentElement) применитьТему(тема, document.documentElement, медиаБаза) }
поставить()
document.addEventListener('DOMContentLoaded', поставить)
ipcRenderer.on(КАНАЛ.тема, (_e, т: Тема) => { тема = т; поставить() })
подключитьУходСлоя() // выход слоя играет страница, убирает main (main/sloy.ts)
