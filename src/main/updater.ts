// Update check: ONLY a check, no downloading and no installing.
//
// WHY NOT AUTO-UPDATE. To update itself it needs code signing: otherwise a privacy browser downloads
// an unsigned exe and runs it on the user's machine. Signing costs money (plan.md, "Release" section), and until
// then auto-update is a hole we would make ourselves. So: we say a new version is out, and give the
// address of the release page. The user downloads and installs it themselves, by hand, from the repository.
//
// WHAT GOES OUT. One GET to the update address, without parameters: no Silas number, no profiles, no counters.
// The address is taken from the build (.env -> SILAS_UPDATE_URL, like the Worker addresses) or from the file updates.json in the app
// data: a loophole for an old build in case the address changes. If there is no address, the check is simply not done.
//
// WHEN. Once a day, not at start (there is plenty of work at start already), and only if the user has not turned the check off.
import { app, net } from 'electron'
import { renameLegacyKeys } from '../shared/legacy-keys'
import { join } from 'node:path'
import { existsSync, readFileSync } from 'node:fs'
import type { Settings } from './settings'
import { readBoundedText } from './read-bounded-response'

const UPDATE_REPLY_LIMIT = 1024 * 1024

declare const __SILAS_UPDATE_URL__: string

export interface UpdateAvailable { version: string; address: string; notes: string }

const DAY = 24 * 3600_000

const address = (): string => {
  const ownItem = (() => {
    try {
      const ff = join(app.getPath('userData'), 'update.json')
      if (!existsSync(ff)) return ''
      const j = renameLegacyKeys(JSON.parse(readFileSync(ff, 'utf8'))) as { address?: unknown }
      return typeof j.address === 'string' ? j.address : ''
    } catch { return '' }
  })()
  // By default it is the latest release page on GitHub: that is where we put the installer, and a separate server just for
  // the version check is not needed (2026-12-03: "update address not set in the build, nowhere to check"). A custom address from
  // updates.json or the build is still the stronger one.
  const from = ownItem || (typeof __SILAS_UPDATE_URL__ === 'string' && __SILAS_UPDATE_URL__ ? __SILAS_UPDATE_URL__ : 'https://api.github.com/repos/redtied/Silas/releases/latest')
  try {
    const u = new URL(from)
    // Only https: over http any intermediary would fake the "new version" answer, and the user would go to download from their link
    return u.protocol === 'https:' ? u.href : ''
  } catch { return '' }
}

/** Comparison of versions like 1.2.3. Whether "new" is greater than the current. Letter tails (1.2.3-beta) count as older than the release. */
export function newer(newOne: string, current: string): boolean {
  const ch = (ss: string) => String(ss).split('-')[0].split('.').map((x) => Number(x) || 0)
  const a = ch(newOne), b = ch(current)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0, y = b[i] ?? 0
    if (x !== y) return x > y
  }
  // Versions are equal by numbers: the release is newer than the beta of the same version
  return !newOne.includes('-') && current.includes('-')
}

export class Update {
  private lastOne = 0
  private found: UpdateAvailable | null = null
  constructor(private settings: Settings) {}

  isEnabled(): boolean { return this.settings.get().updates !== false && !!address() }
  what(): UpdateAvailable | null { return this.found }

  /**
   * Ask the server. Returns a finding or null. Network errors are NOT an app error: no connection, no answer,
   * broken JSON: we silently skip until next time, there is nothing to complain to the user about.
   */
  async check(forced = false): Promise<UpdateAvailable | null> {
    if (!this.isEnabled()) return null
    if (!forced && Date.now() - this.lastOne < DAY) return this.found
    this.lastOne = Date.now()
    const u = address()
    try {
      const oo = await net.fetch(u, { method: 'GET', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error', signal: AbortSignal.timeout(10_000) })
      if (!oo.ok) { await oo.body?.cancel().catch(() => {}); return null }
      const text = await readBoundedText(oo, UPDATE_REPLY_LIMIT)
      if (text === null) return null
      const j = JSON.parse(text) as { version?: unknown; address?: unknown; notes?: unknown; tag_name?: unknown; html_url?: unknown; body?: unknown }
      // We bring the GitHub answer (release tag v1.0.1, release page) to our form; the custom format as it was
      const fromGithub = typeof j.tag_name === 'string'
      const version = String(fromGithub ? String(j.tag_name).replace(/^v/i, '') : j.version ?? '').slice(0, 20)
      const str = String(fromGithub ? j.html_url ?? '' : j.address ?? '')
      if (fromGithub) j.notes = j.body
      if (!/^\d+(\.\d+){1,3}(-[\w.]+)?$/.test(version)) return null
      if (!/^https:\/\//i.test(str)) return null // the "download" link only over https and only from an answer we checked
      if (!newer(version, app.getVersion())) { this.found = null; return null }
      this.found = { version, address: str, notes: String(j.notes ?? '').slice(0, 500) }
      return this.found
    } catch { return null }
  }
}
