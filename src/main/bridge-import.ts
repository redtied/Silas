// Bridge for importing profiles from other anti-detect browsers (parsing is in import-profiles.ts).
//
// TWO STEPS, AND THIS MATTERS. First "preview" (parse and show: what we understood, what we did not, what we deliberately do not
// carry over), and only then "create". Importing forty foreign profiles is irreversible, and the user must see
// what will come out BEFORE it appears.
//
// THE FILE TEXT STAYS IN MAIN. We give the page only the parse without passwords: a proxy password from a foreign file is a secret,
// and it goes straight into secrets.bin (DPAPI), bypassing the page, the log and IPC replies.
import { ipcMain, dialog, session, type IpcMainInvokeEvent } from 'electron'
import { readBounded, FileSizeError } from './read-bounded'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CH } from '../shared/ipc'
import { parseImport, type ParsedProfile } from './import-profiles'
import type { Profiles } from './profiles'
import type { Secrets } from './secrets'
import type { Settings } from './settings'
import type { Windows } from './windows'
import { tr } from '../shared/i18n'

const FOLDER = pathToFileURL(join(__dirname, '../startpage')).href + '/'
const isOurs = (e: IpcMainInvokeEvent) => !!e.senderFrame && e.senderFrame.url.startsWith(FOLDER)
const MAX_FILE = 40 * 1024 * 1024 // 40 MB: an export with cookies for a hundred profiles weighs about that, more is not profiles

export function attachImport(d: { profiles: Profiles; secrets: Secrets; settings: Settings; windows: Windows }): void {
  const { profiles, secrets, settings, windows } = d
  // The text of the chosen file lives here until the profiles are created: pushing megabytes through IPC twice is pointless
  let buffer: { text: string; pathName: string } | null = null

  const withoutPasswords = (pp: ParsedProfile) => ({
    name: pp.name, proxy: pp.proxy ? { type: pp.proxy.type, host: pp.proxy.host, port: pp.proxy.port, login: pp.proxy.login } : undefined,
    hasPassword: !!pp.proxyPassword, cookies: pp.cookies?.length ?? 0,
    understood: pp.understood, notUnderstood: pp.notUnderstood, notPortable: pp.notPortable,
  })

  ipcMain.handle(CH.importPick, async (e) => {
    if (!isOurs(e) || !windows.shared.account.signedIn()) return { error: 'source' }
    const win = windows.bySender(e.sender)?.win
    const rr = await (win ? dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: tr('m.bridge-import.profileExportJson'), extensions: ['json', 'txt'] }], title: tr('m.bridge-import.exportFileFromAnotherBrowser') })
      : dialog.showOpenDialog({ properties: ['openFile'] }))
    if (rr.canceled || !rr.filePaths[0]) return { error: 'cancel' }
    const pathName = rr.filePaths[0]
    try {
      const text = (await readBounded(pathName, MAX_FILE)).toString('utf8')
      buffer = { text, pathName }
      const once = parseImport(text)
      return { source: once.source, pathName, errors: once.errors, profiles: once.profiles.map(withoutPasswords) }
    } catch (errVal) {
      buffer = null
      if (errVal instanceof FileSizeError) return { error: tr('m.bridge-import.fileOver40MbDoesn') }
      return { error: errVal instanceof Error ? errVal.message.slice(0, 160) : tr('m.bridge-import.fileCouldNotRead') }
    }
  })

  /**
   * The same, but as text from the "paste the export" field. The cookie import in a profile works the same way: people copy
   * the content more often than they look for a file, and a file is not always at hand (for example, the export came in a message).
   * The limit is lower than for a file: nobody pastes megabytes through the clipboard, and IPC with such a body is expensive.
   */
  ipcMain.handle(CH.importText, (e, text: unknown) => {
    if (!isOurs(e) || !windows.shared.account.signedIn()) return { error: 'source' }
    if (typeof text !== 'string' || !text.trim()) return { error: 'cancel' }
    if (text.length > 8 * 1024 * 1024) return { error: tr('m.bridge-import.tooMuchTextChooseFile') }
    buffer = { text, pathName: '' }
    const once = parseImport(text)
    return { source: once.source, pathName: '', errors: once.errors, profiles: once.profiles.map(withoutPasswords) }
  })

  /**
   * Create profiles from the parse of THE SAME file. We re-read and re-parse the text here: what the page showed
   * we do not accept back as data, otherwise a page could slip in a foreign proxy or cookies.
   */
  ipcMain.handle(CH.importCreate, async (e, indices: unknown) => {
    if (!isOurs(e) || !windows.shared.account.signedIn() || !buffer) return { createdOnes: 0, errors: [tr('m.bridge-import.noFileChosen')] }
    const once = parseImport(buffer.text)
    const needed = Array.isArray(indices) ? new Set(indices.filter((x): x is number => Number.isInteger(x))) : null
    const nn = settings.get().newProfile
    const errors: string[] = []
    let createdOnes = 0, withCookies = 0
    for (let i = 0; i < once.profiles.length; i++) {
      if (needed && !needed.has(i)) continue
      const pp = once.profiles[i]
      try {
        // The mode and other defaults are ours (from the "new profile" settings): a foreign file provides data, not our rules
        const prepared = profiles.prepareCreate(pp.name, {
          mode: nn.mode, syncZone: nn.syncZone !== false, syncLanguage: nn.syncLanguage !== false,
          hideWebrtc: nn.hideWebrtc !== false, geoByCountry: nn.geoByCountry !== false, clientHints: nn.clientHints !== false, fp: nn.fp,
        }, pp.proxy ? { proxy: pp.proxy } : undefined)
        // The fresh profile is not published until its endpoint-bound credential
        // is durably encrypted. An encryption failure cannot create a partially
        // configured profile that begins browsing without its saved password.
        const id = prepared.draft.id
        if (!profiles.beginEdit(id)) throw new Error(tr('m.profiles.saveBusy'))
        let profile: ReturnType<Profiles['commitForm']>
        const before = secrets.captureProxyCredential(id)
        let changed = false
        try {
          if (prepared.draft.proxy && pp.proxyPassword) {
            await secrets.commitChanges(id, { proxyPassword: pp.proxyPassword }, prepared.draft.proxy)
            changed = true
          }
          profile = profiles.commitForm(prepared)
        } catch (error) {
          if (changed) try { await secrets.restoreProxyCredential(id, before, secrets.captureProxyCredential(id)) } catch { /* reserved ID is never reused */ }
          throw error
        } finally { profiles.endEdit(id) }
        // Fingerprint: we carry over only what is configurable with us and does not break consistency
        const fp = { ...(profile.fp ?? {}) }
        if (pp.languages?.length) fp.languages = pp.languages
        if (pp.timezone) fp.timezone = pp.timezone
        if (pp.screen) fp.screen = pp.screen
        if (pp.cores) fp.cores = pp.cores
        if (pp.memory) fp.memory = pp.memory
        profiles.setFingerprint(profile.id, fp)
        if (pp.group) profiles.setGroup(profile.id, pp.group)
        if (pp.notes) profiles.setNotes(profile.id, pp.notes)
        // Cookies, if they were inside the export: put into THIS profile's partition
        if (pp.cookies?.length) {
          const ses = session.fromPartition(`persist:profile-${profile.id}`)
          let landed = 0
          for (const c of pp.cookies) {
            const kk = cleanCookie(c)
            if (!kk) continue
            try { await ses.cookies.set(kk); landed++ } catch { /* the cookie did not fit: that does not cancel the others */ }
          }
          if (landed) withCookies++
        }
        createdOnes++
      } catch (errVal) {
        errors.push(`${pp.name}: ${errVal instanceof Error ? errVal.message.slice(0, 100) : tr('m.bridge-import.notCreated')}`)
      }
    }
    profiles.onChange?.()
    return { createdOnes, withCookies, errors: [...once.errors, ...errors].slice(0, 10) }
  })
}

/** A cookie from a foreign file: only understood fields and only http(s). Field names are the same everywhere, it is Chrome's own format. */
function cleanCookie(c: unknown): Electron.CookiesSetDetails | null {
  if (!c || typeof c !== 'object') return null
  const oo = c as Record<string, unknown>
  const name = typeof oo.name === 'string' ? oo.name.slice(0, 256) : ''
  const domain = typeof oo.domain === 'string' ? oo.domain.replace(/^\./, '').slice(0, 253) : ''
  if (!name || !domain) return null
  const path = typeof oo.path === 'string' && oo.path.startsWith('/') ? oo.path.slice(0, 256) : '/'
  const secure = oo.secure === true
  const url = `${secure ? 'https' : 'http'}://${domain}${path}`
  const term = Number(oo.expirationDate ?? oo.expires ?? 0)
  return {
    url, name, value: typeof oo.value === 'string' ? oo.value.slice(0, 4096) : '', domain: oo.hostOnly === true ? undefined : '.' + domain,
    path, secure, httpOnly: oo.httpOnly === true,
    ...(term > Date.now() / 1000 ? { expirationDate: Math.min(term, Date.now() / 1000 + 400 * 86400) } : {}),
    ...(oo.sameSite === 'no_restriction' || oo.sameSite === 'unspecified' ? {} : typeof oo.sameSite === 'string' ? { sameSite: oo.sameSite === 'lax' ? 'lax' as const : oo.sameSite === 'strict' ? 'strict' as const : 'no_restriction' as const } : {}),
  }
}
