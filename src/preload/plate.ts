// Мост плашки адреса ссылки (прозрачный слой поверх вкладки): принимает текст, сообщает размер. Больше у страницы ничего нет.
import { contextBridge, ipcRenderer } from 'electron'
import { подключитьУходСлоя, сДокладом } from './sloy'
import { КАНАЛ, type ТекстПлашки } from '../shared/ipc'
import type { Тема } from '../shared/theme'
import { применитьТему } from '../shared/theme-apply'

contextBridge.exposeInMainWorld('silasPlate', {
  наТекст: (cb: (т: ТекстПлашки & { макс?: number }) => void) => { const д = сДокладом(cb); ipcRenderer.on(КАНАЛ.плашкаТекст, (_e, т) => д(т)) },
  размер: (w: number, h: number) => ipcRenderer.send(КАНАЛ.плашкаРазмер, w, h),
})

let тема: Тема = ipcRenderer.sendSync(КАНАЛ.темаСинхр)
const медиаБаза: string = ipcRenderer.sendSync(КАНАЛ.темаМедиа)
const поставить = () => { if (document.documentElement) применитьТему(тема, document.documentElement, медиаБаза) }
поставить()
document.addEventListener('DOMContentLoaded', поставить)
ipcRenderer.on(КАНАЛ.тема, (_e, т: Тема) => { тема = т; поставить() })
подключитьУходСлоя() // выход слоя играет страница, убирает main (main/sloy.ts)
