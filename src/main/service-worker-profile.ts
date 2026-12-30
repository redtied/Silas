import { app, type Session, type WebContents } from 'electron'
import { mkdtempSync, readFileSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { profileLanguages } from '../fingerprint'
import type { Fingerprint, ServiceWorkerProfile } from '../shared/fingerprint'

const registrations = new WeakMap<Session, { id: string; settings: string }>()
const pendingRefresh = new WeakSet<Session>()
const registrationFailed = new WeakSet<Session>()
const refreshTasks = new WeakMap<Session, Promise<void>>()
const files = new Map<string, string>()
let directory: string | undefined
let template: string | undefined

const runningWebWorkers = (session: Session) => Object.entries(session.serviceWorkers.getAllRunning())
  .filter(([, worker]) => /^https?:/.test(worker.scope)).map(([id]) => id)

function markRefresh(session: Session): void {
  if (runningWebWorkers(session).length) pendingRefresh.add(session)
}

export function needsServiceWorkerRefresh(session: Session): boolean {
  return registrationFailed.has(session) || pendingRefresh.has(session) || refreshTasks.has(session)
}

export async function refreshServiceWorkerProfile(contents: WebContents): Promise<void> {
  const session = contents.session
  if (registrationFailed.has(session)) throw new Error('Service Worker privacy settings unavailable')
  const existing = refreshTasks.get(session)
  if (existing) {
    await existing
    if (pendingRefresh.has(session)) await refreshServiceWorkerProfile(contents)
    return
  }
  if (!pendingRefresh.delete(session)) return

  const task = (async () => {
    const ids = new Set(runningWebWorkers(session))
    if (!ids.size) return
    const command = async (method: string, params?: object) => {
      const timer = new AbortController()
      try {
        await Promise.race([
          contents.debugger.sendCommand(method, params),
          delay(1200, undefined, { signal: timer.signal, ref: false }).then(() => { throw new Error(method + ' timed out') }),
        ])
      } finally { timer.abort() }
    }
    await command('ServiceWorker.enable')
    try {
      await Promise.all([...ids].map(versionId => command('ServiceWorker.stopWorker', { versionId })))
      const deadline = Date.now() + 1200
      while (runningWebWorkers(session).some(id => ids.has(id))) {
        if (Date.now() >= deadline) throw new Error('Service Worker restart timed out')
        await delay(25)
      }
    } finally { await command('ServiceWorker.disable').catch(() => {}) }
  })()
  refreshTasks.set(session, task)
  try { await task } catch (error) {
    pendingRefresh.add(session)
    throw error
  } finally { refreshTasks.delete(session) }
}

function createPreload(settings: string, preload: string): string {
  const cached = files.get(settings)
  if (cached) return cached
  if (!directory) {
    directory = mkdtempSync(join(app.getPath('temp'), 'silas-service-worker-'))
    const created = directory
    app.once('will-quit', () => {
      for (const file of files.values()) { try { rmSync(file, { force: true }) } catch {} }
      try { rmdirSync(created) } catch {}
    })
  }
  template ??= readFileSync(preload, 'utf8')
  const file = join(directory, 'profile-' + (files.size + 1) + '.js')
  // Configuration is ready before the worker starts. The preload needs neither IPC nor a page bridge.
  writeFileSync(file, 'const __SILAS_WORKER_SETTINGS__ = ' + settings + ';\n' + template, { flag: 'wx' })
  files.set(settings, file)
  return file
}

export function updateServiceWorkerProfile(session: Session, fp: Fingerprint, preload = join(__dirname, '../preload/service-worker.js')): boolean {
  const registered = registrations.get(session)
  const settings = JSON.stringify({
    hardwareConcurrency: fp.nativeWorkerValues ? undefined : fp.hardwareConcurrency,
    deviceMemory: fp.nativeWorkerValues || fp.ios ? undefined : fp.deviceMemory,
    languages: fp.nativeLanguage && fp.nativeWorkerValues && fp.nativePlatform ? undefined : profileLanguages(fp, app.getLocale(), app.getPreferredSystemLanguages()),
    userAgent: fp.nativePlatform ? undefined : fp.userAgent,
    platform: fp.nativePlatform ? undefined : fp.ch.navigatorPlatform,
    clientHints: fp.nativePlatform || fp.ios ? undefined : fp.ch,
    denyHighEntropyUa: fp.nativePlatform,
    ios: fp.ios,
  } satisfies ServiceWorkerProfile)
  if (registered?.settings === settings) {
    try {
      if (registrationFailed.has(session)) markRefresh(session)
      registrationFailed.delete(session)
      return true
    } catch { registrationFailed.add(session); return false }
  }
  let newId: string | undefined
  try {
    newId = session.registerPreloadScript({
      type: 'service-worker', filePath: createPreload(settings, preload), matches: ['http://*/*', 'https://*/*'],
    })
    if (registered) session.unregisterPreloadScript(registered.id)
    registrations.set(session, { id: newId, settings })
    markRefresh(session)
    registrationFailed.delete(session)
    return true
  } catch {
    if (newId && registrations.get(session)?.id !== newId) {
      try { session.unregisterPreloadScript(newId) } catch { /* fail closed; caller keeps navigation gated */ }
    }
    registrationFailed.add(session)
    console.error('[service worker] profile settings could not be registered')
    return false
  }
}
