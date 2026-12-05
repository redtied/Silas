// Backup bridge: only the settings.html page and only after the Silas number is entered. Paths and password come from the page, but
// the restore file path is taken by main from its own dialog (the page does not invent a path: the chosen path is remembered here).
import { ipcMain, dialog, app, type BaseWindow, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CH } from '../shared/ipc'
import { BackupError, BACKUP_EXTENSION } from './backup-core'
import type { Backups } from './backup'
import type { Settings } from './settings'
import { tr } from '../shared/i18n'

const FOLDER = pathToFileURL(join(__dirname, '../startpage')).href + '/'
const text = (e: unknown) => (e instanceof BackupError ? e.message : e instanceof Error && e.message === 'busy' ? tr('m.bridge-backups.anotherBackupStillProgress') : e instanceof Error ? e.message.slice(0, 200) : tr('chat.copyFail'))

export function attachBackups(kk: Backups, settings: Settings, signedIn: () => boolean, windowBy: (wc: WebContents) => BaseWindow | undefined): void {
  const can = (e: IpcMainInvokeEvent) => (e.senderFrame?.url ?? '').startsWith(FOLDER + 'settings.html') && signedIn()
  let picked: string | null = null // the file the user picked with our dialog
  ipcMain.handle(CH.backupsData, async (e) => {
    if (!can(e)) return null
    return { estimate: await kk.estimate(), backups: settings.get().backups ?? { auto: true, keep: 7 }, folder: kk.folder() }
  })
  ipcMain.handle(CH.backupsSet, (e, pp: unknown) => { if (can(e) && pp && typeof pp === 'object') settings.set({ backups: pp as never }) })
  ipcMain.handle(CH.backupsFolder, async (e) => {
    if (!can(e)) return null
    const oo = windowBy(e.sender), rr = await dialog.showOpenDialog(oo!, { properties: ['openDirectory', 'createDirectory'], defaultPath: kk.folder() })
    if (rr.canceled || !rr.filePaths[0]) return null
    settings.set({ backups: { folder: rr.filePaths[0] } as never }); return rr.filePaths[0]
  })
  ipcMain.handle(CH.backupsLight, async (e) => { if (!can(e)) return { error: tr('m.bridge-backups.invalidSource') }; try { return await kk.light(false) } catch (x) { return { error: text(x) } } })
  ipcMain.handle(CH.backupsFull, async (e, password: unknown) => { if (!can(e) || typeof password !== 'string') return { error: tr('m.bridge-backups.invalidSource') }; try { return await kk.full(password) } catch (x) { return { error: text(x) } } })
  ipcMain.handle(CH.backupsPick, async (e) => {
    if (!can(e)) return { error: tr('m.bridge-backups.invalidSource') }
    const rr = await dialog.showOpenDialog(windowBy(e.sender)!, { properties: ['openFile'], defaultPath: kk.folder(), filters: [{ name: 'Silas backup', extensions: [BACKUP_EXTENSION.slice(1)] }] })
    if (rr.canceled || !rr.filePaths[0]) return null
    try { const ss = await kk.digest(rr.filePaths[0]); picked = rr.filePaths[0]; return { pathName: rr.filePaths[0], ...ss } } catch (x) { return { error: text(x) } }
  })
  ipcMain.handle(CH.backupsRestore, async (e, pathName: unknown, password: unknown) => {
    if (!can(e) || typeof pathName !== 'string' || pathName !== picked) return { error: tr('m.bridge-backups.chooseBackupFileFirst') }
    try {
      await kk.prepareRestore(pathName, typeof password === 'string' ? password : undefined)
      setTimeout(() => { app.relaunch(); app.exit(0) }, 600) // applied at start, before any data is opened
      return { ok: true }
    } catch (x) { return { error: text(x), passwordNeeded: x instanceof BackupError && x.code === 'password' } }
  })
}
