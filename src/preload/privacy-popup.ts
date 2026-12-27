import { ipcRenderer } from 'electron'
import { CH } from '../shared/ipc'
import { restrictDocumentReferrer } from './privacy-referrer'
import { restrictPageUaMetadata } from './privacy-ua'

// Run before the first site script, including after a redirect. Do not expose
// IPC or install extensions, wallet, form filling, or general profile emulation.
let strict = true
try { strict = ipcRenderer.sendSync(CH.privacyStrictState) !== false } catch { /* keep the tighter cap */ }
restrictDocumentReferrer(strict)
restrictPageUaMetadata()
