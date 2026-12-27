// Read and validate the same opened file. A file replaced or enlarged after
// selection cannot make the privileged process read more than its allowed limit.
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from 'node:fs'
import { lstat, open } from 'node:fs/promises'

export class FileSizeError extends Error {
  constructor() { super('File exceeds the permitted size or changed while being read.') }
}

function checkedSize(stat: { isFile(): boolean; size: number }, max: number): number {
  if (!stat.isFile()) throw new Error('Expected a regular file.')
  if (!Number.isSafeInteger(stat.size) || stat.size > max) throw new FileSizeError()
  return stat.size
}

const READ_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)
export function readBoundedSync(path: string, max: number, noLinks = false): Buffer {
  const before = noLinks ? lstatSync(path) : undefined
  if (before && !before.isFile()) throw new Error('Expected a regular file, not a link.')
  const fd = openSync(path, READ_FLAGS | (noLinks ? (constants.O_NOFOLLOW ?? 0) : 0))
  try {
    const opened = fstatSync(fd)
    if (before && (opened.ino !== before.ino || opened.dev !== before.dev)) throw new Error('File changed while opening.')
    const size = checkedSize(opened, max)
    const bytes = Buffer.allocUnsafe(size + 1)
    let offset = 0
    while (offset < bytes.length) {
      const n = readSync(fd, bytes, offset, bytes.length - offset, offset)
      if (!n) break
      offset += n
    }
    if (offset > size) throw new FileSizeError()
    return bytes.subarray(0, offset)
  } finally { closeSync(fd) }
}

export async function readBounded(path: string, max: number, options?: { noLinks?: boolean; maxAgeMs?: number }): Promise<Buffer> {
  const before = options?.noLinks ? await lstat(path) : undefined
  if (before && !before.isFile()) throw new Error('Expected a regular file, not a link.')
  const fd = await open(path, READ_FLAGS | (options?.noLinks ? (constants.O_NOFOLLOW ?? 0) : 0))
  try {
    const opened = await fd.stat()
    if (before && (opened.ino !== before.ino || opened.dev !== before.dev)) throw new Error('File changed while opening.')
    if (options?.maxAgeMs !== undefined && Date.now() - opened.mtimeMs > options.maxAgeMs) throw new Error('File is stale.')
    const size = checkedSize(opened, max)
    const bytes = Buffer.allocUnsafe(size + 1)
    let offset = 0
    while (offset < bytes.length) {
      const { bytesRead } = await fd.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    if (offset > size) throw new FileSizeError()
    return bytes.subarray(0, offset)
  } finally { await fd.close() }
}
