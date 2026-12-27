// The "All profiles" manager. The table is VIRTUALIZED: with a hundred profiles an ordinary list lags on scroll, so in the DOM there are
// only visible rows plus a margin (~25), the rest is a spacer height. Disk space is computed by main on demand and cached.
//
// ROW SELECTION AND BULK ACTIONS. The selection lives in S.selected (ids, not indexes): rows are virtualized, an index changes
// with filtering and sorting, while an id does not. "Select all" selects the FILTERED ones: the user first searches for "shops", then
// presses select all: they mean what was found, not a hundred profiles entirely.
// Deletion asks for confirmation right in the panel (not a dialog: a modal dialog in Electron hangs the process).
const S = {
  data: null, request: '', sorting: 'name', group: '*', chosenOne: new Set(), placeSpot: new Map(), startUp: 0, list: [],
  lib: [], lastOne: null, willConfirm: false, bulkGroup: '', bulkProxy: '', bulkStatus: '',
}
const HEIGHT = 54, RESERVE = 6
function markChanged() { /* search fields mark nothing */ }
const MODE2 = { privacy: tr('hdr.mode.privacy'), profiles: tr('hdr.mode.profiles') }
const STATE2 = { active: tr('man.active'), live: tr('man.live'), sleeping: tr('man.asleep') }

const size = (bb) => (bb == null ? '…' : bb < 1024 ? tr('man.0Kb') : bb < 1048576 ? tr('man.kb', { n: Math.round(bb / 1024) }) : bb < 1073741824 ? tr('man.mb', { n: (bb / 1048576).toFixed(1) }) : tr('man.gb', { n: (bb / 1073741824).toFixed(2) }))
const longAgo = (ms) => {
  if (!ms) return tr('man.neverOpened')
  const mm = Math.round((Date.now() - ms) / 60000)
  return mm < 1 ? tr('man.justNow') : mm < 60 ? tr('man.minAgo', { mm: mm }) : mm < 1440 ? tr('man.hAgo', { p1: Math.round(mm / 60) }) : tr('man.dAgo', { p1: Math.round(mm / 1440) })
}

function filterOut() {
  const q = S.request.trim().toLowerCase()
  let ss = S.data.lines.filter((p) => (S.group === '*' || (S.group === '' ? !p.group : p.group === S.group)) && (!q || p.name.toLowerCase().includes(q) || p.notes.toLowerCase().includes(q)))
  if (S.sorting === 'name') ss.sort((a, b) => a.name.localeCompare(b.name, 'ru'))
  else if (S.sorting === 'signIn') ss.sort((a, b) => b.lastSignIn - a.lastSignIn)
  else ss.sort((a, b) => (S.placeSpot.get(b.id) ?? -1) - (S.placeSpot.get(a.id) ?? -1))
  S.list = ss
}

function profileRow(p, i) {
  const rr = makeEl('div', 'm-row' + (S.chosenOne.has(p.id) ? ' on' : ''))
  rr.style.top = i * HEIGHT + 'px'; rr.dataset.id = p.id
  // The selection checkbox is its own button, not a click on the row: a click on a row already means "enter the profile"
  const gg = makeEl('button', 'm-check' + (S.chosenOne.has(p.id) ? ' on' : ''))
  gg.type = 'button'; gg.dataset.check = p.id
  gg.setAttribute('aria-label', tr('man.pick'))
  gg.setAttribute('aria-pressed', String(S.chosenOne.has(p.id)))
  if (S.chosenOne.has(p.id)) gg.append(svg('M5 13l4 4 10-10', 14, 2))
  gg.onclick = (e) => {
    e.stopPropagation()
    // Shift selects everything from the last mark to this one: this is how a dozen rows are selected, rather than clicking each
    if (e.shiftKey && S.lastOne != null) {
      const a = S.list.findIndex((x) => x.id === S.lastOne), b = S.list.findIndex((x) => x.id === p.id)
      if (a >= 0 && b >= 0) for (const hh of S.list.slice(Math.min(a, b), Math.max(a, b) + 1)) S.chosenOne.add(hh.id)
    } else if (S.chosenOne.has(p.id)) S.chosenOne.delete(p.id)
    else S.chosenOne.add(p.id)
    S.lastOne = p.id
    drawRows(); bottom()
  }
  const nameText = makeEl('div', 'm-name')
  const avatarEl = styleAvatar(makeEl('span', 'avatar'), p.mark, avatarUrl(S.data.avatarsUrl, p.avatar), 30)
  const tt = makeEl('div'); tt.style.minWidth = 0; tt.append(makeEl('div', 'nm', p.name), makeEl('div', 'gr', [p.group, longAgo(p.lastSignIn)].filter(Boolean).join(' · ')))
  nameText.append(avatarEl, tt)
  nameText.onclick = () => { bridge.managerSelectCall(p.id); O.closeSmoothly() } // enter the profile
  const st = makeEl('span', 'm-state ' + p.state, STATE2[p.state])
  const placeSpot = makeEl('div', 'dim', size(S.placeSpot.get(p.id))); placeSpot.dataset.m = p.id
  const dd = makeEl('div', 'm-actions')
  dd.append(
    button(tr('bk.s.light'), () => { bridge.profileSettings(p.id) }, 'choice'),
    ...(p.state === 'live' ? [button(tr('man.putSleep'), async () => { await bridge.managerSleepCall(p.id); await load() }, 'choice')] : []),
    button(tr('man.cache'), async (e) => { e.currentTarget.disabled = true; await bridge.managerCacheCall(p.id); S.placeSpot.delete(p.id); await load(); requestPlace() }, 'choice'),
  )
  rr.append(gg, nameText, makeEl('div', 'dim', MODE2[p.mode]), makeEl('div', 'dim', p.proxy || tr('man.noProxy')), makeEl('div', 'dim', String(p.tabs || '—')), st, placeSpot, dd)
  return rr
}

// We draw only the rows in the scroll window (+ a margin above and below)
function drawRows() {
  const ss = $('m-scroll'), total = S.list.length
  $('m-space').style.height = total * HEIGHT + 'px'
  const since = Math.max(0, Math.floor(ss.scrollTop / HEIGHT) - RESERVE)
  const until = Math.min(total, Math.ceil((ss.scrollTop + ss.clientHeight) / HEIGHT) + RESERVE)
  const nodes = []
  for (let i = since; i < until; i++) nodes.push(profileRow(S.list[i], i))
  if (!total) { const pp = makeEl('div', 'm-empty', tr('common.nothing')); pp.style.position = 'absolute'; pp.style.inset = '0'; nodes.push(pp) }
  $('m-space').replaceChildren(...nodes)
  window.Scrollbar?.refresh($('m-scroll')) // the spacer height changed: the thumb is recomputed by the FULL list length
}

// Space: first the visible rows, then the rest in pieces (for the summary and sorting). Cached by main (5 minutes)
let placeTimer = null, background = 0
function requestPlace() {
  clearTimeout(placeTimer)
  placeTimer = setTimeout(async () => {
    const ss = $('m-scroll')
    const since = Math.floor(ss.scrollTop / HEIGHT), until = Math.ceil((ss.scrollTop + ss.clientHeight) / HEIGHT)
    const visible = S.list.slice(since, until).map((p) => p.id).filter((id) => !S.placeSpot.has(id))
    if (visible.length) await acceptPlace(await bridge.managerPlaceCall(visible))
    const my = ++background
    const others = S.data.lines.map((p) => p.id).filter((id) => !S.placeSpot.has(id))
    for (let i = 0; i < others.length && my === background; i += 10) { await acceptPlace(await bridge.managerPlaceCall(others.slice(i, i + 10))); await new Promise((r) => setTimeout(r, 60)) }
  }, 150)
}
async function acceptPlace(rr) {
  for (const [id, bb] of Object.entries(rr)) S.placeSpot.set(+id, bb)
  for (const el of document.querySelectorAll('[data-m]')) el.textContent = size(S.placeSpot.get(+el.dataset.m))
  bottom()
  if (S.sorting === 'mesto') { filterOut(); drawRows() }
}

function header() {
  const gg = $('m-head'); gg.replaceChildren()
  // In the first cell is "select everything found": not the whole list but what the user sees now after search and filter
  const allChosen = S.list.length > 0 && S.list.every((p) => S.chosenOne.has(p.id))
  const vv = makeEl('button', 'm-check' + (allChosen ? ' on' : ''))
  vv.type = 'button'; vv.id = 'm-all'
  vv.setAttribute('aria-label', tr('man.pickAll'))
  vv.dataset.tip = tr('man.pickAll')
  if (allChosen) vv.append(svg('M5 13l4 4 10-10', 14, 2))
  vv.onclick = () => {
    if (allChosen) for (const p of S.list) S.chosenOne.delete(p.id)
    else for (const p of S.list) S.chosenOne.add(p.id)
    header(); drawRows(); bottom()
  }
  const cellBox = (tt) => makeEl('div', '', tt)
  gg.append(vv, cellBox(tr('hdr.el.chip')), cellBox(tr('sprof.mode')), cellBox(tr('sapp.proxies')), cellBox(tr('hotkey.group.tabs')), cellBox(tr('sapp.status')), cellBox(tr('man.space')), cellBox(''))
}

function tools() {
  const ii = $('m-instr'); ii.replaceChildren()
  const search = field(S.request, (v) => { S.request = v; refreshList() }, { widthPx: 220, placeholder: tr('man.searchNameNotes') })
  const groups = [...new Set(S.data.lines.map((p) => p.group).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'))
  const gg = dropdown([['*', tr('man.allGroups')], ...groups.map((x) => [x, x]), ['', tr('man.noGroup')]], S.group, (v) => { S.group = v; refreshList() })
  const ss = dropdown([['name', tr('man.name')], ['signIn', tr('man.lastUse')], ['mesto', tr('man.space2')]], S.sorting, (v) => { S.sorting = v; refreshList(); if (v === 'mesto') requestPlace() })
  ii.append(search, gg.el, ss.el)
}

function refreshList() {
  filterOut(); $('m-scroll').scrollTop = 0; header(); drawRows(); requestPlace(); bottom()
}

function bottom() {
  const dd = S.data, total = dd.lines.length
  const known2 = dd.lines.filter((p) => S.placeSpot.has(p.id))
  const sum = known2.reduce((a, p) => a + S.placeSpot.get(p.id), 0)
  $('m-count').textContent = tr('man.iz', { length: S.list.length, total: total })
  $('m-summary').textContent = tr('man.summary', { vsego: total, live: dd.liveCount, potolok: dd.ceiling, mesto: known2.length < total ? tr('man.mestoPart', { summa: size(sum), izvestno: known2.length, vsego: total }) : size(sum) })
  const kk = $('m-buttons'); kk.replaceChildren()
  // We show the result of a bulk action ALWAYS, not only while something is selected: deletion clears the selection itself,
  // and the message "deleted 3, skipped 1" vanished together with the panel, exactly when it must be read.
  const status = () => (S.bulkStatus ? [makeEl('div', 'm-status', S.bulkStatus)] : [])
  // Anything selected: a bulk action panel instead of the general buttons: otherwise the user confuses "sleep the selected"
  // and "sleep all", and those are different things
  if (S.chosenOne.size) { kk.append(...bulkOnes(), ...status()); return }
  kk.append(...status(),
    button(tr('man.putAllSleepExceptActive'), async (e) => { e.currentTarget.disabled = true; await bridge.managerSleepAllCall(); await load() }, 'choice'),
    button(tr('man.clearCacheSleepingProfiles'), async (e) => { e.currentTarget.disabled = true; await bridge.managerCacheSleepingCall(); S.placeSpot.clear(); await load(); requestPlace() }, 'choice'),
  )
}

// The panel of actions on the selected. The state (delete confirmation, open fields) lives in S, not in the DOM:
// the table is redrawn on every action, and DOM state would vanish together with the buttons.
function bulkOnes() {
  const ids = () => [...S.chosenOne]
  // The result text lives in S and is drawn in bottom(): after a redraw that node is already another
  const say = (tt) => { S.bulkStatus = tt; bottom() }
  const after = async (tt) => { S.bulkStatus = tt; S.placeSpot.clear(); await load(); requestPlace(); bottom() }

  const bill = makeEl('span', 'm-selected', tr('man.picked', { n: String(S.chosenOne.size) }))
  const detach = button(tr('man.unpick'), () => { S.chosenOne.clear(); S.willConfirm = false; S.bulkStatus = ''; header(); drawRows(); bottom() }, 'choice')
  const sleepIt = button(tr('man.sleep'), async (e) => {
    e.currentTarget.disabled = true
    const n = await bridge.managerSleepBatchCall(ids())
    await after(tr('man.slept', { n: String(n) }))
  }, 'choice')

  // Group: an empty value removes the group, and this is needed no less often than setting it
  const field_ = makeEl('input', 'field'); field_.placeholder = tr('man.groupPh'); field_.maxLength = 40; field_.value = S.bulkGroup || ''
  field_.oninput = () => (S.bulkGroup = field_.value)
  field_.style.width = '150px'
  const group = button(tr('man.group'), async (e) => {
    e.currentTarget.disabled = true
    const n = await bridge.managerGroupBatchCall(ids(), S.bulkGroup || '')
    S.bulkGroup = ''
    await after(tr('man.grouped', { n: String(n) }))
  }, 'choice')

  // A proxy from the library: in the manager we assign only by reference to an entry: the password stays in the library
  const options = [['', tr('man.proxyPick')], ['0', tr('man.proxyOff')], ...S.lib.map((zz) => [String(zz.id), `${zz.name} · ${zz.host}:${zz.port}`])]
  const run2 = dropdown(options, S.bulkProxy || '', (v) => (S.bulkProxy = v))
  const proxyCfg = button(tr('man.proxySet'), async (e) => {
    if (S.bulkProxy === '' || S.bulkProxy === undefined) { say(tr('man.proxyPick')); return }
    e.currentTarget.disabled = true
    const rr = await bridge.managerProxyBatchCall(ids(), Number(S.bulkProxy))
    await after(rr.liveCount ? tr('man.proxyDoneLive', { n: String(rr.howMany), live: String(rr.liveCount) }) : tr('man.proxyDone', { n: String(rr.howMany) }))
  }, 'choice')

  // Deletion is two presses and with a number in the caption. There is deliberately no modal dialog: in Electron it hangs the process
  const deleteIt = S.willConfirm
    ? button(tr('man.delYes', { n: String(S.chosenOne.size) }), async (e) => {
        e.currentTarget.disabled = true
        const rr = await bridge.managerDeleteBatchCall(ids())
        S.chosenOne.clear(); S.willConfirm = false
        await after(rr.skipped ? tr('man.delDoneSkip', { n: String(rr.deleted), s: String(rr.skipped) }) : tr('man.delDone', { n: String(rr.deleted) }))
      }, 'danger')
    : button(tr('man.del'), () => { S.willConfirm = true; bottom() }, 'danger')

  // The linking check: two profiles from one IP are one person to a site, and no fingerprint saves that
  const directIds = S.data.lines.filter(p => S.chosenOne.has(p.id) && !p.proxy).map(p => p.id)
  const checkIpAction = button(directIds.length ? tr('man.ipCheckDirect') : tr('man.ipCheck'), async (e) => {
    e.currentTarget.disabled = true
    say(tr('man.ipChecking', { n: String(S.chosenOne.size) }))
    const rr = await bridge.managerCheckIpCall(ids(), directIds)
    S.ip = rr
    say(ipResult(rr))
    await load()
  }, 'choice')

  if (directIds.length) checkIpAction.title = tr('sprof.directCheckDisclosure')
  return [bill, sleepIt, field_, group, run2.el, proxyCfg, checkIpAction, deleteIt, detach]
}

// Parsing the IP check: we are interested not in "does the proxy work" but whether the addresses of different profiles MATCH
function ipResult(rr) {
  const records = Object.entries(rr)
  const nameText = (id) => (S.data.lines.find((p) => p.id === +id)?.name) || ('#' + id)
  const broken = records.filter(([, zz]) => !zz.ok)
  const byIp = new Map()
  for (const [id, zz] of records) if (zz.ok && zz.ip) { if (!byIp.has(zz.ip)) byIp.set(zz.ip, []); byIp.get(zz.ip).push(nameText(id)) }
  const gluing = [...byIp.entries()].filter(([, who]) => who.length > 1)
  const parts = []
  if (gluing.length) parts.push(tr('man.ipSame', { list: gluing.map(([ip, who]) => `${ip}: ${who.join(', ')}`).join(' · ') }))
  else if (byIp.size) parts.push(tr('man.ipAllDiff', { n: String(byIp.size) }))
  const noProxy = records.filter(([, zz]) => zz.noProxy)
  if (noProxy.length > 1) parts.push(tr('man.ipNoProxy', { n: String(noProxy.length) }))
  if (broken.length) parts.push(tr('man.ipFail', { n: String(broken.length), err: broken[0][1].error || '' }))
  if(records.some(([,zz])=>zz.ok))parts.push(tr('diagnostic.unverified'))
  return parts.join(' — ')
}

async function load() {
  S.data = await bridge.managerDataCall()
  S.lib = await bridge.proxyListCall() // for bulk proxy assignment
  S.chosenOne = new Set([...S.chosenOne].filter((id) => S.data.lines.some((p) => p.id === id)))
  if (!S.chosenOne.size) S.willConfirm = false // the profiles changed: the delete confirmation is reset
  filterOut(); tools(); header(); drawRows(); bottom()
}

$('m-scroll').addEventListener('scroll', () => { requestAnimationFrame(drawRows); requestPlace() }, { passive: true })

const O = overlay({
  async startUp() {
    S.request = ''; S.group = '*'; S.chosenOne.clear(); S.placeSpot.clear()
    S.willConfirm = false; S.bulkStatus = ''; S.bulkGroup = ''; S.bulkProxy = ''; S.lastOne = null
    await document.fonts.load('700 100px Unbounded', 'S')
    await load()
    $('m-scroll').scrollTop = 0
    requestPlace()
  },
  closeTop() { return false },
})

// A profile was created or deleted (in this window or another): the table is re-read at once, without closing and reopening the manager
bridge?.onProfiles?.(() => { if (S.data) load() })
