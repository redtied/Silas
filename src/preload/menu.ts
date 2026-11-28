// Мост для страницы меню профиля (отдельный прозрачный view поверх вкладки). Больше у неё ничего нет.
import { contextBridge, ipcRenderer } from 'electron'
import { подключитьУходСлоя, сДокладом } from './sloy'
import { КАНАЛ, type МенюAPI, type СостояниеМеню, type ДействиеМеню } from '../shared/ipc'

const api: МенюAPI = {
  наСостояние: (cb) => { const д = сДокладом(cb); ipcRenderer.on(КАНАЛ.менюСостояние, (_e, s: СостояниеМеню) => д(s)) },
  закрыть: () => ipcRenderer.send(КАНАЛ.менюЗакрыть),
  действие: (a: ДействиеМеню) => ipcRenderer.send(КАНАЛ.менюДействие, a),
}

contextBridge.exposeInMainWorld('silasMenu', api)
// Тема окна: ставим на :root до первого кадра и слушаем смену (shared/theme.ts)
import type { Тема } from '../shared/theme'
import { применитьТему } from '../shared/theme-apply'
let тема: Тема = ipcRenderer.sendSync(КАНАЛ.темаСинхр)
const медиаБаза: string = ipcRenderer.sendSync(КАНАЛ.темаМедиа) // file:// папки медиа: картиночные поверхности шапки и меню
const поставить = () => { if (document.documentElement) применитьТему(тема, document.documentElement, медиаБаза) }
поставить()
document.addEventListener('DOMContentLoaded', поставить)
ipcRenderer.on(КАНАЛ.тема, (_e, т: Тема) => { тема = т; поставить() })
подключитьУходСлоя() // выход слоя играет страница, убирает main (main/sloy.ts)
