// The "Account" section of general settings: the Silas number, the plan, a place for the Pro key, number change, sign-out (plan.md 8b).
// The number appears on the page only on "Show" and disappears on "Hide"; copying and writing to a file is done by main, the page does not write the number to the
// clipboard or to disk. A number change is the same four steps as on first launch: first a warning, then the new number,
// then the last four digits; the old one stays in force until the new one is confirmed.
const POINTS = '•••• •••• •••• ••••'
const EYE_BALL = 'M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12zM12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z'
const SECTION_ACCOUNT = {
  header2: tr('acc.set.title'), under: () => tr('acc.set.sub'),
  async prepare() {
    S.faces = await bridge.proLicenseCall() // the plan is computed by the license (main/license.ts), not by the account
    S.silas = await bridge.silasStateCall() // the number and replacement mode are reset by open() in settings.js: refresh() calls prepare() on every redraw
    // The device list answers AT ONCE with what is known and updates in the background: waiting for the network here is not allowed: the section
    // is drawn only after prepare(), and the settings layer is removed if the page is silent for more than three seconds.
    const refreshDevices = S.deviceRefresh === true
    S.deviceRefresh = false
    try { S.devices = await bridge.devices(refreshDevices) } catch { S.devices = null }
    // A fresh list came from the relays: redraw. We subscribe once for the page's lifetime
    if (!S.deviceSubscription) { S.deviceSubscription = true; bridge.onDevices(async () => { if (S.section === 'account') await refresh() }) }
  },
  bodyData() {
    const aa = S.silas
    const inGroups = (nn) => nn.replace(/(\d{4})(?=\d)/g, '$1 ')
    const myColor = 'font-variant-numeric:tabular-nums;letter-spacing:.06em'
    const date = (ms) => new Date(ms).toLocaleDateString(window.__silasLanguage, { day: 'numeric', month: 'long', year: 'numeric' })
    const tooltip = (btn, text, initial) => { btn.textContent = text; setTimeout(() => { btn.textContent = initial }, 1500) }
    const copyOut = (what) => button(tr('acc.new.copy'), async (e) => { const target = e.currentTarget; await bridge.silasCopyCall(what); tooltip(target, tr('acc.new.copied'), tr('acc.new.copy')) }, 'choice')
    const toFile = (what) => button(tr('acc.new.save'), async (e) => { const target = e.currentTarget; if (await bridge.silasToFile(what) === 'ok') tooltip(target, tr('acc.new.saved'), tr('acc.new.save')) }, 'choice')

    // ---- number change: warning -> new number + four digits
    if (S.replacement === 'warn') {
      return [block(tr('acc.replace.title'), tr('acc.replace.body'), line('', '',
        button(tr('acc.back'), () => { S.replacement = null; refresh() }, 'choice'),
        button(tr('acc.replace.go'), async () => { S.replacement = { number: await bridge.silasCreateCall() }; refresh() }, 'danger')))]
    }
    if (S.replacement && S.replacement.number) {
      const nn = makeEl('div', 'value', inGroups(S.replacement.number)); nn.style.cssText = myColor + ';font-size: var(--fs-20);user-select:text'
      const err = makeEl('div', 'status'); err.style.color = 'var(--danger)'
      const inputEl = makeEl('input', 'field'); inputEl.inputMode = 'numeric'; inputEl.maxLength = 4; inputEl.placeholder = '0000'; inputEl.style.cssText = 'width:92px;text-align:center;' + myColor; inputEl.spellcheck = false; inputEl.autocomplete = 'off'
      const further = button(tr('acc.new.go'), async () => {
        const rr = await bridge.silasConfirmCall(inputEl.value)
        if ('error' in rr) { err.textContent = tr('acc.err.' + rr.error, { s: rr.wait2 ?? 0 }); inputEl.select(); return }
        S.replacement = null; await refresh()
      }, 'main'); further.disabled = true
      inputEl.addEventListener('input', () => { inputEl.value = inputEl.value.replace(/\D/g, '').slice(0, 4); err.textContent = ''; further.disabled = inputEl.value.length !== 4 })
      inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !further.disabled) further.click() })
      return [block(tr('acc.new.title'), tr('acc.new.warn'),
        line('', '', nn, copyOut('new'), toFile('new')),
        line(tr('acc.new.ask'), '', inputEl), err,
        line('', '', button(tr('acc.back'), () => { S.replacement = null; refresh() }, 'choice'), further))]
    }

    // ---- ordinary view
    const nn = makeEl('div', 'value', S.numberVisible ? inGroups(S.numberVisible) : POINTS); nn.style.cssText = myColor + ';font-size: var(--fs-16);min-width:190px' + (S.numberVisible ? ';user-select:text' : '')
    const eye = button('', async (e) => {
      S.numberVisible = S.numberVisible ? null : await bridge.silasNumberCall()
      await refresh()
    }, 'choice'); eye.prepend(svg(EYE_BALL, 14, 1.7)); eye.append(' ' + (S.numberVisible ? tr('acc.set.hide') : tr('acc.set.show'))); eye.style.cssText = 'display:inline-flex;align-items:center;gap:6px'
    const rightOne = makeEl('div', 'password'); rightOne.append(nn, eye, copyOut('current'), toFile('current'))
    rightOne.style.flexWrap = 'wrap'

    // Key entry and purchase live in the Pro section (sections-pro.js): here only the road there, so as not to keep two fields for one key
    const key = button(tr('acc.set.keyGo'), () => open('pro'), 'choice')

    // ---- account devices ----
    // This is ACCOUNTING, not a lock, and it says so: there is no verification server, the code is open. It protects against "the number was given to an acquaintance",
    // not against someone who edits the source. The list lies on Nostr relays under a key derived from the number.
    const uu = S.devices
    const when = (ms) => (ms ? new Date(ms).toLocaleString(window.__silasLanguage, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—')
    const devicesBlock = (() => {
      const status = makeEl('div', 'status', S.deviceStatus || '')
      if (!uu) return block(tr('devs.title'), tr('devs.body'), makeEl('div', 'empty', tr('devs.noLink')))
      // The list is still being read from relays: we show this in words, not emptiness, and do not hold up opening settings
      if (uu.running && !uu.list.length) return block(tr('devs.title'), tr('devs.body'), makeEl('div', 'empty', tr('devs.loading')))
      const lines = uu.list.map((dd) => {
        const rightOne = makeEl('div', 'password'); rightOne.style.flexWrap = 'wrap'
        if (dd.this2) {
          // You can sign your own device: in a list of five "DESKTOP-4F2K" says nothing
          const field = makeEl('input', 'field'); field.style.width = '160px'; field.spellcheck = false; field.autocomplete = 'off'
          field.value = S.deviceName2 !== undefined ? S.deviceName2 : dd.nameText
          field.oninput = () => (S.deviceName2 = field.value)
          rightOne.append(field, button(tr('devs.rename'), async () => {
            await bridge.setDeviceName(S.deviceName2 !== undefined ? S.deviceName2 : dd.nameText)
            S.deviceName2 = undefined
            S.deviceStatus = tr('devs.renamed')
            S.deviceRefresh = true
            await refresh()
          }, 'choice'))
        } else {
          rightOne.append(button(tr('devs.kick'), async () => {
            const rr = await bridge.kickDevice(dd.uid)
            S.deviceStatus = rr && rr.ok ? tr('devs.kicked') : tr((rr && rr.error) || 'devs.notSaved')
            await refresh()
          }, 'danger'))
        }
        return line(dd.nameText || tr('devs.noName'), tr('sacc.text', { os: dd.os, p1: tr('devs.seen'), p2: when(dd.seen), p3: dd.this2 ? ' · ' + tr('devs.this') : '' }), rightOne)
      })
      return block(tr('devs.title'), tr('devs.body'),
        line(tr('devs.count'), tr('devs.countHint'), makeEl('div', 'value' + (uu.list.length >= uu.limit ? ' trouble' : ''), tr('sacc.text2', { length: uu.list.length, limit: uu.limit }))),
        ...(lines.length ? lines : [makeEl('div', 'empty', tr('devs.empty'))]),
        status)
    })()

    return [
      block('', tr('acc.set.honest'),
        line(tr('acc.set.number'), tr('acc.set.numberHint'), rightOne),
        line(tr('acc.set.status'), '', makeEl('div', 'value', S.faces.status === 'pro' ? tr('acc.set.proUntil', { date: date(S.faces.until) }) : S.faces.status === 'expired' ? tr('pro.lic.was', { date: date(S.faces.until) }) : tr('acc.set.free'))),
        line(tr('acc.set.key'), tr('acc.set.keyHint'), key)),
      devicesBlock,
      block('', '', line(tr('acc.set.change'), tr('acc.set.changeHint'), button(tr('acc.set.change'), () => { S.replacement = 'warn'; refresh() }, 'danger'))),
      block('', '', line(tr('acc.set.out'), tr('acc.set.outHint'), button(tr('acc.set.out'), async () => { await bridge.silasSignOutCall() }, 'danger'))),
    ]
  },
}
