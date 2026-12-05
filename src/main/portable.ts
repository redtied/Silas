// Portable mode: all data next to the program, not in the Windows profile.
//
// WHY. A privacy browser you cannot carry with you is half-baked: the user puts Silas on a flash drive, works from
// someone else's machine and takes the data along, leaving none in C:\Users\<name>\AppData.
//
// HOW IT TURNS ON. Next to silas.exe there must be a marker file `silas-portable.txt` (content does not matter). If found,
// userData moves to a `SilasData` folder next to the program. A file, not a setting: a setting would lie INSIDE
// userData, i.e. inside what we are moving, a vicious circle.
//
// WHY SO EARLY. app.setPath('userData') must be called BEFORE anything has read userData: profiles,
// settings, the vault and partitions take the path at creation. So the call stands on the first line of main, before start().
//
// THE HONEST LIMIT, written in the README too. This is a transfer of DATA, not anonymity on someone else's machine: passwords are encrypted with
// DPAPI, i.e. the Windows account key, and will not decrypt on another machine (profiles, cookies and settings
// move, passwords and secrets do not). Traces in the system itself (logs, temp files, registry) we do not touch.
import { app } from 'electron'
import { existsSync, mkdirSync, accessSync, constants } from 'node:fs'
import { dirname, join } from 'node:path'
import { tr } from '../shared/i18n'

const LABEL = 'silas-portable.txt'
const FOLDER = 'SilasData'

let enabled = false
let refusalReason = ''

/** The folder where the program lies: we look for the marker next to it. In dev it is the electron.exe folder, and that is fine: the mode is for builds. */
const nearby = (): string => dirname(app.getPath('exe'))

/**
 * Turn portable mode on if a marker lies next to the program. Returns true if the data moved.
 * Any trouble (no write permission, the folder cannot be created) is NOT a startup error: we honestly log it and work as usual,
 * otherwise a write-protected flash drive would turn the browser into a brick.
 */
export function enablePortable(): boolean {
  try {
    const root = nearby()
    if (!existsSync(join(root, LABEL))) return false
    const folder = join(root, FOLDER)
    mkdirSync(folder, { recursive: true })
    accessSync(folder, constants.W_OK) // we test writing at once: better to refuse here than on the first profile save
    app.setPath('userData', folder)
    // Chromium's session cache goes to its own folder by default: we carry it too, otherwise pieces of pages stay on someone else's machine
    app.setPath('sessionData', folder)
    enabled = true
    console.log('[portable] data next to the program:', folder)
    return true
  } catch (e) {
    refusalReason = e instanceof Error ? e.message : tr('m.portable.failed')
    console.error('[portable] the marker exists, but data cannot be put next to the program:', refusalReason, tr('m.portable.carryingUsual'))
    return false
  }
}

export const portableEnabled = (): boolean => enabled
export const portableRefusal = (): string => refusalReason
/** Where the marker would lie: we show it on the "About" screen so the user knows where to put it. */
export const markPath = (): string => join(nearby(), LABEL)
