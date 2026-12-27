// Backup bridge: only the settings.html page and only after the Silas number is entered. Paths and password come from the page, but
// the restore file path is taken by main from its own dialog (the page does not invent a path: the chosen path is remembered here).
import { ipcMain, dialog, app, type BaseWindow, type IpcMainInvokeEvent, type WebContents, type WebFrameMain } from 'electron'
import { isTrustedStartSender } from './internal-page'
import { CH } from '../shared/ipc'
import { BackupError, BACKUP_EXTENSION } from './backup-core'
import type { Backups } from './backup'
import type { Settings } from './settings'
import { tr } from '../shared/i18n'

const text = (e: unknown) => (e instanceof BackupError ? e.message : e instanceof Error && e.message === 'busy' ? tr('m.bridge-backups.anotherBackupStillProgress') : e instanceof Error ? e.message.slice(0, 200) : tr('chat.copyFail'))

export function attachBackups(kk: Backups, settings: Settings, signedIn: () => boolean, windowBy: (wc: WebContents) => BaseWindow | undefined): () => void {
  const can = (e: IpcMainInvokeEvent) => {
    try { return signedIn() && !e.sender.isDestroyed() && !!windowBy(e.sender) && e.senderFrame?.detached === false && e.senderFrame === e.sender.mainFrame && isTrustedStartSender(e, ['settings.html']) } catch { return false }
  }
  // Dialog selections are local to the choosing settings document, including
  // pending async metadata reads. A new document must choose its own file.
  type Selection = { frame: WebFrameMain; pathName?: string; restoring?: boolean }
  let picked = new WeakMap<WebContents, Selection>()
  let folderPending = new WeakMap<WebContents, { frame: WebFrameMain }>()
  const forget = (wc: WebContents) => { picked.delete(wc); folderPending.delete(wc) }
  const observed = new WeakSet<WebContents>()
  const observe = (wc: WebContents) => {
    if (observed.has(wc)) return
    observed.add(wc)
    wc.on('did-start-navigation', (event) => { if (event.isMainFrame && !event.isSameDocument) forget(wc) })
    wc.once('destroyed', () => forget(wc))
  }
  const current = (e: IpcMainInvokeEvent, selection: Selection) => can(e) && e.senderFrame === selection.frame && picked.get(e.sender) === selection
  ipcMain.handle(CH.backupsData, async (e) => {
    if (!can(e)) return null
    return { estimate: await kk.estimate(), backups: settings.get().backups ?? { auto: true, keep: 7 }, folder: kk.folder() }
  })
  ipcMain.handle(CH.backupsSet, (e, pp: unknown) => { if (can(e) && pp && typeof pp === 'object') settings.set({ backups: pp as never }) })
  ipcMain.handle(CH.backupsFolder, async (e) => {
    if (!can(e)) return null
    observe(e.sender)
    const request = { frame: e.senderFrame! }
    folderPending.set(e.sender, request)
    try {
      const rr = await dialog.showOpenDialog(windowBy(e.sender)!, { properties: ['openDirectory', 'createDirectory'], defaultPath: kk.folder() })
      if (!can(e) || e.senderFrame !== request.frame || folderPending.get(e.sender) !== request || rr.canceled || !rr.filePaths[0]) return null
      settings.set({ backups: { folder: rr.filePaths[0] } as never }); return rr.filePaths[0]
    } finally { if (folderPending.get(e.sender) === request) folderPending.delete(e.sender) }
  })
  ipcMain.handle(CH.backupsLight, async (e) => { if (!can(e)) return { error: tr('m.bridge-backups.invalidSource') }; try { return await kk.light(false) } catch (x) { return { error: text(x) } } })
  ipcMain.handle(CH.backupsFull, async (e, password: unknown) => { if (!can(e) || typeof password !== 'string') return { error: tr('m.bridge-backups.invalidSource') }; try { return await kk.full(password) } catch (x) { return { error: text(x) } } })
  ipcMain.handle(CH.backupsPick, async (e) => {
    if (!can(e)) return { error: tr('m.bridge-backups.invalidSource') }
    const frame = e.senderFrame!
    observe(e.sender)
    const selection: Selection = { frame }
    picked.set(e.sender, selection)
    try {
      const rr = await dialog.showOpenDialog(windowBy(e.sender)!, { properties: ['openFile'], defaultPath: kk.folder(), filters: [{ name: 'Silas backup', extensions: [BACKUP_EXTENSION.slice(1)] }] })
      if (!current(e, selection)) return null
      if (rr.canceled || !rr.filePaths[0]) { picked.delete(e.sender); return null }
      const ss = await kk.digest(rr.filePaths[0])
      if (!current(e, selection)) return null
      selection.pathName = rr.filePaths[0]
      return { pathName: selection.pathName, ...ss }
    } catch (x) {
      if (!current(e, selection)) return null
      picked.delete(e.sender)
      return { error: text(x) }
    }
  })
  ipcMain.handle(CH.backupsRestore, async (e, pathName: unknown, password: unknown) => {
    const selection = picked.get(e.sender)
    if (!selection || !current(e, selection) || selection.restoring || typeof pathName !== 'string' || pathName !== selection.pathName) return { error: tr('m.bridge-backups.chooseBackupFileFirst') }
    selection.restoring = true
    try {
      await kk.prepareRestore(pathName, typeof password === 'string' ? password : undefined)
      if (picked.get(e.sender) === selection) picked.delete(e.sender)
      setTimeout(() => { app.relaunch(); app.exit(0) }, 600) // applied at start, before any data is opened
      return { ok: true }
    } catch (x) { if (current(e, selection)) selection.restoring = false; return { error: text(x), passwordNeeded: x instanceof BackupError && x.code === 'password' } }
  })
  // A settings view can survive sign-out and be attached again on sign-in.
  // Revoke both dialog generations even if the same document remains alive.
  return () => { picked = new WeakMap(); folderPending = new WeakMap() }
}
