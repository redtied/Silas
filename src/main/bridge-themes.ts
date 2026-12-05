// Themes and look (layouts) bridge: list, choice, edits, import, export; header/start page layout. Only from our windows.
import { ipcMain, webContents, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { statSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { CH } from '../shared/ipc'
import { checkLook } from '../shared/look'
import { BUILT_IN, DOT_ITEMS } from '../shared/theme'
import type { Themes } from './themes'
import type { Settings } from './settings'
import { tr } from '../shared/i18n'

const FOLDER = pathToFileURL(join(__dirname, '../startpage')).href + '/'
const ALL_OURS = pathToFileURL(join(__dirname, '..')).href + '/' // the whole dist: the header (renderer/) and internal pages (startpage/)
const isOurs = (e: IpcMainInvokeEvent) => !!e.senderFrame && e.senderFrame.url.startsWith(FOLDER)
const ourWindow = (e: IpcMainEvent | IpcMainInvokeEvent) => !!e.senderFrame && e.senderFrame.url.startsWith(ALL_OURS)

export function attachThemes(tt: Themes, settings: Settings, beginHeaderEdit: () => void, returnToSettings: (element?: string) => void, beginStartEdit: () => boolean): void {
  ipcMain.handle(CH.startEditBegin, (e) => (isOurs(e) ? beginStartEdit() : false))
  // Done/Cancel on the start page: turn the mode off on ALL start pages (hidden tabs got it enabled too) and return to settings
  ipcMain.on(CH.startEditEnd, (e) => {
    if (!ourWindow(e)) return
    for (const wc of webContents.getAllWebContents()) if (!wc.isDestroyed() && wc.getURL().startsWith('file:')) wc.send(CH.startEdit, false)
    returnToSettings()
  })
  // Right click on an element in "Customize header" mode: open settings on its per-element colors. The id is only from a whitelist
  ipcMain.on(CH.dotChannel, (e, id: unknown) => { if (ourWindow(e) && typeof id === 'string' && (DOT_ITEMS as readonly string[]).includes(id)) returnToSettings(id) })
  // Synchronous and without checking the sender: a theme is not a secret, and window preloads need it before the first frame (header, menu are not from startpage)
  ipcMain.on(CH.themeSync, (e) => { e.returnValue = tt.current() })
  ipcMain.on(CH.lookSync, (e) => { e.returnValue = tt.kind() })
  ipcMain.on(CH.setLook, (e, vv: unknown) => {
    if (!ourWindow(e)) return
    tt.setLookValue(vv)
    tt.cleanPictures()
  })
  ipcMain.handle(CH.lookPicture, (e) => (isOurs(e) ? tt.pickPicture() : { errors: [tr('m.bridge-backups.invalidSource')] }))
  ipcMain.on(CH.headerReady, (e) => { if (ourWindow(e)) returnToSettings() })
  ipcMain.on(CH.headerEdit, (e) => { if (ourWindow(e)) beginHeaderEdit() })
  ipcMain.handle(CH.lookGive, (e) => (isOurs(e) ? tt.kind() : null))
  ipcMain.handle(CH.themesList, (e) => (isOurs(e) ? { themes: tt.all(), current: tt.current().name, effective: tt.current(), backgroundByte: tt.current().backgroundPage ? tt.backgroundSize(tt.current().backgroundPage!.file) : 0, media: pathToFileURL(tt.mediaFolder).href + '/', builtIn: BUILT_IN.map((x) => x.name) } : { themes: [], current: '' }))
  ipcMain.handle(CH.themePick, (e, nameText: unknown) => { if (isOurs(e) && typeof nameText === 'string') tt.select(nameText) })
  ipcMain.handle(CH.themeEdit, (e, pp: unknown) => (isOurs(e) && pp && typeof pp === 'object' ? tt.edit(pp as never) : { errors: [tr('m.bridge-backups.invalidSource')] }))
  // File bytes of the background for the "live picture" shader. The name matches a strict pattern, we read only from the media folder, at most 40 MB.
  ipcMain.handle(CH.themeBytes, (e, file: unknown) => {
    if (!e.senderFrame?.url.startsWith(pathToFileURL(join(__dirname, '../startpage')).href) || typeof file !== 'string' || !/^[A-Za-z0-9_-]{1,60}.(jpg|jpeg|png|webp)$/i.test(file)) return null
    try { const pp = join(tt.mediaFolder, file); return statSync(pp).size > 40 * 1048576 ? null : readFileSync(pp) } catch { return null }
  })
  ipcMain.on(CH.themeMedia, (e) => { e.returnValue = pathToFileURL(tt.mediaFolder).href + '/' })
  ipcMain.handle(CH.themeBackground, (e) => (isOurs(e) ? tt.pickBackground() : { errors: [tr('m.bridge-backups.invalidSource')] }))
  ipcMain.handle(CH.themePictureTurn, (e, el: unknown) => (isOurs(e) && typeof el === 'string' ? tt.pickSurfacePicture(el) : { errors: [tr('m.bridge-backups.invalidSource')] }))
  ipcMain.handle(CH.themeReset, (e) => { if (isOurs(e)) tt.reset() })
  ipcMain.handle(CH.themeCreate, (e, nameText: unknown, base: unknown) => (isOurs(e) && typeof nameText === 'string' ? tt.create(nameText.slice(0, 40), base === 'current' ? 'current' : 'factory') : { errors: [tr('m.bridge-backups.invalidSource')] }))
  ipcMain.handle(CH.themeDuplicate, (e) => (isOurs(e) ? tt.duplicate() : { errors: [tr('m.bridge-backups.invalidSource')] }))
  ipcMain.handle(CH.themeRename, (e, nameText: unknown) => (isOurs(e) && typeof nameText === 'string' ? tt.rename(nameText) : { errors: [tr('m.bridge-backups.invalidSource')] }))
  ipcMain.handle(CH.themeDelete, (e) => (isOurs(e) ? tt.deleteIt() : { errors: [tr('m.bridge-backups.invalidSource')] }))
  ipcMain.handle(CH.themesImport, (e) => (isOurs(e) ? tt.importFrom() : { errors: [tr('m.bridge-backups.invalidSource')] }))
  ipcMain.handle(CH.themeExport, (e) => (isOurs(e) ? tt.exportOut() : false))
  ipcMain.handle(CH.themesFolder, (e) => (isOurs(e) ? tt.openFolder() : undefined))
}
