import type { Profile } from '../shared/ipc'

type WorkerOptions = Pick<Profile, 'mode' | 'strictIsolation' | 'blockSharedWorker'> & { id?: number }

/** An explicit feature denial, not a forged worker identity. */
export function blockSharedWorker(profile: WorkerOptions | undefined): boolean {
  return profile?.mode === 'privacy' && (profile.strictIsolation === true || profile.blockSharedWorker === true)
}

// Blink runtime features may remain sticky in an already running renderer,
// including one held by a Service Worker. Pin the setting per profile for the
// process lifetime. The UI distinguishes a saved change from its active state.
// IDs are monotonic and are not reused in this process.
const applied = new Map<number, boolean>()
export function workerPrivacyRestartRequired(profile: WorkerOptions | undefined): boolean {
  return typeof profile?.id === 'number' && applied.has(profile.id) && applied.get(profile.id) !== blockSharedWorker(profile)
}
export function workerPrivacyPreferences(profile: WorkerOptions | undefined): Pick<Electron.WebPreferences,'disableBlinkFeatures'> {
  let disable = blockSharedWorker(profile)
  if (typeof profile?.id === 'number') {
    if (!applied.has(profile.id)) applied.set(profile.id, disable)
    disable = applied.get(profile.id)!
  }
  return disable ? {disableBlinkFeatures:'SharedWorker'} : {}
}

// Named sign-in windows share the partition, but not the tab's preload.
// Only install the read restrictions. A popup needs no privileged page bridge.
export function popupPrivacyPreferences(profile: WorkerOptions, privacyPreload: string): Electron.WebPreferences {
  const worker = workerPrivacyPreferences(profile)
  if (profile.mode !== 'privacy') return worker
  return {
    ...worker, sandbox: true, contextIsolation: true, nodeIntegration: false,
    nodeIntegrationInSubFrames: true, preload: privacyPreload,
  }
}
