// Silas account bridge. The number is the only key, so we give it out only to two of our pages: welcome.html (sign-in and first run)
// and settings.html (the "Account" section). The start and other internal pages get the whole bridge (one preload), but main does not answer them.
// Check by the sender frame's address: a site cannot navigate to file://, and senderFrame.url cannot be forged from a page.
import { ipcMain, type BaseWindow, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CH, type AccountResult } from '../shared/ipc'
import type { SilasAccount } from './silas-account'

const FOLDER = pathToFileURL(join(__dirname, '../startpage')).href + '/'
const PAGES = new Set(['welcome.html', 'settings.html'])
const isOurs = (e: IpcMainInvokeEvent) => {
  const u = e.senderFrame?.url ?? ''
  return u.startsWith(FOLDER) && PAGES.has(u.slice(FOLDER.length).split(/[?#]/)[0])
}
const WHAT = (vv: unknown): 'current' | 'new' => (vv === 'new' ? 'new' : 'current')

export interface AccountMoves {
  windowBy(wc: WebContents): BaseWindow | undefined
  onExit(wc: WebContents): void // "Sign out": raise the sign-in screen in all windows
  onEntry(wc: WebContents): void // signed in: remove the sign-in screen in OTHER windows (in its own it closes by itself, with animation)
}

export function attachSilasAccount(aa: SilasAccount, moves: AccountMoves): void {
  const source: AccountResult = { error: 'source' }
  // We wait until the number lands on disk (the safeStorage write is async, vault.ts): we say "signed in" only after that
  const result = async (e: IpcMainInvokeEvent, promise: Promise<AccountResult>): Promise<AccountResult> => { const rr = await promise; if ('ok' in rr) moves.onEntry(e.sender); return rr }
  ipcMain.handle(CH.silasState, (e) => (isOurs(e) ? aa.screenState() : { mode: 'signIn', hasNumber: true, proUntil: null, wait2: 0 }))
  ipcMain.handle(CH.silasNumber, (e) => (isOurs(e) ? aa.numberForDisplay() : null))
  ipcMain.handle(CH.silasCreate, (e) => (isOurs(e) ? aa.create() : ''))
  ipcMain.handle(CH.silasConfirm, (e, ch: unknown) => (isOurs(e) && typeof ch === 'string' ? result(e, aa.confirm(ch.slice(0, 12))) : source))
  ipcMain.handle(CH.silasSignIn, (e, nn: unknown) => (isOurs(e) && typeof nn === 'string' ? result(e, aa.signIn(nn.slice(0, 64))) : source))
  ipcMain.handle(CH.silasCopy, (e, what: unknown) => (isOurs(e) ? aa.copy(WHAT(what)) : false))
  ipcMain.handle(CH.silasFile, (e, what: unknown) => (isOurs(e) ? aa.toFile(WHAT(what), moves.windowBy(e.sender)) : 'error'))
  ipcMain.handle(CH.silasSignOut, (e) => { if (isOurs(e)) { aa.signOut(); moves.onExit(e.sender) } })
}
