// "What you give out": a profile check from inside the browser.
//
// WHY THIS IS NOT A REPEAT OF THE FINGERPRINT SCREEN. The fingerprint screen (the profile panel) shows what WE ARE GOING TO
// substitute: values from the profile settings. This page shows what the page ACTUALLY sees after the spoof,
// and cross-checks what sites cross-check first: the proxy country, language, time zone and platform.
// If the spoof did not arrive somewhere (and that was caught more than once), the mismatch is visible here, not on someone else's detector.
//
// The page works as a profile TAB: the spoof lives only there. In an overlay there is no spoof, and the check would show
// the real machine: so settings have a button that opens it as a tab.
const S = { profile: null, geo: null, networkResult:null, checking: false }

const SIGN_MARK = { okFlag: 'ok', attn: 'attn', bad: 'bad' }
const valueRow = (nameText, hintText, value, mark) => {
  const zz = makeEl('div', 'value' + (mark ? ' ' + mark : ''), value === '' || value == null ? '—' : String(value))
  return line(nameText, hintText, zz)
}

// --- what the page sees (after the spoof) ---
function pageValues() {
  const o = {}
  o.ua = navigator.userAgent
  o.platform = navigator.platform
  o.languages = (navigator.languages || []).join(', ')
  o.language = navigator.language
  try { o.zone = Intl.DateTimeFormat().resolvedOptions().timeZone } catch { o.zone = '' }
  o.offset = -new Date().getTimezoneOffset() / 60
  o.screen = tr('prov.screen', { w: screen.width, h: screen.height, aw: screen.availWidth, ah: screen.availHeight, depth: screen.colorDepth })
  o.cores = navigator.hardwareConcurrency
  o.memory = navigator.deviceMemory
  o.plugins = navigator.plugins.length
  o.pdf = navigator.pdfViewerEnabled
  o.dnt = navigator.doNotTrack ?? tr('prov.notSet')
  // Client Hints: sites compare them with userAgent first of all, because a mismatch here is a free sign of spoofing
  const uad = navigator.userAgentData
  o.uadPlatform = uad ? uad.platform : tr('prov.no')
  o.uadMobile = uad ? String(uad.mobile) : tr('prov.no')
  o.brands = uad ? uad.brands.map((b) => `${b.brand} ${b.version}`).join(', ') : tr('prov.no')
  // WebGL
  try {
    const g = document.createElement('canvas').getContext('webgl')
    o.webgl = g ? `${g.getParameter(37445)} · ${g.getParameter(37446)}` : tr('prov.unavailable')
  } catch { o.webgl = tr('prov.unavailable') }
  // Canvas: the picture hash. What matters to us is not the number itself but that it is STABLE for a profile and differs between profiles
  try {
    const c = document.createElement('canvas'); c.width = 200; c.height = 40
    const x = c.getContext('2d')
    x.textBaseline = 'top'; x.font = '14px Arial'; x.fillStyle = '#f60'; x.fillRect(0, 0, 100, 20)
    x.fillStyle = '#069'; x.fillText('Silas check 0123', 2, 15)
    o.canvas = hash2(c.toDataURL())
  } catch { o.canvas = tr('prov.unavailable') }
  return o
}

function hash2(ss) {
  let h = 2166136261
  for (let i = 0; i < ss.length; i++) { h ^= ss.charCodeAt(i); h = Math.imul(h, 16777619) }
  return (h >>> 0).toString(16).padStart(8, '0')
}

// The audio fingerprint: the same offline render sites use to take it
async function sound() {
  try {
    const ctx = new OfflineAudioContext(1, 44100, 44100)
    const g = ctx.createOscillator(); g.type = 'triangle'; g.frequency.value = 10000
    const c = ctx.createDynamicsCompressor(); g.connect(c); c.connect(ctx.destination); g.start(0)
    const b = await ctx.startRendering()
    const dd = b.getChannelData(0)
    let sum = 0
    for (let i = 4500; i < 5000; i++) sum += Math.abs(dd[i])
    // We give a HASH, not the number itself: the difference between profiles sits in the tenth decimal place, and a rounded
    // number would look the same for everyone: the user would decide there is no audio spoof.
    return hash2(sum.toFixed(12))
  } catch { return tr('prov.unavailable') }
}

// WebRTC: the main question is whether the machine's LOCAL addresses leak (a proxy does not hide them, we do)
async function webrtc() {
  if (typeof RTCPeerConnection !== 'function') return { addresses: [], no: true }
  return new Promise((ok) => {
    const addresses = new Set()
    let pc
    try { pc = new RTCPeerConnection({ iceServers: [] }) } catch { ok({ addresses: [], no: true }); return }
    const end = () => { try { pc.close() } catch { /* already */ } ok({ addresses: [...addresses] }) }
    pc.onicecandidate = (e) => {
      if (!e.candidate) { end(); return }
      const mm = /([0-9]{1,3}(?:\.[0-9]{1,3}){3}|[a-f0-9:]+:[a-f0-9:]+)/i.exec(e.candidate.candidate || '')
      if (mm && !/^0\.0\.0\.0$/.test(mm[1])) addresses.add(mm[1])
    }
    try { pc.createDataChannel('s'); pc.createOffer().then((o) => pc.setLocalDescription(o)).catch(() => end()) } catch { end() }
    setTimeout(end, 2500)
  })
}

// Devices and battery are a fingerprint too, and in clean Chrome they look a certain way
async function other2() {
  const oo = {}
  try { oo.devices = (await navigator.mediaDevices.enumerateDevices()).map((uu) => uu.kind).join(', ') } catch { oo.devices = tr('prov.unavailablePl') }
  try { const bb = await navigator.getBattery(); oo.battery = tr(bb.charging ? 'prov.charging' : 'prov.discharging', { p: Math.round(bb.level * 100) }) } catch { oo.battery = tr('prov.no') }
  oo.fontsList = ['Segoe UI', 'Arial', 'Times New Roman', 'Consolas', 'Made-up Font 12345'].filter((sh) => { try { return document.fonts.check(`12px "${sh}"`) } catch { return false } }).join(', ')
  return oo
}

// --- consistency: what profiles get caught on ---
function consistency(zz, profile, geo) {
  const output = []
  const country = geo?.countryCode || ''
  // Language for the proxy country: an IP in Germany with the only language Russian is visible without any JS
  if (country) {
    const first2 = (zz.languages.split(',')[0] || '').trim().toLowerCase()
    const matches = first2.endsWith('-' + country.toLowerCase()) || zz.languages.toLowerCase().includes('-' + country.toLowerCase())
    output.push({ nameText: tr('prov.langCountry'), val: `${zz.languages || '—'} · IP ${country}`, mark: matches ? SIGN_MARK.okFlag : SIGN_MARK.attn, timezone: matches ? tr('prov.langOk') : tr('prov.langBad') })
    // Time zone: we check the match by the country zone offset that main computed during the proxy check
    if (geo?.timezone) {
      const ownItem = zz.zone === geo.timezone
      output.push({ nameText: tr('prov.tzCountry'), val: tr('prov.tzVal', { tz: zz.zone || '—', ip: geo.timezone }), mark: ownItem ? SIGN_MARK.okFlag : SIGN_MARK.attn, timezone: ownItem ? tr('prov.tzOk') : tr('prov.tzBad') })
    }
  }
  // UA and Client Hints: one source, a mismatch is a sign of spoofing
  const inUA = /Windows NT/.test(zz.ua) ? 'Windows' : /Macintosh/.test(zz.ua) ? 'macOS' : /Linux/.test(zz.ua) ? 'Linux' : ''
  const fine = !zz.uadPlatform || zz.uadPlatform === tr('prov.no') || zz.uadPlatform === inUA
  output.push({ nameText: tr('prov.uaHints'), val: `${inUA || '?'} · ${zz.uadPlatform}`, mark: fine ? SIGN_MARK.okFlag : SIGN_MARK.bad, timezone: fine ? tr('prov.platformHeadersUseragentSame') : tr('prov.platBad') })
  // navigator.platform against userAgent
  const plt = /Windows NT/.test(zz.ua) ? 'Win32' : ''
  const pOk = !plt || zz.platform === plt
  output.push({ nameText: 'navigator.platform', val: zz.platform, mark: pOk ? SIGN_MARK.okFlag : SIGN_MARK.bad, timezone: pOk ? tr('prov.sameUA') : tr('prov.diffUA') })
  // The profile mode
  output.push({ nameText: tr('prov.mode'), val: profile?.mode === 'profiles' ? tr('prov.modeAnti') : tr('prov.privacyLikeMassMarketChrome'), mark: '', timezone: '' })
  return output
}

async function draw() {
  const bodyEl = document.getElementById('body')
  bodyEl.replaceChildren()
  bodyEl.append(makeEl('h1', '', tr('pv.title')), makeEl('p', 'pod', tr('pv.sub')))

  const zz = pageValues()
  const [soundHash, pr, rt] = await Promise.all([sound(), other2(), webrtc()])

  // --- network ---
  const networkPlace = makeEl('div')
  const noProxy = !S.profile?.proxy || S.profile.proxy.type === 'net'
  const checkButton = button(noProxy?tr('diagnostic.directButton'):tr('pv.check'), async (e) => {
    if (S.checking) return
    S.checking = true; e.currentTarget.disabled = true
    networkPlace.replaceChildren(makeEl('div', 'empty', tr('pv.checking')))
    try {
      const rr = await bridge.proxyCheckCall({ intent:'saved-profile', profileId:S.profile?.id, expectedProxy:S.profile?.proxy ?? null, direct:noProxy ? 'ip-only' : undefined })
      S.networkResult=rr
      drawNetwork(networkPlace, rr)
    } catch { S.networkResult={ok:false,error:tr('pv.checkFail')} }
    S.checking = false
    await draw() // the diagnostic is display-only
  }, 'main')
  bodyEl.append(block(tr('pv.netTitle'), noProxy ? tr('pv.noProxy') : tr('pv.netSub'),
    valueRow(tr('pv.proxy'), '', noProxy ? tr('pv.proxyNone') : `${S.profile.proxy.type} · ${S.profile.proxy.host}:${S.profile.proxy.port}`, SIGN_MARK.attn),
    networkPlace, line('', '', checkButton)))
  if(S.networkResult) drawNetwork(networkPlace,S.networkResult); else if(S.geo) drawNetwork(networkPlace,{ok:true,geo:S.geo,verified:false,previous:true})

  // --- consistency ---
  const cons = consistency(zz, S.profile, S.geo)
  bodyEl.append(block(tr('pv.consTitle'), tr('pv.consSub'),
    ...cons.map((pp) => valueRow(pp.nameText, pp.timezone, pp.val, pp.mark))))

  // --- what sites see ---
  bodyEl.append(block(tr('pv.seenTitle'), tr('pv.seenSub'),
    valueRow('userAgent', '', zz.ua),
    valueRow(tr('prov.brands'), '', zz.brands),
    valueRow('navigator.languages', '', zz.languages),
    valueRow(tr('pv.tz'), '', `${zz.zone || '—'} (UTC${zz.offset >= 0 ? '+' : ''}${zz.offset})`),
    valueRow(tr('pv.screen'), '', zz.screen),
    valueRow(tr('pv.cores'), '', tr('prov.coresMem', { c: zz.cores, m: zz.memory })),
    valueRow('WebGL', '', zz.webgl),
    valueRow(tr('pv.canvasHash'), tr('pv.canvasHint'), zz.canvas),
    valueRow(tr('pv.audioHash'), tr('pv.audioHint'), soundHash),
    valueRow(tr('pv.plugins'), '', tr('prov.pdfVal', { n: zz.plugins, v: tr(zz.pdf ? 'prov.yes' : 'prov.noShort') })),
    valueRow(tr('pv.devices'), '', pr.devices),
    valueRow(tr('pv.battery'), '', pr.battery),
    valueRow(tr('pv.fonts'), tr('pv.fontsHint'), pr.fontsList)))

  // --- WebRTC ---
  const leak = rt.addresses.filter((aa) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|fe80:|fd|fc)/i.test(aa))
  bodyEl.append(block('WebRTC', tr('pv.rtcSub'),
    valueRow(tr('pv.rtcLocal'), leak.length ? tr('pv.rtcLeak') : tr('pv.rtcClean'), leak.length ? leak.join(', ') : tr('pv.rtcNone'), leak.length ? SIGN_MARK.bad : SIGN_MARK.attn),
    valueRow(tr('pv.rtcAll'), '', rt.no ? tr('pv.rtcOff') : (rt.addresses.join(', ') || '—'))))

  // --- honest limits ---
  const pp = (tt) => { const ee = makeEl('p', 'description'); ee.style.cssText = 'color:var(--text);margin:0'; ee.textContent = tt; return ee }
  bodyEl.append(block(tr('pv.limitsTitle'), wordOrEmpty('pv.limitsSub'), pp(tr('pv.limits1')), pp(tr('pv.limits2')), pp(tr('pv.limits3'))))
}

const wordOrEmpty = (kk) => { const tt = tr(kk); return tt === kk ? '' : tt }

function drawNetwork(placeSpot, rr) {
  placeSpot.replaceChildren()
  if (!rr) { placeSpot.append(makeEl('div', 'empty', tr('pv.checkFail'))); return }
  if (!rr.ok) { placeSpot.append(valueRow(tr('pv.ip'), rr.error || '', tr('pv.ipFail'), SIGN_MARK.bad)); return }
  const gg = rr.previous ? rr.geo : rr.diagnostic
  if(!gg) return
  const country=rr.previous?gg.countryCode:gg.location?.country
  const countryHint=rr.previous?tr('diagnostic.previous'):gg.location?tr('diagnostic.approxCountry',{country,release:gg.location.release}):tr('diagnostic.locationUnavailable')
  placeSpot.append(
    valueRow(tr('pv.ip'),rr.previous?tr('diagnostic.previous'):tr('diagnostic.unverified'),gg.ip||'—',SIGN_MARK.attn),
    valueRow(tr('sapp.country'),countryHint,country||'—'),
    valueRow(tr('pv.ping'),'',gg.ms!=null?tr('prov.ms',{n:gg.ms}):'—'),
  )
  if(!rr.previous)placeSpot.append(valueRow(tr('diagnostic.extraTitle'),'',tr('diagnostic.extraUnavailable')))

}

;(async () => {
  try {
    const dd = await bridge.profiles()
    S.profile = (dd.profiles || []).find((p) => p.id === dd.activeId) || null
    S.geo = S.profile?.proxyGeo || null
  } catch { /* no bridge: the page will open empty, it is visible at once */ }
  await draw()
})()
