// The profile panel: a compact overlay with three tabs (Account / Fingerprint / Network and proxy), a draft and saving.
// The tab content is in sections-profile.js. App settings do not get here: that is a separate window (settings.html).
// All fields work with a DRAFT: you change something and "Cancel" and "Save" appear at the bottom, nothing is fixed before them.
// This is important for the fingerprint: "Generate new" shows the values at once, and saving only fixes them.
const S = {
  profileNumber: null, fresh: false, section: 'account', data: null, draft: null, source2: '', options: null, values: null,
  lib: [], error: '', checkRow: '', startUp: 0, render: 0, failure: null, // failure: {kind:'no-profile'|'source', id}: why the profile did not open
}
const snapshot = (dd) => JSON.stringify({ ...dd, png: dd.png ? dd.png.length : 0 })
const dirtyOne = () => !!S.draft && snapshot(S.draft) !== S.source2
const SECTIONS = () => PROFILE_SECTIONS
const TABS_CONST = ['account', 'fingerprint', 'set']
// The tab titles are from the section table, but "Fingerprint" and "Network" are shorter in the panel
const NAMES = { account: tr('hdr.el.chip'), fingerprint: tr('sapp.fingerprint'), set: tr('sprof.networkProxy') }

function markChanged() { bottom() }

function tabList() {
  const nn = $('p-tabs'); nn.replaceChildren()
  if (S.failure) return
  for (const kk of TABS_CONST) {
    const b = makeEl('button'); b.type = 'button'; b.dataset.r = kk; b.setAttribute('role', 'tab')
    b.setAttribute('aria-selected', String(kk === S.section))
    b.append(svg(PATHS[kk], 15, 1.6), NAMES[kk])
    b.onclick = () => open(kk)
    nn.append(b)
  }
}

// The header: mark/avatar, the name as an input field, the mode (for a new profile "New profile")
function header() {
  const nameText = $('p-name'), avatarEl = $('p-avatar')
  avatarEl.replaceChildren()
  if (S.failure) { nameText.textContent = ''; $('p-caption').textContent = tr('prof.profileDidNotOpen'); return }
  const dd = S.draft
  avatarEl.append(styleAvatar(makeEl('span', 'avatar'), dd.mark, avatarPreviewUrl2(), 44))
  nameText.textContent = dd.name
  signature()
}
function signature() {
  const dd = S.draft
  $('p-caption').textContent = S.fresh ? tr('menu.newProfile') : (dd.mode==='privacy'&&dd.strictIsolation===true ? tr('hdr.mode.strict') : (MODES[dd.mode] ?? ''))
}
function bottom() {
  const pp = $('right'); pp.replaceChildren()
  $('p-status').textContent = S.error
  if (!S.draft || !dirtyOne()) return
  pp.append(button(tr('dl.cancel'), undoIt), button(tr('pwd.save'), save, 'main'))
}

async function open(key) {
  const render = ++S.render
  S.section = key
  for (const b of document.querySelectorAll('.p-tabs button')) b.setAttribute('aria-selected', String(b.dataset.r === key))
  const ss = $('scroll')
  if (S.failure) { ss.replaceChildren(errorScreen()); return }
  const rr = SECTIONS()[key]
  const bodyData = makeEl('div', 'section-body')
  ss.replaceChildren(bodyData); ss.scrollTop = 0
  bottom()
  try { if (rr.prepare) await rr.prepare() } catch (error) { if (render !== S.render) return; throw error }
  if (render !== S.render || ss.firstElementChild !== bodyData) return
  bodyData.replaceChildren(...rr.bodyData().flat().filter(Boolean))
}
// Redraw the current tab in place (after "Generate", a mode change, a proxy check)
async function refresh() {
  if (S.failure) return
  const render = ++S.render
  const ss = $('scroll'), pos = ss.scrollTop
  const rr = SECTIONS()[S.section]
  const bodyData = ss.firstElementChild
  if (!bodyData) return
  try { if (rr.prepare) await rr.prepare() } catch (error) { if (render !== S.render) return; throw error }
  if (render !== S.render || ss.firstElementChild !== bodyData) return
  bodyData.replaceChildren(...rr.bodyData().flat().filter(Boolean))
  ss.scrollTop = pos
  signature(); bottom()
}
function errorScreen() {
  const ss = S.failure
  const reason = ss.kind === 'source' ? tr('prof.windowNotOpenedFromSilas') : tr('prof.profileNotFoundMayHave', { id: ss.id })
  return block(tr('prof.profileDidNotOpen'), reason, button(tr('common.close'), () => O.closeSmoothly(), 'main'))
}

// ---- profile: loading, draft, saving, deletion
function newDraft(p) {
  return {
    id: p.id, name: p.name, mode: p.mode, seed: p.seed, mark: structuredClone(p.mark), notes: p.notes || '', group: p.group || '', downloadFolder: p.downloadFolder || '', downloadAsk: p.downloadAsk === true, own: p.own ? [...p.own] : undefined, geoByCountry: p.geoByCountry !== false, clientHints: p.clientHints !== false,
    proxy: p.proxy ? { ...p.proxy } : undefined, proxyGeo: p.proxyGeo, syncZone: p.syncZone !== false, hideWebrtc: p.hideWebrtc !== false, fp: structuredClone(p.fp || {}),
    // THESE FOUR FLAGS THE DRAFT DID NOT KNOW BEFORE, and the form silently reset them on save. The user turned on the wallet,
    // pressed "Save", and the switch turned itself off (complaint 2026-12-03); the same silently happened with "language by
    // proxy country", "keep no history" and "change proxy on sign-in". Any new profile flag must be put
    // HERE and in save() below, otherwise it does not live.
    strictIsolation: p.mode==='privacy' && p.strictIsolation===true, blockSharedWorker: p.mode==='privacy'&&p.blockSharedWorker===true, wallet: p.wallet === true, syncLanguage: p.syncLanguage !== false, withoutHistory: p.withoutHistory === true, proxyRotation: p.proxyRotation === true,
    password: undefined, totp: undefined, proxyPassword: undefined, png: null, remove: false,
  }
}
async function loadProfile() {
  const my = S.startUp, id = S.profileNumber
  const dd = await bridge.profile(id)
  if (my !== S.startUp || id !== S.profileNumber) return false
  if (!dd || dd.error) {
    S.failure = { kind: dd?.error === 'source' ? 'source' : 'net-profile', id: S.profileNumber }
    console.warn(tr('prof.profileNotLoaded'), S.failure)
    return true
  }
  S.data = dd
  S.draft = newDraft(dd.profile)
  S.source2 = snapshot(S.draft)
  return true
}
// true means saved. The panel does NOT close: we re-read the profile and stay on the same tab.
async function save() {
  const dd = S.draft, my = S.startUp, id = S.profileNumber
  if (!dd) return false
  S.error = ''
  const error = await bridge.save({
    id: dd.id, name: dd.name, mode: dd.mode, seed: dd.seed, mark: dd.mark, notes: dd.notes, group: dd.group, downloadFolder: dd.downloadFolder, downloadAsk: dd.downloadAsk, own: dd.own, geoByCountry: dd.geoByCountry, clientHints: dd.clientHints, proxy: dd.proxy, proxyGeo: dd.proxyGeo,
    syncZone: dd.syncZone, hideWebrtc: dd.hideWebrtc, fp: dd.fp, proxyPassword: dd.proxyPassword, avatarPng: dd.png || undefined, removeAvatar: dd.remove || undefined,
    strictIsolation: dd.mode==='privacy' && dd.strictIsolation===true, blockSharedWorker: dd.mode==='privacy'&&dd.blockSharedWorker===true, wallet: dd.wallet, syncLanguage: dd.syncLanguage, withoutHistory: dd.withoutHistory, proxyRotation: dd.proxyRotation,
  })
  if (my !== S.startUp || id !== S.profileNumber || dd !== S.draft) return false
  if (error) { S.error = error; bottom(); return false }
  S.fresh = false
  if (!(await loadProfile())) return false
  header(); await refresh()
  if (my !== S.startUp || id !== S.profileNumber) return false
  return true
}
async function undoIt() { S.error = ''; S.draft = newDraft(S.data.profile); S.source2 = snapshot(S.draft); header(); await refresh() }

function showDeletion() {
  $('ud-text').textContent = tr('prof.profileSCookiesPasswordsSettings', { name: S.draft.name })
  $('deleted').hidden = false; $('ud-back').focus()
}
$('ud-back').onclick = () => { $('deleted').hidden = true }
$('ud-da').onclick = () => {
  const id = S.profileNumber
  $('deleted').hidden = true
  S.draft = null // closing after deletion must not ask about the unsaved
  bridge.deleteIt(id)
  O.closeSmoothly()
}

const O = overlay({
  // Every showing: the state {profileId, new} from main. The profile is re-read anew, the draft is reset.
  async startUp(ss) {
    const my = ++S.startUp; ++S.render
    Object.assign(S, { profileNumber: Number.isInteger(ss.profileNumber) ? ss.profileNumber : null, fresh: !!ss.fresh, section: TABS_CONST.includes(ss.section) ? ss.section : 'account', data: null, draft: null, source2: '', error: '', checkRow: '', failure: null })
    $('deleted').hidden = true; $('mveil').classList.remove('open')
    await document.fonts.load('700 100px Unbounded', 'S')
    const options = await bridge.options()
    const settings = await bridge.settings()
    if (my !== S.startUp) return
    S.options = options; S.settings = settings
    if (S.profileNumber === null) S.failure = { kind: 'net-profile', id: '?' }
    else await loadProfile()
    if (my !== S.startUp) return // a new state arrived during loading
    tabList(); header(); bottom()
    await open(S.section)
  },
  dirtyOne,
  save,
  discard() { S.draft = null },
  closeTop() {
    if ($('deleted').hidden === false) { $('deleted').hidden = true; return true }
    if ($('mveil').classList.contains('open')) { $('mark-cancel').click(); return true }
    return false
  },
})
