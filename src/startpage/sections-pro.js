// The "Pro" section of general settings: the license state, key entry and purchase (plan.md 8, 8c). A separate file: attached with one
// line in settings.html after sections-app.js and takes the place of the pro section (the last line of this file).
//
// The page decides nothing and knows nothing: the key is checked by main, the order is stored by main, main puts it on the clipboard. A ready
// conclusion arrives here. The reason is simple: a page can be tampered with, main cannot.
//
// The section does not go to the network by itself: until the user presses "Choose a payment method", not a single request goes to the purchase server. If they opened
// settings to look, nobody learned of it. One exception: an already created order, we ask for its state once a minute
// while the section is on screen.
{ const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'pro.css'; document.head.append(l) }

const PRO = { faces: null, shown2: null, menu: null, plan: '', way: '', typing: '', result: null, networkId: '', busy2: false, cancel: false, timer: 0, tickNow: 0, remaining: null }
const PRO_ICON = { backup: 'M9 9h11v11H9zM5 15V4h11', insertion: 'M8 5h8v3H8zM6 6.5H5v14h14v-14h-1M12 11v6M9 14l3 3 3-3' }

const proDate = (ms) => new Date(ms).toLocaleDateString(window.__silasLanguage, { day: 'numeric', month: 'long', year: 'numeric' })
const proMoment = (ms) => new Date(ms).toLocaleString(window.__silasLanguage, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
const proRemaining = (until) => { const mm = Math.max(0, Math.floor((until - Date.now()) / 60000)); return tr('pro.ord.left', { h: Math.floor(mm / 60), m: mm % 60 }) }
const proWaiting = (zz) => !!zz && (zz.status === 'zhdet' || zz.status === 'oplachena' || zz.status === 'prosrochena')

// Once every half minute we update "remaining" in place (without a redraw: it would replay the block entrance), once a minute we ask
// about the order. A redraw only when something really changed. The overlay is closed or another section is open: we stay silent.
function proTick() {
  if (S.section !== 'pro' || document.hidden) return
  const zz = PRO.shown2 && PRO.shown2.purchaseOrder
  if (PRO.remaining && zz) PRO.remaining.textContent = proRemaining(zz.until)
  if (++PRO.tickNow % 2 === 0 && proWaiting(zz) && !PRO.busy2) void proAsk(false)
}
async function proAsk(explicit) {
  const was = PRO.shown2 && PRO.shown2.purchaseOrder ? PRO.shown2.purchaseOrder.status : ''
  if (explicit) { PRO.busy2 = true; await refresh() }
  const pp = await bridge.proCheckCall()
  PRO.busy2 = false
  // A background poll stays silent about a connection error: the user pressed nothing, and "no connection" once a minute is noise. An explicit check speaks.
  const networkId = explicit ? pp.error || '' : PRO.networkId
  const became = pp.purchaseOrder ? pp.purchaseOrder.status : ''
  if (S.section !== 'pro') return
  if (explicit || became !== was || networkId !== PRO.networkId) { PRO.networkId = networkId; await refresh() }
}

function proCopy2(what, signature) {
  const b = button('', async () => {
    if (!(await bridge.proCopyCall(what))) return
    tt.textContent = tr('pro.ord.copied'); setTimeout(() => { tt.textContent = signature }, 1500)
  }, 'choice')
  const tt = makeEl('span', '', signature)
  b.append(svg(PRO_ICON.backup, 13, 1.7), tt)
  return b
}

// The address QR: the matrix was computed by main, here we only draw it as one outline. There are no outside pictures and cannot be (CSP: img-src without network)
function proQr(lines) {
  const n = lines.length, wrapper = makeEl('div', 'pro-qr')
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  let d = ''
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (lines[r][c] === '1') d += `M${c} ${r}h1v1h-1z`
  s.setAttribute('viewBox', `0 0 ${n} ${n}`); s.setAttribute('shape-rendering', 'crispEdges'); s.setAttribute('role', 'img'); s.setAttribute('aria-label', tr('pro.ord.qr'))
  p.setAttribute('d', d); p.setAttribute('fill', 'currentColor'); s.append(p); wrapper.append(s)
  return wrapper
}

function proLicenseCall() {
  const ll = PRO.faces
  const plan = makeEl('div', 'value', ll.status === 'pro' ? tr('pro.lic.until', { date: proDate(ll.until) }) : ll.status === 'expired' ? tr('pro.lic.was', { date: proDate(ll.until) }) : tr('pro.lic.free'))
  const children = [line(tr('pro.lic.status'), ll.status === 'expired' ? tr('pro.lic.wasNote') : '', plan)]
  if (ll.strangeDate) children.push(makeEl('p', 'pro-note', tr('pro.lic.clock')))
  if (!ll.hasCheck) { children.push(makeEl('p', 'pro-note', tr('pro.lic.nocheck'))); return block(tr('pro.lic.title'), tr('pro.lic.body'), children) }

  const result = makeEl('div', 'pro-total'); result.setAttribute('role', 'status')
  const show = (rr) => {
    result.className = 'pro-total' + (rr && 'error' in rr ? ' trouble' : '')
    result.textContent = !rr ? '' : 'ok' in rr ? tr('pro.key.ok', { date: proDate(rr.until) }) : 'empty' in rr ? tr('pro.key.empty') : tr('pro.err.' + rr.error, { date: rr.until ? proDate(rr.until) : '' })
  }
  const inputEl = makeEl('input', 'field pro-kluch'); inputEl.value = PRO.typing; inputEl.placeholder = 'SILAS-…'; inputEl.spellcheck = false; inputEl.autocomplete = 'off'; inputEl.maxLength = 400
  inputEl.setAttribute('aria-label', tr('pro.key.name'))
  const applyIt = button(tr('pro.key.apply'), async () => {
    applyIt.disabled = true
    const rr = await bridge.proKeyCall(PRO.typing)
    PRO.result = rr
    if ('ok' in rr) { PRO.typing = ''; await refresh(); return }
    show(rr); applyIt.disabled = false; inputEl.select()
  }, 'main'); applyIt.disabled = !PRO.typing.trim()
  inputEl.addEventListener('input', () => { PRO.typing = inputEl.value; PRO.result = null; show(null); applyIt.disabled = !inputEl.value.trim() })
  inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !applyIt.disabled) applyIt.click() })
  const paste = button('', async () => {
    const tt = await bridge.proPasteCall()
    if (!tt) { show({ empty: true }); return }
    inputEl.value = PRO.typing = tt; PRO.result = null; show(null); applyIt.disabled = false; inputEl.focus()
  }, 'choice'); paste.append(svg(PRO_ICON.insertion, 13, 1.7), tr('pro.key.paste'))
  const row = makeEl('div', 'password'); row.append(inputEl, paste, applyIt)
  show(PRO.result)
  children.push(line(tr('pro.key.name'), tr('pro.key.hint'), row), result)
  // Decided 2026-11-21: the code is open ENTIRELY, the Pro check is an honest flag visible in the source. We do not hide it,
  // and we must tell the user about it ourselves, rather than have them find it in the code. This is the same honesty as in the section
  // "what we cannot do": a privacy browser is caught lying once and forever.
  children.push(makeEl('p', 'pro-note', tr('pro.lic.open')))
  return block(tr('pro.lic.title'), tr('pro.lic.body'), children)
}

function proOrder2(zz) {
  const kk = makeEl('div', 'pro-zayavka'), info = makeEl('div', 'pro-info')
  const header = makeEl('div', 'pro-header'); header.append(makeEl('b', '', tr('pro.ord.pay', { asset: zz.signature, net: zz.networkId })), makeEl('span', 'status', tr('pro.ord.days', { days: zz.days })))
  info.append(header)
  PRO.remaining = null
  if (zz.status === 'zhdet') {
    const address = makeEl('div', 'pro-address', zz.address), sum = makeEl('div', 'pro-summa'); sum.append(makeEl('b', '', zz.sum), makeEl('span', '', zz.signature))
    const field = (nameText, val, btn) => { const rr = makeEl('div', 'pro-field'), ll = makeEl('div', 'pro-left'); ll.append(makeEl('div', 'pro-mark', nameText), val); rr.append(ll, btn); return rr }
    // The amount stands first and larger than the address: retyping it by hand from a phone is the main source of transfers that cannot be identified later
    info.append(field(tr('pro.ord.sum'), sum, proCopy2('summa', tr('pro.ord.copy'))), field(tr('pro.ord.addr'), address, proCopy2('address', tr('pro.ord.copy'))),
      makeEl('p', 'pro-important', tr('pro.ord.exact')), makeEl('p', 'pro-note', tr('pro.ord.onlyNet', { asset: zz.signature, net: zz.networkId })))
    const term = makeEl('p', 'pro-note', tr('pro.ord.until', { date: proMoment(zz.until) }) + ' · '); PRO.remaining = makeEl('span', '', proRemaining(zz.until)); term.append(PRO.remaining)
    info.append(term)
    kk.append(proQr(zz.qr))
  }
  const st = makeEl('div', 'pro-state ' + zz.status); st.setAttribute('role', 'status')
  const keyErr = zz.status === 'vydana' && zz.keyError
  st.append(makeEl('i', 'pro-dot'), makeEl('b', '', tr('pro.st.' + zz.status)))
  const hintText = keyErr ? tr('pro.st.vydanaErr') + ' ' + tr('pro.err.' + zz.keyError, { date: '' }) : zz.status === 'zhdet' || zz.status === 'oplachena' || zz.status === 'prosrochena' ? tr('pro.st.' + zz.status + 'Note') : ''
  info.append(st); if (hintText) info.append(makeEl('p', 'pro-note', hintText))
  info.append(makeEl('p', 'pro-note', tr(zz.throughProxy ? 'pro.ord.viaProxy' : 'pro.ord.direct')))
  if (PRO.networkId) info.append(makeEl('p', 'pro-total trouble', tr('pro.net.' + PRO.networkId)))

  const buttons = makeEl('div', 'pro-buttons')
  const forget = async () => { PRO.cancel = false; PRO.networkId = ''; PRO.shown2 = await bridge.proForgetCall(); await refresh() }
  if (PRO.cancel) {
    info.append(makeEl('p', 'pro-important', tr('pro.ord.cancelWarn')))
    buttons.append(button(tr('pro.ord.keep'), () => { PRO.cancel = false; refresh() }, 'choice'), button(tr('pro.ord.cancelSure'), forget, 'danger'))
  } else {
    if (keyErr) buttons.append(proCopy2('kluch', tr('pro.ord.copyKey')))
    if (proWaiting(zz)) { const b = button(tr(PRO.busy2 ? 'pro.buy.loading' : 'pro.ord.check'), () => proAsk(true), 'choice'); b.disabled = PRO.busy2; buttons.append(b) }
    // A paid order cannot be cancelled: the key will come for it. A waiting one only via "sure?", an expired and cancelled one we simply remove
    if (zz.status === 'zhdet') buttons.append(button(tr('pro.ord.cancel'), () => { PRO.cancel = true; refresh() }, 'choice'))
    else if (zz.status !== 'oplachena') buttons.append(button(tr('pro.ord.new'), zz.status === 'prosrochena' ? () => { PRO.cancel = true; refresh() } : forget, 'choice'))
  }
  info.append(buttons); kk.append(info)
  return kk
}

function proChoice() {
  const mm = PRO.menu
  if (!mm.plans.some((tt) => tt.id === PRO.plan)) PRO.plan = mm.plans[0].id
  const key = (ss) => ss.asset + ':' + ss.network
  if (!mm.methods.some((ss) => key(ss) === PRO.way)) PRO.way = key(mm.methods[0])
  const price = (cc) => (cc % 100 ? (cc / 100).toFixed(2) : String(cc / 100))
  // First the coin, then its networks. In one row the "coin . network" pairs are unreadable: there are already nine, and the user chooses
  // not from coins but from a jumble.
  let coin = (mm.methods.find((ss) => key(ss) === PRO.way) ?? mm.methods[0]).asset
  // IMPORTANT: the plates are redrawn IN PLACE, without a general refresh(). A full rebuild of the section replays the entrance
  // animation, and choosing a coin looks like the whole screen blinking. Motion stays with the buttons, the choice is instant.
  const row = () => makeEl('div', 'pro-plates')
  const flag = (rr, currentOne2) => { for (const b of rr.children) b.setAttribute('aria-pressed', String(b.dataset.v === currentOne2)) }
  const plate = (v, tt, on2) => { const b = button(tt, () => on2(v), 'pro-plate'); b.dataset.v = v; return b }

  // The term is read in months, not days: "180 d." the user divides in their head, and "6 mo." they do not. A year is a separate word, because
  // "12 mo." and "365 d." are equally off the mark. Days stay as a fallback: the server may give a term that does not fit into months.
  const termCaption = (tt) => {
    if (tt.days === 365 || tt.days === 366) return tr('pro.buy.planYr', { price: price(tt.cents) })
    const month = tt.days / 30
    return Number.isInteger(month) ? tr('pro.buy.planMo', { n: month, price: price(tt.cents) }) : tr('pro.buy.planItem', { days: tt.days, price: price(tt.cents) })
  }
  // The price per month is nearby, dim: without it the benefit of a long plan is computed in the head, which means not computed. We show it only
  // where it adds something: for the monthly plan it would be the same number a second time.
  const perMonthLabel = (tt) => (tt.days < 60 ? '' : tr('pro.buy.perMo', { price: price(Math.round((tt.cents * 30) / tt.days)) }))

  const plansRow = row(), coinsRow = row(), networksRow = row()
  plansRow.append(...mm.plans.map((tt) => {
    const b = plate(tt.id, termCaption(tt), (v) => { PRO.plan = v; flag(plansRow, PRO.plan) })
    const perMonth = perMonthLabel(tt)
    if (perMonth) b.append(makeEl('i', 'pro-per', perMonth))
    return b
  }))
  flag(plansRow, PRO.plan)

  const coinNetworks = () => mm.methods.filter((ss) => ss.asset === coin)
  const drawNetworks = () => {
    networksRow.replaceChildren(...coinNetworks().map((ss) => plate(key(ss), ss.networkId, (v) => { PRO.way = v; flag(networksRow, PRO.way) })))
    flag(networksRow, PRO.way)
  }
  coinsRow.append(...[...new Map(mm.methods.map((ss) => [ss.asset, ss.signature]))].map(([a, signature]) => plate(a, signature, (v) => {
    if (v === coin) return
    coin = v
    const firstOne = coinNetworks()[0]
    if (firstOne) PRO.way = key(firstOne) // a new coin has its own first network, otherwise the method from the previous one would remain
    flag(coinsRow, coin)
    drawNetworks()
  })))
  flag(coinsRow, coin)
  drawNetworks()
  const create = button(tr(PRO.busy2 ? 'pro.buy.loading' : 'pro.buy.create'), async () => {
    const [asset, network] = PRO.way.split(':')
    PRO.busy2 = true; PRO.networkId = ''; await refresh()
    const pp = await bridge.proCreateCall(asset, network, PRO.plan)
    PRO.busy2 = false; PRO.networkId = pp.error || ''; PRO.shown2 = pp
    await refresh()
  }, 'main'); create.disabled = PRO.busy2
  return [
    line(tr('pro.buy.plan'), '', plansRow),
    makeEl('div', 'pro-mark', tr('pro.buy.coin')),
    coinsRow,
    makeEl('div', 'pro-mark', tr('pro.buy.net')),
    networksRow,
    makeEl('p', 'pro-note', tr('pro.buy.sumNote') + ' ' + tr('pro.buy.what')),
    PRO.networkId ? makeEl('p', 'pro-total trouble', tr('pro.net.' + PRO.networkId)) : null,
    (() => { const rr = makeEl('div', 'pro-buttons'); rr.append(create); return rr })(),
  ]
}

function proPurchaseCall() {
  const pp = PRO.shown2, header2 = tr(PRO.faces.status === 'pro' ? 'pro.buy.titleMore' : 'pro.buy.title')
  if (pp.purchaseOrder) return block(header2, '', proOrder2(pp.purchaseOrder))
  if (!pp.configuredOk) return block(header2, tr('pro.buy.off'))
  if (PRO.menu) return block(header2, tr('pro.buy.body'), proChoice())
  const begin2 = button(tr(PRO.busy2 ? 'pro.buy.loading' : 'pro.buy.start'), async () => {
    PRO.busy2 = true; PRO.networkId = ''; await refresh()
    const rr = await bridge.proMenuCall()
    PRO.busy2 = false
    if ('ok' in rr) PRO.menu = rr.ok; else PRO.networkId = rr.error
    await refresh()
  }, 'main'); begin2.disabled = PRO.busy2
  const rr = makeEl('div', 'pro-buttons'); rr.append(begin2)
  return block(header2, tr('pro.buy.body'), PRO.networkId ? makeEl('p', 'pro-total trouble', tr('pro.net.' + PRO.networkId)) : null, rr)
}

// ---- VPN: own WireGuard configs. The tunnel is brought up by an installed WireGuard client (Windows will not let you do it
// from an ordinary process), while the private key from the config does not come to this page at all: only the name and node address.
function proVpn() {
  const vv = PRO.vpn || { pro: false, client: '', list: [] }
  const status = makeEl('div', 'status', PRO.vpnStatus || '')
  const tell = (tt) => { PRO.vpnStatus = tt; status.textContent = tt }

  const nameText = makeEl('input', 'field'); nameText.placeholder = tr('vpn.namePh'); nameText.maxLength = 32; nameText.style.width = '160px'
  nameText.value = PRO.vpnName2 || ''; nameText.oninput = () => (PRO.vpnName2 = nameText.value)
  const field = makeEl('textarea', 'field'); field.rows = 5; field.spellcheck = false; field.placeholder = tr('vpn.confPh')
  field.value = PRO.vpnConfig || ''; field.oninput = () => (PRO.vpnConfig = field.value)
  const add = button(tr('vpn.add'), async (e) => {
    e.currentTarget.disabled = true
    const rr = await bridge.vpnAddCall(PRO.vpnName2 || '', PRO.vpnConfig || '')
    if (rr.ok) { PRO.vpnName2 = ''; PRO.vpnConfig = '' }
    PRO.vpnStatus = rr.ok ? tr('vpn.added') : (rr.error || '')
    PRO.vpn = await bridge.vpnListCall()
    await refresh()
  }, 'main')

  // The "enable/disable" button is gone here, and that is not a simplification: the tunnel is no longer system-wide, it comes up
  // INSIDE the profile that chose it (profile settings -> Network and proxy), and goes down with its last tab.
  // An "enable" button in the shared list would mean "for the whole machine", exactly what we moved away from.
  const lines = vv.list.map((zz) => {
    const ctrl = makeEl('div', 'password')
    const hh = makeEl('button', 'cross'); hh.type = 'button'; hh.title = tr('vpn.remove'); hh.append(svg('m6 6 12 12M18 6 6 18', 13))
    hh.onclick = async () => { await bridge.vpnRemoveCall(zz.nameText); PRO.vpn = await bridge.vpnListCall(); PRO.vpnStatus = ''; await refresh() }
    ctrl.append(makeEl('div', 'value ' + (zz.enabled ? 'ok' : ''), tr(zz.enabled ? 'vpn.inUse' : 'vpn.idle')), hh)
    const under = [zz.node, zz.address, zz.dns ? 'DNS ' + zz.dns : ''].filter(Boolean).join(' · ')
    return line(zz.nameText, under, ctrl)
  })

  return block(tr('vpn.title'), tr('vpn.body'),
    line(tr('vpn.client'), vv.client ? tr('vpn.helperOk') : tr('vpn.helperNo'), makeEl('div', 'value ' + (vv.client ? 'ok' : 'trouble'), tr(vv.client ? 'vpn.clientOk' : 'vpn.clientNo'))),
    ...(vv.pro ? [] : [line('', '', makeEl('span', 'value', tr('vpn.needPro')))]),
    ...(lines.length ? lines : [makeEl('div', 'empty', tr('vpn.empty'))]),
    line(tr('vpn.addRow'), tr('vpn.addHint'), nameText, add),
    field, status)
}

// ---- Scenarios: your own JS in your own page, on a button. There are deliberately no schedules (see main/scripts.ts): a script
// that starts by itself is a bot, and sites catch not a "script" but inhuman regularity.
function proScripts() {
  const list = PRO.scriptsList2 || []
  const status = makeEl('div', 'status', PRO.scriptStatus || '')

  const nameText = makeEl('input', 'field'); nameText.placeholder = tr('scr.namePh'); nameText.maxLength = 40; nameText.style.width = '170px'
  nameText.value = PRO.scriptName || ''; nameText.oninput = () => (PRO.scriptName = nameText.value)
  const code = makeEl('textarea', 'field'); code.rows = 5; code.spellcheck = false; code.placeholder = tr('scr.codePh')
  code.value = PRO.scriptCode || ''; code.oninput = () => (PRO.scriptCode = code.value)
  const save = button(tr('scr.save'), async (e) => {
    e.currentTarget.disabled = true
    const rr = await bridge.saveScript(PRO.scriptName || '', PRO.scriptCode || '')
    PRO.scriptStatus = rr.ok ? tr('scr.saved') : (rr.error || '')
    if (rr.ok) { PRO.scriptName = ''; PRO.scriptCode = '' }
    PRO.scriptsList2 = await bridge.scripts()
    await refresh()
  }, 'main')

  const lines = list.map((ss) => {
    const ctrl = makeEl('div', 'password')
    ctrl.append(button(tr('scr.run'), async (e) => {
      e.currentTarget.disabled = true
      const rr = await bridge.runScriptCall(ss.nameText)
      PRO.scriptStatus = rr.ok ? tr('scr.ran', { reply: String(rr.reply ?? '').slice(0, 120) }) : (rr.error || '')
      await refresh()
    }, 'choice'))
    ctrl.append(button(tr('scr.edit'), async () => { PRO.scriptName = ss.nameText; PRO.scriptCode = ss.code; PRO.scriptStatus = ''; await refresh() }, 'choice'))
    const hh = makeEl('button', 'cross'); hh.type = 'button'; hh.title = tr('scr.remove'); hh.append(svg('m6 6 12 12M18 6 6 18', 13))
    hh.onclick = async () => { await bridge.removeScript(ss.nameText); PRO.scriptsList2 = await bridge.scripts(); PRO.scriptStatus = ''; await refresh() }
    ctrl.append(hh)
    return line(ss.nameText, tr('scr.size', { n: String(ss.code.length) }), ctrl)
  })

  const write = button(tr('scr.record'), async (e) => {
    e.currentTarget.disabled = true
    const rr = await bridge.startRecording()
    // It succeeded: settings close by themselves (main), and the user sees the page at once; an error stays here
    if (!rr.ok) { PRO.scriptStatus = rr.error || ''; await refresh() }
  }, 'main')

  return block(tr('scr.title'), tr('scr.body'),
    line(tr('scr.record'), tr('scr.recordHint'), write),
    ...(lines.length ? lines : [makeEl('div', 'empty', tr('scr.empty'))]),
    line(tr('scr.addRow'), tr('scr.addHint'), nameText, save),
    code, status)
}

// ---- Local API: NOT CDP. Our own small server on 127.0.0.1 with a token (main/api.ts also says why not CDP).
function proApi() {
  const aa = PRO.api || { enabled: false, port: 18422, token: '' }
  const status = makeEl('div', 'status', PRO.apiStatus || '')
  const port = makeEl('input', 'field'); port.type = 'number'; port.value = String(aa.port); port.style.width = '110px'
  port.min = '1025'; port.max = '65535'
  port.oninput = () => (PRO.apiPort = Number(port.value) || aa.port)

  const toggle = switchEl(aa.enabled, async (vv) => {
    const rr = await bridge.apiEnableCall(vv, PRO.apiPort || aa.port)
    PRO.apiStatus = rr.error || (vv ? tr('api.on', { port: String(rr.port ?? aa.port) }) : tr('api.off'))
    PRO.api = await bridge.apiStateCall()
    await refresh()
  })
  const token = makeEl('div', 'value', aa.token ? aa.token : '—')
  const copyIt = button(tr('api.copy'), async (e) => {
    if (!aa.token) return
    try { await navigator.clipboard.writeText(aa.token); tooltip(e.currentTarget, tr('api.copied')) } catch { /* the clipboard is unavailable */ }
  }, 'choice')
  const fresh = button(tr('api.newToken'), async () => {
    const rr = await bridge.apiTokenCall()
    PRO.apiStatus = rr.error || tr('api.tokenNew')
    PRO.api = await bridge.apiStateCall()
    await refresh()
  }, 'danger')
  const example = makeEl('p', 'description')
  example.style.cssText = 'color:var(--text);margin:0;font-family:var(--font-mono, monospace);font-size:var(--fs-11);white-space:pre-wrap'
  example.textContent = `curl -H "Authorization: Bearer ${aa.token || tr('spro.tokenPh')}" http://127.0.0.1:${aa.port}/profiles\n`
    + `curl -X POST -H "Authorization: Bearer ${aa.token || tr('spro.tokenPh')}" -H "Content-Type: application/json" -d "{\\"url\\":\\"https://example.org\\"}" http://127.0.0.1:${aa.port}/profil/1/tab`

  return block(tr('api.title'), tr('api.body'),
    line(tr('api.on.row'), tr('api.onHint'), port, toggle),
    line(tr('api.token'), tr('api.tokenHint'), token, copyIt, fresh),
    line(tr('api.howto'), '', makeEl('div', 'value', '')),
    example, status)
}

// ---- P2P chat on Nostr. The private key does not come here: the page sees only the npub, relays and messages.
// The main thing that must be on screen is the honest limit: the relay does not read the text, but SEES who writes to whom and when.
function proChat() {
  if (S.settings.features?.chat === false) return block(tr('chat.title'), tr('features.disabled'), button(tr('features.title'), () => open('features'), 'choice'))
  const ch = PRO.chat
  if (!ch) return null
  const status = makeEl('div', 'status', PRO.chatStatus || '')
  const tell = (tt) => { PRO.chatStatus = tt; status.textContent = tt }
  const reread = async () => { PRO.chat = await bridge.chatStateCall(); await refresh() }

  if (!ch.has) {
    const keyInput = makeEl('input', 'field'); keyInput.placeholder = tr('chat.nsecPh'); keyInput.style.width = '260px'
    keyInput.value = PRO.chatNsec || ''; keyInput.oninput = () => (PRO.chatNsec = keyInput.value)
    return block(tr('chat.title'), tr('chat.body'),
      line(tr('chat.newKey'), tr('chat.newKeyHint'), button(tr('chat.newKeyGo'), async () => {
        const rr = await bridge.chatKeyCall(); PRO.chatStatus = rr.ok ? tr('chat.keyMade') : (rr.error || ''); await reread()
      }, 'main')),
      line(tr('chat.haveKey'), tr('chat.haveKeyHint'), keyInput, button(tr('chat.haveKeyGo'), async () => {
        const rr = await bridge.chatKeyEnterCall(PRO.chatNsec || '')
        PRO.chatStatus = rr.ok ? tr('chat.keyTaken') : (rr.error || '')
        PRO.chatNsec = ''
        await reread()
      }, 'choice')),
      status)
  }

  // THE CORRESPONDENCE IS NO LONGER HERE. It moved to the side panel (the chat button in the header): two places for the same thing
  // are two places to fix, and the user does not understand which is real. Settings keep what belongs here:
  // the key, its export and relays.

  // Relays: a list with a connection checkbox, edited as a comma-separated string
  const relays = makeEl('input', 'field')
  relays.value = PRO.chatRelaysCall !== undefined ? PRO.chatRelaysCall : ch.relays.map((rr) => rr.address).join(', ')
  relays.oninput = () => (PRO.chatRelaysCall = relays.value)
  const setRelays = button(tr('chat.relaysSet'), async () => {
    await bridge.chatRelaysCall(String(PRO.chatRelaysCall ?? '').split(',').map((ss) => ss.trim()).filter(Boolean))
    PRO.chatRelaysCall = undefined
    tell(tr('chat.relaysDone'))
    await reread()
  }, 'choice')
  const live = ch.relays.filter((rr) => rr.connected).length

  const ownItem = makeEl('div', 'password')
  ownItem.append(makeEl('div', 'value', ch.npub.slice(0, 20) + '…'),
    button(tr('chat.copyNpub'), async (e) => { try { await navigator.clipboard.writeText(ch.npub); tooltip(e.currentTarget, tr('chat.copied')) } catch { /* the clipboard is unavailable */ } }, 'choice'),
    button(tr('chat.copyNsec'), async (e) => { const okFlag = await bridge.chatKeyCopyCall(); tooltip(e.currentTarget, tr(okFlag ? 'chat.nsecCopied' : 'chat.copyFail')) }, 'danger'))

  return block(tr('chat.title'), tr('chat.body'),
    line(tr('chat.me'), tr('chat.meHint'), ownItem),
    line(tr('chat.relays'), tr('chat.relaysHint', { n: String(live), total: String(ch.relays.length) }), relays, setRelays),
    line(tr('chat.wherePanel'), tr('chat.wherePanelHint'),
      button(tr('chat.clear'), async () => { await bridge.chatClearCall(); tell(tr('chat.cleared')); await reread() }, 'choice')),
    status)
}

const SECTION_PRO = {
  header2: 'Pro', under: () => tr('pro.sub'),
  async prepare() {
    const [ll, pp, vv, sk, api2, ch] = await Promise.all([bridge.proLicenseCall(), bridge.proPurchaseCall(), bridge.vpnListCall(), bridge.scripts(), bridge.apiStateCall(), bridge.chatStateCall()])
    // The order disappeared and Pro appeared: the key came and was applied by itself while the section was closed or between ticks
    PRO.faces = ll; PRO.shown2 = pp; PRO.vpn = vv; PRO.scriptsList2 = sk; PRO.api = api2; PRO.chat = ch
    // A new chat message: main says so, the page re-reads the conversation. We subscribe once
    if (!PRO.chatSubscription) { PRO.chatSubscription = true; bridge.onChatNew(async () => { PRO.chat = await bridge.chatStateCall(); if (S.section === 'pro') await refresh() }) }
    if (!pp.purchaseOrder) { PRO.cancel = false; PRO.remaining = null }
    if (!PRO.timer) PRO.timer = setInterval(proTick, 30000)
    // The section was opened with a live order: we ask at once, not in a minute: the user came exactly to find out whether the key has arrived
    if (proWaiting(pp.purchaseOrder) && Date.now() - (PRO.asked3 || 0) > 55000) { PRO.asked3 = Date.now(); setTimeout(() => { void proAsk(false) }, 0) }
  },
  bodyData() {
    // Without an active Pro the paid sections are NOT drawn at all: a form that answers "Pro needed" on every press looked like a plan that still works
    if (PRO.faces.status !== 'pro') return [proLicenseCall(), proPurchaseCall(), block(tr('pro.locked.title'), tr('pro.locked.body')), proFeatures()]
    return [
      proLicenseCall(),
      proPurchaseCall(),
      proVpn(),
      proScripts(),
      proApi(),
      proChat(),
      proFeatures(),
    ]
  },
}
APP_SECTIONS.pro = SECTION_PRO
