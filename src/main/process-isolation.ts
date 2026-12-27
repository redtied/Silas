// Enforce a sandbox for every renderer and retain Chromium's site isolation.
// Keep process allocation under Chromium's security policy rather than an app-wide low cap.
import type { App } from 'electron'

export function configureProcessIsolation(app: Pick<App, 'enableSandbox' | 'commandLine'>): void {
  app.enableSandbox()
  app.commandLine.appendSwitch('site-per-process')
}
