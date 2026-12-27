// Settings window bridge: IPC handlers for the settings.html / index.html pages. Moved out of index.ts so that it does not bloat.
// All handlers check that the call came from OUR internal page (the startpage directory), not from anywhere.
// Secrets (account password, 2FA, proxy password) are never returned in replies, except an explicit "show/copy" request
// for a single value; neither the values nor their length get into logs and error texts.
import { app, ipcMain, dialog, session, type IpcMainInvokeEvent } from 'electron'
import { parseCookies, MAX_COOKIES } from '../shared/cookies-parse'
import { randomInt } from 'node:crypto'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CH } from '../shared/ipc'
import type { ProfileInput, Profile, Proxy, CheckResult, ProxyCheckInput } from '../shared/ipc'
import { fingerprintValues } from '../fingerprint'
import { exceptionsListing, removeException } from '../blocker'
import { checkProxy } from './proxycheck'
import { captureDiagnosticCurrent, diagnosticRouteIdentity, resolveProfileDiagnostic } from './proxy-routing'
import type { Pin } from './pin'
import type { Update } from './updater'
import { portableEnabled, portableRefusal, markPath } from './portable'
import type { Profiles } from './profiles'
import type { Windows } from './windows'
import type { Secrets, SecretName } from './secrets'
import type { Library } from './proxies'
import type { Place } from './disk'
import type { Sleep } from './sleep'
import { tr } from '../shared/i18n'

const PAGES_FOLDER = pathToFileURL(join(__dirname, '../startpage')).href + '/'
const isOurs = (e: IpcMainInvokeEvent) => !!e.senderFrame && e.senderFrame.url.startsWith(PAGES_FOLDER)
const NAMES: SecretName[] = ['proxyPassword']

export function attachBridge(d: { profiles: Profiles; tabList: Windows; secrets: Secrets; library: Library; placeSpot: Place; sleep: () => Sleep; pin: Pin; update: Update }): void {
  const { profiles, tabList, secrets, library, placeSpot, pin, update } = d
  // The profile VPN is taken from the windows: it is created in index.ts before the bridge and is one per app (main/vpn.ts)
  const vpn = tabList.shared.vpn
  // Until the Silas number is entered, the bridge cannot save a profile (that restarts its tabs), check a proxy (that is network), or read a proxy password
  const signedIn = () => tabList.shared.account.signedIn()

  ipcMain.handle(CH.startSave, (e, vv: ProfileInput) => {
    if (!isOurs(e) || !signedIn()) return tr('m.bridge-backups.invalidSource')
    return tabList.saveProfile(vv)
  })

  ipcMain.handle(CH.profileInfo, (e, id: number) => {
    if (!isOurs(e)) return { error: 'source' }
    const p = profiles.find(id)
    if (!p) { console.warn('[settings] profile not found, id =', id); return { error: 'net-profile', id } }
    const proxyPassword = p.proxy?.libraryId !== undefined ? library.passwordFor(p.proxy) !== null : secrets.has(id, 'proxyPassword')
    return { profile: p, proxyPassword, downloadDefault: tabList.shared.downloads.profileFolder(id), avatarsUrl: profiles.avatarsUrl(), profiles: profiles.all().map((x) => ({ id: x.id, name: x.name })) }
  })

  // Profile downloads folder: main opens the folder picker dialog; only the path goes to the page (and only on the user's explicit choice)
  ipcMain.handle(CH.folderInfo, async (e) => {
    if (!isOurs(e)) return null
    const rr = await dialog.showOpenDialog(tabList.focused().win, { properties: ['openDirectory', 'createDirectory'] })
    return rr.canceled || !rr.filePaths[0] ? null : rr.filePaths[0]
  })
  // The plain secret value only on an explicit "show/copy", one at a time. And only if the PIN is unlocked:
  // while it is set and not entered in this run, the quick path "open settings and look at the password" is closed (pin.ts)
  ipcMain.handle(CH.secretInfo, (e, id: number, nameText: SecretName) => {
    if (!isOurs(e) || !signedIn() || !NAMES.includes(nameText) || !pin.isOpen()) return null
    const p = profiles.find(id)
    if (nameText === 'proxyPassword' && p?.proxy?.libraryId !== undefined) return library.passwordFor(p.proxy)
    return secrets.give(id, nameText)
  })

  // Fingerprint preview from a draft: exactly "the result before saving": fields change right after the seed changes
  ipcMain.handle(CH.previewInfo, (e, pp: { id: number; mode: Profile['mode']; seed: number; fp?: Profile['fp']; proxy?: Proxy; proxyGeo?: Profile['proxyGeo']; syncZone: boolean; hideWebrtc?: boolean }) => {
    if (!isOurs(e)) return null
    const base = profiles.find(pp.id)
    if (!base) return null
    const draft: Profile = { ...base, mode: pp.mode === 'privacy' ? 'privacy' : 'profiles', seed: Number.isInteger(pp.seed) ? pp.seed : base.seed, fp: pp.fp, proxy: pp.proxy, proxyGeo: pp.proxyGeo, syncZone: pp.syncZone !== false, hideWebrtc: pp.hideWebrtc !== false }
    return fingerprintValues(draft)
  })
  ipcMain.handle(CH.seedInfo, (e) => (isOurs(e) ? randomInt(1, 2 ** 31) : 0))

  // Updates: only a check and a link. Downloading and installing is by the user's hand (main/updater.ts: why)
  ipcMain.handle(CH.updateInfo, async (e, forced: unknown) => {
    if (!isOurs(e)) return null
    const nn = await update.check(forced === true)
    return { isEnabled: update.isEnabled(), version: app.getVersion(), has: nn }
  })

  // Previous session: what was open at exit and restore on a button. The browser itself never brings windows up
  ipcMain.handle(CH.sessionGive, (e) => (isOurs(e) ? tabList.pastSession() : { windowCount: 0, profiles: [] }))
  ipcMain.handle(CH.sessionRestore, (e) => {
    if (!isOurs(e) || !signedIn()) return 0
    return tabList.restoreSessionNow()
  })

  // Portable mode: turned on by a marker file next to the program (portable.ts), so the page does not change it:
  // it only shows the state and the path where to put the marker
  ipcMain.handle(CH.portableInfo, (e) => (isOurs(e) ? { enabled: portableEnabled(), label: process.platform === 'win32' ? markPath() : '', refusal: portableRefusal(), windowsBuild: process.platform === 'win32' } : { enabled: false, label: '', refusal: '', windowsBuild: false }))

  // --- PIN for secrets (main/pin.ts) ---
  ipcMain.handle(CH.pinState, (e) => (isOurs(e) ? pin.state() : { has: false, detached: false }))
  ipcMain.handle(CH.pinRelease, (e, pp: unknown) => (isOurs(e) ? pin.detach(pp) : false))
  ipcMain.handle(CH.pinSet, (e, oldOne: unknown, nw: unknown) => (isOurs(e) && signedIn() ? pin.set(oldOne, nw) : { error: 'source' }))
  ipcMain.handle(CH.pinRemove, (e, oldOne: unknown) => (isOurs(e) && signedIn() ? pin.remove(oldOne) : { error: 'source' }))

  // New profile: create at once (default name and mark), switch and open its settings
  ipcMain.handle(CH.newProfileInfo, (e) => {
    if (!isOurs(e) || !signedIn()) return
    const id = tabList.createProfile('')
    tabList.openProfilePanel(id, true)
  })

  // --- proxy library ---
  ipcMain.handle(CH.proxyList, (e) => (isOurs(e) ? library.all((id) => profiles.proxyUsers(id).length) : []))
  ipcMain.handle(CH.proxyImport, (e, text: unknown) => (isOurs(e) && typeof text === 'string' ? library.importIt(text.slice(0, 500_000)) : { added: 0, errors: [tr('m.bridge.invalidRequest')] }))
  ipcMain.handle(CH.proxyDelete, async (e, id: number, force?: boolean) => {
    if (!isOurs(e)) return { ok: false, using: [] }
    const who = profiles.proxyUsers(id)
    const using = who.map((p) => p.name)
    if (who.length && !force) return { ok: false, using }
    const entry = library.find(id)
    if (!entry || who.some(p => !p.proxy || library.credentialUnavailable(p.proxy))) return { ok: false, using }
    const locked: number[] = []
    const changed: { id: number; before: ReturnType<Secrets['captureProxyCredential']>; after: ReturnType<Secrets['captureProxyCredential']> }[] = []
    let detached = false
    try {
      for (const p of who) {
        if (!profiles.beginEdit(p.id)) return { ok: false, using }
        locked.push(p.id)
      }
      for (const p of who) {
        const proxy = p.proxy!
        const password = library.passwordFor(proxy)
        const before = secrets.captureProxyCredential(p.id)
        if (password === null && before.password === null) continue
        await secrets.commitChanges(p.id, { proxyPassword: password }, { ...proxy, libraryId: undefined })
        changed.push({ id: p.id, before, after: secrets.captureProxyCredential(p.id) })
      }
      // Another profile could have selected this entry while encrypted writes were pending.
      // Do not delete it unless every current reference was locked and transferred correctly.
      if (library.find(id) !== entry || who.some(p => !p.proxy || library.credentialUnavailable(p.proxy))) return { ok: false, using }
      if (!profiles.detachProxy(id, locked)) return { ok: false, using }
      detached = true
      library.deleteIt(id)
      return { ok: true, using }
    } catch { return { ok: false, using } }
    finally {
      // After metadata was saved, own credentials are authoritative even if library deletion failed.
      if (!detached) for (const c of changed.reverse()) {
        try { await secrets.restoreProxyCredential(c.id, c.before, c.after) } catch { /* still bound, unusable while libraryId remains */ }
      }
      for (const id of locked) profiles.endEdit(id)
    }
  })
  ipcMain.handle(CH.proxyCheck, async (e, pp: ProxyCheckInput) => {
    if (!isOurs(e) || !signedIn() || !pp || typeof pp !== 'object') return { ok: false, error: tr('m.bridge-backups.invalidSource') }
    const failed = { ok:false, error: tr('m.proxycheck.couldNotCheck') }
    const checkRecord = async (id: number): Promise<CheckResult> => {
      if (!Number.isSafeInteger(id) || id <= 0) return failed
      const entry = library.find(id)
      if (!entry || (entry.type !== 'http' && entry.type !== 'socks5')) return failed
      const proxy: Proxy = { type: entry.type, host: entry.host, port: entry.port, login: entry.login, libraryId:id }
      const identity = diagnosticRouteIdentity(proxy)
      if (!identity || library.credentialUnavailable(proxy)) return { ok:false, error: tr('m.profiles.proxyCredentialReentry') }
      const password = library.passwordFor(proxy)
      const current = () => library.find(id) === entry && !library.credentialUnavailable(proxy) &&
        library.passwordFor(proxy) === password && diagnosticRouteIdentity({...entry,libraryId:id}) === identity
      const result = await checkProxy(proxy, password, undefined, {current})
      // Diagnostic metadata is for this response only, not library defaults.
      return current() ? result : failed
    }
    if ('all' in pp && pp.all === true) {
      const results: Record<number, CheckResult> = {}
      // One by one: dozens of simultaneous checks are dozens of sessions and requests to a third-party service at once
      for (const z of library.all(() => 0)) results[z.id] = await checkRecord(z.id)
      return { results }
    }
    if ('libraryId' in pp) return checkRecord(pp.libraryId)
    const lookup = (id: number) => profiles.editing(id) ? undefined : profiles.find(id)
    const resolved = resolveProfileDiagnostic(pp, lookup)
    if (!resolved) return failed
    const { profileId, proxy: px, direct, pass, savedIdentity, routeIdentity } = resolved
    const profileCurrent = captureDiagnosticCurrent(profileId, lookup)
    const savedCredential = secrets.captureProxyCredential(profileId)
    const current = () => {
      const now = secrets.captureProxyCredential(profileId)
      return profileCurrent() && now.password === savedCredential.password && now.binding === savedCredential.binding
    }
    // Never use a diagnostic response to modify profile settings or retry tabs.
    // In particular a draft credential can differ even on the same endpoint.
    const finish = (result: CheckResult, stillCurrent = current): CheckResult => stillCurrent() ? result : failed
    if (px?.type === 'vpn') {
      if (routeIdentity !== savedIdentity) return { ok:false, error: tr('m.vpn.saveProfileFirstTunnelRaised') }
      if (!vpn) return { ok:false, error: tr('m.vpn.noTunnelHelperVendorWireproxy') }
      try {
        const port = await vpn.profilePort(px.vpn ?? '', profileId)
        const tunnelCurrent = () => current() && vpn.live().some(t => t.profile === profileId && t.port === port && t.nameText === px.vpn)
        if (!tunnelCurrent()) return failed
        return finish(await checkProxy(px, null, `socks5://127.0.0.1:${port}`, {current:tunnelCurrent}),tunnelCurrent)
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message.slice(0, 200) : tr('m.vpn.tunnelDidNotComeUp') }
      }
    }
    const explicit = pass !== undefined
    const password = px?.libraryId !== undefined ? library.passwordFor(px) : explicit ? pass! : px ? secrets.giveProxy(profileId, px) : null
    if (px && (px.libraryId !== undefined ? library.credentialUnavailable(px) : !explicit && secrets.has(profileId, 'proxyPassword') && password === null)) return { ok: false, error: tr('m.profiles.proxyCredentialReentry') }
    const libraryEntry = px?.libraryId !== undefined ? library.find(px.libraryId) : undefined
    const credentialCurrent = () => current() && (px?.libraryId === undefined || (library.find(px.libraryId) === libraryEntry &&
      !library.credentialUnavailable(px) && library.passwordFor(px) === password))
    return finish(await checkProxy(px, password, undefined, {direct,current:credentialCurrent}),credentialCurrent)
  })

  ipcMain.handle(CH.cloneInfo, (e, id: unknown) => {
    if (!isOurs(e) || !signedIn() || !Number.isInteger(id)) return null
    const kk = profiles.clone(id as number); if (!kk) return null
    tabList.openProfilePanel(kk.id, true)
    return kk.id
  })
  // --- profile site permissions (permissions.ts) ---
  ipcMain.handle(CH.permissionsList, (e, id: unknown) => (isOurs(e) && signedIn() && Number.isInteger(id) ? tabList.shared.permissions.list(id as number) : []))
  ipcMain.handle(CH.permissionRevoke, (e, id: unknown, origin: unknown, rr: unknown) => { if (isOurs(e) && signedIn() && Number.isInteger(id) && typeof origin === 'string' && typeof rr === 'string') tabList.shared.permissions.revoke(id as number, origin, rr) })
  // --- profile disk: partition size and CACHE separately (by partition folders), cache clearing ---
  ipcMain.handle(CH.diskInfo, async (e, id: unknown) => (isOurs(e) && Number.isInteger(id) ? { partition: await placeSpot.profile(id as number, true), cache: await placeSpot.profileCache(id as number) } : null))
  ipcMain.handle(CH.cacheClear, async (e, id: unknown) => { if (!isOurs(e) || !Number.isInteger(id)) return null; await d.sleep().clearCache(id as number); return { partition: await placeSpot.profile(id as number, true), cache: await placeSpot.profileCache(id as number) } })

  // --- cookie import into a profile (the main path for bought accounts) ---
  // The page has already parsed the file (shared/cookies-parse.ts) and shown the user a preview, but it cannot be trusted:
  // in main we run the entries through THE SAME parser again. It checks domains, names and expiry.
  // Cookie values are never printed anywhere: this is access to other people's accounts entirely.
  ipcMain.handle(CH.cookiesImport, async (e, id: unknown, records: unknown) => {
    const empty = { poured: 0, skipped: 0, errors: [tr('m.bridge.invalidRequest2')] }
    if (!isOurs(e) || !signedIn() || !tabList.hasPro() || !Number.isInteger(id) || !profiles.find(id as number) || !Array.isArray(records)) return empty // cookie-set import is Pro
    const rr = parseCookies(JSON.stringify(records.slice(0, MAX_COOKIES)))
    if (!rr.records.length) return { poured: 0, skipped: 0, errors: rr.errors.length ? rr.errors.slice(0, 5) : [tr('m.bridge.noMatchingEntries')] }
    const ses = session.fromPartition(`persist:profile-${id as number}`)
    let poured = 0, skipped = 0
    const errors: string[] = []
    for (const kk of rr.records) {
      // We build the address from the cookie itself: secure means https only, otherwise Chromium will not accept it. A domain with a leading dot stays
      // a domain cookie (applies to subdomains), hostOnly goes without the domain field: this is usually where import breaks.
      const hostName = kk.domain.replace(/^\./, '')
      const url = `${kk.secure ? 'https' : 'http'}://${hostName}${kk.path || '/'}`
      try {
        await ses.cookies.set({
          url, name: kk.name, value: kk.value, path: kk.path || '/', secure: kk.secure, httpOnly: kk.httpOnly, sameSite: kk.sameSite,
          ...(kk.hostOnly ? {} : { domain: kk.domain }),
          // We set no expiry on a session cookie at all: set one and it stops being a session cookie and survives a restart
          ...(kk.expirationDate ? { expirationDate: kk.expirationDate } : {}),
        })
        poured++
      } catch (errVal) {
        skipped++
        // Only name and domain go into the error text, never the value
        if (errors.length < 5) errors.push(`${kk.name} @ ${hostName}: ${errVal instanceof Error ? errVal.message : tr('m.bridge.notSaved')}`)
      }
    }
    return { poured, skipped, errors: [...rr.errors.slice(0, 3), ...errors] }
  })

  // --- Chrome extensions (wallets) ---
  // This is FOREIGN code that gets access to everything happening in the profile, so: only the user adds it through
  // the folder picker dialog (we do not accept a path from the page at all), and only after sign-in by number.
  ipcMain.handle(CH.extensionsList, (e) => {
    if (!isOurs(e)) return []
    // The "in this profile" checkbox is shown for the ACTIVE profile of the window the question came from: settings with us
    // open over the window, and "this profile" for the user is the one selected in that window
    const profile = tabList.bySender(e.sender)?.tabList.profileForPanel() ?? 0
    const off = profile ? tabList.shared.extensions.disabledInProfile(profile) : []
    return tabList.shared.extensions.list().map((zz) => ({ ...zz, offInProfile: off.some((pp) => pp.toLowerCase() === zz.pathName.toLowerCase()) }))
  })
  ipcMain.handle(CH.extensionAdd, async (e) => {
    if (!isOurs(e) || !signedIn()) return { error: 'source' }
    const rr = await tabList.shared.extensions.add(tabList.bySender(e.sender)?.win)
    return 'error' in rr ? rr : { nameText: rr.nameText }
  })
  ipcMain.handle(CH.extensionRemove, (e, pathName: unknown) => {
    if (!isOurs(e) || !signedIn() || typeof pathName !== 'string') return
    tabList.shared.extensions.remove(pathName)
  })
  ipcMain.handle(CH.extensionInProfile, async (e, pathName: unknown, enable: unknown) => {
    const oo = tabList.bySender(e.sender)
    if (!isOurs(e) || !signedIn() || !oo || typeof pathName !== 'string') return
    await tabList.shared.extensions.inProfile(oo.tabList.profileForPanel(), pathName, enable === true)
  })
  // "What you give out": opens as a tab in the window where it was pressed. After sign-in by number, like everything
  // that brings up a profile partition and goes to the network
  ipcMain.on(CH.checkOpen, (e) => {
    const oo = tabList.bySender(e.sender)
    if (!oo || !signedIn()) return
    oo.tabList.openCheck()
    oo.settingsOverlay.close() // otherwise the new tab would end up under the settings overlay and the user would think nothing happened
    oo.profilePanel.close()
  })
  // "Open the panel" from the "Extensions" section: the panel comes up in THE window whose settings were used
  ipcMain.on(CH.extPanelOpen, (e, uid: unknown) => {
    const oo = tabList.bySender(e.sender)
    if (!oo || !signedIn() || typeof uid !== 'string') return
    void oo.tabList.toggleExtensionPanel?.(uid)
  })

  // --- blocker exceptions ---
  ipcMain.handle(CH.exceptionsInfo, (e) => (isOurs(e) ? exceptionsListing() : []))
  ipcMain.handle(CH.exceptionRelease, async (e, domainName: unknown) => { if (isOurs(e) && typeof domainName === 'string') await removeException(domainName) })
}
