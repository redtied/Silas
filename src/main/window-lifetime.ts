// Own IPC listeners and renderer cleanup by window. The process-wide ipcMain
// emitter must not keep closed windows alive or call handlers on destroyed views.
import { ipcMain, type BaseWindow, type IpcMainEvent } from 'electron'

type Cleanup = () => void
type Scope = { cleanups: Cleanup[]; closed: () => void }
const scopes = new WeakMap<BaseWindow, Scope>()
const disposed = new WeakSet<BaseWindow>()

export function onWindowDispose(win: BaseWindow, cleanup: Cleanup): void {
  if (disposed.has(win) || win.isDestroyed()) { cleanup(); return }
  let scope = scopes.get(win)
  if (!scope) {
    const closed = () => disposeWindowResources(win)
    scope = { cleanups: [], closed }
    scopes.set(win, scope)
    win.once('closed', closed)
  }
  scope.cleanups.push(cleanup)
}

export function onWindowIpc(win: BaseWindow, channel: string, handler: (event: IpcMainEvent, ...args: any[]) => void): void {
  if (disposed.has(win) || win.isDestroyed()) return
  ipcMain.on(channel, handler)
  onWindowDispose(win, () => ipcMain.removeListener(channel, handler))
}

export function disposeWindowResources(win: BaseWindow): void {
  if (disposed.has(win)) return
  disposed.add(win)
  const scope = scopes.get(win)
  if (!scope) return
  scopes.delete(win)
  win.removeListener('closed', scope.closed)
  // Continue if one object was already destroyed by Electron.
  for (const cleanup of scope.cleanups) {
    try { cleanup() } catch { console.warn('[window] resource cleanup failed') }
  }
  scope.cleanups.length = 0
}
