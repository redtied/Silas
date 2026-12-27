// Password manager bridge. Storage is in passwords.ts, the question to the user is a plate in the header of the window where the tab lives.
//
// THREE RULES THAT MUST NOT BE BYPASSED HERE:
//  1. the host is taken from the SENDER's address, not from what the page sent: otherwise a foreign tab would ask for a password
//     for any site;
//  2. the password is saved only after "Save" from the user; an unanswered question goes out as "no" after a minute;
//  3. the password goes to a page only for ITS host and only into the main frame (checked by preload).
import { ipcMain, clipboard, type IpcMainEvent, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CH } from '../shared/ipc'
import { Passwords, passwordFrameOrigin } from './passwords'
import type { Windows } from './windows'
import type { Settings } from './settings'
import type { Pin } from './pin'
import type { Profiles } from './profiles'
import { tr } from '../shared/i18n'

const PAGES_FOLDER = pathToFileURL(join(__dirname, '../startpage')).href + '/'
const isOurs = (e: IpcMainInvokeEvent) => !!e.senderFrame && e.senderFrame.url.startsWith(PAGES_FOLDER)
const QUESTION_LIFETIME = 60_000

interface Waiting { profileNumber: number; host: string; login: string; password: string; owner: WebContents; timer: ReturnType<typeof setTimeout> }
// We wait for a login choice: we do NOT hold the password in this record, we take it from storage after the choice. Holding it in memory
// while the plate hangs for a minute is pointless.
interface AwaitsChoice { profileNumber: number; host: string; wc: WebContents; owner: WebContents; timer: ReturnType<typeof setTimeout> }

export function attachPasswords(passwords: Passwords, windows: Windows, settings: Settings, pin: Pin, profiles: Profiles): void {
  const waitingList = new Map<number, Waiting>()
  const awaitingChoice = new Map<number, AwaitsChoice>()
  let counter = 0

  const isEnabled = () => settings.get().passwords !== false
  const senderProfile = (wc: WebContents): number | undefined => windows.profileByWc(wc)

  // --- the page sent an entered pair ---
  ipcMain.on(CH.passwordOffer, (e: IpcMainEvent, loginName: unknown, password: unknown) => {
    if (!isEnabled() || typeof loginName !== 'string' || typeof password !== 'string' || !password) return
    if (!windows.shared.account.signedIn()) return
    // The address is taken from the sender: a page could send any
    const host = passwordFrameOrigin(e.sender, e.senderFrame)
    const profileNumber = senderProfile(e.sender)
    if (!host || profileNumber === undefined || profileNumber <= 0) return
    if (passwords.isNever(profileNumber, host)) return // the user said "don't ask me here": stay silent
    // The password was made by our generator at the user's request: save at once, nothing to ask: they never typed it themselves
    if (passwords.fromGeneration(e.sender.id, host, password)) { try { passwords.save(profileNumber, host, loginName, password) } catch { /* the failure will be shown by onWriteFailure */ } return }
    const st = passwords.state(profileNumber, host, loginName, password)
    if (st === 'est') return // exactly this password is already stored: nothing to ask
    const win = windows.bySender(e.sender)
    if (!win) return
    const id = ++counter
    const timer = setTimeout(() => waitingList.delete(id), QUESTION_LIFETIME)
    timerUnref(timer)
    waitingList.set(id, { profileNumber, host, login: loginName, password, owner: win.ui.webContents, timer })
    win.askPassword(id, host, loginName, st === 'other')
  })

  // --- the user answered ---
  ipcMain.on(CH.passwordReply, (e: IpcMainEvent, id: unknown, ok: unknown) => {
    if (!Number.isInteger(id)) return
    const zz = waitingList.get(id as number)
    if (!zz) return
    // Only the header of the window that asked can answer
    if (zz.owner !== e.sender) return
    clearTimeout(zz.timer)
    waitingList.delete(id as number)
    if (!profiles.find(zz.profileNumber)) return
    // "Never for this site" is not just "no": we record the decision, otherwise the question would pop up at every sign-in
    if (ok === 'never') { passwords.never(zz.profileNumber, zz.host, true); return }
    if (ok !== true) return
    try { passwords.save(zz.profileNumber, zz.host, zz.login, zz.password) } catch (errVal) {
      windows.bySender(e.sender)?.say(errVal instanceof Error ? errVal.message : tr('m.bridge-passwords.passwordNotSaved'))
    }
  })

  // --- autofill: what to fill in on this page ---
  ipcMain.handle(CH.passwordForPage, (e) => {
    if (!isEnabled() || !windows.shared.account.signedIn()) return null
    const host = passwordFrameOrigin(e.sender, e.senderFrame)
    const profileNumber = senderProfile(e.sender)
    if (!host || profileNumber === undefined || profileNumber <= 0) return null
    const one = passwords.forHost(profileNumber, host)
    if (one) return { ...one, origin: host }
    // There are several logins: we do not choose ourselves (one site can have a work and a personal one). But we don't show the plate at once either:
    // it would pop up on every visit to the site, even when the user is just reading. We tell the page "there are
    // several": it will ask when the user taps the sign-in field.
    return passwords.hostLogins(profileNumber, host).length > 1 ? { several: true, origin: host } : null
  })

  // --- the user tapped the sign-in field, and this site has several logins: ask which to fill in ---
  ipcMain.on(CH.passwordAskChoice, (e: IpcMainEvent) => {
    if (!isEnabled() || !windows.shared.account.signedIn()) return
    const host = passwordFrameOrigin(e.sender, e.senderFrame)
    const profileNumber = senderProfile(e.sender)
    if (!host || profileNumber === undefined || profileNumber <= 0) return
    const logins = passwords.hostLogins(profileNumber, host)
    if (logins.length < 2) return
    const win = windows.bySender(e.sender)
    if (!win) return
    // We are already asking about this same tab: do not ask a second time
    for (const [, zz] of awaitingChoice) if (zz.wc === e.sender && zz.host === host) return
    const id = ++counter
    const timer = setTimeout(() => awaitingChoice.delete(id), QUESTION_LIFETIME)
    timerUnref(timer)
    awaitingChoice.set(id, { profileNumber, host, wc: e.sender, owner: win.ui.webContents, timer })
    win.passwordChoice(id, host, logins.slice(0, 4)) // more than four will not fit in the plate, and the newest go first
  })

  // --- the user chose which login to fill in ---
  ipcMain.on(CH.passwordChosen, (e: IpcMainEvent, id: unknown, loginName: unknown) => {
    if (!Number.isInteger(id) || typeof loginName !== 'string') return
    const zz = awaitingChoice.get(id as number)
    if (!zz) return
    if (zz.owner !== e.sender) return // only the header that asked can answer
    clearTimeout(zz.timer)
    awaitingChoice.delete(id as number)
    if (zz.wc.isDestroyed() || !profiles.find(zz.profileNumber) || !isEnabled() || !windows.shared.account.signedIn() || senderProfile(zz.wc) !== zz.profileNumber) return
    // The page may have gone to another site while the plate hung: give the password only if the host is THE SAME
    if (passwordFrameOrigin(zz.wc, zz.wc.mainFrame) !== zz.host) return
    const pp = passwords.password(zz.profileNumber, zz.host, loginName)
    if (pp) zz.wc.send(CH.passwordFillChannel, { login: loginName, password: pp, origin: zz.host })
  })

  // --- shared vault and personal data (the "Passwords" screen in app settings) ---
  ipcMain.handle(CH.passwordsAll, (e) => (isOurs(e) ? passwords.allRecords().map((zz) => ({ ...zz, profileName: profiles.find(zz.profile)?.name ?? '#' + zz.profile })) : []))
  ipcMain.handle(CH.personalList, (e) => (isOurs(e) && pin.isOpen() ? passwords.personalOnes() : []))
  ipcMain.handle(CH.personalAdd, (e, kind: unknown, val: unknown, label: unknown, prof: unknown) => (isOurs(e) && pin.isOpen() ? passwords.addPersonal(kind, val, label, prof) : { error: 'no' }))
  ipcMain.handle(CH.personalRemove, (e, id: unknown) => { if (isOurs(e)) passwords.removePersonal(id) })

  // --- profile settings screen ---
  ipcMain.handle(CH.passwordsList, (e, id: unknown) => (isOurs(e) && Number.isInteger(id) ? passwords.list(id as number) : []))
  ipcMain.handle(CH.passwordNeverList, (e, id: unknown) => (isOurs(e) && Number.isInteger(id) ? passwords.neverList(id as number) : []))
  ipcMain.handle(CH.passwordNever, (e, id: unknown, host: unknown, enable: unknown) => {
    if (!isOurs(e) || !Number.isInteger(id) || typeof host !== 'string') return
    passwords.never(id as number, host, enable === true)
  })
  ipcMain.handle(CH.passwordRemove, (e, id: unknown, host: unknown, login: unknown) => {
    if (!isOurs(e) || !Number.isInteger(id) || typeof host !== 'string' || typeof login !== 'string') return
    passwords.remove(id as number, host, login)
  })
  // We do not give the password to the PAGE even on its request: main puts it on the clipboard. The page learns only "worked or not".
  // And only with the PIN unlocked: "copy password" is exactly the quick path that the PIN closes (main/pin.ts).
  ipcMain.handle(CH.passwordCopy, (e, id: unknown, host: unknown, login: unknown) => {
    if (!isOurs(e) || !windows.shared.account.signedIn() || !pin.isOpen() || !Number.isInteger(id) || typeof host !== 'string' || typeof login !== 'string') return false
    const pp = passwords.password(id as number, host, login)
    if (!pp) return false
    clipboard.writeText(pp)
    return true
  })
}

// unref on a timer does not exist in all environment types; a question must not keep the process alive
function timerUnref(tt: ReturnType<typeof setTimeout>): void { (tt as unknown as { unref?: () => void }).unref?.() }
