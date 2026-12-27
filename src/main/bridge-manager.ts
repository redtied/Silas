// "All profiles" manager bridge: row data, disk space, sleep and cache clearing. Only from our internal pages.
import { ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { CH } from '../shared/ipc'
import type { ManagerData } from '../shared/ipc'
import type { Profiles } from './profiles'
import type { Windows } from './windows'
import type { Settings } from './settings'
import type { Sleep } from './sleep'
import type { Place } from './disk'
import type { Library } from './proxies'
import type { Secrets } from './secrets'
import { checkProxy } from './proxycheck'
import { batchDirectDiagnostic, captureDiagnosticCurrent, diagnosticRouteIdentity } from './proxy-routing'
import { tr } from '../shared/i18n'

const FOLDER = pathToFileURL(join(__dirname, '../startpage')).href + '/'
const isOurs = (e: IpcMainInvokeEvent | IpcMainEvent) => !!e.senderFrame && e.senderFrame.url.startsWith(FOLDER)

export function attachManager(d: { profiles: Profiles; tabList: Windows; settings: Settings; sleep: Sleep; placeSpot: Place; library: Library; secrets: Secrets }): void {
  const { profiles, tabList, settings, sleep, placeSpot, library, secrets } = d
  ipcMain.on(CH.managerOpen, (e) => { if (isOurs(e)) tabList.openManager() })
  ipcMain.on(CH.managerSelect, (e, id: unknown) => { if (isOurs(e) && tabList.shared.account.signedIn() && Number.isInteger(id)) tabList.selectProfile(id as number) })
  ipcMain.handle(CH.managerData, (e): ManagerData => {
    if (!isOurs(e)) return { lines: [], avatarsUrl: '', liveCount: 0, ceiling: 0 }
    const live = new Set(tabList.live())
    return {
      avatarsUrl: profiles.avatarsUrl(), liveCount: live.size, ceiling: settings.get().sleep.ceiling,
      lines: profiles.all().map((p) => ({
        id: p.id, name: p.name, mode: p.mode, mark: p.mark, avatar: p.avatar,
        proxy: p.proxy && p.proxy.type !== 'net' ? `${p.proxyGeo?.countryCode ? p.proxyGeo.countryCode + ' · ' : ''}${p.proxy.host}` : '',
        tabs: tabList.tabCount(p.id),
        state: p.id === tabList.activeProfileId() ? 'active' : live.has(p.id) ? 'live' : 'sleeping',
        group: p.group ?? '', notes: p.notes ?? '', lastSignIn: p.lastSignIn ?? 0,
      })),
    }
  })
  // Space is computed on demand and only for the requested (visible) rows; 40 per call so the page cannot hang main
  ipcMain.handle(CH.managerPlace, async (e, ids: unknown) => {
    const rr: Record<number, number> = {}
    if (!isOurs(e) || !Array.isArray(ids)) return rr
    for (const id of ids.slice(0, 40)) if (Number.isInteger(id)) rr[id] = await placeSpot.profile(id)
    return rr
  })
  ipcMain.handle(CH.managerSleep, (e, id: unknown) => (isOurs(e) && Number.isInteger(id) ? sleep.sleepNow(id as number) : false))
  ipcMain.handle(CH.managerSleepAll, (e) => (isOurs(e) ? sleep.sleepAll() : 0))
  ipcMain.handle(CH.managerCache, async (e, id: unknown) => { if (isOurs(e) && Number.isInteger(id)) await sleep.clearCache(id as number) })
  ipcMain.handle(CH.managerCacheSleeping, (e) => (isOurs(e) ? sleep.clearSleepingCaches() : 0))

  // --- bulk operations (selected manager rows) ---
  // All of them check the sign-in by number: these are profile edits, not reads. The batch ceiling is 200: more at once
  // is neither needed nor safe (deletion is irreversible), and the page draws the selection from the same list.
  const batch = (e: IpcMainInvokeEvent, ids: unknown): number[] =>
    isOurs(e) && tabList.shared.account.signedIn() && tabList.hasPro() && Array.isArray(ids) // bulk operations are Pro
      ? [...new Set(ids.filter((x): x is number => Number.isInteger(x) && x > 0))].slice(0, 200)
      : []

  // Put to sleep one by one, not Promise.all: ten profiles at once take down ten sets of tabs, and on a weak machine
  // that is a noticeable dip: sequential is longer but without a jerk
  ipcMain.handle(CH.managerSleepBatch, async (e, ids: unknown) => {
    let howMany = 0
    for (const id of batch(e, ids)) if (await sleep.sleepNow(id)) howMany++
    return howMany
  })

  ipcMain.handle(CH.managerGroupBatch, (e, ids: unknown, group: unknown) => {
    if (typeof group !== 'string') return 0
    const own = batch(e, ids)
    for (const id of own) profiles.setGroup(id, group)
    if (own.length) profiles.onChange?.()
    return own.length
  })

  // The proxy is taken FROM THE LIBRARY by entry id: so the password stays in the library and is not copied into every profile.
  // libraryId = 0 removes the proxy. Existing partitions apply the change
  // immediately; a dormant profile remains network-gated without starting a tunnel.
  ipcMain.handle(CH.managerProxyBatch, async (e, ids: unknown, libraryId: unknown) => {
    const own = batch(e, ids)
    if (!own.length) return { howMany: 0, liveCount: 0 }
    const detach = libraryId === 0
    const zz = detach ? null : (Number.isInteger(libraryId) ? library.find(libraryId as number) : undefined)
    if (!detach && !zz) return { howMany: 0, liveCount: 0 }
    const live = new Set(tabList.live())
    const pending: Promise<void>[] = []
    for (const id of own) {
      profiles.setProxyFromLibrary(id, zz ? { id: zz.id, type: zz.type, host: zz.host, port: zz.port, login: zz.login } : null)
      pending.push(tabList.proxySettingsChanged(id))
    }
    profiles.onChange?.()
    // How many of them are live now: the page tells the user they need a restart for the proxy to apply
    await Promise.allSettled(pending)
    return { howMany: own.length, liveCount: own.filter((id) => live.has(id)).length }
  })

  /**
   * "Are the profiles stuck together": a check of the external IP of the selected profiles.
   * THE MOST EXPENSIVE MISTAKE of multi-account work: two profiles from one IP are one person to a site, and no
   * fingerprint saves that. So we check not "does the proxy work" but whether the addresses MATCH: the comparison is done by
   * the page, here only honest answers per profile.
   * We check one by one: a dozen simultaneous checks is a dozen sessions and requests to a third-party service at once.
   */
  ipcMain.handle(CH.managerCheckIp, async (e, ids: unknown, directIds: unknown) => {
    const own = batch(e, ids).slice(0, 40) // forty at a time: beyond that the user waits a minute and thinks everything hung
    const output: Record<number, { ok: boolean; ip: string; country: string; error: string; noProxy: boolean; verified?: boolean }> = {}
    for (const id of own) {
      const p = profiles.find(id)
      if (!p || profiles.editing(id)) continue
      const identity = diagnosticRouteIdentity(p.proxy)
      const direct = batchDirectDiagnostic(id,directIds)
      const noProxy = identity === 'direct'
      const refused = { ok:false, ip:'', country:'', error: tr('m.proxycheck.couldNotCheck'), noProxy }
      if (identity === null || (noProxy ? !direct : !!direct)) { output[id] = refused; continue }
      const profileCurrent = captureDiagnosticCurrent(id, number => profiles.editing(number) ? undefined : profiles.find(number))
      const px = noProxy ? undefined : { ...p.proxy! }
      const savedCredential = secrets.captureProxyCredential(id)
      const libraryEntry = px?.libraryId !== undefined ? library.find(px.libraryId) : undefined
      // The password is taken where it lies: for a library proxy in the library, for a own one in the profile's secrets
      const password = px ? (px.libraryId !== undefined ? library.passwordFor(px) : secrets.giveProxy(id, px)) : null
      if (px && px.type !== 'vpn' && (px.libraryId !== undefined ? library.credentialUnavailable(px) : secrets.has(id, 'proxyPassword') && password === null)) {
        output[id] = { ok: false, ip: '', country: '', error: tr('m.profiles.proxyCredentialReentry'), noProxy: false }; continue
      }
      const current = () => {
        const credential = secrets.captureProxyCredential(id)
        return profileCurrent() && credential.password === savedCredential.password && credential.binding === savedCredential.binding &&
          (px?.libraryId === undefined || (library.find(px.libraryId) === libraryEntry && !library.credentialUnavailable(px) && library.passwordFor(px) === password))
      }
      // VPN: a tunnel has no host/port, the rule is built only from the port on which main brought it up (vpn.ts). Before, a VPN profile came here as
      // an ordinary proxy with the address 'undefined:undefined', the request went DIRECT, and the HOME country was written into the profile, and the profile's
      // time zone, language and coordinates depend on it (found 2026-12-04 from the complaint "the check shows my real location"). Now the same path
      // as the "Check" button in the profile panel.
      let rr: Awaited<ReturnType<typeof checkProxy>>
      if (px?.type === 'vpn') {
        const vpn = tabList.shared.vpn
        if (!vpn) { output[id] = { ok: false, ip: '', country: '', error: tr('m.vpn.noTunnelHelperVendorWireproxy'), noProxy: false }; continue }
        try {
          const port = await vpn.profilePort(px.vpn ?? '', id)
          const tunnelCurrent = () => current() && vpn.live().some(t => t.profile === id && t.port === port && t.nameText === px.vpn)
          rr = await checkProxy(px, null, `socks5://127.0.0.1:${port}`, {current:tunnelCurrent})
          if (!tunnelCurrent()) { output[id] = refused; continue }
        }
        catch (e) { rr = { ok: false, error: e instanceof Error ? e.message.slice(0, 200) : tr('m.vpn.tunnelDidNotComeUp') } }
      } else rr = await checkProxy(px, password, undefined, {direct,current})
      if (!current()) { output[id] = refused; continue }
      output[id] = { ok: !!rr.ok, ip: rr.diagnostic?.ip ?? '', country: rr.diagnostic?.location?.countryCode ?? '', error: rr.ok ? '' : String(rr.error ?? '').slice(0, 120), noProxy, verified:rr.verified }
    }
    return output
  })

  // Deletion is irreversible, so: we do not delete the active profile (the user is sitting in it) and the last one
  // (the browser would have nowhere to open tabs). What was not deleted is returned as a number, the page shows it.
  ipcMain.handle(CH.managerDeleteBatch, async (e, ids: unknown) => {
    const own = batch(e, ids)
    let deleted = 0, skipped = 0
    for (const id of own) {
      if (id === tabList.activeProfileId() || profiles.all().length <= 1) { skipped++; continue }
      if (await tabList.deleteProfile(id)) deleted++; else skipped++
    }
    return { deleted, skipped }
  })
}
