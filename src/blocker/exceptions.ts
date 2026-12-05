// Blocker exceptions for broken sites: per domain, not a global off switch.
// Stored in OUR OWN JSON in userData, not in the engine: the engine is cached in adblock-engine.bin and on the next
// start it is restored from the cache, so rules added through updateFromDiff would not survive there.
// That is why the list is re-applied to the engine after every load (see blocker/index.ts).
import { app } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

// A host name goes into a rule only after a strict check: characters like ^ $ | * would turn
// a "domain" into an arbitrary filter rule.
export function normDomain(host: string): string | null {
  const h = host.toLowerCase().replace(/^www\./, '')
  return /^(?=.{3,253}$)([a-z0-9-]+\.)+[a-z0-9-]{2,}$/.test(h) ? h : null
}

// Engine allow rules: $document turns off request blocking on the page, $elemhide turns off cosmetic filtering.
export const domainRules = (d: string): string[] => [`@@||${d}^$document`, `@@||${d}^$elemhide`]

export class Exceptions {
  private file = join(app.getPath('userData'), 'blocker-exceptions.json')
  private domains = new Set<string>()

  constructor() {
    try {
      if (existsSync(this.file)) for (const d of JSON.parse(readFileSync(this.file, 'utf8'))) if (typeof d === 'string' && normDomain(d) === d) this.domains.add(d)
    } catch {
      // A broken file does not crash startup: just an empty list.
    }
  }

  has(domainName: string): boolean { return this.domains.has(domainName) }
  all(): string[] { return [...this.domains] }
  add(domainName: string): void { this.domains.add(domainName); this.save() }
  remove(domainName: string): void { this.domains.delete(domainName); this.save() }
  private save(): void { writeFileSync(this.file, JSON.stringify([...this.domains], null, 2)) }
}