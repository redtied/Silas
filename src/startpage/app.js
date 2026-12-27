// The start page: the logo, block appearance, search, profile cards. The profile editor and app settings live in
// the settings window (settings.html): here only profile choice and the transitions there. The helpers ($, el, styleAvatar) are in ui.js.
// Profiles arrive via the narrow bridge window.silasStart (preload/page.ts). If you open the file outside the browser there is no bridge:
// we show an empty list and do not crash. Everything the user enters (a profile name) goes via textContent.
(() => {
  const bridge = window.silasStart

  // The tab title is from the dictionary, not from <title> in HTML: it is the ONLY title the user sees in
  // the tab strip, and with an English interface it stayed the Russian "New tab" (caught by the language test bench).
  document.title = tr('start.tabTitle')

  // --- The logo: an S with grooves (variant C), chrome. We wait for the font before drawing, otherwise canvas takes the system one. ---
  document.fonts.load('700 100px Unbounded', 'S').then(() => {
    const cv = $('logo')
    cv.getContext('2d').drawImage(mark(cv.width, 'C'), 0, 0)
  })

  // --- Block appearance (IntersectionObserver + CSS keyframes, no GSAP) ---
  const io = 'IntersectionObserver' in window
    ? new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target) } }, { threshold: 0.05 })
    : null
  function appearance(el, i) {
    el.classList.add('reveal'); el.style.setProperty('--i', i)
    if (io) io.observe(el); else el.classList.add('in')
  }
  document.querySelectorAll('.reveal').forEach((el) => (io ? io.observe(el) : el.classList.add('in')))

  // --- Search: the address or query goes to main (the search bridge). There is one implementation there: tabs.ts -> navigate(), and the search engine
  // from settings (shared/search.ts); here there is no copy of the logic or the search engine address. ---
  $('f').addEventListener('submit', (e) => {
    e.preventDefault()
    const v = $('q').value.trim()
    if (v && bridge) bridge.find2(v)
  })

  // --- Search suggestions (off by default, see main/search-suggestions.ts). A 150 ms debounce: every letter is a request
  // to the search engine, and typing fast must not mean "sending a request per letter". The text only via textContent. ---
  {
    const list = $('tip'), field = $('q')
    let timer = 0, currentOne = '', chosen = -1
    const hide = () => { list.hidden = true; list.replaceChildren(); chosen = -1 }
    const markChanged = (i) => { chosen = i; [...list.children].forEach((ll, k) => ll.classList.toggle('on', k === i)) }
    const submit = (tt) => { hide(); field.value = tt; bridge?.find2(tt) }
    field.addEventListener('input', () => {
      clearTimeout(timer)
      const q = field.value.trim()
      currentOne = q
      if (q.length < 2 || !bridge?.searchTips) { hide(); return }
      timer = setTimeout(async () => {
        let found = []
        try { found = await bridge.searchTips(q) } catch { /* suggestions are optional */ }
        if (field.value.trim() !== q || currentOne !== q) return // while we waited, the user typed more
        list.replaceChildren(); chosen = -1
        for (const tt of found) {
          const ll = makeEl('li', '', tt); ll.setAttribute('role', 'option')
          ll.addEventListener('mousedown', (e) => { e.preventDefault(); submit(tt) })
          list.append(ll)
        }
        list.hidden = !found.length
      }, 150)
    })
    field.addEventListener('keydown', (e) => {
      if (list.hidden) return
      const n = list.children.length
      if (e.key === 'ArrowDown') { e.preventDefault(); markChanged((chosen + 1) % n) }
      else if (e.key === 'ArrowUp') { e.preventDefault(); markChanged((chosen - 1 + n) % n) }
      else if (e.key === 'Escape') hide()
      else if (e.key === 'Enter' && chosen >= 0) { e.preventDefault(); submit(list.children[chosen].textContent) }
    })
    field.addEventListener('blur', () => setTimeout(hide, 120))
  }

  // --- Silas settings: the gear in the corner leads to the settings window; "slow the background" we apply to the logo field ---
  $('setbtn').onclick = () => bridge?.appSettings()
  // --- The start page look from settings.json: what to show, the block order, the card size. Changes on the fly. ---
  // The card size is measured by a probe card and cached, while mounted cards keep the old geometry: without this hook
  // switching "Small/Medium/Large" by a class on <main> moved nothing until restart. The hook is set by the cards block below.
  let recalcCards = null, previousSize = null
  const applyLook = (vv) => {
    const ss = vv.start, blocks = { mark: $('logo'), caption: document.querySelector('h1'), search: $('f'), cards: $('cards') }
    const mm = document.querySelector('main')
    // Own blocks (text/picture) are recreated entirely: there are few of them and edits are rare. Text only via textContent, the picture from the media folder
    mm.querySelectorAll('.own').forEach((ee) => ee.remove())
    for (const bb of ss.own || []) {
      const ee = makeEl('div', 'own own-' + bb.size + ' own-' + bb.align)
      if (bb.type === 'text') ee.textContent = bb.text
      else {
        const address = window.silasTheme?.media?.(bb.file)
        if (!address) continue
        const ii = document.createElement('img'); ii.alt = ''; ii.draggable = false; ii.src = address; ii.onerror = () => ee.remove(); ee.append(ii)
      }
      blocks[bb.id] = ee; mm.append(ee)
    }
    ss.order.forEach((ee, i) => { if (!blocks[ee]) return; blocks[ee].style.order = i; blocks[ee].style.display = ss.display[ee] === false ? 'none' : '' })
    m_classes(mm, ss.sizeCard)
    if (ss.sizeCard !== previousSize) { previousSize = ss.sizeCard; recalcCards?.() }
    LAYOUT_CONST.applyIt(vv, blocks) // free placement (anchor + offset) over the in-flow order
  }
  window.silasApplyLook = applyLook // the arrangement mode redraws blocks from its local copy of the look
  const m_classes = (mm, rr) => { m_remove(mm); mm.classList.add('rz-' + rr) }
  const m_remove = (mm) => { for (const kk of ['rz-s', 'rz-m', 'rz-l']) mm.classList.remove(kk) }
  if (window.silasKind) { applyLook(window.silasKind.currentOne()); window.silasKind.onChangeCall(applyLook) }
  MOTIF.start($('c')) // the background motif from the theme; a theme change switches it on the fly
  if (bridge) bridge.settings().then((nn) => MOTIF.slowIt(nn.slowDownBackground))
  if (!bridge) return

  // --- Profile cards ---
  const modes = { privacy: tr('start.modePrivacy'), profiles: tr('start.modeAntidetect') }
  const frame2 = $('p')
  let avatarsUrl = ''

  function card2(p, activeOne) {
    const b = makeEl('div', 'card' + (p.id === activeOne ? ' on' : '')); b.tabIndex = 0
    const gg = makeEl('button', 'gear'); gg.type = 'button'; gg.title = tr('start.profileSettings'); gg.setAttribute('aria-label', tr('start.profileSettings'))
    gg.append(svg('M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4zM12 3v2.4M12 18.6V21M3 12h2.4M18.6 12H21M5.6 5.6l1.7 1.7M16.7 16.7l1.7 1.7M5.6 18.4l1.7-1.7M16.7 7.3l1.7-1.7', 15, 1.4))
    gg.onclick = (e) => { e.stopPropagation(); bridge.profileSettings(p.id) }
    // We give the profile mark color to the whole card: the active one's edge and its glow are the color of THIS profile, not the shared
    // theme accent. So the row of cards reads at a glance, rather than looking like a row of identical grey tiles.
    if (p.mark && p.mark.color) b.style.setProperty('--mark', p.mark.color)
    // The bottom row is the network state by a dot: "no proxy" is not a neutral fact but the main way accounts get linked,
    // and the user must see it with peripheral vision, without reading closely.
    const noProxy = !p.proxy || p.proxy.type === 'net'
    const st = makeEl('div', 'state')
    st.append(makeEl('i', noProxy ? 'net' : 'ok'), makeEl('span', '', noProxy ? tr('start.noProxy') : p.proxy.type === 'vpn' ? tr('start.vpnName', { nameText: p.proxy.vpn || '' }) : tr('start.proxyHost', { host: p.proxy.host })))
    // The glass layer goes first: it is decorative, lies under the content and is distorted by a filter (index.html -> #glass)
    b.append(makeEl('div', 'glass'), gg, styleAvatar(makeEl('div'), p.mark, avatarUrl(avatarsUrl, p.avatar), 60), makeEl('div', 'nm', p.name),
      makeEl('div', 'md', p.mode==='privacy'&&p.strictIsolation===true ? tr('hdr.mode.strict') : p.id === activeOne ? tr('start.active') : modes[p.mode] || ''), st)
    b.onclick = () => { if (p.id !== activeOne) bridge.select(p.id); else $('q').focus() }
    return b
  }
  function newCard() {
    const b = makeEl('div', 'card add'); b.tabIndex = 0
    b.append(makeEl('div', 'glass'), makeEl('div', 'avatar', '+'), makeEl('div', 'nm', tr('start.newProfile')), makeEl('div', 'md', tr('start.createSetup')))
    b.onclick = () => bridge.newProfile() // the profile is created at once, its settings will open
    return b
  }

  // The list is live: a profile was deleted, created or renamed: the cards update at once, without a page reload. A deleted one leaves
  // with an animation (opacity + scale(.96), --t-tap), the others slide together (FLIP, --t) per design/animacii.md. Waiting for events from main (onProfiles) is not enough:
  // a page in another window or tab hears them only if main sends, so the safety net is to re-read on regaining focus and visibility.
  const token = (nameText) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(nameText)) || 0
  // Virtualization: "as many profiles as you like": only the cards of visible rows lie in the DOM (plus a row of margin above and below), the rest
  // exist only as data. Before, with 300 profiles 301 cards with avatars hung. The layout is computed by hand (flex-wrap with
  // centering of the last row is repeated): cards are position:absolute, left/top from the number in the list, the container height = the number of rows.
  // We do not guess the card size but measure it with a probe card: it depends on the chosen size (rz-s/m/l) and the theme.
  const GAP = 18
  const cards = new Map() // id -> { el, key }: only mounted ones
  let data = [], activeOne = null
  const newEl = newCard()
  window.LENS?.add(newEl)
  const slideOff = (until) => { for (const [el, r0] of until) { if (!el.isConnected) continue; const r1 = el.getBoundingClientRect(); const dx = r0.left - r1.left, dy = r0.top - r1.top; if (dx || dy) el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: token('--t'), easing: 'cubic-bezier(0.22, 1, 0.36, 1)' }) } }
  const snapshot = () => new Map([...frame2.children].filter((e) => !e.classList.contains('leave')).map((e) => [e, e.getBoundingClientRect()]))
  const cardKey = (p, act) => JSON.stringify([p.name, p.mark, p.avatar, p.mode, p.proxy ? [p.proxy.type, p.proxy.host, p.proxy.vpn] : 0, p.id === act])
  let first2 = true, size = null, geomEl = null
  const measure = () => {
    // the probe card is hidden and removed at once; we measure the profile one (the "New profile" text is shorter, the height is equalized by force)
    const pr = card2({ id: -1, name: 'Probe', mark: { color: '#888888', type: 'solid' }, mode: 'privacy' }, -2)
    pr.style.visibility = 'hidden'; pr.style.position = 'absolute'; frame2.append(pr)
    size = { w: pr.offsetWidth, h: pr.offsetHeight }; pr.remove()
  }
  const count2 = () => {
    if (!size || !size.w) measure()
    const W = frame2.clientWidth, n = data.length + 1
    const count4 = Math.max(1, Math.floor((W + GAP) / (size.w + GAP))), rowsCount = Math.ceil(n / count4)
    geomEl = { W, count4, rowsCount, n }
    frame2.style.height = rowsCount * (size.h + GAP) - GAP + 'px'
  }
  const placeSpot = (i) => {
    const { W, count4, n } = geomEl, rr = Math.floor(i / count4), kk = i % count4, inRow = Math.min(count4, n - rr * count4)
    const x0 = (W - (inRow * size.w + (inRow - 1) * GAP)) / 2
    return { left: x0 + kk * (size.w + GAP), top: rr * (size.h + GAP) }
  }
  const place = (el, i) => { const mm = placeSpot(i); el.style.position = 'absolute'; el.style.width = ''; el.style.height = size.h + 'px'; el.style.left = mm.left + 'px'; el.style.top = mm.top + 'px' }
  const unmount = (zz) => { window.LENS?.remove?.(zz.el); zz.el.remove() }
  const render = () => {
    if (!geomEl) return
    const sk = $('sk'), top = frame2.getBoundingClientRect().top - sk.getBoundingClientRect().top + sk.scrollTop
    const row = size.h + GAP, reserve = 1
    const ss = Math.max(0, Math.floor((sk.scrollTop - top) / row) - reserve), by = Math.floor((sk.scrollTop + sk.clientHeight - top) / row) + reserve
    const needs = new Set()
    for (let i = 0; i < geomEl.n; i++) {
      const rr = Math.floor(i / geomEl.count4); if (rr < ss || rr > by) continue
      const p = data[i]
      if (!p) { // the last cell is "New profile"
        needs.add('new'); place(newEl, i); if (!newEl.isConnected) { frame2.append(newEl); if (first2) appearance(newEl, i) }; continue
      }
      needs.add(p.id)
      const key = cardKey(p, activeOne), zz = cards.get(p.id)
      if (zz && zz.key === key) { place(zz.el, i); continue }
      const el = card2(p, activeOne); place(el, i)
      if (zz) { zz.el.replaceWith(el); window.LENS?.remove?.(zz.el) } else { frame2.append(el); if (first2) appearance(el, i + 1) }
      if (!first2) el.classList.add('in'); window.LENS?.add(el)
      cards.set(p.id, { el, key })
    }
    for (const [id, zz] of cards) if (!needs.has(id)) { cards.delete(id); unmount(zz) }
    if (!needs.has('new') && newEl.isConnected) { window.LENS?.remove?.(newEl); newEl.remove() }
  }
  recalcCards = () => {
    // We recreate the cards and do not edit them: their key does not depend on size, and "untouched" ones would stay with the old width
    for (const [, zz] of cards) unmount(zz)
    cards.clear(); if (newEl.isConnected) newEl.remove()
    size = null; count2(); render()
  }
  let frame = 0
  const defer = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; render() }) }
  $('sk').addEventListener('scroll', defer, { passive: true })
  new ResizeObserver(() => { const was = geomEl && geomEl.W; if (!was || was !== frame2.clientWidth) { count2(); render() } }).observe(frame2)
  new ResizeObserver(defer).observe($('sk'))
  function show({ profiles, activeId, avatarsUrl: u }) {
    avatarsUrl = u
    const until = first2 ? null : snapshot()
    const has = new Set(profiles.map((p) => p.id))
    for (const [id, zz] of cards) {
      if (has.has(id)) continue
      cards.delete(id); zz.el.classList.add('leave') // leaves at once, and stays in the flow while the animation plays (it is short)
      setTimeout(() => { window.LENS?.remove?.(zz.el); zz.el.remove() }, token('--t-tap') + 20)
    }
    // The active profile changed: we roll a wave across the logo field (design.md "Logo field"): the fingerprint was rebuilt,
    // and the field shows it literally. Not on the first drawing: when the page opens the wave has nowhere to come from.
    if (!first2 && activeOne !== null && activeId !== activeOne) MOTIF.wave?.()
    data = profiles; activeOne = activeId
    size = null; count2(); render()
    if (until) slideOff(until)
    first2 = false
  }
  const refresh = () => bridge.profiles().then(show)
  refresh()
  bridge.onProfiles?.(refresh)
  addEventListener('focus', refresh)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh() })})()
