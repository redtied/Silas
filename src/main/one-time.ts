// One-time profiles: deletion "on exit".
//
// WHY IN TWO STEPS. Fully deleting a profile is asynchronous (session.clearStorageData), and before-quit cannot wait:
// the app would close before the cleanup reaches the disk, and the "one-time" profile would stay entirely.
// So on exit we do only the SYNCHRONOUS part: remove the profile from profiles.json and its secrets, and write the partition folder
// into a marker. On the next launch (before anything opens partitions) the folders are erased from disk.
//
// The worst that can happen if it breaks between the steps: the partition folder stays on disk, but the profile pointing to it is already
// gone, and it will be erased by the next launch. The reverse (profile exists, data erased) cannot happen, the order is exactly
// this: first the marker, then deleting the profile.
import { app } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync, rmSync, unlinkSync } from 'node:fs'

const file = () => join(app.getPath('userData'), 'one-time-deletions.json')
// The marker an older version wrote (the name was transliterated Russian): still honored once, so no one-time profile data is left on disk after an update.
const legacyFile = () => join(app.getPath('userData'), 'razovye-k-deletion.json')

/** Record which partitions to erase at the next launch. Synchronous: it is done in before-quit. */
export function markForDeletion(ids: number[]): void {
  if (!ids.length) return
  try {
    const was: number[] = existsSync(file()) ? JSON.parse(readFileSync(file(), 'utf8')) : []
    const all = [...new Set([...(Array.isArray(was) ? was : []), ...ids])].filter((x) => Number.isInteger(x) && x > 0)
    writeFileSync(file(), JSON.stringify(all))
  } catch { console.error('[one-time] the delete marker was not written: the profile data will stay on disk') }
}

/**
 * Erase from disk what is marked. Called at start, BEFORE windows and partitions are created: deleting a folder Chromium
 * has already opened is impossible, part of the files would stay locked.
 */
export function eraseOneTime(): number {
  let howMany = 0
  for (const marker of [file(), legacyFile()]) {
    try {
      if (!existsSync(marker)) continue
      const ids: unknown = JSON.parse(readFileSync(marker, 'utf8'))
      if (Array.isArray(ids)) {
        for (const id of ids) {
          if (!Number.isInteger(id) || (id as number) <= 0) continue
          for (const folder of [join(app.getPath('userData'), 'Partitions', `profile-${id}`), join(app.getPath('userData'), 'profile-data', String(id))]) {
            try { if (existsSync(folder)) { rmSync(folder, { recursive: true, force: true }); howMany++ } } catch { console.error('[one-time] the folder was not erased:', folder) }
          }
        }
      }
      unlinkSync(marker)
    } catch { console.error('[one-time] the delete marker was not read') }
  }
  if (howMany) console.log('[one-time] folders erased from disk:', howMany)
  return howMany
}
