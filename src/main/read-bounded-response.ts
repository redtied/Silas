// Bound the decoded response body, even if a server omits or lies about Content-Length.
// A page-provided icon must not allocate an arbitrary-sized buffer in main.
export async function readBoundedResponse(response: Response, maxBytes: number): Promise<Buffer | null> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0 || maxBytes > 16 * 1024 * 1024) throw new RangeError('Invalid response limit')
  const body = response.body
  if (!body) return null
  const advertised = response.headers.get('content-length')
  if (advertised && /^\d+$/.test(advertised) && Number(advertised) > maxBytes) { await body.cancel().catch(() => {}); return null }
  const reader = body.getReader()
  // Grow only as data arrives. Concurrent bounded downloads must not each
  // reserve their entire maximum before seeing a single byte.
  let bytes = Buffer.allocUnsafe(Math.min(maxBytes, 64 * 1024))
  let length = 0, finished = false
  try {
    for (;;) {
      const x = await reader.read()
      if (x.done) { finished = true; break }
      if (x.value.byteLength > maxBytes - length) return null
      const needed = length + x.value.byteLength
      if (needed > bytes.length) {
        const next = Buffer.allocUnsafe(Math.min(maxBytes, Math.max(needed, bytes.length * 2)))
        bytes.copy(next, 0, 0, length)
        bytes = next
      }
      bytes.set(x.value, length); length = needed
    }
    return bytes.subarray(0, length)
  } catch { return null }
  finally { if (!finished) await reader.cancel().catch(() => {}); reader.releaseLock() }
}

/** Decode only after the actual streamed bytes are within the service limit. */
export async function readBoundedText(response: Response, maxBytes: number): Promise<string | null> {
  const data = await readBoundedResponse(response, maxBytes)
  return data === null ? null : data.toString('utf8')
}
