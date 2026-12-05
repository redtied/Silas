// PROFILE data that does not lie in the Chromium partition and does not bloat profiles.json: userData/profile-data/<id>/.
// Everything that belongs to one profile and must not mix with others goes here: the download list, the program quarantine.
// The folder is deleted together with the profile (downloads.ts -> forgetProfile).
import { app } from 'electron'
import { join } from 'node:path'

export const root = (): string => join(app.getPath('userData'), 'profile-data')
export const profileDataFolder = (id: number): string => join(root(), String(Math.trunc(id)))
