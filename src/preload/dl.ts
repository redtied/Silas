// Мост панели загрузок (отдельный прозрачный view поверх вкладки). Больше у страницы ничего нет.
import { contextBridge, ipcRenderer } from 'electron'
import { подключитьУходСлоя, сДокладом } from './sloy'
import { КАНАЛ, type ЗагрузкиAPI, type СостояниеЗагрузок, type ДействиеЗагрузки } from '../shared/ipc'
import type { Тема } from '../shared/theme'
import { применитьТему } from '../shared/theme-apply'

const api: ЗагрузкиAPI = {
  наСостояние: (cb) => { const д = сДокладом(cb); ipcRenderer.on(КАНАЛ.загрузкиСостояние, (_e, s: СостояниеЗагрузок) => д(s)) },
  действие: (a: ДействиеЗагрузки) => ipcRenderer.send(КАНАЛ.загрузкиДействие, a),
}
contextBridge.exposeInMainWorld('silasDl', api)

let тема: Тема = ipcRenderer.sendSync(КАНАЛ.темаСинхр)
const медиаБаза: string = ipcRenderer.sendSync(КАНАЛ.темаМедиа)
const поставить = () => { if (document.documentElement) применитьТему(тема, document.documentElement, медиаБаза) }
поставить()
document.addEventListener('DOMContentLoaded', поставить)
ipcRenderer.on(КАНАЛ.тема, (_e, т: Тема) => { тема = т; поставить() })
подключитьУходСлоя() // выход слоя играет страница, убирает main (main/sloy.ts)
