// Portable data belongs beside the outer executable, never in the self-extracting runner's temporary directory.
import { app } from 'electron'
import { existsSync, mkdirSync, accessSync, constants, statSync } from 'node:fs'
import { join } from 'node:path'
import { tr } from '../shared/i18n'
import { resolvePortableLaunch } from '../shared/portable-launch'

const LABEL = 'silas-portable.txt'
const FOLDER = 'SilasData'
let enabled = false
let refusalReason = ''

const wrapper = () => resolvePortableLaunch(app.getPath('exe'), app.isPackaged, process.platform, process.env, file => existsSync(file) && statSync(file).isFile())

/** Must run before Chromium or any profile opens its data directory. */
export function enablePortable(): boolean {
  enabled = false
  refusalReason = ''
  try {
    const { root, automatic } = wrapper()
    if (!automatic && !existsSync(join(root, LABEL))) return false
    const folder = join(root, FOLDER)
    mkdirSync(folder, { recursive: true })
    accessSync(folder, constants.W_OK)
    app.setPath('userData', folder)
    app.setPath('sessionData', folder)
    enabled = true
    console.log('[portable] Using portable data directory')
    return true
  } catch (e) {
    refusalReason = e instanceof Error ? e.message : tr('m.portable.failed')
    console.error('[portable] Refusing to start with the regular data directory:', refusalReason)
    return false
  }
}

export const portableEnabled = (): boolean => enabled
export const portableRefusal = (): string => refusalReason
export const markPath = (): string => join(wrapper().root, LABEL)
