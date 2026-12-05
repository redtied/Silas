// Registers Silas in the Windows list of browsers (Settings -> Apps -> Default apps), so that it can be chosen for http/https and .html.
// Windows 10/11 do not let a program make ITSELF the default (the choice is the user's, on purpose), but a program can appear in the list:
// that is what this does. Per-user keys (HKCU): no administrator rights. Idempotent: the keys are rewritten only when the program path changed
// (the installer folder, a portable copy), which is remembered in a small marker file.
import { app } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const run = (args: string[]): Promise<void> => new Promise((resolve) => execFile('reg', args, { windowsHide: true }, () => resolve()))

export async function registerAsBrowser(): Promise<void> {
  if (process.platform !== 'win32' || !app.isPackaged) return
  const exe = process.execPath
  const marker = join(app.getPath('userData'), 'browser-registered.txt')
  try { if (existsSync(marker) && readFileSync(marker, 'utf8') === exe) return } catch { /* write again */ }
  const open = `"${exe}" "%1"`
  const cap = 'HKCU\\Software\\Clients\\StartMenuInternet\\Silas'
  const set = (key: string, name: string | null, value: string): Promise<void> => run(['add', key, ...(name === null ? ['/ve'] : ['/v', name]), '/d', value, '/f'])
  const jobs: Array<[string, string | null, string]> = [
    ['HKCU\\Software\\Classes\\SilasURL', null, 'Silas URL'], ['HKCU\\Software\\Classes\\SilasURL', 'URL Protocol', ''],
    ['HKCU\\Software\\Classes\\SilasURL\\DefaultIcon', null, `"${exe}",0`], ['HKCU\\Software\\Classes\\SilasURL\\shell\\open\\command', null, open],
    ['HKCU\\Software\\Classes\\SilasHTML', null, 'Silas HTML Document'],
    ['HKCU\\Software\\Classes\\SilasHTML\\DefaultIcon', null, `"${exe}",0`], ['HKCU\\Software\\Classes\\SilasHTML\\shell\\open\\command', null, open],
    [cap, null, 'Silas'], [cap + '\\DefaultIcon', null, `"${exe}",0`], [cap + '\\shell\\open\\command', null, `"${exe}"`],
    [cap + '\\Capabilities', 'ApplicationName', 'Silas'], [cap + '\\Capabilities', 'ApplicationDescription', 'Silas: a private browser with profiles'],
    [cap + '\\Capabilities', 'ApplicationIcon', `"${exe}",0`],
    [cap + '\\Capabilities\\URLAssociations', 'http', 'SilasURL'], [cap + '\\Capabilities\\URLAssociations', 'https', 'SilasURL'],
    [cap + '\\Capabilities\\FileAssociations', '.htm', 'SilasHTML'], [cap + '\\Capabilities\\FileAssociations', '.html', 'SilasHTML'],
    ['HKCU\\Software\\RegisteredApplications', 'Silas', 'Software\\Clients\\StartMenuInternet\\Silas\\Capabilities'],
  ]
  for (const [k, n, v] of jobs) await set(k, n, v)
  try { writeFileSync(marker, exe) } catch { /* it will be redone next start: harmless */ }
}
