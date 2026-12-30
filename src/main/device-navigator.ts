import type { WebContents } from 'electron'
import type { Fingerprint } from '../shared/fingerprint'

export async function applyProfileNavigator(contents: WebContents, fp: Fingerprint): Promise<void> {
  const debuggerApi = contents.debugger
  const cpu = fp.nativeWorkerValues ? undefined : { hardwareConcurrency: fp.hardwareConcurrency }
  const language = fp.nativeLanguage ? undefined : { userAgent: '', acceptLanguage: fp.languages.join(',') }
  const command = async (method: string, values: object, timeout: number, target?: string) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      await Promise.race([
        debuggerApi.sendCommand(method, values, target),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(method + ' timed out')), timeout) }),
      ])
    } finally { clearTimeout(timer) }
  }
  if (cpu) await command('Emulation.setHardwareConcurrencyOverride', cpu, 1500)
  // Shared and service workers have a separate lifetime and can outlive this tab.
  const relatedTargets = {
    autoAttach: true, waitForDebuggerOnStart: true, flatten: true,
    filter: [{ type: 'worker' }, { type: 'iframe' }, { exclude: true }],
  }

  const configureTarget = async (target: string, type: string, waiting: boolean) => {
    try {
      await Promise.allSettled([
        ...(cpu ? [command('Emulation.setHardwareConcurrencyOverride', cpu, 750, target)] : []),
        ...(language && type === 'worker' ? [command('Emulation.setUserAgentOverride', language, 750, target)] : []),
        command('Target.setAutoAttach', relatedTargets, 750, target),
      ])
    } finally {
      if (waiting) await debuggerApi.sendCommand('Runtime.runIfWaitingForDebugger', {}, target).catch(() => {})
    }
  }
  const onMessage = (_event: Electron.Event, method: string, value: unknown) => {
    if (method !== 'Target.attachedToTarget') return
    const target = value as { sessionId: string; targetInfo: { type: string }; waitingForDebugger: boolean }
    void configureTarget(target.sessionId, target.targetInfo.type, target.waitingForDebugger)
  }
  debuggerApi.on('message', onMessage)
  const detach = () => { debuggerApi.removeListener('message', onMessage) }
  debuggerApi.once('detach', detach)
  try {
    await command('Target.setAutoAttach', relatedTargets, 1500)
  } catch (error) {
    // The renderer may still acknowledge a timed-out request. Queue the disable before
    // removing the listener so later Workers cannot be left waiting for a debugger.
    void debuggerApi.sendCommand('Target.setAutoAttach', { autoAttach: false, waitForDebuggerOnStart: false, flatten: true })
      .catch(() => {}).finally(detach)
    throw error
  }
}
