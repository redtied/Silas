// «Что ты отдаёшь наружу» — проверка профиля изнутри браузера.
//
// ПОЧЕМУ ЭТО НЕ ПОВТОРЕНИЕ ЭКРАНА ОТПЕЧАТКА. Экран отпечатка (панель профиля) показывает то, что МЫ СОБИРАЕМСЯ
// подставить: значения из настроек профиля. Эта страница показывает то, что страница РЕАЛЬНО видит после подмены,
// и сверяет между собой то, что сайты сверяют первым делом: страну прокси, язык, часовой пояс и платформу.
// Если подмена где-то не доехала (а такое ловилось не раз), расхождение видно здесь, а не на чужом детекторе.
//
// Страница работает ВКЛАДКОЙ профиля: только там живёт подмена. В оверлее подмены нет, и проверка показывала бы
// настоящую машину — поэтому в настройках стоит кнопка, которая открывает её вкладкой.
const S = { профиль: null, гео: null, проверяю: false }

const ЗНАК = { ок: 'ok', вним: 'vnim', плохо: 'plohо' }
const строкаЗнач = (имя, пояснение, значение, знак) => {
  const з = элем('div', 'znachenie' + (знак ? ' ' + знак : ''), значение === '' || значение == null ? '—' : String(значение))
  return строка(имя, пояснение, з)
}

// --- что видно странице (после подмены) ---
function значенияСтраницы() {
  const o = {}
  o.ua = navigator.userAgent
  o.platform = navigator.platform
  o.languages = (navigator.languages || []).join(', ')
  o.language = navigator.language
  try { o.pojas = Intl.DateTimeFormat().resolvedOptions().timeZone } catch { o.pojas = '' }
  o.smeshchenie = -new Date().getTimezoneOffset() / 60
  o.ekran = слово('prov.screen', { w: screen.width, h: screen.height, aw: screen.availWidth, ah: screen.availHeight, depth: screen.colorDepth })
  o.yadra = navigator.hardwareConcurrency
  o.pamyat = navigator.deviceMemory
  o.plaginy = navigator.plugins.length
  o.pdf = navigator.pdfViewerEnabled
  o.dnt = navigator.doNotTrack ?? слово('prov.notSet')
  // Client Hints: сайты сверяют их с userAgent в первую очередь, потому что расхождение тут — бесплатный признак подмены
  const uad = navigator.userAgentData
  o.uadPlatform = uad ? uad.platform : слово('prov.no')
  o.uadMobile = uad ? String(uad.mobile) : слово('prov.no')
  o.brendy = uad ? uad.brands.map((b) => `${b.brand} ${b.version}`).join(', ') : слово('prov.no')
  // WebGL
  try {
    const g = document.createElement('canvas').getContext('webgl')
    o.webgl = g ? `${g.getParameter(37445)} · ${g.getParameter(37446)}` : слово('prov.unavailable')
  } catch { o.webgl = слово('prov.unavailable') }
  // Canvas: хеш картинки. Нам важно не само число, а что оно СТАБИЛЬНО у профиля и отличается у разных профилей
  try {
    const c = document.createElement('canvas'); c.width = 200; c.height = 40
    const x = c.getContext('2d')
    x.textBaseline = 'top'; x.font = '14px Arial'; x.fillStyle = '#f60'; x.fillRect(0, 0, 100, 20)
    x.fillStyle = '#069'; x.fillText('Silas проверка 0123', 2, 15)
    o.canvas = хеш(c.toDataURL())
  } catch { o.canvas = слово('prov.unavailable') }
  return o
}

function хеш(с) {
  let h = 2166136261
  for (let i = 0; i < с.length; i++) { h ^= с.charCodeAt(i); h = Math.imul(h, 16777619) }
  return (h >>> 0).toString(16).padStart(8, '0')
}

// Аудио-отпечаток: тот же офлайн-рендер, которым его снимают сайты
async function звук() {
  try {
    const ctx = new OfflineAudioContext(1, 44100, 44100)
    const g = ctx.createOscillator(); g.type = 'triangle'; g.frequency.value = 10000
    const c = ctx.createDynamicsCompressor(); g.connect(c); c.connect(ctx.destination); g.start(0)
    const b = await ctx.startRendering()
    const д = b.getChannelData(0)
    let сумма = 0
    for (let i = 4500; i < 5000; i++) сумма += Math.abs(д[i])
    // Отдаём ХЕШ, а не само число: разница между профилями сидит в десятом знаке после запятой, и округлённое
    // число выглядело бы одинаковым у всех — человек решил бы, что подмены звука нет.
    return хеш(сумма.toFixed(12))
  } catch { return слово('prov.unavailable') }
}

// WebRTC: главный вопрос — утекают ли ЛОКАЛЬНЫЕ адреса машины (их прокси не прячет, их прячем мы)
async function webrtc() {
  if (typeof RTCPeerConnection !== 'function') return { адреса: [], нет: true }
  return new Promise((ok) => {
    const адреса = new Set()
    let pc
    try { pc = new RTCPeerConnection({ iceServers: [] }) } catch { ok({ адреса: [], нет: true }); return }
    const конец = () => { try { pc.close() } catch { /* уже */ } ok({ адреса: [...адреса] }) }
    pc.onicecandidate = (e) => {
      if (!e.candidate) { конец(); return }
      const м = /([0-9]{1,3}(?:\.[0-9]{1,3}){3}|[a-f0-9:]+:[a-f0-9:]+)/i.exec(e.candidate.candidate || '')
      if (м && !/^0\.0\.0\.0$/.test(м[1])) адреса.add(м[1])
    }
    try { pc.createDataChannel('s'); pc.createOffer().then((o) => pc.setLocalDescription(o)).catch(() => конец()) } catch { конец() }
    setTimeout(конец, 2500)
  })
}

// Устройства и батарея — тоже отпечаток, и у чистого Chrome они выглядят определённым образом
async function прочее() {
  const о = {}
  try { о.устройства = (await navigator.mediaDevices.enumerateDevices()).map((у) => у.kind).join(', ') } catch { о.устройства = слово('prov.unavailablePl') }
  try { const б = await navigator.getBattery(); о.батарея = слово(б.charging ? 'prov.charging' : 'prov.discharging', { p: Math.round(б.level * 100) }) } catch { о.батарея = слово('prov.no') }
  о.шрифты = ['Segoe UI', 'Arial', 'Times New Roman', 'Consolas', 'Выдуманный Шрифт 12345'].filter((ш) => { try { return document.fonts.check(`12px "${ш}"`) } catch { return false } }).join(', ')
  return о
}

// --- согласованность: то, из-за чего профили и палятся ---
function согласованность(з, профиль, гео) {
  const вых = []
  const страна = гео?.countryCode || ''
  // Язык под страну прокси: IP в Германии с единственным русским языком видно вообще без JS
  if (страна) {
    const первый = (з.languages.split(',')[0] || '').trim().toLowerCase()
    const подходит = первый.endsWith('-' + страна.toLowerCase()) || з.languages.toLowerCase().includes('-' + страна.toLowerCase())
    вых.push({ имя: слово('prov.langCountry'), знач: `${з.languages || '—'} · IP ${страна}`, знак: подходит ? ЗНАК.ок : ЗНАК.вним, пояс: подходит ? слово('prov.langOk') : слово('prov.langBad') })
    // Часовой пояс: совпадение проверяем по смещению пояса страны, которое main посчитал при проверке прокси
    if (гео?.timezone) {
      const свой = з.pojas === гео.timezone
      вых.push({ имя: слово('prov.tzCountry'), знач: слово('prov.tzVal', { tz: з.pojas || '—', ip: гео.timezone }), знак: свой ? ЗНАК.ок : ЗНАК.вним, пояс: свой ? слово('prov.tzOk') : слово('prov.tzBad') })
    }
  }
  // UA и Client Hints: один источник, расхождение — признак подмены
  const вUA = /Windows NT/.test(з.ua) ? 'Windows' : /Macintosh/.test(з.ua) ? 'macOS' : /Linux/.test(з.ua) ? 'Linux' : ''
  const ладно = !з.uadPlatform || з.uadPlatform === слово('prov.no') || з.uadPlatform === вUA
  вых.push({ имя: слово('prov.uaHints'), знач: `${вUA || '?'} · ${з.uadPlatform}`, знак: ладно ? ЗНАК.ок : ЗНАК.плохо, пояс: ладно ? слово('prov.platOk') : слово('prov.platBad') })
  // navigator.platform против userAgent
  const плат = /Windows NT/.test(з.ua) ? 'Win32' : ''
  const пОк = !плат || з.platform === плат
  вых.push({ имя: 'navigator.platform', знач: з.platform, знак: пОк ? ЗНАК.ок : ЗНАК.плохо, пояс: пОк ? слово('prov.sameUA') : слово('prov.diffUA') })
  // Режим профиля
  вых.push({ имя: слово('prov.mode'), знач: профиль?.mode === 'profili' ? слово('prov.modeAnti') : слово('prov.modePriv'), знак: ЗНАК.ок, пояс: '' })
  return вых
}

async function нарисовать() {
  const телоЭл = document.getElementById('telo')
  телоЭл.replaceChildren()
  телоЭл.append(элем('h1', '', слово('pv.title')), элем('p', 'pod', слово('pv.sub')))

  const з = значенияСтраницы()
  const [звукХеш, пр, рт] = await Promise.all([звук(), прочее(), webrtc()])

  // --- сеть ---
  const сетьМесто = элем('div')
  const кнопкаПроверки = кнопка(слово('pv.check'), async (e) => {
    if (S.проверяю) return
    S.проверяю = true; e.currentTarget.disabled = true
    сетьМесто.replaceChildren(элем('div', 'pusto', слово('pv.checking')))
    try {
      const р = await мост.проксиПроверить({ profileId: S.профиль?.id })
      S.гео = р && р.ok ? р.geo : null
      нарисоватьСеть(сетьМесто, р)
    } catch { сетьМесто.replaceChildren(элем('div', 'pusto', слово('pv.checkFail'))) }
    S.проверяю = false
    await нарисовать() // согласованность пересчитывается с новой страной
  }, 'glavnaya')
  const безПрокси = !S.профиль?.proxy || S.профиль.proxy.tip === 'net'
  телоЭл.append(блок(слово('pv.netTitle'), безПрокси ? слово('pv.noProxy') : слово('pv.netSub'),
    строкаЗнач(слово('pv.proxy'), '', безПрокси ? слово('pv.proxyNone') : `${S.профиль.proxy.tip} · ${S.профиль.proxy.host}:${S.профиль.proxy.port}`, безПрокси ? ЗНАК.вним : ЗНАК.ок),
    сетьМесто, строка('', '', кнопкаПроверки)))
  if (S.гео) нарисоватьСеть(сетьМесто, { ok: true, geo: S.гео })

  // --- согласованность ---
  const сог = согласованность(з, S.профиль, S.гео)
  телоЭл.append(блок(слово('pv.consTitle'), слово('pv.consSub'),
    ...сог.map((п) => строкаЗнач(п.имя, п.пояс, п.знач, п.знак))))

  // --- что видят сайты ---
  телоЭл.append(блок(слово('pv.seenTitle'), слово('pv.seenSub'),
    строкаЗнач('userAgent', '', з.ua),
    строкаЗнач(слово('prov.brands'), '', з.бренды),
    строкаЗнач('navigator.languages', '', з.languages),
    строкаЗнач(слово('pv.tz'), '', `${з.pojas || '—'} (UTC${з.smeshchenie >= 0 ? '+' : ''}${з.smeshchenie})`),
    строкаЗнач(слово('pv.screen'), '', з.ekran),
    строкаЗнач(слово('pv.cores'), '', слово('prov.coresMem', { c: з.yadra, m: з.pamyat })),
    строкаЗнач('WebGL', '', з.webgl),
    строкаЗнач(слово('pv.canvasHash'), слово('pv.canvasHint'), з.canvas),
    строкаЗнач(слово('pv.audioHash'), слово('pv.audioHint'), звукХеш),
    строкаЗнач(слово('pv.plugins'), '', слово('prov.pdfVal', { n: з.plaginy, v: слово(з.pdf ? 'prov.yes' : 'prov.noShort') })),
    строкаЗнач(слово('pv.devices'), '', пр.устройства),
    строкаЗнач(слово('pv.battery'), '', пр.батарея),
    строкаЗнач(слово('pv.fonts'), слово('pv.fontsHint'), пр.шрифты)))

  // --- WebRTC ---
  const утечка = рт.адреса.filter((а) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|fe80:|fd|fc)/i.test(а))
  телоЭл.append(блок('WebRTC', слово('pv.rtcSub'),
    строкаЗнач(слово('pv.rtcLocal'), утечка.length ? слово('pv.rtcLeak') : слово('pv.rtcClean'), утечка.length ? утечка.join(', ') : слово('pv.rtcNone'), утечка.length ? ЗНАК.плохо : ЗНАК.ок),
    строкаЗнач(слово('pv.rtcAll'), '', рт.нет ? слово('pv.rtcOff') : (рт.адреса.join(', ') || '—'))))

  // --- честные границы ---
  const п = (т) => { const э = элем('p', 'opis'); э.style.cssText = 'color:var(--text);margin:0'; э.textContent = т; return э }
  телоЭл.append(блок(слово('pv.limitsTitle'), slovoИлиПусто('pv.limitsSub'), п(слово('pv.limits1')), п(слово('pv.limits2')), п(слово('pv.limits3'))))
}

const slovoИлиПусто = (к) => { const т = слово(к); return т === к ? '' : т }

function нарисоватьСеть(место, р) {
  место.replaceChildren()
  if (!р) { место.append(элем('div', 'pusto', слово('pv.checkFail'))); return }
  if (!р.ok) { место.append(строкаЗнач(слово('pv.ip'), р.ошибка || '', слово('pv.ipFail'), ЗНАК.плохо)); return }
  const г = р.geo || {}
  место.append(
    строкаЗнач(слово('pv.ip'), слово('pv.ipHint'), `${г.ip || '—'}${г.countryCode ? ' · ' + г.countryCode : ''}${г.city ? ' · ' + г.city : ''}`, ЗНАК.ок),
    строкаЗнач(слово('pv.ping'), '', г.ms != null ? слово('prov.ms', { n: г.ms }) : '—'),
  )
}

;(async () => {
  try {
    const д = await мост.профили()
    S.профиль = (д.profiles || []).find((p) => p.id === д.activeId) || null
    S.гео = S.профиль?.proxyGeo || null
  } catch { /* моста нет — страница откроется пустой, это видно сразу */ }
  await нарисовать()
})()
