// The overlay mechanics shared by app settings and the profile panel: appearance, the exit animation, a click on the backdrop,
// Esc (arrives from main because focus is in the view), the unsaved changes plate INSIDE the panel.
// We do not use Electron's modal dialog: in Electron it hangs the process.
// The page passes: start(state), dirty(), save() -> true/false, discard(), closeTop() -> true if it closed a dialog.
function overlay(oo) {
  const body = document.body
  const plate = document.getElementById('plate')
  let closing = false

  function closeSmoothly(after) {
    if (closing) return
    closing = true
    if (plate) plate.hidden = true
    body.classList.add('leave'); body.classList.remove('on')
    // the view in main is removed AFTER the exit: if removed at once it would not manage to show the animation
    const ms = parseFloat(getComputedStyle($('window')).transitionDuration) * 1000 || 0
    setTimeout(() => { (after || bridge.closeSettings)(); closing = false }, ms + 30)
  }
  // Esc from main and a click on the backdrop: first we close the top dialog, then look at the draft
  function closeRequest() {
    if (closing || oo.cannotClose) return // the first-launch screen closes only with its own button
    if (typeof openOne !== 'undefined' && openOne) { closeList(); return } // an open dropdown is closed first
    if (plate && !plate.hidden) { plate.hidden = true; return }
    if (oo.closeTop?.()) return
    if (oo.dirtyOne?.() && plate) { plate.hidden = false; $('pl-save').focus(); return }
    closeSmoothly()
  }
  $('page').addEventListener('mousedown', (e) => { if (e.target === $('page')) closeRequest() })
  if (plate) {
    $('pl-back').onclick = () => { plate.hidden = true }
    $('pl-cancel').onclick = () => { oo.discard?.(); closeSmoothly() }
    $('pl-save').onclick = async () => { if (await oo.save()) closeSmoothly(); else plate.hidden = true }
  }

  // Every overlay showing arrives as state from main (settings-window.ts)
  async function display(ss) {
    if (plate) plate.hidden = true
    // WE REPORT READINESS BEFORE BUILDING THE SECTION, AND THIS MATTERS.
    // The watchdog in main (layer.ts) removes the layer if the page is silent for more than three seconds. Before, the report went AFTER
    // start(), i.e. after everything the section managed to wait for. It took one section asking something over the network
    // (the account device list: relays), and the settings window stopped opening AT ALL: "Did not open:
    // settings". The watchdog must check that the page is ALIVE, not that the data arrived.
    // A start failure is still handled below: we tell main about it explicitly, and the layer is removed.
    bridge.layerReady()
    // The report was taken off the watchdog, so we need our own: start may not fail but hang (the bridge never answered).
    // Then an empty layer would hang over the window eating mouse and keyboard, which is worse than any error.
    const hangup = setTimeout(() => bridge.layerFailed('the section did not build within 12 s'), 12000)
    // Start may fail (an error in a section, the bridge did not answer). Before, the exception was silently lost, the appearance class was not set, and
    // a transparent whole-window layer stayed eating mouse and keyboard: "the browser hung". Now we tell main about the failure, it removes the layer
    // and shows a message in the header.
    try { await oo.startUp(ss) } catch (e) { clearTimeout(hangup); console.error('[overlay] showing failed', e); bridge.layerFailed(String(e && e.message || e)); return }
    clearTimeout(hangup)
    // Appearance: first we reset the exit state and give a frame to start from transparent
    closing = false
    body.classList.remove('leave', 'on')
    requestAnimationFrame(() => requestAnimationFrame(() => body.classList.add('on')))
    oo.onShow?.()
  }
  if (!bridge) body.textContent = 'The window works only inside Silas'
  else { bridge.onSettingsState(display); bridge.onCloseRequest(closeRequest) }
  move(oo)
  return { closeSmoothly, closeRequest }
}

// The panel is not an OS window but a block on a transparent layer, so we move it ourselves: it drags by the header, does not go past the window edge, the position is remembered
// (per page: settings, the profile panel and the manager each have their own), a double click on the header returns it to the center. The shift is the css property translate, not
// transform: the appearance and exit animation already sit on transform. The sign-in screen (cannotClose) does not move: it blocks work.
function move(oo) {
  const handle = document.querySelector('.header, .p-header, .m-header'), win = $('window')
  if (oo.cannotClose || !handle || !win) return
  const key = 'silas-window-' + (location.pathname.split('/').pop() || 'window')
  let x = 0, y = 0
  try { const s = JSON.parse(localStorage.getItem(key) || 'null'); if (s) { x = +s.x || 0; y = +s.y || 0 } } catch { /* without storage: centered */ }
  let ax = 0, ay = 0 // what is actually applied to the window now: the base is computed from it, not from the new x, y
  const draw = () => { ax = x; ay = y; win.style.translate = x || y ? `${x}px ${y}px` : '' }
  const press = () => {
    const rr = win.getBoundingClientRect(), bx = rr.left - ax, bY = rr.top - ay // where the window would stand without the shift (we subtract the applied shift)
    const clamp = (v, base2, size, total) => { const minVal = -base2, maxVal = total - size - base2; return minVal > maxVal ? (minVal + maxVal) / 2 : Math.min(maxVal, Math.max(minVal, v)) }
    x = clamp(x, bx, rr.width, innerWidth); y = clamp(y, bY, rr.height, innerHeight)
  }
  const save = () => { try { localStorage.setItem(key, JSON.stringify({ x, y })) } catch { /* not critical */ } }
  const liveThing = (t) => t instanceof Element && t.closest('button, input, textarea, select, a, [role=tab], .field, .sld, .dd, .toggle')
  handle.style.cursor = 'grab'; handle.style.touchAction = 'none'
  let start = null
  handle.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || liveThing(e.target)) return
    press(); start = { px: e.clientX, py: e.clientY, x, y }; handle.setPointerCapture(e.pointerId); handle.style.cursor = 'grabbing'; win.style.transition = 'none'
  })
  handle.addEventListener('pointermove', (e) => { if (!start) return; x = start.x + e.clientX - start.px; y = start.y + e.clientY - start.py; press(); draw() })
  const release = () => { if (!start) return; start = null; handle.style.cursor = 'grab'; win.style.transition = ''; save() }
  handle.addEventListener('pointerup', release); handle.addEventListener('pointercancel', release)
  handle.addEventListener('dblclick', (e) => {
    if (liveThing(e.target)) return
    x = 0; y = 0; win.style.transition = 'translate var(--t) var(--ease)'; draw(); save()
    setTimeout(() => { win.style.transition = '' }, 260)
  })
  addEventListener('resize', () => { press(); draw() })
  // the page lives between showings: we return the remembered place and check that it is still inside the window
  oo.onShow = () => { press(); draw() }
  draw()
}