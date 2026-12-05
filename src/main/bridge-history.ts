// History and bookmarks bridge. The same rules as for passwords (bridge-passwords.ts):
//  1. the profile is taken from the SENDER (which window asked), not from what the page sent;
//  2. we give out only to OUR pages (file:): a site has nothing to know about and no reason to know what the user opened;
//  3. our page may get another profile's list: it shows the profile the user chose
//     in settings itself, but only by an integer id and only after sign-in by number.
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CH } from '../shared/ipc'
import type { History } from './history'
import type { Windows } from './windows'

const PAGES_FOLDER = pathToFileURL(join(__dirname, '../startpage')).href + '/'
const isOurs = (e: IpcMainInvokeEvent) => !!e.senderFrame && e.senderFrame.url.startsWith(PAGES_FOLDER)

export function attachHistory(history: History, windows: Windows): void {
  const can = (e: IpcMainInvokeEvent) => isOurs(e) && windows.shared.account.signedIn()
  const whole = (v: unknown): number => (Number.isInteger(v) && (v as number) > 0 ? (v as number) : 0)

  ipcMain.handle(CH.historyList, (e, id: unknown, search: unknown) => {
    if (!can(e) || !whole(id)) return []
    return history.history(whole(id), typeof search === 'string' ? search : '')
  })
  ipcMain.handle(CH.historyRemove, (e, id: unknown, url: unknown) => {
    if (!can(e) || !whole(id) || typeof url !== 'string') return
    history.removeHistory(whole(id), url)
  })
  ipcMain.handle(CH.historyClear, (e, id: unknown) => {
    if (!can(e) || !whole(id)) return
    history.clear(whole(id))
  })
  ipcMain.handle(CH.bookmarksList, (e, id: unknown) => (can(e) && whole(id) ? history.bookmarks(whole(id)) : []))
  ipcMain.handle(CH.bookmarkRemove, (e, id: unknown, url: unknown) => {
    if (!can(e) || !whole(id) || typeof url !== 'string') return
    history.removeBookmark(whole(id), url)
  })

  // "Bookmark" for the CURRENT tab: main takes the address and title itself: the page does not send them and cannot
  ipcMain.handle(CH.bookmarkToggleInfo, (e) => {
    const oo = windows.bySender(e.sender)
    if (!oo || !windows.shared.account.signedIn()) return false
    return oo.bookmarkOfCurrent()
  })
  ipcMain.handle(CH.bookmarkIsCurrentInfo, (e) => {
    const oo = windows.bySender(e.sender)
    return oo ? oo.isCurrentBookmarked() : false
  })

  // Open a link from history or bookmarks. Only http(s) and only in the profile of the window where it was clicked: opening another
  // profile at a page's request is not allowed: that both links accounts and bypasses that profile's proxy.
  ipcMain.on(CH.openInTab, (e, url: unknown) => {
    const oo = windows.bySender(e.sender)
    if (!oo || !windows.shared.account.signedIn() || typeof url !== 'string' || !/^https?:\/\//i.test(url)) return
    oo.tabList.create(url)
  })
}
