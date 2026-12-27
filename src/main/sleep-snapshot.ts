// Capture a restorable page only while it still belongs to the original live
// tab. A delayed renderer answer cannot put a newly selected/navigated tab to sleep.
export interface SleepPage {
  isDestroyed(): boolean
  isLoadingMainFrame(): boolean
  getURL(): string
  getTitle(): string
  executeJavaScript(code: string): Promise<unknown>
}
export interface StableSleepSnapshot { rawUrl: string; url: string; title: string; x: number; y: number }
export async function readScroll(page: SleepPage, timeoutMs = 400): Promise<{ x: number; y: number }> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const value = await Promise.race([page.executeJavaScript('[scrollX, scrollY]'), new Promise<null>(r => { timer = setTimeout(() => r(null), timeoutMs) })])
    const coordinate = (n: unknown) => typeof n === 'number' && Number.isFinite(n) ? Math.round(n) : 0
    if (Array.isArray(value)) return { x: coordinate(value[0]), y: coordinate(value[1]) }
  } catch { /* a renderer may close or fail to answer */ }
  finally { if (timer !== undefined) clearTimeout(timer) }
  return { x: 0, y: 0 }
}
export function snapshotStillCurrent(page: SleepPage, stillOwned: () => boolean, rawUrl: string): boolean {
  try { return stillOwned() && !page.isDestroyed() && !page.isLoadingMainFrame() && page.getURL() === rawUrl } catch { return false }
}
export async function stableSleepSnapshot(page: SleepPage, stillOwned: () => boolean, address: (raw: string) => string | null, timeoutMs = 400): Promise<StableSleepSnapshot | null> {
  try {
    if (!stillOwned() || page.isDestroyed() || page.isLoadingMainFrame()) return null
    const rawUrl = page.getURL(), url = address(rawUrl)
    if (!url) return null
    const scroll = await readScroll(page, timeoutMs)
    if (!snapshotStillCurrent(page, stillOwned, rawUrl)) return null
    return { rawUrl, url, title: page.getTitle(), ...scroll }
  } catch { return null }
}
