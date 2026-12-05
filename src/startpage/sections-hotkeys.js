// The "Hotkeys" section: a list with REASSIGNMENT. The combination table and overrides are kept by main (hotkeys.ts); the bridge contract:
//   bridge.keys() -> [{ id, group, name, combo, factory, own }]
//   bridge.setKey(id, combo | null) -> { ok: true } | { error: 'taken', by: id } | { error: 'forbidden' };  null means return the factory one
//   bridge.resetKeys() -> everything to factory
// A combination is a string of PHYSICAL codes ("Ctrl+Shift+KeyT", "Ctrl+Digit1", "Alt+ArrowLeft"), not characters: on a Russian layout the same physical key is still Ctrl+T.
// While there is no bridge (feature-detect by bridge.keys), the screen works on an in-memory stub with the same rules: the changes are then not saved.
// "Remove the combination" (Backspace) is not described separately in the contract: we send an empty string '': to be agreed with main (see the report).
const ARROWS = { ArrowLeft: 'M15 6l-6 6 6 6', ArrowRight: 'm9 6 6 6-6 6', ArrowUp: 'M6 15l6-6 6 6', ArrowDown: 'M6 9l6 6 6-6' }
// Digit1to9 and Wheel are pseudo-codes for non-editable rows (main/hotkeys.ts, FIXED): there are no such keys, but we must show
const CODE_LABELS = { BracketLeft: '[', BracketRight: ']', Escape: 'Esc', PageUp: 'PgUp', PageDown: 'PgDn', Minus: '−', Equal: '+', NumpadAdd: '+', NumpadSubtract: '−', Backquote: '`', Comma: ',', Period: '.', Slash: '/', Backspace: '⌫', Space: 'Space', Digit1to9: '1…9', Wheel: 'wheel', Enter: 'Enter' }
const MODIFIERS = ['Ctrl', 'Shift', 'Alt']

// ---------- stub (until main gives the bridge) ----------
const FACTORY_STUBS = [
  ['kb.g.tabs', 'kb.newTab', 'Ctrl+KeyT'], ['kb.g.tabs', 'kb.closeTab', 'Ctrl+KeyW'], ['kb.g.tabs', 'kb.reopenTab', 'Ctrl+Shift+KeyT'], ['kb.g.tabs', 'kb.nextTab', 'Ctrl+Tab'], ['kb.g.tabs', 'kb.prevTab', 'Ctrl+Shift+Tab'],
  ...Array.from({ length: 8 }, (_, i) => ['kb.g.tabs', 'kb.tabN', `Ctrl+Digit${i + 1}`]), ['kb.g.tabs', 'kb.lastTab', 'Ctrl+Digit9'],
  ['kb.g.nav', 'kb.back', 'Alt+ArrowLeft'], ['kb.g.nav', 'kb.forward', 'Alt+ArrowRight'], ['kb.g.nav', 'kb.reload', 'Ctrl+KeyR'], ['kb.g.nav', 'kb.hardReload', 'Ctrl+Shift+KeyR'], ['kb.g.nav', 'kb.stop', 'Escape'], ['kb.g.nav', 'kb.address', 'Ctrl+KeyL'],
  ['kb.g.find', 'kb.find', 'Ctrl+KeyF'], ['kb.g.zoom', 'kb.zoomIn', 'Ctrl+Equal'], ['kb.g.zoom', 'kb.zoomOut', 'Ctrl+Minus'], ['kb.g.zoom', 'kb.zoomReset', 'Ctrl+Digit0'], ['kb.g.downloads', 'kb.downloads', 'Ctrl+KeyJ'],
]
function bridgeStub() {
  const lines = FACTORY_STUBS.map(([group, nameText, zz], i) => ({ uid: 'stub' + i, group, nameText, shortcut: zz, factory: zz, ownThing: false, fix: false }))
  return {
    stub: true,
    hotkeysCall: async () => lines.map((ss) => ({ ...ss })),
    hotkeySetCall: async (uid, ss) => {
      const rr = lines.find((x) => x.uid === uid); if (!rr) return { error: 'forbidden' }
      const newThing = ss === null ? rr.factory : ss
      const who = newThing && lines.find((x) => x.uid !== uid && x.shortcut === newThing)
      if (who) return { error: 'taken', byWhom: who.uid }
      rr.shortcut = newThing; rr.ownThing = newThing !== rr.factory; return { ok: true }
    },
    hotkeysResetCall: async () => { for (const rr of lines) { rr.shortcut = rr.factory; rr.ownThing = false } },
  }
}
const SOURCE = () => (typeof bridge.hotkeysCall === 'function' ? bridge : (S.keyStub ??= bridgeStub()))

// ---------- what can be assigned ----------
// Returns a dictionary key with the refusal reason or '' (allowed). main checks the same itself; this is needed to tell the user before going to it.
function whyNot(ss) {
  const ch = ss.split('+'), code = ch[ch.length - 1], mod = new Set(ch.slice(0, -1))
  if (mod.has('Meta') || mod.has('Win')) return 'kb.no.system'
  const ff = /^F([1-9]|1[0-2])$/.test(code)
  if (!mod.has('Ctrl') && !mod.has('Alt') && !ff) return 'kb.no.bare' // a single key and Shift+key are text typing
  if (mod.has('Alt') && !mod.has('Ctrl') && !mod.has('Shift') && code === 'F4') return 'kb.no.system'
  if (mod.has('Ctrl') && mod.has('Alt') && (code === 'Delete' || code === 'Backspace')) return 'kb.no.system'
  if (mod.has('Ctrl') && mod.has('Shift') && code === 'Escape') return 'kb.no.system'
  if (mod.has('Alt') && !mod.has('Ctrl') && (code === 'Tab' || code === 'Escape')) return 'kb.no.system'
  if (mod.has('Ctrl') && !mod.has('Alt') && !mod.has('Shift') && ['KeyC', 'KeyV', 'KeyX', 'KeyA', 'KeyZ', 'KeyY'].includes(code)) return 'kb.no.edit' // needed by input fields
  return ''
}
// On macOS Cmd plays the role of Ctrl (main/hotkeys.ts does the same), and the caps show the Mac symbols.
const MAC = /Mac/i.test(navigator.platform)
const MAC_CAPS = { Ctrl: '⌘', Alt: '⌥', Shift: '⇧' }
function fromEvent(e) {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null // a single modifier key is not yet a combination
  const ch = []
  if (e.metaKey && !MAC) ch.push('Meta'); if (e.ctrlKey || (MAC && e.metaKey)) ch.push('Ctrl'); if (e.altKey) ch.push('Alt'); if (e.shiftKey) ch.push('Shift')
  return [...ch, e.code].join('+')
}
function key2(tt) {
  const k = makeEl('kbd', 'key')
  if (ARROWS[tt]) { k.append(svg(ARROWS[tt], 12, 2.2)); k.setAttribute('aria-label', tt) }
  else k.textContent = MAC && MAC_CAPS[tt] ? MAC_CAPS[tt] : MODIFIERS.includes(tt) || tt === 'Meta' ? (tt === 'Meta' ? 'Win' : tt) : /^Key[A-Z]$/.test(tt) ? tt.slice(3) : /^Digit\d$/.test(tt) ? tt.slice(5) : /^Numpad\d$/.test(tt) ? 'Num ' + tt.slice(6) : CODE_LABELS[tt] ?? tt
  return k
}
const showShortcut = (ss) => { const rr = makeEl('span', 'hotkeys-row'); (ss ? ss.split('+') : []).forEach((tt) => rr.append(key2(tt))); return rr }

// ---------- screen ----------
const SECTION_HOTKEYS = {
  header2: tr('kb.title'), under: () => tr('kb.sub'),
  async prepare() { S.keyRows = await SOURCE().hotkeysCall() },
  bodyData() {
    const source = SOURCE(); let lines = S.keyRows || []
    const nameText = (uid) => { const ss = lines.find((x) => x.uid === uid); return ss ? tr(ss.nameText) : uid }
    const search = makeEl('input', 'field'); search.placeholder = tr('kb.search'); search.value = S.keyRequest || ''; search.style.cssText = 'width:100%;margin-bottom:6px'; search.spellcheck = false
    const list = makeEl('div'), bottom = makeEl('div')
    let catches = null, catchesId = null // captureId is the row in "press a combination" mode; capture are its live nodes, updated on every drawing
    const refreshData = async () => { S.keyRows = lines = await source.hotkeysCall(); paint2() }
    function stopCatching() { if (!catchesId) return; document.removeEventListener('keydown', pressed, true); catches = null; catchesId = null; S.keysCatching = null }
    // Esc cancels, Backspace removes, anything else is a candidate: we show it AT ONCE, check, say what is taken and by what
    async function pressed(e) {
      e.preventDefault(); e.stopPropagation()
      if (!catches) return
      const bb = !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey
      if (e.key === 'Escape' && bb) { stopCatching(); paint2(); return }
      if (e.key === 'Backspace' && bb) { stopCatching(); await source.hotkeySetCall(catches?.uid ?? S.keyTarget, ''); await refreshData(); return }
      const ss = fromEvent(e)
      if (!ss) { catches.cell.replaceChildren(showShortcut([(e.ctrlKey || (MAC && e.metaKey)) && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean).join('+'))); return }
      const uid = catches.uid
      catches.cell.replaceChildren(showShortcut(ss)) // the pressed one is visible at once, before saving
      const ban = whyNot(ss)
      if (ban) { catches.message.textContent = tr(ban); catches.message.style.color = 'var(--danger)'; return }
      const rr = await source.hotkeySetCall(uid, ss)
      if (rr.ok) { stopCatching(); await refreshData(); return }
      if (rr.error === 'taken') {
        const byWhom = rr.byWhom
        catches.message.style.color = 'var(--text)'; catches.message.replaceChildren(tr('kb.taken', { name: nameText(byWhom) }), ' ')
        catches.message.append(button(tr('kb.take'), async () => {
          stopCatching(); await source.hotkeySetCall(byWhom, ''); await source.hotkeySetCall(uid, ss); await refreshData()
        }, 'choice'))
        return
      }
      catches.message.textContent = tr('kb.no.system'); catches.message.style.color = 'var(--danger)'
    }
    function paint2() {
      list.replaceChildren(); bottom.replaceChildren(); catches = null
      const zz = (S.keyRequest || '').trim().toLowerCase()
      let has = false
      const groups = [...new Set(lines.map((rr) => rr.group))]
      for (const gg of groups) {
        const visible = lines.filter((rr) => rr.group === gg && (!zz || tr(rr.nameText).toLowerCase().includes(zz) || (rr.shortcut || '').toLowerCase().includes(zz)))
        if (!visible.length) continue
        has = true
        list.append(block(tr(gg), '', ...visible.map((rr) => {
          const cell = makeEl('div', 'hotkeys'), message = makeEl('div', 'status')
          cell.append(showShortcut(rr.shortcut))
          // A non-editable row: shown on a par with the rest, but without capture, without "reset" and without the hand cursor.
          // There are exactly as many as are hard-coded (the tab number in the key itself, Esc by situation, the wheel).
          if (rr.fix) {
            const ctrl = makeEl('div', 'hotkeys-controls'); ctrl.append(cell)
            const row = line(tr(rr.nameText), tr('kb.fixed'), ctrl)
            row.classList.add('hotkeys-row', 'fixed')
            const wrapper = makeEl('div', 'hotkeys-wrapper'); wrapper.append(row); return wrapper
          }
          // the "back to factory" slot is always there (hidden by visibility) so the row does not change width and height on a state change
          const giveBack = makeEl('button', 'restore'); giveBack.type = 'button'; giveBack.setAttribute('aria-label', tr('common.reset')); giveBack.dataset.tip = tr('common.reset')
          giveBack.append(svg(ICON2.giveBack, 14, 2)); giveBack.classList.toggle('hide', !rr.ownThing); giveBack.tabIndex = rr.ownThing ? 0 : -1
          giveBack.onclick = async (e) => { e.stopPropagation(); await source.hotkeySetCall(rr.uid, null); await refreshData() }
          const ctrl = makeEl('div', 'hotkeys-controls'); ctrl.append(cell, giveBack)
          const row = line(tr(rr.nameText), '', ctrl)
          row.classList.add('hotkeys-row'); if (rr.fix) row.classList.add('fixed'); else { row.tabIndex = 0; row.setAttribute('role', 'button') } // "fixed" means not subject to reassignment: we only show
          if (catchesId === rr.uid) { row.classList.add('capture'); cell.replaceChildren(makeEl('span', 'hotkeys-ili', tr('kb.capture'))); message.textContent = tr('kb.captureHint'); catches = { uid: rr.uid, cell, message } }
          const launch = () => { if (catchesId === rr.uid) return; stopCatching(); catchesId = rr.uid; S.keyTarget = rr.uid; S.keysCatching = () => { stopCatching(); paint2() }; document.addEventListener('keydown', pressed, true); paint2() }
          if (!rr.fix) row.addEventListener('click', (e) => { if (e.target.closest('button')) return; launch() })
          if (!rr.fix) row.addEventListener('keydown', (e) => { if (!catches && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); launch() } })
          const wrapper = makeEl('div', 'hotkeys-wrapper'); wrapper.append(row, message); return wrapper
        })))
      }
      if (!has) list.append(makeEl('div', 'empty', tr('common.nothing')))
      const changed2 = lines.some((rr) => rr.ownThing && !rr.fix)
      const reset = button(tr('kb.resetAll'), async () => { stopCatching(); await source.hotkeysResetCall(); await refreshData() }, 'choice'); reset.disabled = !changed2
      bottom.append(line('', '', reset))
    }
    search.addEventListener('input', () => { S.keyRequest = search.value; stopCatching(); paint2() })
    paint2()
    return [block('', tr('kb.hintEdit') + (source.stub ? ' ' + tr('kb.stub') : ''), search), list, bottom]
  },
}
