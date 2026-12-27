// Chromium partitions and local profile data are keyed by this number. Never reuse
// one, even after removing a profile or recovering from an invalid profile list.
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const validProfileId = (id: unknown): id is number => typeof id === 'number' && Number.isSafeInteger(id) && id > 0

export class ProfileIds {
  private high = 0
  private readonly file: string

  constructor(userData: string, ids: number[]) {
    this.file = join(userData, 'profile-id-high-water.json')
    const consider = (id: unknown) => { if (validProfileId(id)) this.high = Math.max(this.high, id) }
    if (existsSync(this.file)) {
      const known: unknown = JSON.parse(readFileSync(this.file, 'utf8'))
      // A damaged watermark must not silently reset the allocator.
      if (known !== 0 && !validProfileId(known)) throw new Error('Invalid profile ID watermark')
      consider(known)
    }
    for (const id of ids) consider(id)
    for (const [dir, pattern] of [
      ['Partitions', /^profile-(\d+)$/i],
      ['profile-data', /^(\d+)$/],
    ] as const) {
      const folder = join(userData, dir)
      if (!existsSync(folder)) continue
      for (const entry of readdirSync(folder)) {
        const match = pattern.exec(entry)
        if (match) consider(Number(match[1]))
      }
    }
    // Existing directories may have been left behind by an earlier release.
    // Reserve all these IDs without modifying their contents.
    this.persist()
  }

  get next(): number { return this.high + 1 }

  allocate(): number {
    const id = this.next
    if (!validProfileId(id)) throw new Error('Profile ID space exhausted')
    this.high = id
    // Reserve before publication: a crash can leave a gap, never a reused ID.
    this.persist()
    return id
  }

  private persist(): void {
    const temporary = this.file + '.tmp'
    writeFileSync(temporary, JSON.stringify(this.high))
    renameSync(temporary, this.file)
  }
}
