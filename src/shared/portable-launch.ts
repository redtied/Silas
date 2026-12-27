import { win32, posix } from 'node:path'

export interface PortableLaunch { root: string; automatic: boolean }
export interface PortableEnvironment { PORTABLE_EXECUTABLE_DIR?: string; PORTABLE_EXECUTABLE_FILE?: string }

/** Resolve only the electron-builder Win32 portable wrapper; normal/dev installs use the executable directory. */
export function resolvePortableLaunch(
  executable: string, packaged: boolean, platform: NodeJS.Platform,
  env: PortableEnvironment, isFile: (file: string) => boolean,
): PortableLaunch {
  const paths = platform === 'win32' ? win32 : posix
  const ordinary = paths.dirname(executable)
  if (!packaged || platform !== 'win32') return { root: ordinary, automatic: false }
  const dir = env.PORTABLE_EXECUTABLE_DIR
  const file = env.PORTABLE_EXECUTABLE_FILE
  if (!dir && !file) return { root: ordinary, automatic: false }
  if (!dir || !file || !paths.isAbsolute(dir) || !paths.isAbsolute(file) ||
      paths.resolve(paths.dirname(file)).toLowerCase() !== paths.resolve(dir).toLowerCase() || !isFile(file)) {
    throw new Error('Invalid portable executable location')
  }
  return { root: paths.resolve(dir), automatic: true }
}
