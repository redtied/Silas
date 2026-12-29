// Profile sections: Account / Fingerprint / Network and proxy. They work with the draft S.draft (see settings.js).
// PASSWORDS AND 2FA do not get into the profile JSON: the fields below write them to d.password / d.totp / d.proxyPassword, and main puts them
// into secrets.bin via safeStorage. A plain value comes from the server only on an explicit "Show"/"Copy".
const MODES = { privacy: tr('hdr.mode.privacy'), profiles: tr('hdr.mode.profiles') }
const declineCores = (n) => (n % 10 === 1 && n % 100 !== 11 ? tr('sprof.core') : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? tr('sprof.cores') : tr('sprof.cores2'))
// The value source comes from main as a service word (compared by value), and the user needs a translation
const SOURCES = { 'manual': 'fp.src.manual', 'by proxy': 'fp.src.proxy', 'system': 'fp.src.system', 'from seed': 'fp.src.seed' }
const sourceTitle = (ii) => (SOURCES[ii] ? tr(SOURCES[ii]) : (ii ?? '—'))
let avatarPreviewUrl = null

// The caption of a shared value: "from Silas settings" while the user has not touched the field, and "own . back to shared" after. The profile keeps
// the value in full: the caption only says where it came from. An old profile (no own) has no captions.
function sharedRow(key, nameText, hintText, control, retarget) {
  const dd = S.draft, ss = line(nameText, hintText, control)
  if (!dd.own) return ss
  const rr = makeEl('div', 'manual')
  if (!dd.own.includes(key)) rr.textContent = tr('sprof.fromSilasSettings')
  else {
    rr.append(tr('sprof.custom'))
    const u = makeEl('u', '', tr('sprof.backShared'))
    u.onclick = () => { const oo = S.settings.newProfile; dd[key] = key === 'mode' ? oo.mode : oo[key]; dd.own = dd.own.filter((kk) => kk !== key); markChanged(); retarget() }
    rr.append(u)
  }
  ss.firstChild.append(rr)
  return ss
}
const touch = (key) => { const dd = S.draft; if (dd.own && !dd.own.includes(key)) dd.own.push(key) }

function avatarPreviewUrl2() {
  if (avatarPreviewUrl) { URL.revokeObjectURL(avatarPreviewUrl); avatarPreviewUrl = null }
  const dd = S.draft
  if (dd.png) return (avatarPreviewUrl = URL.createObjectURL(new Blob([dd.png], { type: 'image/png' })))
  return dd.remove ? '' : avatarUrl(S.data.avatarsUrl, S.data.profile.avatar)
}

// A secret field: the value is not shown until the user asks. A change writes a string to the draft ('' = delete the secret).
function secretField(nameText, widthPx = 200, changed) {
  const dd = S.draft, has = S.data[nameText]
  let displayed = false
  const i = field('', (v) => { if(dd[nameText]===v)return; dd[nameText] = v; changed?.() }, { widthPx, type: 'password', placeholder: has ? tr('sprof.saved') : '' })
  const show = button(tr('acc.set.show'), async () => {
    if (displayed) { i.type = 'password'; if (dd[nameText] === undefined) i.value = ''; displayed = false; show.textContent = tr('acc.set.show'); return }
    // the value is set programmatically: the input event does not fire, the draft stays "unchanged"
    if (dd[nameText] === undefined && has) { const v = await bridge.secret(dd.id, nameText); if (v !== null) i.value = v }
    i.type = 'text'; displayed = true; show.textContent = tr('acc.set.hide')
  }, 'choice')
  const copyIt = button(tr('ctx.copy'), async () => {
    const v = dd[nameText] !== undefined ? dd[nameText] : (has ? await bridge.secret(dd.id, nameText) : '')
    if (v) { try { await navigator.clipboard.writeText(v); copyIt.textContent = tr('acc.new.copied'); setTimeout(() => (copyIt.textContent = tr('ctx.copy')), 1500) } catch { /* the clipboard is unavailable */ } }
  }, 'choice')
  const o = makeEl('div', 'password'); o.append(i, show, copyIt)
  return o
}

const PROFILE_SECTIONS = {
  // ---------------- Profile ----------------
  // The tab is called "Profile", not "Account": there is one account in the app: the Silas number (Silas settings -> Account).
  // There is no site account data (email, password, 2FA) here.
  account: {
    header2: tr('hdr.el.chip'), under: () => tr('sprof.profil', { p1: S.draft?.name ?? '' }),
    bodyData() {
      const dd = S.draft
      const avatarEl = styleAvatar(makeEl('span', 'avatar'), dd.mark, avatarPreviewUrl2(), 34)
      return [
        block(tr('sprof.label'), '',
          line(tr('sprof.labelAvatar'), tr('sprof.colorFillOwnImage'), avatarEl, button(tr('sprof.change'), () => LABEL.open(
            { label: dd.mark, avatar: S.data.profile.avatar, avatarsUrl: S.data.avatarsUrl, png: dd.png, remove: dd.remove },
            (rr) => { dd.mark = rr.mark; dd.png = rr.png; dd.remove = rr.remove; markChanged(); refresh() }), 'choice'))),
        block(tr('hdr.el.chip'), '',
          line(tr('sprof.name'), '', field(dd.name, (v) => { dd.name = v; header() }, { max: 40 })),
          line(tr('sprof.group'), tr('sprof.filteringAllProfilesEG'), field(dd.group, (v) => (dd.group = v), { max: 40, placeholder: tr('sprof.noGroup') }))),
        // Downloads: each profile has its own folder (by default "Downloads/Silas/<name>"): a shared one would mix what we separate
        block(tr('dl.title'), tr('sprof.eachProfileHasItsOwn'),
          line(tr('sprof.downloadsFolder'), dd.downloadFolder || S.data.downloadDefault || '', (() => { const kk = makeEl('div', 'password'); kk.append(button(tr('sprof.vybrat'), async () => { const pp = await bridge.pickFolder(); if (pp) { dd.downloadFolder = pp; markChanged(); refresh() } }, 'choice')); if (dd.downloadFolder) kk.append(button(tr('sprof.reset'), () => { dd.downloadFolder = ''; markChanged(); refresh() }, 'choice')); return kk })()),
          line(tr('sprof.alwaysAskWhereSave'), tr('sprof.offDefaultFilesGoProfile'), switchEl(dd.downloadAsk, (vv) => { dd.downloadAsk = vv; markChanged() }))),
        // The self-check is a tab, not here: in an overlay there is no fingerprint spoof, and the check would show the real machine
        block(tr('pv.title'), tr('pv.openHint'), line('', '', button(tr('pv.open'), () => bridge.openCheck(), 'choice'))),
        blocks_permissions(dd),
        blocks_passwords(),

        blocks_never(),
        ...blocks_history(dd),
        blocks_disk(dd),
        blocks_cookies(dd),
        block(tr('sprof.notes'), '', (() => { const t = makeEl('textarea', 'field'); t.value = dd.notes; t.maxLength = 500; t.placeholder = tr('sprof.whatProfileWhichAccountBelongs'); t.addEventListener('input', () => { dd.notes = t.value; markChanged() }); return t })()),
        // Deletion is separate, at the bottom; the last profile cannot be deleted (the browser would have nowhere to open tabs)
        block(tr('clone.title'), tr('clone.hint'), line('', '', button(tr('clone.go'), async () => { await bridge.clone(S.data.profile.id) }, 'choice'))),
        S.data.profiles.length > 1 ? block(tr('sprof.deletion'), tr('sprof.profileSCookiesPasswordsSettings'), button(tr('sprof.deleteProfile'), () => showDeletion(), 'danger')) : null,
      ]
    },
  },
  // ---------------- Fingerprint ----------------
  fingerprint: {
    header2: tr("sapp.fingerprint"), under: () => tr("hdr.mode.privacy"),
    async prepare() { S.values = await fingerprintPreview() },
    bodyData() {
      const dd = S.draft, zz = S.values
      return [
        block(tr("privacy.nativeTitle"), tr("privacy.nativeBody"),
          line(tr("pv.tz"), "", makeEl("div", "value", zz?.timezone ?? "-"))),
        block(tr("sprof.strictIsolation"), tr("sprof.strictIsolationBody"),
          line(tr("sprof.strictIsolationToggle"), tr("sprof.strictIsolationWarning"),
            switchEl(dd.strictIsolation===true, vv=>{dd.strictIsolation=vv;markChanged()}))),
        block(tr("sprof.sharedWorkerTitle"), tr("sprof.sharedWorkerBody"),
          line(tr("sprof.sharedWorkerToggle"), tr("sprof.sharedWorkerWarning"),
            switchEl(dd.blockSharedWorker===true, vv=>{dd.blockSharedWorker=vv;markChanged()}))),
      ]
    },
  },

  // ---------------- Network and proxy ----------------
  set: {
    header2: tr('sprof.networkProxy'), under: () => tr('sprof.profil', { p1: S.draft?.name ?? '' }),
    async prepare() { S.lib = await bridge.proxyListCall(); S.vpn = await bridge.vpnListCall(); S.values = await fingerprintPreview() },
    bodyData() {
      const dd = S.draft
      const retarget = async () => { await refreshPreview(); await refresh() }
      // The VPN stands in THE SAME list as the proxy: for a profile this is one question: "what do I go through". The tunnel
      // comes up inside the browser and only for this profile (main/vpn.ts), it does not touch the system network.
      const vpnListCall = (S.vpn && S.vpn.list) || []
      const mode = !dd.proxy ? 'none' : dd.proxy.type === 'vpn' ? 'vpn:' + (dd.proxy.vpn || '') : dd.proxy.libraryId !== undefined ? 'library:' + dd.proxy.libraryId : 'manual'
      const variants = [
        ['none', tr('sapp.noProxy')],
        ...vpnListCall.map((zz) => ['vpn:' + zz.nameText, tr('vpn.vSpiske', { nameText: zz.nameText })]),
        ...S.lib.map((zz) => ['library:' + zz.id, `${zz.geo ? zz.geo.countryCode + ' · ' : ''}${zz.host}:${zz.port}`]),
        ['manual', tr('sprof.enterManually')],
      ]
      const choice = dropdown(variants, mode, async (v) => {
        if (v === 'none') { dd.proxy = undefined; dd.proxyGeo = undefined; dd.proxyPassword = undefined }
        else if (v.startsWith('vpn:')) { dd.proxy = { type: 'vpn', host: '127.0.0.1', port: 0, vpn: v.slice(4) }; dd.proxyGeo = undefined; dd.proxyPassword = undefined }
        else if (v === 'manual') { dd.proxy = { type: 'http', host: '', port: 0 }; dd.proxyGeo = undefined }
        else { const zz = S.lib.find((x) => 'library:' + x.id === v); dd.proxy = { type: zz.type, host: zz.host, port: zz.port, login: zz.login, libraryId: zz.id }; dd.proxyGeo = undefined; dd.proxyPassword = undefined }
        S.checkRow = ''; markChanged(); await refreshPreview(); await refresh()
      })
      const byHand = []
      const routeEdited = () => {
        dd.proxyGeo = undefined; S.checkRow = ''
        status.textContent = tr('sprof.notCheckedYet') + (!dd.proxy || dd.proxy.type==='net' ? ' · '+tr('sprof.directCheckDisclosure') : '')
        markChanged()
      }
      // A VPN has no host, port or login: the tunnel comes up itself and gives itself out at 127.0.0.1 with a random
      // port. These fields are junk on screen for it (and 8080 in them looked like a real setting, which it
      // is not). We show them only for a proxy entered by hand.
      if (dd.proxy && dd.proxy.type !== 'vpn' && dd.proxy.libraryId === undefined) {
        const p = dd.proxy
        byHand.push(
          line(tr('bk.s.type'), tr('sprof.socks5LoginGoesThroughSilas'),
            dropdown([['http', 'HTTP'], ['socks5', 'SOCKS5']], p.type, (v) => { if(p.type!==v){p.type=v;routeEdited()} }).el),
          line(tr('sprof.host'), '', field(p.host, (v) => { const host=v.trim();if(p.host!==host){p.host=host;routeEdited()} }, { placeholder: '185.44.12.9' })),
          line(tr('sprof.port'), '', field(p.port || '', (v) => { const port=Number(v)||0;if(p.port!==port){p.port=port;routeEdited()} }, { widthPx: 110, placeholder: '8080' })),
          line(tr('sprof.login'), '', field(p.login || '', (v) => { const login=v||undefined;if(p.login!==login){p.login=login;routeEdited()} })),
          line(tr('sprof.password'), '', secretField('proxyPassword',200,routeEdited)),
        )
      }
      const gg = dd.proxyGeo
      const when = (ms) => new Date(ms).toLocaleString(window.__silasLanguage, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
      const result = S.checkRow || (gg ? tr('sprof.externalIpMsTimeZone', { ip: gg.ip, country: gg.country, p1: gg.city ? ', ' + gg.city : '', ms: gg.ms, tz: gg.tz, p2: when(gg.at) }) + ' · ' + tr('diagnostic.previous') : tr('sprof.notCheckedYet'))
      const directCheck = !dd.proxy || dd.proxy.type === 'net'
      const status = makeEl('div', 'pod', result + (directCheck ? ' · ' + tr('sprof.directCheckDisclosure') : ''))
      const runCheck = async (e, directKind = 'ip-only') => {
        const proxy=dd.proxy ? {...dd.proxy} : null
        const directNow=!proxy || proxy.type==='net'
        // A button rendered for another route is not consent for a direct check.
        if (directNow!==directCheck || S.draft!==dd) return
        const route=JSON.stringify(proxy), pass=dd.proxyPassword, my=S.startUp, id=S.profileNumber
        const prior=S.routeCheck
        if(prior?.draft===dd && prior.route===route && prior.pass===pass) return
        const pending={draft:dd,route,pass}
        S.routeCheck=pending
        const stillCurrent=()=>S.routeCheck===pending && S.startUp===my && S.profileNumber===id &&
          S.draft===dd && JSON.stringify(dd.proxy??null)===route && dd.proxyPassword===pass
        const b=e.currentTarget, label=b.textContent
        b.disabled=true; b.textContent=tr('sapp.checking')
        let show=false
        try {
          const rr=await bridge.proxyCheckCall({intent:'draft',profileId:dd.id,expectedProxy:S.data.profile.proxy??null,proxy,pass,direct:directNow?directKind:undefined})
          if(!stillCurrent())return
          show=true
          if(rr.ok&&rr.diagnostic) {
            // Report only, never assign profile metadata or change the saved draft baseline.
            const report=rr.diagnostic, loc=report.location
            S.checkRow=tr('diagnostic.report',{ip:report.ip,ms:report.ms})+' · '+(loc?tr('diagnostic.approxCountry',{country:loc.country,release:loc.release}):tr('diagnostic.locationUnavailable'))+' · '+tr('diagnostic.extraUnavailable')+
              (directNow?' · '+tr('sprof.directConnectionNoProxySet'):'')+' · '+tr('diagnostic.unverified')
            if(report.dnsbl) S.checkRow+=' · '+(report.dnsbl.lists.length?tr('rep.listed',{lists:report.dnsbl.lists.join(', ')}):tr('diagnostic.noPositiveHits'))+' · '+tr('diagnostic.dnsblAnswers',{n:report.dnsbl.answered,total:report.dnsbl.queried})
          } else S.checkRow=tr('sprof.failed',{error:rr.error||tr('pv.checkFail')})
        } catch { if(stillCurrent()){S.checkRow=tr('pv.checkFail');show=true} }
        finally {
          const update=show&&stillCurrent()
          if(S.routeCheck===pending)S.routeCheck=null
          b.disabled=false;b.textContent=label
          if(update)await refresh()
        }
      }
      const checkRow = button(directCheck?tr('diagnostic.directButton'):tr('sapp.check'),runCheck)
      const leftOne = makeEl('div', 'left'); leftOne.append(makeEl('div', 'nm', tr('sprof.check')), status)
      const checks = makeEl('div', 'network-check-actions'); checks.append(checkRow)
      if (directCheck) checks.append(button(tr('sprof.checkDnsblDirect'),e=>runCheck(e,'with-dnsbl')))
      const str = makeEl('div', 'row network-check-row'); str.append(leftOne, checks)
      const timezone = S.values
      // The VPN stands in the same list as the proxy, but while there are no configs there is nothing to choose, and the user does not see this.
      // So right here we say where they come from, and lead there with one button (the owner's complaint: "where to choose the VPN").
      const vpnRow = vpnListCall.length
        ? line(tr('vpn.title'), tr('vpn.inList', { n: String(vpnListCall.length) }), makeEl('div', 'value', vpnListCall.map((zz) => zz.nameText).join(', ')))
        : line(tr('vpn.title'), tr('vpn.noneYet'), button(tr('vpn.addGo'), () => bridge.appSettings('pro'), 'choice'))

      return [
        block(tr('pv.proxy'), tr('sprof.whatProfileGoesThroughProxy'),
          line(tr('sapp.proxies'), tr('sprof.fromLibraryEnterManually'), choice.el), ...byHand, str, vpnRow,
          // Rotation: a site must not see the same address for a profile day after day. We change ONLY at the start
          // of the profile (when there are no live tabs), otherwise some tabs would stay on the previous address.
          line(tr('rot.title'), S.lib.length ? tr('rot.hint') : tr('rot.empty'),
            switchEl(!!dd.proxyRotation, (vv) => { dd.proxyRotation = vv; markChanged() })),
          line('', '', button(tr('rot.next'), () => {
            if (!S.lib.length) return
            const i = dd.proxy && dd.proxy.libraryId !== undefined ? S.lib.findIndex((zz) => zz.id === dd.proxy.libraryId) : -1
            const zz = S.lib[(i + 1) % S.lib.length]
            dd.proxy = { type: zz.type, host: zz.host, port: zz.port, login: zz.login, libraryId: zz.id }
            dd.proxyGeo = undefined; dd.proxyPassword = undefined; S.checkRow = ''
            markChanged(); void refreshPreview().then(refresh)
          }, 'choice'))),
        block(tr("privacy.nativeTitle"), tr("privacy.nativeBody")),
        // The wallet: sites of THIS profile will see window.ethereum, the phone will sign (main/wallet.ts).
        // Off by default: the very fact of having a wallet is a noticeable sign, and it must not be hung on all silently.
        block(tr('wc.title'), tr('wc.profileBody'),
          line(tr('wc.profileRow'), dd.wallet ? tr('wc.profileOn') : tr('wc.profileOff'),
            switchEl(!!dd.wallet, (vv) => { dd.wallet = vv; markChanged(); void refresh() }))),
        block('WebRTC', tr('sprof.callsVideoChatsKeepWorking'),
          sharedRow('hideWebrtc', tr('sapp.hideLocalWebrtcAddresses'), tr('sprof.bestLeft'),
            switchEl(dd.hideWebrtc, async (vv) => { dd.hideWebrtc = vv; touch('hideWebrtc'); markChanged(); await refreshPreview(); await refresh() }), retarget)),
        block("Client Hints", tr("privacy.clientHintsBody")),
      ]
    },
  },
}

function previewParams() {
  const dd = S.draft
  return { id: dd.id, mode: dd.mode, seed: dd.seed, fp: dd.fp, proxy: dd.proxy && dd.proxy.type !== 'net' ? { ...dd.proxy } : undefined, proxyGeo: dd.proxyGeo, syncZone: dd.syncZone, syncLanguage: dd.syncLanguage !== false, hideWebrtc: dd.hideWebrtc }
}
const fingerprintPreview = () => bridge.preview(previewParams())
async function refreshPreview() { S.values = await fingerprintPreview() }
// ---- Profile site permissions (main/permissions.ts): the list of granted and denied, "Revoke" returns the site to a question
function blocks_permissions(dd) {
  const placeSpot = makeEl('div'); placeSpot.textContent = ''
  const bb = block(tr('perm.title'), tr('perm.hint'), placeSpot)
  const paint2 = async () => {
    const sp = await bridge.permissionsListCall(S.data.profile.id)
    placeSpot.replaceChildren()
    if (!sp.length) { placeSpot.append(makeEl('div', 'empty', tr('perm.empty'))); return }
    for (const zz of sp) {
      const nm = { media: tr('perm.n.media'), camera: tr('perm.n.camera'), microphone: tr('perm.n.microphone'), notifications: tr('perm.n.notifications'), 'clipboard-read': tr('perm.n.clipboard'), geolocation: tr('perm.n.geolocation') }[zz.permission] || zz.permission
      placeSpot.append(line(zz.origin, nm + ' · ' + (zz.decision === 'allow' ? tr('perm.allowed') : tr('perm.denied')), button(tr('perm.revoke'), async () => { await bridge.permissionRevokeCall(S.data.profile.id, zz.origin, zz.permission); await paint2() }, 'choice')))
    }
  }
  paint2()
  return bb
}

// ---- Profile disk: partition and cache separately, by the partition folder; "Clear cache". Electron gives no cache limit per partition: clearing the cache of a sleeping
// profile is at falling asleep (if above the limit) and once a day of sleep (main/sleep.ts).
function blocks_disk(dd) {
  const size = (bb) => (bb < 1048576 ? `${Math.round(bb / 1024)} ${tr('dl.u.kb')}` : bb < 1073741824 ? `${(bb / 1048576).toFixed(1)} ${tr('dl.u.mb')}` : `${(bb / 1073741824).toFixed(2)} ${tr('dl.u.gb')}`)
  const pp = makeEl('div', 'value', '…'), kk = makeEl('div', 'value', '…')
  const show = (oo) => { pp.textContent = oo ? size(oo.partition) : '—'; kk.textContent = oo ? size(oo.cache) : '—' }
  bridge.profileDisk(S.data.profile.id).then(show)
  const clear = button(tr('disk.clear'), async (e) => { e.currentTarget.disabled = true; show(await bridge.cacheClearCall(S.data.profile.id)); e.currentTarget.disabled = false }, 'choice')
  return block(tr('disk.title'), tr('disk.hint'), line(tr('disk.partition'), tr('disk.partitionHint'), pp), line(tr('disk.cache'), tr('disk.cacheHint'), kk), line('', '', clear))
}
// ---- Passwords of this profile's sites. The list WITHOUT passwords: the page never gets the password itself, main puts it on the clipboard
// (bridge.copyPassword). Passwords are saved only with the user's consent: with a plate in the header on every sign-in.
// ---- Profile warm-up (Pro): the profile itself walks ordinary sites, building up history and cookies. It runs as background tabs of this same profile
// (with its fingerprint and proxy), so the profile must be open in a window. Without Pro main answers 'pro', and we say it in words.
function blocks_passwords() {
  const list = makeEl('div'); const status = makeEl('div', 'status')
  const draw = async () => {
    list.replaceChildren()
    const all = await bridge.passwords(S.data.profile.id)
    if (!all.length) { list.append(makeEl('div', 'empty', tr('pwd.empty'))); return }
    for (const zz of all) {
      const hh = makeEl('button', 'cross'); hh.type = 'button'; hh.title = tr('pwd.remove'); hh.append(svg('m6 6 12 12M18 6 6 18', 13))
      hh.onclick = async () => { await bridge.passwordRemoveCall(S.data.profile.id, zz.host, zz.login); status.textContent = ''; await draw() }
      const kk = makeEl('div', 'password')
      kk.append(button(tr('pwd.copy'), async () => {
        const okFlag = await bridge.passwordCopyCall(S.data.profile.id, zz.host, zz.login)
        status.style.color = okFlag ? '' : 'var(--danger)'
        status.textContent = tr(okFlag ? 'pwd.copied' : 'pwd.copyFail')
      }, 'choice'), hh)
      list.append(line(zz.host, (zz.login || tr('pwd.noLogin')) + (zz.originBound ? '' : ' · ' + tr('pwd.legacyUnbound')), kk))
    }
  }
  void draw()
  return block(tr('pwd.title'), tr('pwd.body'), list, status)
}
// ---- The country fingerprint template (Pro). It puts language, zone and screen into the draft: the rest does not depend on the country,
// and inventing "country" values where there are none means giving the profile a tell instead of a disguise.
function blocks_history(dd) {
  const list = makeEl('div'); const bkm = makeEl('div'); const status = makeEl('div', 'status')
  list.hidden = true
  let isOpen = false, loaded = false
  const when = (t) => new Date(t).toLocaleString(window.__silasLanguage)
  const draw = async () => {
    const id = S.data.profile.id
    bkm.replaceChildren()
    if (loaded) await drawHistory(id)
    await drawBookmarks(id)
  }
  const drawHistory = async (id) => {
    list.replaceChildren()
    const search = makeEl('input', 'field')
    search.type = 'search'; search.placeholder = tr('hist.find'); search.value = S.historySearch || ''
    // We do not redraw on every letter: with thousands of entries that would jerk the list on a weak machine
    let tt = null
    search.oninput = () => { S.historySearch = search.value; clearTimeout(tt); tt = setTimeout(() => void draw(), 250) }
    list.append(line('', '', search))
    const src = await bridge.history(id, S.historySearch || '')
    if (!src.length) list.append(makeEl('div', 'empty', tr('hist.empty')))
    for (const zz of src) {
      const hh = makeEl('button', 'cross'); hh.type = 'button'; hh.title = tr('hist.remove'); hh.append(svg('m6 6 12 12M18 6 6 18', 13))
      hh.onclick = async () => { await bridge.removeHistoryCall(id, zz.url); await draw() }
      const ctrl = makeEl('div', 'password')
      ctrl.append(button(tr('bm.open'), () => bridge.openInTab2(zz.url), 'choice'), hh)
      list.append(line(zz.title || zz.url, when(zz.when) + ' · ' + (zz.url.length > 110 ? zz.url.slice(0, 110) + '…' : zz.url), ctrl))
    }
  }
  const drawBookmarks = async (id) => {
    const bks = await bridge.bookmarks(id)
    if (!bks.length) bkm.append(makeEl('div', 'empty', tr('bm.empty')))
    for (const zz of bks) {
      const hh = makeEl('button', 'cross'); hh.type = 'button'; hh.title = tr('bm.remove'); hh.append(svg('m6 6 12 12M18 6 6 18', 13))
      hh.onclick = async () => { await bridge.removeBookmarkCall(id, zz.url); await draw() }
      const ctrl = makeEl('div', 'password')
      ctrl.append(button(tr('bm.open'), () => bridge.openInTab2(zz.url), 'choice'), hh)
      bkm.append(line(zz.title || zz.url, zz.url, ctrl))
    }
  }
  void draw() // bookmarks load at once; the history list on a button (see below)
  const clear = button(tr('hist.clear'), async () => { await bridge.clearHistoryCall(S.data.profile.id); status.textContent = tr('hist.cleared'); await draw() }, 'danger')
  return [
    block(tr('hist.title'), tr('hist.body'),
      line(tr('hist.off'), tr('hist.offHint'), switchEl(!!dd.withoutHistory, (vv) => { dd.withoutHistory = vv; markChanged() })),
      // The history is long: scrolling it at once is inconvenient. Closed by default, the list loads only after a press
      line(tr('hist.show'), '', button(tr('hist.toggleOpen'), () => { isOpen = !isOpen; list.hidden = !isOpen; if (isOpen && !loaded) { loaded = true; void draw() } }, 'choice')),
      list, line('', '', clear), status),
    block(tr('bm.title'), tr('bm.body'), bkm),
  ]
}

// ---- Sites where the user said "never for this site". As a separate block, not a checkbox in the password list: the decision
// is made in a plate on the fly, and the only place where it can later be cancelled is this list.
function blocks_never() {
  const list = makeEl('div')
  const draw = async () => {
    list.replaceChildren()
    const hosts = await bridge.passwordNeverListCall(S.data.profile.id)
    if (!hosts.length) { list.append(makeEl('div', 'empty', tr('pwd.neverEmpty'))); return }
    for (const hh of hosts) {
      list.append(line(hh, '', button(tr('pwd.neverBack'), async () => { await bridge.passwordNeverCall(S.data.profile.id, hh, false); await draw() }, 'choice')))
    }
  }
  void draw()
  return block(tr('pwd.neverTitle'), tr('pwd.neverSub'), list)
}

// ---- Import of your own cookies (JSON EditThisCookie / Netscape txt). The main path for bought accounts. The page parses and shows what is inside
// BEFORE import; main repeats the parsing itself (the page is someone else's process) and writes to exactly THIS profile's session. Cookies are not logged and go nowhere.
function blocks_cookies(dd) {
  const field_ = makeEl('textarea', 'field'); field_.placeholder = tr('ck.placeholder'); field_.spellcheck = false; field_.style.cssText = 'width:100%;height:110px;margin-top:6px'
  const result = makeEl('div'); const status = makeEl('div', 'status')
  let parsing = null
  const show = () => {
    result.replaceChildren(); status.textContent = ''; parsing = null
    if (!field_.value.trim()) return
    const rr = CookieParseResult.parseCookies(field_.value)
    parsing = rr
    const ss = CookieParseResult.cookieDigest(rr.records)
    if (!rr.records.length) { result.append(makeEl('div', 'status', rr.errors[0] || tr('ck.empty'))); result.lastChild.style.color = 'var(--danger)'; return }
    const domains = ss.byDomains.slice(0, 8).map((x) => tr('sprof.text', { domainName: x.domainName, num: x.num })).join(', ') + (ss.domainCount > 8 ? tr('ck.more', { n: ss.domainCount - 8 }) : '')
    result.append(
      line(tr('ck.found'), tr('ck.format', { f: rr.format === 'json' ? 'JSON' : 'Netscape' }), makeEl('div', 'value', String(ss.total))),
      line(tr('ck.domains'), domains, makeEl('div', 'value', String(ss.domainCount))),
      line(tr('ck.flags'), tr('ck.flagsHint'), makeEl('div', 'value', tr('ck.flagsValue', { h: ss.httpOnly, s: ss.sessionOnes, e: ss.expiredOnes }))),
      line(tr('ck.into'), '', makeEl('div', 'value', S.draft?.name ?? '')),
    )
    if (rr.errors.length) { const eh = makeEl('div', 'status', tr('ck.skipped', { n: rr.errors.length }) + ' ' + rr.errors.slice(0, 3).join('; ')); eh.style.color = 'var(--danger)'; result.append(eh) }
    const btn = button(tr('ck.go', { n: rr.records.length }), async (e) => {
      e.currentTarget.disabled = true; status.style.color = ''; status.textContent = tr('ck.working')
      try {
        const oo = await bridge.cookiesImportCall(S.data.profile.id, rr.records)
        status.textContent = tr('ck.done', { n: oo.poured, m: oo.skipped }) + (oo.errors?.length ? ' ' + oo.errors.slice(0, 2).join('; ') : '')
      } catch { status.style.color = 'var(--danger)'; status.textContent = tr('ck.fail') }
      e.currentTarget.disabled = false
    }, 'danger')
    result.append(line('', '', btn))
  }
  field_.addEventListener('input', show)
  // A file can be dropped right on the field (cookies.txt or .json): we read it as text ourselves, there is no native file picker
  field_.addEventListener('dragover', (e) => e.preventDefault())
  field_.addEventListener('drop', async (e) => { e.preventDefault(); const ff = e.dataTransfer?.files?.[0]; if (ff && ff.size <= 8 * 1048576) { field_.value = await ff.text(); show() } })
  return block(tr('ck.title'), tr('ck.warn'), field_, result, status)
}
