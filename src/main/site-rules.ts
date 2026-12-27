// The "which site in which profile" rule: a domain -> profile table (userData/site-rules.json). Protection from the most expensive mistake of multi-account
// work: entering a work account from a profile already exposed by another. The rule applies to subdomains too (mail.example.com under example.com).
// A violation is not "fixed" silently: Silas does NOT switch the profile for the user, but asks with a plate (open there / open here anyway / cancel).
import { app } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs'

const domainName = (ss: unknown): string => String(ss ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/^\*?\./, '').replace(/:\d+$/, '')
export const hostFrom = (url: string): string => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.hostname.toLowerCase() : '' } catch { return '' } }

export class SiteRules {
  private file = join(app.getPath('userData'), 'site-rules.json')
  private mm: Record<string, number> = {}
  constructor() {
    try { if (existsSync(this.file)) { const j = JSON.parse(readFileSync(this.file, 'utf8')); for (const [dd, id] of Object.entries(j ?? {})) if (/^[a-z0-9.-]{1,253}$/.test(dd) && Number.isInteger(id)) this.mm[dd] = id as number } } catch { this.mm = {} }
  }
  list(): Array<{ domainName: string; profileNumber: number }> { return Object.entries(this.mm).map(([domainName, profileNumber]) => ({ domainName, profileNumber })).sort((a, b) => a.domainName.localeCompare(b.domainName)) }
  set(dd: unknown, profileNumber: number): boolean { const hh = domainName(dd); if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(hh) || !hh.includes('.') && hh !== 'localhost') return false; this.mm[hh] = profileNumber; this.write(); return true }
  remove(dd: string): void { delete this.mm[domainName(dd)]; this.write() }

  /** Startup cleanup preserves unrelated mappings and reports a write failure. */
  purgeProfiles(ids: number[]): boolean {
    if (!ids.length || !existsSync(this.file)) return true
    try {
      const raw: unknown = JSON.parse(readFileSync(this.file, 'utf8'))
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false
      const next = Object.fromEntries(Object.entries(raw).filter(([, id]) => typeof id !== 'number' || !ids.includes(id)))
      const temporary = this.file + '.purge.tmp'
      writeFileSync(temporary, JSON.stringify(next, null, 2))
      renameSync(temporary, this.file)
      for (const host of Object.keys(this.mm)) if (ids.includes(this.mm[host])) delete this.mm[host]
      return true
    } catch { return false }
  }

  removeProfile(id: number): void { for (const dd of Object.keys(this.mm)) if (this.mm[dd] === id) delete this.mm[dd]; this.write() }
  // The profile a host is pinned to (the longest match: sub.example.com beats example.com)
  profileFor(hostName: string): { domainName: string; profileNumber: number } | undefined {
    const ch = hostName.toLowerCase().split('.')
    for (let i = 0; i < ch.length; i++) { const dd = ch.slice(i).join('.'); if (dd in this.mm) return { domainName: dd, profileNumber: this.mm[dd] } }
    return undefined
  }
  private write(): void { try { writeFileSync(this.file, JSON.stringify(this.mm, null, 2)) } catch { console.error('[rules] were not written') } }
}
