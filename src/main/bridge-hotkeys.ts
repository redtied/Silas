// Custom hotkeys: storage and bridge. The table itself and key parsing are in hotkeys.ts, which is pure and knows nothing about files
// or IPC (so it is easy to test). Here only three things: read the file, validate what the page sent,
// and write.
//
// A separate userData/hotkeys.json file, not a field in settings.json: settings are read and written from a dozen places, while keys are
// a rare edit that has no business in the shared file.
//
// We check BOTH times: on the page (so the user sees the refusal at once) and here. The page can be tampered with, and
// a combination like Ctrl+C or Alt+F4 written into the file would leave the user unable to edit text or close the window.
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { app } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CH } from '../shared/ipc'
import { ACTIONS, setOwn, takeOwn, whoTook, checkShortcut, listForScreen } from './hotkeys'
import { renameLegacyKeys } from '../shared/legacy-keys'

const file = () => join(app.getPath('userData'), 'hotkeys.json')

function readIt(): Record<string, string> {
  try {
    if (!existsSync(file())) return {}
    const j = renameLegacyKeys(JSON.parse(readFileSync(file(), 'utf8'))) as Record<string, unknown>
    const own: Record<string, string> = {}
    // We take only known actions and only valid combinations: the file may be left from an old version or edited by hand
    for (const dd of ACTIONS) {
      const zz = j?.[dd.uid]
      if (typeof zz === 'string' && checkShortcut(zz)) own[dd.uid] = zz
    }
    return own
  } catch {
    return {} // a broken file must not deprive the user of keys: fall back to the factory defaults
  }
}

function write(own: Record<string, string>): void {
  try { writeFileSync(file(), JSON.stringify(own, null, 2)) } catch { console.error('[hotkeys] were not saved') }
}

export function loadHotkeys(): void { setOwn(readIt()) }

export function attachHotkeys(isOurs: (e: IpcMainInvokeEvent) => boolean): void {
  ipcMain.handle(CH.hotkeysList, (e) => (isOurs(e) ? listForScreen() : []))

  ipcMain.handle(CH.hotkeySet, (e, uid: unknown, shortcut: unknown) => {
    if (!isOurs(e) || typeof uid !== 'string' || !ACTIONS.some((dd) => dd.uid === uid)) return { error: 'forbidden' as const }
    const own = { ...takeOwn() }
    if (shortcut === null) { delete own[uid]; setOwn(own); write(own); return { ok: true as const } } // restore factory defaults
    if (typeof shortcut !== 'string' || !checkShortcut(shortcut)) return { error: 'forbidden' as const }
    const took = whoTook(shortcut, uid, own)
    if (took) return { error: 'taken' as const, byWhom: took }
    own[uid] = shortcut // an empty string means "no shortcut", which is allowed
    setOwn(own); write(own)
    return { ok: true as const }
  })

  ipcMain.handle(CH.hotkeysReset, (e) => { if (isOurs(e)) { setOwn({}); write({}) } })
}
