import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { ipcMain, type BaseWindow, type IpcMainEvent } from 'electron'
import { onWindowIpc, onWindowDispose, disposeWindowResources } from '../src/main/window-lifetime'

class FakeWindow extends EventEmitter {
  dead = false
  isDestroyed() { return this.dead }
  close() { this.dead = true; this.emit('closed') }
  asWindow() { return this as unknown as BaseWindow }
}

test('closed windows cannot accumulate process IPC listeners; other windows and global handler survive', () => {
  const channel = 'qa-window-ownership', event = {} as IpcMainEvent
  const persistent = new FakeWindow(); let live = 0, global = 0, stale = 0, cleaned = 0
  const globalHandler = () => global++
  ipcMain.on(channel, globalHandler)
  onWindowIpc(persistent.asWindow(), channel, () => live++)
  for (let i=0; i<100; i++) {
    const win = new FakeWindow()
    onWindowIpc(win.asWindow(), channel, () => stale++)
    onWindowDispose(win.asWindow(), () => cleaned++)
    for (let j=0; j<20; j++) onWindowDispose(win.asWindow(), () => {})
    assert.equal(win.listenerCount('closed'), 1)
    assert.equal(ipcMain.listenerCount(channel), 3)
    if (i % 2) win.close(); else { disposeWindowResources(win.asWindow()); win.close() }
    assert.equal(ipcMain.listenerCount(channel), 2)
    ipcMain.emit(channel, event)
  }
  assert.equal(stale, 0); assert.equal(live,100); assert.equal(global,100); assert.equal(cleaned,100)
  persistent.close(); assert.equal(ipcMain.listenerCount(channel),1)
  ipcMain.removeListener(channel,globalHandler)
  assert.equal(ipcMain.listenerCount(channel),0)
})

test('disposal is idempotent and late registrations do not leave listeners', () => {
  const win=new FakeWindow();let count=0
  onWindowDispose(win.asWindow(),()=>count++)
  disposeWindowResources(win.asWindow());disposeWindowResources(win.asWindow())
  onWindowDispose(win.asWindow(),()=>count++)
  onWindowIpc(win.asWindow(),'qa-disposed',()=>assert.fail('stale callback'))
  assert.equal(count,2);assert.equal(ipcMain.listenerCount('qa-disposed'),0);assert.equal(win.listenerCount('closed'),0)
})
