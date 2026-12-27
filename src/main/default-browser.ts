// Registers Silas in the Windows list of browsers (Settings -> Apps -> Default apps), so that it can be chosen for http/https and .html.
// Windows 10/11 do not let a program make ITSELF the default (the choice is the user's, on purpose), but a program can appear in the list:
// Registration uses per-user keys and is refreshed when the stored values differ.
import { app } from 'electron'
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { markPath, portableEnabled } from './portable'

const run = (args: string[]): Promise<string> => new Promise((resolve, reject) => execFile('reg.exe', args, { windowsHide: true }, (error, stdout) => error ? reject(error) : resolve(stdout)))

// An explicit data directory is a separate instance, not the user's installed browser.
export function hasExplicitUserDataDir(args: readonly string[]): boolean {
  return args.some(arg => arg === '--user-data-dir' || arg.startsWith('--user-data-dir='))
}

export async function registerAsBrowser(): Promise<void> {
  if (process.platform !== 'win32' || !app.isPackaged || portableEnabled() || hasExplicitUserDataDir(process.argv) || existsSync(markPath())) return
  const exe = process.execPath
  const open = `"${exe}" "%1"`
  const cap = 'HKCU\\Software\\Clients\\StartMenuInternet\\Silas'
  const set = async (key: string, name: string | null, value: string): Promise<void> => {
    const field = name === null ? ['/ve'] : ['/v', name]
    const existing = await run(['query', key, ...field]).catch(() => '')
    const current = /^\s+.+?\s+REG_SZ(?:[ \t]+([^\r\n]*))?\r?$/m.exec(existing)
    if (current && (current[1] ?? '') === value) return
    await run(['add', key, ...field, '/d', value, '/f'])
  }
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
}
