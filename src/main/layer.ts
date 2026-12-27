// Overlay layer exit (downloads panel, profile menu, context menu, search plate, address plate) per design/animacii.md: the exit is played
// by the layer's PAGE (opacity + shift, one and a half times faster than entry), and main removes the layer, on the page's "gone" signal or on a timeout if
// there is no signal (the page may have died or failed to load). It is still removed by removeChildView, not by css: a hidden layer would steal clicks.
// While the layer leaves it is still in the window; reopening at that moment cancels the exit (cancelExit) and the layer stays.
import { app, ipcMain, type BaseWindow, type WebContentsView } from 'electron'
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { CH } from '../shared/ipc'

const TIMEOUT_MS = 320 // exit ceiling per animacii.md is 400; we get here only if the page is silent
const leaving = new Map<number, { result: () => void; timer: ReturnType<typeof setTimeout> }>()

ipcMain.on(CH.layerLeft, (e) => { leaving.get(e.sender.id)?.result() })

export function layerLeave(win: BaseWindow, view: WebContentsView, after?: () => void): void {
  const wc = view.webContents
  if (wc.isDestroyed()) { try { win.contentView.removeChildView(view) } catch { /* already removed */ } after?.(); return }
  cancelLeave(view)
  const id = wc.id
  const result = () => {
    const zz = leaving.get(id); if (!zz) return
    clearTimeout(zz.timer); leaving.delete(id)
    try { win.contentView.removeChildView(view) } catch { /* the window is closing */ }
    after?.()
  }
  leaving.set(id, { result, timer: setTimeout(result, TIMEOUT_MS) })
  wc.send(CH.layerLeave2)
}

// ---- Layer watchdog. The 2026-11-15 trouble: a comma went missing in sections-profile.js, the profile panel tab crashed on drawing, the page
// stayed transparent (the appearance class was never set), while a whole-window layer already lay on top and ate mouse and keyboard. From outside this
// looks like "the browser hung": cards do not highlight, typing in search does nothing, a restart cures it. did-finish-load
// had arrived, i.e. "the page loaded" proves nothing. So the rule for ALL layers: a layer stays in the window only if its
// page ITSELF reported "drawn" (CHANNEL.layerReady) no later than READY_TIMEOUT_MS after opening. Did not load
// (did-fail-load), process died (render-process-gone), hung (unresponsive), reported an error itself (CHANNEL.layerFailed) or is silent:
// the layer is removed (removeChildView) and a message is shown in the header. An invisible layer that eats input is worse than any error.
const READY_DEADLINE_MS = 3000
const watchdogs = new Map<number, Watchdog>()
ipcMain.on(CH.layerReady, (e) => { watchdogs.get(e.sender.id)?.ready() })
ipcMain.on(CH.layerFailed, (e, text: unknown) => { watchdogs.get(e.sender.id)?.failure('the page reported an error: ' + String(text).slice(0, 300), true) })

export class Watchdog {
  private timer: ReturnType<typeof setTimeout> | undefined
  // onFailure(destroy): the owner removes the layer; destroy=false means the page just did not manage to load, the view can be left to finish loading
  constructor(private wc: Electron.WebContents, private nameText: string, private onFailure: (destroy: boolean) => void) {
    const id = wc.id
    watchdogs.set(id, this)
    // -3 (ERR_ABORTED) is not a breakage but an interrupted navigation; anything else means the layer page is absent
    wc.on('did-fail-load', (_e, code, description, _url, mainOne) => { if (mainOne && code !== -3) this.failure(`the page failed to load (${code} ${description})`, true) })
    wc.on('render-process-gone', (_e, dd) => this.failure(`the page process died (${dd.reason})`, true))
    wc.on('unresponsive', () => this.failure('the page does not respond', true))
    wc.once('destroyed', () => { clearTimeout(this.timer); watchdogs.delete(id) })
  }
  // The layer was put into the window: from this second the page must report readiness
  wait(): void {
    clearTimeout(this.timer)
    // The first-run overlay can be a cold renderer in a self-extracted portable app.
    // Keep a finite watchdog, but give onboarding its own startup budget.
    const deadline = this.nameText === "welcome.html" ? 15000 : READY_DEADLINE_MS
    this.timer = setTimeout(() => this.failure(`did not report readiness within ${deadline} ms`, !this.wc.isDestroyed() && !this.wc.isLoading()), deadline)
  }
  ready(): void { clearTimeout(this.timer); this.timer = undefined }
  detach(): void { this.ready() } // the layer was closed the usual way: nothing more to wait for
  failure(reason: string, destroy: boolean): void {
    this.ready()
    console.error(`[layer ${this.nameText}] removed: ${reason}`)
    // Record a fixed diagnostic category only, never raw page errors or account information.
    if (this.nameText === "welcome.html") {
      const category = reason.startsWith("did not report readiness") ? "readiness-timeout" : reason.startsWith("the page failed to load") ? "load-failure" : reason.startsWith("the page process died") ? "renderer-exited" : reason.startsWith("the page does not respond") ? "unresponsive" : "page-reported-error"
      try { appendFileSync(join(app.getPath("userData"), "diag.log"), `welcome startup: ${category}\n`) } catch { /* diagnostic only */ }
    }
    this.onFailure(destroy)
  }
}

// Remove the layer immediately, without the exit animation (there is nobody to play it: the page is broken). We destroy the WebContents so that the next open
// creates the page anew instead of showing the same broken one.
export function removeLayer(win: BaseWindow, view: WebContentsView, destroy: boolean): void {
  const wc = view.webContents
  if (!wc.isDestroyed()) { const zz = leaving.get(wc.id); if (zz) { clearTimeout(zz.timer); leaving.delete(wc.id) } }
  try { win.contentView.removeChildView(view) } catch { /* the window is closing or the layer is already removed */ }
  if (destroy && !wc.isDestroyed()) wc.close()
}

// The layer is opened again while it is leaving: stop the timer and tell the page to restore its look
export function cancelLeave(view: WebContentsView): void {
  const wc = view.webContents
  const zz = leaving.get(wc.id)
  if (zz) { clearTimeout(zz.timer); leaving.delete(wc.id) }
  // We send always, not only on cancel: the layer may have gone entirely while the exit class stayed on its page, and without a reset the next opening would be invisible
  if (!wc.isDestroyed()) wc.send(CH.layerEntry)
}


/** Closing a BaseWindow does not close its WebContentsViews. Cancel a pending
 * leave timer (which could refocus the dead window) and release the owned view. */
export function destroyWindowView(win: BaseWindow, view: WebContentsView | null): void {
  if (!view) return
  const wc = view.webContents
  if (wc && !wc.isDestroyed()) {
    const zz = leaving.get(wc.id)
    if (zz) { clearTimeout(zz.timer); leaving.delete(wc.id) }
  }
  try { win.contentView.removeChildView(view) } catch { /* window already closed */ }
  try { if (wc && !wc.isDestroyed()) wc.close({ waitForBeforeUnload: false }) } catch { /* already closed */ }
}
