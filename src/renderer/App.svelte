<script lang="ts">
  import type { SilasAPI, TabsState, Toast } from '../shared/ipc'
  import { HEADER_HEIGHT, PLATE_HEIGHT, WINDOW_BUTTONS_WIDTH, TRAFFIC_LIGHTS_WIDTH, ON_MAC, MAC_TABS_HEIGHT } from '../shared/tokens'
  import { labelColor } from '../shared/color'
  import { tr } from '../shared/i18n'
  import { featureEnabled } from '../shared/features'
  import { navigationIndex, contextMenuKey } from '../shared/ui-navigation'
  import { flip } from 'svelte/animate'
  import { cubicOut } from 'svelte/easing'
  import Avatar from './Avatar.svelte'
  import Logo from './Logo.svelte'
  import { LOOK_FACTORY, lookCopy, HEADER_ITEMS, type Look, type HeaderItem, type WidthMode } from '../shared/look'
  import { headerCalc, freeSpace, chain, minWidth, type HeaderGeometry } from '../shared/header-layout'
  const THRESHOLD = 6, GRID = 4

  const silas = (window as unknown as { silas: SilasAPI }).silas
  // Tab motion per design/animacii.md: a new one is opacity + translateY(-4px) over --t; closing is opacity + scale(.96) over --t-tap;
  // neighbors slide together via FLIP over --t. Durations come from tokens (with "reduce motion" they become 0).
  // Tab order by dragging (as in Chrome): a 4 px threshold so an ordinary click is not counted as a drag; the tab takes its place by cursor
  // position, neighbors move apart (FLIP, animate:flip), and a gap stands in its place. The new order goes to main (silas.reorderTab): it keeps it,
  // writes it into the session and counts Ctrl+1...9 by it. While there is no answer, we keep the order locally.
  const DRAG_THRESHOLD = 4
  // Moving a tab out into its own window: the tab must be pulled DOWN from the strip farther than its own height with a margin. The threshold is large
  // on purpose: an accidentally shaky hand must not spawn windows, and whoever drags a tab to the desktop drags it far.
  const MOVE_OUT_THRESHOLD = 64
  let localTabs = $state<TabsState['tabs'] | null>(null)
  let draggedTab = $state<number | null>(null)
  let movedOut = $state(false) // the tab was pulled out of the strip: the hint "release to open in its own window"
  // The profile name of ANOTHER window under the cursor. While a tab is dragged, we ask main: the page knows nothing about other windows,
  // and the user must see in advance whether the tab will go to a new window or move into the one under the cursor.
  // Without this the transfer looked like guessing: you release and then look for where the tab went.
  let wrapIn = $state<string | null>(null)
  let suppressClick = false
  function tabPress(e: PointerEvent, id: number) {
    if (e.button !== 0 || (e.target as Element).closest('.x') || edit) return
    const h0 = e.clientX, u0 = e.clientY, pointerId = e.pointerId; let started = false, ended = false; let poll: ReturnType<typeof setInterval> | undefined
    // There is nowhere to move a profile's last tab: the window would stay empty and the new one the same. main checks this too.
    const canMoveOut = () => (localTabs ?? state.tabs).length > 1
    const motion = (mm: PointerEvent) => {
      if (mm.pointerId !== pointerId || ended) return
      if (!started) { if (Math.abs(mm.clientX - h0) < DRAG_THRESHOLD && mm.clientY - u0 < DRAG_THRESHOLD) return; started = true; suppressClick = true; draggedTab = id; localTabs = [...state.tabs] }
      const wasMovedOut = movedOut
      movedOut = canMoveOut() && mm.clientY - u0 > MOVE_OUT_THRESHOLD
      if (movedOut && !wasMovedOut) poll = setInterval(() => void silas.windowUnderCursor().then((ii) => { if (!ended) wrapIn = movedOut ? ii : null }).catch(() => {}), 200)
      if (!movedOut && wasMovedOut) { clearInterval(poll); wrapIn = null }
      if (movedOut) return // dragging down, out of the strip: we no longer change the order, otherwise the tab would jump under the cursor
      const nodes = [...document.querySelectorAll('.tab')] as HTMLElement[]
      const list = localTabs!, from = list.findIndex((vv) => vv.id === id)
      // index = how many OTHER tabs are entirely to the left of the cursor
      if (from < 0) return
      let vv = 0; nodes.forEach((uu, i) => { if (i !== from) { const rr = uu.getBoundingClientRect(); if (mm.clientX > rr.left + rr.width / 2) vv++ } })
      if (vv !== from) { const nn = [...list]; const [tt] = nn.splice(from, 1); nn.splice(vv, 0, tt); localTabs = nn }
    }
    const finish = (cancelled: boolean) => {
      if (ended) return; ended = true
      removeEventListener('pointermove', motion); removeEventListener('pointerup', end); removeEventListener('pointercancel', cancel); removeEventListener('blur', blur)
      if (!cancelled && started && movedOut) silas.moveTabOut(id)
      else if (!cancelled && started && localTabs) { const index = localTabs.findIndex((vv) => vv.id === id); if (index !== state.tabs.findIndex((vv) => vv.id === id)) silas.reorderTab(id, index); setTimeout(() => { localTabs = null }, 500) }
      if (movedOut || cancelled) localTabs = null
      clearInterval(poll); wrapIn = null
      draggedTab = null; movedOut = false; setTimeout(() => { suppressClick = false }, 0)
    }
    const end = (ev: PointerEvent) => { if (ev.pointerId === pointerId) finish(false) }
    const cancel = (ev: PointerEvent) => { if (ev.pointerId === pointerId) finish(true) }
    const blur = () => finish(true)
    addEventListener('pointermove', motion); addEventListener('pointerup', end); addEventListener('pointercancel', cancel); addEventListener('blur', blur)
  }
  const token = (nameText: string) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(nameText)) || 0
  const input = () => ({ duration: token('--t'), easing: cubicOut, css: (t: number) => `opacity:${t}` }) // opacity only: the former 4 px shift read as "the tab jumps" (2026-12-04)
  const outPath = () => ({ duration: token('--t-tap'), css: (t: number) => `opacity:${t};transform:scale(${0.96 + 0.04 * t})` })
  // Plates in the header (blocking, questions, messages): slide in from above by their own height in 240 ms, leave in 160, per animacii.md.
  // Durations are computed from the --t token, not as a number: with "reduce motion" it is zero, and the motion honestly disappears.
  const plateEntry = () => ({ duration: Math.round(token('--t') * 1.2), easing: cubicOut, css: (t: number) => `opacity:${t};transform:translateY(${(1 - t) * -100}%)` })
  const plateExit = () => ({ duration: Math.round(token('--t') * 0.8), css: (t: number) => `opacity:${t};transform:translateY(${(1 - t) * -100}%)` })
  const MODE_UPPER = { privacy: tr('hdr.mode.privacy'), profiles: tr('hdr.mode.profiles') } as const

  let state = $state<TabsState>({ tabs: [], activeId: null, profiles: [], activeProfileId: 0, site: null, avatarsUrl: '' })
  let focusedTab = $state<number | null>(null)
  function tabKey(e: KeyboardEvent, id: number) {
    if (edit || e.altKey || e.ctrlKey || e.metaKey) return
    const target = e.currentTarget as HTMLButtonElement
    if (contextMenuKey(e.key, e.shiftKey)) {
      e.preventDefault(); e.stopPropagation()
      const box = target.getBoundingClientRect()
      silas.tabsMenu(id, Math.round(box.left), Math.round(box.bottom))
      return
    }
    const list = localTabs ?? state.tabs
    const at = navigationIndex(list.length, list.findIndex(t => t.id === id), e.key, 'horizontal')
    if (at === null) return
    e.preventDefault(); e.stopPropagation()
    const next = list[at].id
    focusedTab = next
    ribbon?.querySelector<HTMLButtonElement>('[data-id="' + next + '"] .title')?.focus()
  }
  const tabStop = (id: number) => {
    const list = localTabs ?? state.tabs
    return (list.some(t => t.id === focusedTab) ? focusedTab : state.activeId ?? list[0]?.id) === id ? 0 : -1
  }
  let address = $state('')
  let plate = $state(false)
  // The tab strip: the scrollable part of the bar. A reference is needed to scroll the active tab into the visible part:
  // switching from the keyboard (Ctrl+Tab) would otherwise select a tab that is not visible on screen.
  let ribbon = $state<HTMLDivElement | null>(null)
  $effect(() => {
    const uid = state.activeId
    const list = localTabs ?? state.tabs
    if (!ribbon || uid == null || !list.length) return
    // We read the titles on purpose: the tab width depends on them. A title arrives LATER than the tab itself ("New tab"
    // -> the site name), the tabs shift, and a scroll computed once at opening left the active one beyond the edge.
    for (const t of list) void t.title
    const node = ribbon.children[list.findIndex((t) => t.id === uid)]
    if (!(node instanceof HTMLElement)) return
    // We compute by offsetLeft ourselves rather than call scrollIntoView: offsetLeft is a place in layout, the flip animation does not shift it
    // (it moves transform), so a just-inserted tab does not send the scroll the wrong way.
    // offsetLeft of both is counted from the shared parent (the header is positioned), so we subtract: otherwise the bar's left margin
    // would be added to the tab's place, and the active tab would rest exactly against this margin beyond the edge.
    const edgeEnd = 14
    const leftEdge = node.offsetLeft - ribbon.offsetLeft, rightSide = leftEdge + node.offsetWidth
    if (leftEdge - edgeEnd < ribbon.scrollLeft) ribbon.scrollLeft = Math.max(0, leftEdge - edgeEnd)
    else if (rightSide + edgeEnd > ribbon.scrollLeft + ribbon.clientWidth) ribbon.scrollLeft = rightSide + edgeEnd - ribbon.clientWidth
  })
  // The header layout is a free arrangement of blocks (shared/look.ts -> HeaderBlock, calculation in shared/header-layout.ts), stored in settings.json
  let kind = $state<Look>(silas.kind())
  silas.onLook((vv) => { kind = vv })
  let edit = $state(false) // the "Customize header" mode: blocks in frames, dragged with the mouse, the selected one has width, layer, hiding
  let snapshot: Look | null = null // the layout at the start of editing: "Cancel" restores it
  silas.onAddressFocus(() => { const pp = document.getElementById('address') as HTMLInputElement | null; pp?.focus(); pp?.select() })
  silas.onHeaderEdit(() => { snapshot = lookCopy(kind); edit = true; chosen = null; heightPx() })
  const SHORTCUT_LABEL: Record<HeaderItem, string> = { mark: tr('hdr.el.mark'), nav: tr('hdr.el.nav'), address: tr('hdr.el.addressBar'), shield: tr('hdr.el.shield'), chip: tr('hdr.el.chip') }
  const MODES: Array<[WidthMode, string]> = [['auto', tr('hdr.w.auto')], ['fix', tr('hdr.w.fix')], ['share', tr('hdr.w.shareWindow')], ['do-neighbor', tr('hdr.w.upNeighbour')]]

  let W = $state(0) // the header row width; the layout is recalculated on any window resize
  let natural = $state<Partial<Record<HeaderItem, number>>>({}) // the measured width of "by content" blocks (profile name, shield counter)
  let chosen = $state<HeaderItem | null>(null)
  let drag = $state<{ id: HeaderItem; left: number } | null>(null)
  let guide = $state<number | null>(null)
  const windowWidth = $derived(W || window.innerWidth)
  const geomEl = $derived(headerCalc(kind.header, windowWidth, natural, drag ?? undefined))
  const hiddenOnes = $derived(HEADER_ITEMS.filter((ee) => kind.header[ee].hide))

  // We measure the "by content" blocks: their width is set by the content, not the layout, and it changes (profile name, the shield appeared/disappeared)
  function measurement(node: HTMLElement, id: HeaderItem) {
    // Applying layout inside ResizeObserver can suppress the next size notification.
    // Defer it so hiding tools also returns the freed width to the address field.
    let frame = 0
    const oo = new ResizeObserver(() => {
      if (frame) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (kind.header[id].width.mode === 'auto' && natural[id] !== node.offsetWidth) natural[id] = node.offsetWidth
      })
    })
    oo.observe(node)
    return { destroy: () => { oo.disconnect(); cancelAnimationFrame(frame) } }
  }
  const save = (nn: Look) => { kind = nn; silas.setLookValue(nn) }
  const change2 = (ff: (nn: Look) => void) => { const nn = lookCopy(kind); ff(nn); save(nn) }

  // Dragging: a 4 px grid, edges and centers of the window and neighbors, Alt means no snapping. On release, anchor by the nearest third of the window.
  let press2: { id: HeaderItem; x: number; left0: number; moved: boolean } | null = null
  function press3(e: PointerEvent, id: HeaderItem) {
    if (!edit || e.button !== 0) return
    e.preventDefault(); chosen = id
    const gg = geomEl[id]; if (!gg) return
    press2 = { id, x: e.clientX, left0: gg.left, moved: false }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  function move(e: PointerEvent) {
    if (!press2) return
    const { id, x, left0 } = press2, widthPx = geomEl[id]?.width ?? 0
    if (!press2.moved && Math.abs(e.clientX - x) < 3) return
    press2.moved = true
    let ll = left0 + e.clientX - x, lin: number | null = null
    if (!e.altKey) {
      const lines2 = [0, windowWidth / 2, windowWidth]
      for (const dd of HEADER_ITEMS) { const gg = geomEl[dd]; if (gg && dd !== id && gg.width > 0) lines2.push(gg.left, gg.left + gg.width / 2, gg.left + gg.width) }
      let best2 = THRESHOLD + 1
      for (const see of [0, widthPx / 2, widthPx]) for (const ifFlag of lines2) { const rr = ifFlag - (ll + see); if (Math.abs(rr) < Math.abs(best2) && Math.abs(rr) <= THRESHOLD) { best2 = rr; lin = ifFlag } }
      ll = lin !== null ? ll + best2 : Math.round(ll / GRID) * GRID
    }
    guide = lin
    drag = { id, left: ll }
  }
  function release() {
    const nn = press2; press2 = null; guide = null
    if (!nn || !drag || !nn.moved) { drag = null; return }
    const id = nn.id, widthPx = geomEl[id]?.width ?? 0
    const next2 = chain(kind.header, id) // blocks anchored to this one move together with it: we do not compare with them
    const foreigners: HeaderGeometry = {}
    for (const dd of HEADER_ITEMS) if (dd !== id && !next2.has(dd) && geomEl[dd]) foreigners[dd] = geomEl[dd]
    const ll = freeSpace(foreigners, id, Math.min(Math.max(drag.left, 0), Math.max(0, windowWidth - widthPx)), widthPx, windowWidth)
    drag = null
    if (ll === null) return // no room: the block returns where it was
    change2((vv) => {
      const bb = vv.header[id]; delete bb.link; bb.layer = bb.layer
      const cent = ll + widthPx / 2, share = cent / windowWidth
      if (bb.width.mode === 'do-neighbor' || share < 1 / 3) { bb.ax = 'l'; bb.dx = Math.round(ll) }
      else if (share > 2 / 3) { bb.ax = 'r'; bb.dx = Math.round(windowWidth - (ll + widthPx)) }
      else { bb.ax = 'c'; bb.dx = Math.round(cent - windowWidth / 2) }
    })
  }
  // A width handle at the right edge of the selected block: drag it and the mode becomes "fixed" ("window share" stays a share)
  function handlePress(e: PointerEvent) {
    if (!chosen) return
    e.preventDefault(); e.stopPropagation()
    const id = chosen, w0 = geomEl[id]?.width ?? 0, x0 = e.clientX, mm = minWidth(id)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    const dv = (ev: PointerEvent) => {
      const w = Math.min(Math.max(Math.round(w0 + ev.clientX - x0), mm), windowWidth)
      const nn = lookCopy(kind), sh = nn.header[id].width
      if (sh.mode === 'share') sh.share = Math.min(100, Math.max(5, Math.round(w / windowWidth * 100)))
      else { sh.mode = 'fix'; sh.px = w }
      kind = nn
    }
    const end = () => { removeEventListener('pointermove', dv); removeEventListener('pointerup', end); silas.setLookValue($state.snapshot(kind)) } // a state proxy is not cloned over IPC: we give a snapshot
    addEventListener('pointermove', dv); addEventListener('pointerup', end)
  }
  function widthModeValue(id: HeaderItem, rr: WidthMode) {
    const gg = geomEl[id]; if (!gg) return
    change2((nn) => {
      const bb = nn.header[id], sh = bb.width
      sh.mode = rr
      if (rr === 'fix') sh.px = Math.max(minWidth(id), Math.round(gg.width))
      if (rr === 'share') sh.share = Math.min(100, Math.max(5, Math.round(gg.width / windowWidth * 100)))
      if (rr === 'do-neighbor' && !bb.link) { bb.ax = 'l'; bb.dx = Math.round(gg.left) } // "to neighbor" grows right from the left edge
    })
  }
  const layer = (id: HeaderItem, dd: number) => change2((nn) => { nn.header[id].layer = Math.max(-20, Math.min(20, nn.header[id].layer + dd)) })
  const hide = (id: HeaderItem, yes: boolean) => { change2((nn) => { nn.header[id].hide = yes }); if (yes && chosen === id) chosen = null }
  const putBack = (id: HeaderItem) => change2((nn) => { nn.header[id] = lookCopy(LOOK_FACTORY).header[id] })
  function resetHeader() { change2((nn) => { nn.header = lookCopy(LOOK_FACTORY).header }); chosen = null } // we reset only the header: the start page is separate
  // Both "Done" and "Cancel" return the user to the "Appearance" settings they came from
  function done() { edit = false; chosen = null; heightPx(); silas.headerReady() }
  function cancel() { if (snapshot) { kind = snapshot; silas.setLookValue(snapshot) } done() }
  // A message with a button (a link opened in another profile). Switching the profile is only on the user's press, not by itself.
  let toast = $state<Toast | null>(null)
  let toastTimer: ReturnType<typeof setTimeout> | undefined
  silas.onToast((tt) => { toast = tt; heightPx(); clearTimeout(toastTimer); if (tt.question === undefined && !tt.pinned && !tt.password) toastTimer = setTimeout(() => { toast = null; heightPx() }, 9000) }) // the permission question hangs until answered (main will refuse itself after a minute)
  const questionText = (j: string): string => { try { const kk = JSON.parse(j) as { origin: string; p: string; m: string[] }; const key = kk.p === 'media' ? (kk.m.length === 1 ? (kk.m[0] === 'audio' ? 'perm.ask.mic' : 'perm.ask.cam') : 'perm.ask.media') : 'perm.ask.' + kk.p; return tr(key, { site: kk.origin }) } catch { return '' } }
  const pinText = (j: string): { nameText: string } => { try { return { nameText: (JSON.parse(j) as { name: string }).name } } catch { return { nameText: '' } } }
  const reply2 = (id: number, ok: boolean) => { silas.permissionReply(id, ok); closeToast() }
  const closeToast = () => { toast = null; clearTimeout(toastTimer); heightPx() }
  // The "restore the previous session" plate is pointless once the user has opened a profile by hand (it stayed on screen, complaint 2026-12-05)
  $effect(() => { if (profile && toast?.session2) closeToast() })
  let proxyErrorMsg = $state<string | null>(null) // the proxy does not work: a plate with a "Network settings" button

  // --- File flight to the downloads button (as in Safari) ---
  // Why: a download starts silently, and the user does not understand whether anything happened after the press. A small
  // "file" flying to the downloads button answers that without a word and without a plate.
  //
  // WHY THE FLIGHT IS NOT FROM THE LINK ITSELF. The header is a separate view the height of the header; it physically
  // cannot draw anything over the page, the page lies in its own view. A transparent whole-window layer is not an option either: a view in
  // Electron takes the mouse entirely, and for half a second the window would accept no presses. So the file comes out of the bottom edge
  // of the header EXACTLY UNDER THE CURSOR (the main thing is the link with the place where they pressed) and flies to the button.
  // Only transform and opacity move (design/animacii.md), the element lives 560 ms and removes itself.
  let flights = $state<Array<{ nn: number; x: number; y: number; dx: number; dy: number }>>([])
  let flightCount = 0
  silas.onDownloadFlight((tt) => {
    // The downloads button arrives with the same state message as the download itself, but is drawn a bit later:
    // so we do not look for the target at once. If not found (the button is hidden), we aim at the right edge of the header.
    // With a timer, NOT requestAnimationFrame: a covered window has no frames at all, and rAF then never happens:
    // the flight would be silently lost for someone downloading a file from a window lying under another (caught by the test bench).
    setTimeout(() => {
      const btn = document.querySelector('.dlbtn') as HTMLElement | null
      const rr = btn?.getBoundingClientRect()
      const cx = rr ? rr.left + rr.width / 2 : innerWidth - 80
      const cy = rr ? rr.top + rr.height / 2 : HEADER_HEIGHT / 2
      const x = Math.max(12, Math.min(innerWidth - 12, tt.x))
      const y = HEADER_HEIGHT - 4 // the bottom edge of the header: its view ends below
      const nn = ++flightCount
      flights = [...flights, { nn, x, y, dx: cx - x, dy: cy - y }]
      setTimeout(() => { flights = flights.filter((pp) => pp.nn !== nn) }, 560)
    }, 60)
  })

  const profile = $derived(state.profiles.find((p) => p.id === state.activeProfileId))
  const currentUrl = $derived(state.tabs.find((t) => t.id === state.activeId)?.url ?? '')
  // Whether the ACTIVE tab is loading: the strip under the header shows only it. A strip from a background tab would lie about what
  // the user sees right now.
  const loading = $derived(!!state.tabs.find((t) => t.id === state.activeId)?.loading)
  const https = $derived(currentUrl.startsWith('https://'))
  const site = $derived(state.site)

  // The address field is overwritten from the page unless the user is TYPING in it. Before, "the field is focused" was enough to stop the sync: after Cmd+L or choosing a profile the focus stayed in
  // the field and the address went stale when the tab changed (the Mac tester saw github.com over a YouTube tab). Now only real typing since the focus protects it, and a switch of the tab ends it.
  let userTyped = false, lastActive: number | null = null
  silas.onState((s) => {
    state = s
    const hadError = proxyErrorMsg
    proxyErrorMsg = s.proxyError ?? null
    if (hadError !== proxyErrorMsg) heightPx()
    // We went to a page without a site (the start page): there is nothing for the blocking plate to do there, we close it and restore the height.
    if (!s.site && plate) { plate = false; heightPx() }
    // We do not overwrite what the user is typing right now: we sync only if the field is not focused.
    const switchedTab = s.activeId !== lastActive; lastActive = s.activeId
    if (switchedTab) userTyped = false
    if (document.activeElement?.id !== 'address' || !userTyped) {
      address = s.tabs.find((t) => t.id === s.activeId)?.url.replace(/^about:blank$/, '') ?? ''
    }
  })

  $effect(() => { void tabsShown; heightPx() })
  // The host shown in the address field while it is not being edited (Safari shows "example.com", the full address appears on a click)
  const shownHost = $derived.by(() => { try { const u = new URL(address); return /^https?:$/.test(u.protocol) ? u.hostname.replace(/^www./, '') : address } catch { return address } })
  // The blocking plate expands the header by the view's REAL height (main changes it and shifts the tabs): a dropdown
  // over the page would not work: the tab's WebContentsView is drawn over the header. We do not animate the height (it stutters on an i3).
  // The profile menu does not live here at all: it is a separate transparent view over the tab (main/menu.ts).
  // On a Mac the tab row is there only while there are two or more tabs (as in Safari): with one tab the page starts right under the toolbar.
  const tabsShown = $derived(!ON_MAC || (localTabs ?? state.tabs).length >= 2)
  const heightPx = () => silas.heightPx(HEADER_HEIGHT + (ON_MAC && tabsShown ? MAC_TABS_HEIGHT : 0) + (edit ? PLATE_HEIGHT * 2 : plate || proxyErrorMsg || toast ? PLATE_HEIGHT : 0))
  function togglePlate(open = !plate) {
    plate = open
    heightPx()
  }
  // An exception by domain, not a global switch. main determines the domain from the active tab.
  function decide(turnOff: boolean) {
    silas.blockingForSite(turnOff)
    togglePlate(false)
  }

  // The caption under the profile name: the country and address from which sites see THIS profile. Until the proxy is checked, we honestly
  // write "not checked": showing a country from settings would be a promise nobody verified.
  function chipCaption(pp: Profile): string {
    const pr = pp.proxy
    if (!pr || pr.type === 'net') return tr('hdr.chip.direct')
    const gg = pp.proxyGeo
    if (!gg?.ip) return tr('hdr.chip.unchecked')
    return [gg.countryCode, gg.ip, tr('diagnostic.previous')].filter(Boolean).join(' · ')
  }

  // Address bar suggestions: the list is drawn by main with its own layer (the header is narrow, the list goes past its edge). We type and ask
  // (main itself stays silent if suggestions are off in settings), arrows move the choice, Enter takes the chosen one.
  let tooltipTimer = 0
  function typing() {
    userTyped = true
    clearTimeout(tooltipTimer)
    const pp = document.getElementById('address') as HTMLInputElement | null
    if (!pp) return
    tooltipTimer = window.setTimeout(() => { const rr = pp.getBoundingClientRect(); silas.addressInput(address, Math.round(rr.left), Math.round(rr.bottom + 4), Math.round(rr.width)) }, 150)
  }
  function addressKeys(e: KeyboardEvent) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); silas.addressStep(e.key === 'ArrowDown' ? 1 : -1) }
    else if (e.key === 'Escape') silas.addressHide()
  }
  async function submit(e: SubmitEvent) {
    e.preventDefault()
    clearTimeout(tooltipTimer)
    const chosenThing = await silas.addressChosen()
    if (chosenThing) { address = chosenThing; silas.navigate(chosenThing); return }
    silas.addressHide()
    if (address.trim()) silas.navigate(address.trim())
  }
</script>

<svelte:window onkeydown={(e) => { if (e.key !== 'Escape') return; if (edit) done(); else if (plate) togglePlate(false) }} />

<header class:mac={ON_MAC} style="--mark: {profile ? labelColor(profile.mark, profile.id) : 'var(--steel-hi)'}">
  {#if ON_MAC}
  <!-- macOS, as in Safari: ONE toolbar row. Left to right: traffic lights, sidebar, back/forward, our icon buttons, the address field (host only until it is pressed, translate and reload
       inside), the shield, the live counter, downloads, new tab, the profile chip. Nothing overlaps: when the window narrows, whole groups drop out by the width of the header (see the container rules). -->
  <form class="macbar" onsubmit={submit}>
    <div class="mside"><div class="mleft">{@render element('mark')}{@render element('nav')}</div><div class="mtools">{@render tools()}</div></div>
    {@render element('address')}
    <div class="mright">
      {@render element('shield')}
      {@render liveCounter()}
      {@render dlBtn()}
      <button type="button" class="ic newtab" aria-label={tr('tab.new')} title={tr('tab.newHint')} onclick={() => silas.newTab()}>
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 3v10M3 8h10" /></svg>
      </button>
      {@render chipBtn()}
    </div>
  </form>
{/if}
{#if tabsShown}
  <div class="tabs" style={ON_MAC ? undefined : `padding-right: ${WINDOW_BUTTONS_WIDTH}px; padding-left: 12px`}>
    <!-- The tab bar scrolls separately from the "+" button: the thirtieth tab used to go past the window edge
         and could not be reached with the mouse at all. The active tab scrolls into the visible part by itself. -->
    <div class="strip" bind:this={ribbon} role="tablist" aria-label={tr('hotkey.group.tabs')}>
    {#each (localTabs ?? state.tabs) as t (t.id)}
      <!-- The cross is a separate button beside: a button inside a button is invalid HTML -->
      <!-- A sleeping tab: dim and with a circle-dot instead of a filled one. It must not be hidden, the user must see it is in place -->
      <!-- data-id: our own test benches find the tab by it, and the code does not need it: it is read from each -->
      <div class="tab" role="presentation" data-id={t.id} class:active={t.id === state.activeId} class:sleeping={t.sleeping} class:lifted={draggedTab === t.id} class:moveOut={movedOut && draggedTab === t.id} onpointerdown={(e) => tabPress(e, t.id)} onclick={(e) => { if (!suppressClick && !(e.target as Element).closest('button')) silas.select(t.id) }} oncontextmenu={(e) => { e.preventDefault(); const box = (e.currentTarget as HTMLElement).getBoundingClientRect(); silas.tabsMenu(t.id, e.clientX || Math.round(box.left), e.clientY || Math.round(box.bottom)) }} in:input out:outPath animate:flip={{ duration: token('--t'), easing: cubicOut }}>
        <!-- A fixed-width slot for the icon: the loading circle, the site icon and "empty" take the same place, otherwise the tab
             title shifted on every state change (jumps on opening) -->
        <button class="title" type="button" role="tab" aria-selected={t.id === state.activeId} tabindex={tabStop(t.id)} onfocus={() => { focusedTab = t.id }} onblur={(e) => { if (!(e.relatedTarget instanceof Node) || !ribbon?.contains(e.relatedTarget)) focusedTab = null }} onkeydown={(e) => tabKey(e, t.id)} title={t.sleeping ? tr('tab.sleepingHint') : t.title} onclick={(e) => { e.stopPropagation(); if (!suppressClick) silas.select(t.id) }}>
        <span class="slot">
        {#if t.loading}<span class="dot" aria-label={tr('tab.loading')}></span>{:else if t.sleeping}<span class="dot sleeping" aria-label={tr('tab.sleeping')}></span>{:else if t.icon}<img class="fav" src={t.icon} alt="" width="14" height="14" draggable="false" />{/if}
        </span>
        <!-- The site icon, as in Chrome. Only from a data URL that main already downloaded via the profile session: the header itself does not go to the network -->
        <span class="tabtext">{t.title}</span></button>
        <button class="x" aria-label={tr('tab.close')} onclick={() => silas.close(t.id)}>
          <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </div>
    {/each}
    </div>
    {#if movedOut}
      <!-- A hint during dragging: where exactly the tab will go if released right now -->
      <span class="moveOut-tip" in:input>{wrapIn === null ? tr('tab.outNew') : tr('tab.outTo', { nameText: wrapIn || tr('hdr.chip.none') })}</span>
    {/if}
    {#if !ON_MAC}
    <button class="plus" aria-label={tr('tab.new')} title={tr('tab.newHint')} onclick={() => silas.newTab()}>
      <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 3v10M3 8h10" /></svg>
    </button>
    {/if}
  </div>
  {/if}

  {#snippet element(id: HeaderItem)}
    {#if id === 'mark'}
      {#if ON_MAC}
        <!-- Safari's sidebar button: here it opens the bookmarks and history panel -->
        <button type="button" class="ic side" aria-label={tr('hdr.bookmarks')} title={tr('hdr.bookmarks')} onclick={() => silas.openBookmarks()}>
          <svg viewBox="0 0 18 16" width="18" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="1.5" y="2" width="15" height="12" rx="3" /><path d="M6.5 2v12" /></svg>
        </button>
      {:else}
        <span class="logo"><Logo /></span>
      {/if}
    {:else if id === 'nav'}
      <button type="button" class="ic" aria-label={tr('nav.back')} onclick={() => silas.back()}>
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3L5 8l5 5" /></svg>
      </button>
      <button type="button" class="ic" aria-label={tr('nav.forward')} onclick={() => silas.forward()}>
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3l5 5-5 5" /></svg>
      </button>
      {#if !ON_MAC}
      <button type="button" class="ic" aria-label={tr('nav.reload')} onclick={() => silas.refresh()}>
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5V5h-2.5" /></svg>
      </button>
      {/if}
    {:else if id === 'address'}
      <label class="addr">
        <!-- The profile mark: the only color in the header next to the avatar and the active tab's edge -->
        <span class="mark" title={tr('hdr.mark', { name: profile?.name ?? '' })}></span>
        {#if profile?.mode === 'privacy' && profile.strictIsolation}
          <span class="strictTag" title={tr('sprof.strictIsolationWarning')}>{tr('hdr.mode.strict')}</span>
        {:else if profile?.mode === 'privacy' && profile.blockSharedWorker && !state.workerRestartRequired}
          <span class="strictTag" title={tr('sprof.sharedWorkerWarning')}>{tr('hdr.mode.sharedOff')}</span>
        {/if}
        {#if state.workerRestartRequired}
          <span class="strictTag workerRestart" title={tr('sprof.sharedWorkerRestart')}>{tr('hdr.mode.workerRestart')}</span>
        {/if}
        {#if https}
          <svg class="lock" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-label={tr('hdr.secure')}><rect x="3" y="7" width="10" height="7" rx="2" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" /></svg>
        {/if}
        {#if ON_MAC && address}<span class="host" aria-hidden="true">{shownHost}</span>{/if}
        <input id="address" bind:value={address} placeholder={tr('hdr.addr')} spellcheck="false" oninput={typing} onkeydown={addressKeys} onblur={() => { userTyped = false; clearTimeout(tooltipTimer); setTimeout(() => silas.addressHide(), 150) }} />
        {#if (state.zoom ?? 100) !== 100}
          <!-- Page zoom is not 100%: an icon with a number, a press returns 100% -->
          <button type="button" class="zoom" title={tr('hdr.zoom.tip', { z: state.zoom ?? 100 })} aria-label={tr('hdr.zoom.aria', { z: state.zoom ?? 100 })} onclick={(e) => { e.preventDefault(); silas.resetZoom() }}>
            <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="7" cy="7" r="4.2" /><path d="M10.2 10.2L13.5 13.5M5.2 7h3.6" />{#if (state.zoom ?? 100) > 100}<path d="M7 5.2v3.6" />{/if}</svg>
            <span>{state.zoom}%</span>
          </button>
        {/if}
        {#if ON_MAC && site}
          <button type="button" class="addrReload addrTr" aria-label={tr('hdr.translate')} title={tr('hdr.translate')} onclick={(e) => { e.preventDefault(); silas.translatePage() }}>
            <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4h5.5M4.4 4c0 2.6-.9 4.6-2.4 5.8M3 6.4c.6 1.9 2 3.1 3.6 3.6M8.4 13.5l2.6-7 2.6 7M9.2 11.6h4.4" /></svg>
          </button>
        {/if}
        {#if ON_MAC}
          <button type="button" class="addrReload" aria-label={tr('nav.reload')} title={tr('nav.reload')} onclick={(e) => { e.preventDefault(); silas.refresh() }}>
            <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5V5h-2.5" /></svg>
          </button>
        {/if}
      </label>
    {:else if id === 'shield'}
      {#if site || edit}
        <button type="button" class="shield" class:off={site?.exempt} class:open={plate} aria-label={tr('hdr.shield.aria')} title={site?.exempt ? tr('hdr.shield.off') : tr('hdr.shield.count', { n: site?.blocked ?? 0 })} onclick={() => togglePlate()}>
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 1.8l5 1.8v4.2c0 3-2.1 5-5 6.4-2.9-1.4-5-3.4-5-6.4V3.6z" />{#if site?.exempt}<path d="M3 13L13 3" />{/if}</svg>
          {#if site && !site.exempt && site.blocked > 0}<span class="cnt">{site.blocked > 99 ? '99+' : site.blocked}</span>{/if}
        </button>
      {/if}
    {:else if id === 'chip'}
      {#if profile}
        {@render tools()}
        {@render translateBtn()}
        {@render dlBtn()}
        {@render liveCounter()}
      {/if}
      {@render chipBtn()}
    {/if}
  {/snippet}

  {#snippet chipBtn()}
    {#if profile}
      <button type="button" class="chip" aria-haspopup="menu" title={tr('hdr.chip.profiles')} onclick={() => silas.openMenu()}>
        <Avatar {profile} avatarsUrl={state.avatarsUrl} size={24} />
        <span class="who">
          <span class="nm">{profile.name}</span>
          <!-- The chip's second line: instead of the mode we show the country and IP that sites see NOW. The mode the user
               chose themselves and remembers, while "from which address I sit" is what gets accounts linked. -->
          <span class="md">{chipCaption(profile)}</span>
        </span>
        {#if profile.proxy && profile.proxy.type !== 'net' && profile.proxyGeo?.countryCode}
          <span class="flag" title={tr('hdr.chip.ipTip', { ip: profile.proxyGeo.ip ?? '—' })}>{profile.proxyGeo.countryCode}</span>
        {:else if !profile.proxy || profile.proxy.type === 'net'}
          <span class="flag net" title={tr('hdr.chip.noProxyTip')}>{tr('hdr.chip.noProxy')}</span>
        {/if}
        <svg class="chev" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4" /></svg>
      </button>
    {:else}
      <!-- No profile chosen: the browser starts without a profile and opens nothing by itself. The chip leads to the choice menu. -->
      <button type="button" class="chip" aria-haspopup="menu" title={tr('hdr.chip.pick')} onclick={() => silas.openMenu()}>
        <span class="who"><span class="nm">{tr('hdr.chip.none')}</span><span class="md">{tr('hdr.chip.nonet')}</span></span>
        <svg class="chev" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4" /></svg>
      </button>
    {/if}
  {/snippet}
  {#snippet tools()}
      <!-- Extensions in the HEADER, as in Chrome: pinned icons and a puzzle button. Before, they lived only in the shared settings:
           i.e. the browser suggested going into settings to press a wallet. The icon is the real extension icon from
           its manifest; if there is none, the first letter of the name. A right click on an icon unpins it. -->
      {#each (state.extensions ?? []).filter((rr) => rr.pinned) as rr (rr.uid)}
        <!-- Pressing an icon opens a popup UNDER IT, as in Chrome: only the header knows the button's place, so
             we compute the rectangle here and hand it to main. A second press on the same icon closes the popup. -->
        <button type="button" class="extButton" title={tr('hdr.ext.open', { nameText: rr.nameText })} aria-label={rr.nameText}
          onclick={(e) => { const bb = (e.currentTarget as HTMLElement).getBoundingClientRect(); silas.extensionPopupCall(rr.uid, { x: Math.round(bb.left), y: Math.round(bb.top), w: Math.round(bb.width), h: Math.round(bb.height) }) }}
          oncontextmenu={(e) => { e.preventDefault(); silas.pinExtension(rr.uid, false) }}>
          {#if rr.icon}<img src={rr.icon} alt="" width="16" height="16" />{:else}<span class="letter">{rr.nameText.slice(0, 1).toUpperCase()}</span>{/if}
        </button>
      {/each}
      {#if (state.extensions ?? []).length > 0}
        <button type="button" class="extButton puzzle" title={tr('hdr.ext.all')} aria-label={tr('hdr.ext.all')} onclick={() => silas.extensionOpenCall('')}>
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M6.4 2.2a1.5 1.5 0 013 0V3h1.9c.4 0 .7.3.7.7v1.9h.8a1.5 1.5 0 010 3h-.8v1.9c0 .4-.3.7-.7.7H9.4v.8a1.5 1.5 0 01-3 0v-.8H4.5a.7.7 0 01-.7-.7V9.4H3a1.5 1.5 0 010-3h.8V4.5c0-.4.3-.7.7-.7h1.9z" /></svg>
        </button>
      {/if}
      <!-- The AI panels and the wallet are pinned in the header with the same icons as extensions: these are the browser's "apps",
           and they must open with one press, not via a menu. Sign-in to them is on the sites themselves, in the profile
           partition; the wallet appears only if it is on for this profile. -->
      {#if featureEnabled(state.features, 'claude')}
      <button type="button" class="extButton" title={tr('hdr.claude')} aria-label={tr('hdr.claude')} onclick={() => silas.openAi('claude')}>
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M8 2.2v11.6M3 4.5l10 7M13 4.5l-10 7" /></svg>
      </button>
      {/if}
      {#if featureEnabled(state.features, 'gpt')}
      <button type="button" class="extButton" title={tr('hdr.gpt')} aria-label={tr('hdr.gpt')} onclick={() => silas.openAi('gpt')}>
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M8 2.4 13 5.2v5.6L8 13.6 3 10.8V5.2z" /><path d="M8 5.6 10.6 7v2L8 10.4 5.4 9V7z" /></svg>
      </button>
      {/if}
      {#if featureEnabled(state.features, 'agent')}
      <button type="button" class="extButton" title={tr('hdr.agent')} aria-label={tr('hdr.agent')} onclick={() => silas.openAi('agent')}>
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2v2M4 5h8a1.5 1.5 0 0 1 1.5 1.5v4A1.5 1.5 0 0 1 12 12H4a1.5 1.5 0 0 1-1.5-1.5v-4A1.5 1.5 0 0 1 4 5zM6 8.2v.1M10 8.2v.1M6 14h4" /></svg>
      </button>
      {/if}
      <button type="button" class="extButton" title={tr('hdr.pageTheme')} aria-label={tr('hdr.pageTheme')} aria-pressed={state.pageTheme === 'dark'} onclick={() => silas.togglePageTheme()}>
        {#if state.pageTheme === 'dark'}
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13.2 9.6A5.6 5.6 0 1 1 6.4 2.8a4.4 4.4 0 0 0 6.8 6.8z" /></svg>
        {:else}
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><circle cx="8" cy="8" r="2.8" /><path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M3.6 12.4l1.1-1.1M11.3 4.7l1.1-1.1" /></svg>
        {/if}
      </button>
      {#if featureEnabled(state.features, 'sync')}
      <button type="button" class="extButton" title={tr('hdr.sync')} aria-label={tr('hdr.sync')} onclick={() => silas.toggleSync()}>
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M13 6.5A5 5 0 0 0 4 5M3 2.5V5h2.5M3 9.5A5 5 0 0 0 12 11M13 13.5V11h-2.5" /></svg>
      </button>
      {/if}
      {#if state.record}
        <!-- Action recording is running (Pro): the red dot and "Stop" are the only way to stop and save the scenario -->
        <button type="button" class="extButton recb" title={tr('hdr.recStop')} aria-label={tr('hdr.recStop')} onclick={() => silas.stopRecordingCall()}>
          <svg viewBox="0 0 16 16" width="15" height="15"><circle cx="8" cy="8" r="4.2" fill="currentColor" /></svg>
        </button>
      {/if}
      {#if state.wallet}
        <button type="button" class="extButton" title={tr('hdr.wallet')} aria-label={tr('hdr.wallet')} onclick={() => silas.openWalletCall()}>
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M2.5 5.2A1.7 1.7 0 0 1 4.2 3.5h7.1c.5 0 .9.4.9.9v.8" /><path d="M2.5 5.2v6.3c0 .6.5 1 1 1h9c.6 0 1-.4 1-1V6.2c0-.6-.4-1-1-1h-9c-.5 0-1-.4-1-1z" /><circle cx="10.9" cy="8.8" r="0.9" fill="currentColor" stroke="none" /></svg>
        </button>
      {/if}
      {#if state.chat && featureEnabled(state.features, 'chat')}
        <!-- Chat on the right (Pro). The button is absent entirely when there is no Pro: a lock button in place of a working one is deceiving the buyer.
             The dot is unread; the count comes from main, there is no chat in the header itself. -->
        <button type="button" class="extButton chatb" title={tr('hdr.chat')} aria-label={tr('hdr.chat')} onclick={() => silas.toggleChat()}>
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 7.3c0-2.1 2.5-3.8 5.5-3.8s5.5 1.7 5.5 3.8-2.5 3.8-5.5 3.8c-.7 0-1.4-.1-2-.3L3.5 12.5l.6-1.9c-1-.7-1.6-1.7-1.6-2.8z" /></svg>
          {#if (state.chat.unread ?? 0) > 0}<span class="chatn">{state.chat.unread > 9 ? '9+' : state.chat.unread}</span>{/if}
        </button>
      {/if}
  {/snippet}
  {#snippet translateBtn()}
      {#if featureEnabled(state.features, 'translation')}
      {#if site}
        <!-- Page translation. The text goes to a server the user chose themselves (main/translation.ts): if not chosen,
             the button explains this and opens settings instead of sending the page silently to who knows where. -->
        <button type="button" class="extButton" title={tr('hdr.translate')} aria-label={tr('hdr.translate')} onclick={() => silas.translatePage()}>
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4h5.5M4.4 4c0 2.6-.9 4.6-2.4 5.8M3 6.4c.6 1.9 2 3.1 3.6 3.6M8.4 13.5l2.6-7 2.6 7M9.6 11.2h3.4" /></svg>
        </button>
      {/if}
      {/if}
  {/snippet}
  {#snippet dlBtn()}
      {#if (state.downloads?.total ?? 0) > 0}
        <!-- Profile downloads: the button opens the panel (Ctrl+J); the dot means there are running ones or ones awaiting confirmation -->
        <button type="button" class="dlbtn" class:busy={(state.downloads?.going ?? 0) + (state.downloads?.waitingList ?? 0) > 0} class:news={state.downloads?.newOnes} title={state.downloads?.newOnes ? tr('dl.button.news') : tr('dl.tip')} aria-label={tr('dl.title')} onclick={() => silas.toggleDownloads()}>
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.5v7M5 6.8L8 9.8l3-3M3 12.5h10" /></svg>
          {#if (state.downloads?.waitingList ?? 0) > 0}<span class="dlwarn"></span>{/if}
        </button>
      {/if}
  {/snippet}
  {#snippet liveCounter()}
      <!-- Live profiles: we hit the ceiling: the next one opened will put the oldest to sleep (main/sleep.ts) -->
      <span class="live" class:warn={(state.live ?? 0) >= (state.ceiling ?? 99)} title={(state.live ?? 0) >= (state.ceiling ?? 99) ? tr('hdr.liveFullTip') : tr('hdr.liveTip')}>{(state.live ?? 0) >= (state.ceiling ?? 99) ? tr('hdr.liveOf', { n: state.live ?? 0, max: state.ceiling ?? 0 }) : tr('hdr.live', { n: state.live ?? 0 })}</span>
  {/snippet}

  {#if !ON_MAC}
  <form class="bar" style:margin-left={ON_MAC ? TRAFFIC_LIGHTS_WIDTH + 'px' : null} bind:clientWidth={W} onsubmit={submit} onpointerdown={(e) => { if (edit && e.target === e.currentTarget) chosen = null }}>
    {#each HEADER_ITEMS as id (id)}
      {@const bb = kind.header[id]}
      {#if !bb.hide}
        {@const gg = geomEl[id]}
        <div class="el" class:edit={edit} class:selected={edit && chosen === id} class:dragging={drag?.id === id} data-id={id} title={edit ? SHORTCUT_LABEL[id] : undefined}
          style="left: {gg ? gg.left : -9999}px; z-index: {2 + bb.layer};{bb.width.mode === 'auto' ? '' : ` width: ${gg?.width ?? 0}px;`}"
          use:measurement={id}
          onpointerdown={(e) => press3(e, id)} onpointermove={move} onpointerup={release}
          oncontextmenu={(e) => { if (edit) { e.preventDefault(); silas.dotColors(id) } }} role="presentation">
          {@render element(id)}
        </div>
      {/if}
    {/each}
    {#if edit && chosen && geomEl[chosen]}
      <div class="handle" title={tr('edit.handle')} style="left: {geomEl[chosen].left + geomEl[chosen].width}px" onpointerdown={handlePress} role="presentation"></div>
    {/if}
    {#if edit && guide !== null}<div class="line" style="left: {guide}px"></div>{/if}
  </form>
  {/if}

  {#if edit}
    <div class="notice">
      <span class="msg">{tr('edit.hint')}</span>
      <button type="button" class="act ghost" onclick={resetHeader}>{tr('edit.reset')}</button>
      <button type="button" class="act ghost" onclick={cancel}>{tr('common.cancel')}</button>
      <button type="button" class="act" onclick={done}>{tr('common.done')}</button>
    </div>
    <div class="notice insp">
      {#if chosen}
        <span class="msg">{SHORTCUT_LABEL[chosen]}</span>
        {#each MODES as [rr, nameText] (rr)}
          <button type="button" class="act" class:ghost={kind.header[chosen].width.mode !== rr} onclick={() => widthModeValue(chosen!, rr)}>{nameText}</button>
        {/each}
        <button type="button" class="act ghost" title={tr('edit.layerDownTip')} onclick={() => layer(chosen!, -1)}>{tr('edit.layerDown')}</button>
        <button type="button" class="act ghost" title={tr('edit.layerUpTip')} onclick={() => layer(chosen!, 1)}>{tr('edit.layerUp')}</button>
        <button type="button" class="act ghost" onclick={() => putBack(chosen!)}>{tr('edit.home')}</button>
        <button type="button" class="act ghost" onclick={() => hide(chosen!, true)}>{tr('edit.hide')}</button>
      {:else}
        <span class="msg">{tr('edit.select')}</span>
      {/if}
      {#each hiddenOnes as ee (ee)}<button type="button" class="act ghost" onclick={() => hide(ee, false)}>+ {SHORTCUT_LABEL[ee]}</button>{/each}
    </div>
  {/if}

  {#if toast}
    <div class="notice" in:plateEntry out:plateExit>
      <span class="msg">{toast.password ? tr(toast.password.refresh ? 'pwd.askUpdate' : 'pwd.ask', { site: toast.password.host, login: toast.password.login || tr('pwd.noLogin') }) : toast.passwordChoice ? tr('pwd.pick', { site: toast.passwordChoice.host }) : toast.session2 ? tr('ses.ask', { n: String(toast.session2.windowCount), who: toast.session2.profiles.slice(0, 3).join(', ') }) : toast.pinned ? tr('pin.ask', { name: pinText(toast.text).nameText }) : toast.question !== undefined ? questionText(toast.text) : toast.text}</span>
      {#if toast.password}
        <!-- Consent for every save: the password enters storage only after this button, and no other way -->
        <button class="act" onclick={() => { silas.passwordReplyCall(toast!.password!.id, true); closeToast() }}>{tr(toast.password.refresh ? 'pwd.update' : 'pwd.save')}</button>
        <button class="act ghost" onclick={() => { silas.passwordReplyCall(toast!.password!.id, false); closeToast() }}>{tr('pwd.never')}</button>
        <!-- "Never for this site": the decision is remembered by host, otherwise the question would pop up at every sign-in -->
        <button class="act ghost" onclick={() => { silas.passwordReplyCall(toast!.password!.id, 'never'); closeToast() }}>{tr('pwd.neverSite')}</button>
      {:else if toast.session2}
        <!-- The previous session is restored ONLY by this button: the browser itself does not bring up windows or go to the network with profiles -->
        <button class="act" onclick={() => { silas.restoreSession(); closeToast() }}>{tr('ses.restore')}</button>
        <button class="act ghost" onclick={closeToast}>{tr('ses.no')}</button>
      {:else if toast.passwordChoice}
        <!-- There are several logins on the site: the user chooses. Filling in the wrong account is worse than filling in nothing -->
        {#each toast.passwordChoice.logins as ll (ll)}
          <button class="act" onclick={() => { silas.passwordChosenCall(toast!.passwordChoice!.id, ll); closeToast() }}>{ll || tr('pwd.noLogin')}</button>
        {/each}
        <button class="act ghost" onclick={closeToast}>{tr('common.cancel')}</button>
      {:else if toast.pinned}
        <button class="act" onclick={() => { silas.pinReply(toast!.pinned!.url, 'tam'); closeToast() }}>{tr('pin.there')}</button>
        <button class="act ghost" onclick={() => { silas.pinReply(toast!.pinned!.url, 'here'); closeToast() }}>{tr('pin.here')}</button>
        <button class="act ghost" onclick={closeToast}>{tr('common.cancel')}</button>
      {:else if toast.question !== undefined}
        <button class="act" onclick={() => reply2(toast!.question!, true)}>{tr('perm.allow')}</button>
        <button class="act ghost" onclick={() => reply2(toast!.question!, false)}>{tr('perm.deny')}</button>
      {:else}
      {#if toast.profileNumber !== undefined}<button class="act" onclick={() => { silas.selectProfileCall(toast!.profileNumber!); closeToast() }}>{tr('toast.go')}</button>{/if}
      <button class="act ghost" onclick={closeToast}>{tr('common.close')}</button>
      {/if}
    </div>
  {:else if proxyErrorMsg}
    <div class="notice" in:plateEntry out:plateExit>
      <span class="msg">{tr('proxy.fail', { err: proxyErrorMsg ?? '' })}</span>
      <button class="act" onclick={() => silas.networkSettings()}>{tr('proxy.settings')}</button>
    </div>
  {:else if plate && site}
    <div class="notice" in:plateEntry out:plateExit>
      {#if site.exempt}
        <span class="msg">{tr('blk.offFor')} <b>{site.host}</b>.</span>
        <button class="act" onclick={() => decide(false)}>{tr('blk.on')}</button>
      {:else}
        <span class="msg">{tr('blk.warn')}</span>
        <button class="act" onclick={() => decide(true)}>{tr('blk.disable', { host: site.host })}</button>
      {/if}
      <button class="act ghost" onclick={() => togglePlate(false)}>{tr('common.close')}</button>
    </div>
  {/if}

  <!-- The page load bar (design/animacii.md): under the header, full width, runs by itself. It moves with transform, not width:
       on an i3 a width animation jerks the layout. It does not change the header height: it lies on its bottom edge. -->
  <!-- The load bar along the bottom edge was removed (complaint 2026-12-04): the state is already visible as a circle in the tab itself -->

  <!-- The file flying to the downloads button. Pure decoration: takes neither presses nor space in the layout -->
  {#each flights as pp (pp.nn)}
    <span class="flight" aria-hidden="true" style="left: {pp.x}px; top: {pp.y}px; --dx: {pp.dx}px; --dy: {pp.dy}px">
      <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2h5l3 3v9H4z" /><path d="M9 2v3h3" /></svg>
    </span>
  {/each}
</header>

<style>
  /* The header content must not give a scrollbar: the rows sum exactly to HEADER_HEIGHT (38 + 46), panels with border-box. */
  /* clip, NOT hidden: hidden forbids finger scrolling but not programmatic scrolling: on focus or tab dragging Chromium
     shifted the WHOLE header left/up ("tabs jump", the left icon cut off, complaint 2026-12-03). clip does not scroll at all. */
  :global(html), :global(body) { overflow: clip; }
  :global(body) { margin: 0; background: var(--bg); color: var(--text); font-family: var(--font); font-size: var(--fs-13); user-select: none; }
  :global(button) { font: inherit; color: inherit; }
  /* position: relative so that the download strip lies along the bottom edge of the header, without entering the flow and changing its height */
  header { position: relative; display: flex; flex-direction: column; background: var(--pv-header-bg, var(--bg-raised)); box-shadow: inset 0 -1px 0 var(--line); box-sizing: border-box; min-height: 100vh; height: 100vh; overflow: clip;
    /* A window without a system title bar: we drag by empty places of the header, and everything clickable below is explicitly no-drag. */
    -webkit-app-region: drag; }
  :is(button, input, label, .tab, .notice, .el, .handle, :global(.strip)) { -webkit-app-region: no-drag; }

  /* ---- Tabs ---- */
  .logo { display: grid; place-items: center; flex: none; width: 28px; height: 28px; margin-right: 4px; opacity: 0.9; }
  /* The tab strip scrolls instead of squeezing tabs into nothing. Before, the thirtieth tab simply went past the edge
     and could not be reached with the mouse at all. The scrollbar is thin and appears only when needed;
     the "+" button is taken out of the scrollable part and is always in view. */
  .tabs { display: flex; align-items: stretch; height: 38px; padding: 0 8px 0 12px; box-sizing: border-box; flex: none; min-width: 0; }
  /* WITHOUT scrollbar-width/scrollbar-color: when they are present Chromium IGNORES ::-webkit-scrollbar and draws its own bar at
     8-11 px. It ate the row height and shifted the tabs up every time the bar started scrolling (on
     opening, closing and dragging): hence "tabs go up". Now the bar is exactly 3 px, and a tab
     (32 px) fits into the 38 px row together with it: 38 - 3 - 3 margin = 32. */
  /* side padding: the active tab's edge (1 px, mask) was cut at the edge of the scrollable bar: the active one rested exactly against the edge and "went beyond it" */
  .strip { display: flex; align-items: flex-end; gap: 4px; padding: 0 3px 3px; overflow-x: auto; overflow-y: hidden; min-width: 0; flex: 0 1 auto; }
  /* THE TOP EDGE OF THE ACTIVE TAB WAS VANISHING (2026-12-04, screen scale above 100%): at fractional pixels the bar in a 38 px row overflowed
     by a fraction of a pixel, a horizontal bar 3 px tall appeared, ate the space and shifted the tab up: the top of the edge went under
     overflow-y: hidden. We remove the bar altogether (the bar scrolls by wheel and dragging anyway), and give the tab 34 px instead of 35: a 1 px margin. */
  .strip::-webkit-scrollbar { height: 0; }
  .strip::-webkit-scrollbar-thumb { background: var(--line-hi); border-radius: 2px; }
  .strip::-webkit-scrollbar-track { background: transparent; }
  .tabs > .plus { align-self: flex-end; margin-bottom: 4px; flex: none; }
  /* Draw keyboard focus inside the tab shape so it cannot clip at the window edge. */
  .tab:focus, .tab:focus-visible { outline: none; }
  .tab:focus-visible::after { box-shadow: inset 0 0 0 1px var(--ring); }
  /* Fitts's law, as in Chrome: a tab is clickable even if the cursor is pressed to the very top of the window. Between the window edge and the visible
     tab there are 3 px, which used to be "dead", and you had to aim (complaint 2026-12-04). */
  .fav { flex: none; width: 14px; height: 14px; border-radius: 3px; object-fit: contain; pointer-events: none; }
  .tab.sleeping .fav { opacity: 0.55; }
  .slot { flex: none; width: 14px; height: 14px; display: grid; place-items: center; }
  /* The tab block is 3 px taller than the visible "pill": the clickable block reaches the very top of the window (the header is all app-region: drag, and the zone
     outside the block stayed a "drag" zone). The pill itself (fill and edge) is drawn by pseudo-elements with a 3 px top offset: the former
     trick with a transparent border-top made the top corners of the fill and the edge differ in radius, and the outline "went past the edges" (2026-12-04). */
  .tab { box-sizing: border-box; isolation: isolate; position: relative; display: flex; align-items: center; gap: 6px; height: 34px; max-width: 200px; min-width: 72px; padding: 3px 8px 0 12px; border-radius: var(--pill);
    background: transparent; color: var(--dim); font-size: var(--fs-12); transition: color var(--t) var(--ease); }
  .tab::after { content: ''; position: absolute; inset: 3px 0 0 0; z-index: -1; border-radius: inherit; background: var(--tab-bg, transparent); transition: background var(--t) var(--ease); pointer-events: none; }
  .tab:hover { --tab-bg: var(--glass); color: var(--text); }
  .tab.lifted { --tab-bg: var(--glass-hi); color: var(--text); z-index: 2; cursor: grabbing; }
  .tab.lifted::after { box-shadow: var(--shadow-thumb); }
  /* The tab was pulled out of the strip: it is lifted and slightly transparent, so you see what you will release, and it will go to its own window.
     We cannot move it after the cursor (the strip lives in the header, not over the screen), so the signal is the look of the tab itself. */
  .tab.moveOut { opacity: 0.6; transform: translateY(3px) scale(0.97); }
  .moveOut-tip { flex: none; align-self: center; margin-left: 8px; padding: 3px 8px; border-radius: var(--pill); white-space: nowrap;
    background: var(--glass-hi); border: 1px solid var(--line-hi); color: var(--dim-2); font-size: var(--fs-10); pointer-events: none; }
  .tab.active { --tab-bg: var(--glass-hi); color: var(--text); }
  /* The profile color identifies the active tab without coloring its contents. */
  .tab.active::before { content: ''; position: absolute; inset: 3px 0 0 0; padding: 1px; border-radius: inherit; background: var(--mark); opacity: 0.85; pointer-events: none;
    mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); mask-composite: exclude; }
  /* The red record button: a danger color, pulses softly so that it cannot be forgotten on */
  .recb { color: var(--danger, #ff5a6e); animation: rec-puls 1.4s ease-in-out infinite; }
  @keyframes rec-puls { 0%, 100% { opacity: 1; } 50% { opacity: 0.45; } }
  @media (prefers-reduced-motion: reduce) { .recb { animation: none; } }
  .tab button { background: transparent; border: 0; padding: 0; cursor: pointer; }
  .title { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; overflow: hidden; text-align: left; }
  .tabtext { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .title:focus-visible { outline: 1px solid var(--ring); outline-offset: -1px; border-radius: var(--r-xs); }
  .x { display: grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; color: var(--dim); opacity: 0;
    transition: opacity var(--t) var(--ease), background var(--t) var(--ease), transform var(--t-tap) var(--ease); }
  .tab:hover .x, .tab.active .x, .tab:focus-within .x { opacity: 1; }
  .x:hover { background: var(--glass-hi); color: var(--text); }
  .x:active { transform: scale(0.9); }
  .plus { display: grid; place-items: center; width: 28px; height: 28px; margin-left: 2px; border: 0; border-radius: 50%; background: transparent; color: var(--dim); cursor: pointer;
    transition: background var(--t) var(--ease), color var(--t) var(--ease), transform var(--t-tap) var(--ease); }
  .plus:hover { background: var(--glass); color: var(--text); }
  .plus:active { transform: scale(0.92); }
  /* Loading: a pulsing holo dot instead of the favicon. The duration is a token, not milliseconds. */
  .dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--chrome); animation: pulse calc(var(--t-panel) * 4) var(--ease) infinite; }
  @keyframes pulse { 0%, 100% { opacity: 0.35; transform: scale(0.8); } 50% { opacity: 1; transform: scale(1.15); } }
  /* A sleeping tab: dimmer than usual and with an empty circle instead of a dot. We do not animate: sleep is rest, not a process,
     and a blinking dot on half of the tab strip would read as "something is loading". */
  .tab.sleeping { color: var(--dim-2); }
  .tab.sleeping:hover { color: var(--text); }
  .dot.sleeping { background: transparent; border: 1px solid var(--dim-2); animation: none; box-sizing: border-box; }

  /* ---- Bar: blocks are positioned by calculation (shared/header-layout.ts), so everything is absolute and the row is relative ---- */
  .bar { position: relative; display: block; height: 46px; padding: 0; box-sizing: border-box; flex: none; }
  /* macOS, as in Safari: the TOOLBAR (address, profile, icons) is the top row with the traffic lights on its left, the tabs lie under it. The bar is moved right by the width of
     the lights, so its own geometry (which is measured from its left edge) stays correct. The plates and panels keep their place under both rows. */
  .el { position: absolute; top: 50%; translate: 0 -50%; display: flex; align-items: center; gap: 4px; min-width: 0; width: max-content; }
  .el :global(.addr) { flex: 1; margin: 0; min-width: 0; }
  /* Edit mode: a frame on every block; the content is not clickable, so as not to hinder dragging. */
  .el.edit { outline: 1px solid var(--ring); outline-offset: 2px; border-radius: var(--r-sm); cursor: grab; touch-action: none; }
  .el.edit.selected { outline-color: var(--text); }
  .el.edit > :global(*) { pointer-events: none; }
  .el.dragging { opacity: 0.6; }
  .handle { position: absolute; top: 50%; width: 8px; height: 26px; translate: -4px -50%; border-radius: var(--r-xs); background: var(--text); cursor: ew-resize; z-index: 60; -webkit-app-region: no-drag; }
  .line { position: absolute; top: 0; bottom: 0; width: 1px; background: var(--p-1); pointer-events: none; z-index: 70; }
  .notice.insp { border-top-style: dashed; }  .ic { display: grid; place-items: center; width: 32px; height: 32px; border: 0; border-radius: var(--r-sm); background: transparent; color: var(--dim); cursor: pointer;
    transition: background var(--t) var(--ease), color var(--t) var(--ease), transform var(--t-tap) var(--ease); }
  .ic:enabled:hover { background: var(--glass); color: var(--text); }
  .ic:enabled:active { transform: scale(0.96); }
  .ic:disabled { opacity: 0.35; cursor: default; }
  .addr { flex: 1; display: flex; align-items: center; gap: 8px; height: 32px; margin: 0 6px; padding: 0 14px; border-radius: var(--pill); background: var(--glass); border: 1px solid var(--line); color: var(--dim);
    transition: border-color var(--t) var(--ease), box-shadow var(--t) var(--ease); }
  .addr:hover { border-color: var(--line-hi); }
  .addr:focus-within { border-color: var(--ring); box-shadow: inset 0 0 0 1px var(--ring-soft); color: var(--text); }
  .lock { flex: none; }
  .mark { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--mark); }
  .addr input { flex: 1; min-width: 0; height: 100%; padding: 0; border: 0; outline: none; background: transparent; color: var(--text); font: inherit; font-size: var(--fs-13); user-select: text; }
  .addr input::placeholder { color: var(--dim-2); }
  .dlbtn { position: relative; flex: none; display: grid; place-items: center; width: 30px; height: 30px; border: 0; border-radius: 50%; background: transparent; color: var(--dim); cursor: pointer; -webkit-app-region: no-drag;
    transition: background var(--t) var(--ease), color var(--t) var(--ease); }
  .dlbtn:hover { background: var(--glass); color: var(--text); } .dlbtn.busy { color: var(--steel-hi); }
  /* Highlight: the panel has something new, but it did not open itself (it opens once per session) */
  .dlbtn.news { color: var(--text); background: var(--glass-hi); box-shadow: inset 0 0 0 1px var(--ring); }
  .dlwarn { position: absolute; top: 3px; right: 3px; width: 7px; height: 7px; border-radius: 50%; background: var(--warn); }
  .zoom { flex: none; display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 8px; border: 1px solid var(--line-hi); border-radius: var(--pill); background: var(--glass); color: var(--text); font-size: var(--fs-11); cursor: pointer; -webkit-app-region: no-drag;
    transition: background var(--t) var(--ease); }
  .zoom:hover { background: var(--glass-hi); }

  /* ---- Blocking shield: a counter in the address bar, a click expands the plate ---- */
  .shield { position: relative; flex: none; display: grid; place-items: center; width: 32px; height: 32px; border: 0; border-radius: 50%; background: transparent; color: var(--dim); cursor: pointer;
    transition: background var(--t) var(--ease), color var(--t) var(--ease), transform var(--t-tap) var(--ease); }
  .shield:hover, .shield.open { background: var(--glass-hi); color: var(--text); }
  .shield:active { transform: scale(0.92); }
  .shield.off { color: var(--dim-2); }
  .cnt { position: absolute; top: -3px; right: -5px; min-width: 15px; height: 15px; padding: 0 3px; box-sizing: border-box; border-radius: var(--pill); background: var(--glass-hi); border: 1px solid var(--line-hi); color: var(--text); font-size: var(--fs-10); line-height: 13px; text-align: center; }

  /* ---- Plate (not a modal dialog: dialog in Electron hangs the process) ---- */
  /* The plate's entry and exit by Svelte transitions (see plateEntry/plateExit): per animacii.md it slides out FROM UNDER the header
     by its own height, rather than growing by six pixels, and leaves one and a half times faster. */
  .notice { display: flex; align-items: center; gap: 10px; height: 44px; padding: 0 12px; box-sizing: border-box; flex: none; border-top: 1px solid var(--line); background: var(--glass); }
  .msg { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); font-size: var(--fs-12); }
  .act { height: 28px; padding: 0 14px; border: 1px solid var(--ring); border-radius: var(--pill); background: var(--ring-soft); color: var(--text); font-size: var(--fs-12); cursor: pointer; flex: none;
    transition: background var(--t) var(--ease), transform var(--t-tap) var(--ease); }
  .act:hover { background: var(--glass-hi); }
  .act:active { transform: scale(0.97); }
  .act.ghost { border-color: var(--line); background: transparent; color: var(--dim); }

  /* The chat button: the same square icon as extensions have, plus an unread dot over the top right corner */
  .chatb { position: relative; }
  .chatn { position: absolute; top: -2px; right: -2px; min-width: 14px; height: 14px; padding: 0 3px; box-sizing: border-box;
    border-radius: var(--pill); background: var(--p-1); color: #04070d; font-size: var(--fs-10); font-weight: 600;
    display: grid; place-items: center; border: 1.5px solid var(--pv-header-bg, var(--bg-raised)); }

  /* The file flying to the downloads button (as in Safari). Only transform and opacity, 520 ms, ease from tokens.
     pointer-events: none is mandatory: otherwise the decoration would catch presses on the header buttons under it. */
  .flight { position: absolute; z-index: 9; pointer-events: none; color: var(--steel-hi); line-height: 0;
    animation: flight 520ms var(--ease) forwards; }
  @keyframes flight {
    from { transform: translate(-50%, -50%) scale(1); opacity: 0; }
    15% { opacity: 1; }
    to { transform: translate(calc(-50% + var(--dx)), calc(-50% + var(--dy))) scale(0.4); opacity: 0; }
  }

  /* ---- Profile chip ---- */
  .chip { display: flex; align-items: center; gap: 8px; height: 34px; padding: 0 10px 0 5px; border: 1px solid var(--line); border-radius: var(--pill); background: var(--glass); color: var(--text); cursor: pointer;
    transition: background var(--t) var(--ease), border-color var(--t) var(--ease), transform var(--t-tap) var(--ease); }
  .live { flex: none; padding: 0 4px; color: var(--dim-2); font-size: var(--fs-11); white-space: nowrap; }
  .live.warn { color: var(--warn); }
  .chip:hover { background: var(--glass-hi); border-color: var(--line-hi); }
  .chip:active { transform: scale(0.97); }
  /* The country code on the chip: a short mark showing from which address the profile sits. "No proxy" as a warning,
     because that is the main way accounts get linked: the same address for different profiles. */
  .flag { font-size: var(--fs-10); font-weight: 600; letter-spacing: .06em; padding: 2px 5px; border-radius: var(--r-xs);
    background: color-mix(in srgb, var(--ok) 16%, transparent); color: var(--ok); white-space: nowrap; }
  .flag.net { background: color-mix(in srgb, var(--warn) 16%, transparent); color: var(--warn); }
  /* We keep both chip lines to ONE line each. The second ("home IP", "proxy not checked") wrapped into two
     rows and spilled out of the 34px-high pill: the chip looked broken. A long name and a long caption are now truncated
     with an ellipsis instead of breaking the header. min-width:0 is mandatory: without it a flex child does not let itself shrink. */
  .who { display: flex; flex-direction: column; align-items: flex-start; justify-content: center; line-height: 1.15; max-width: 130px; min-width: 0; overflow: hidden; }
  .nm, .md { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .nm { font-size: var(--fs-12); font-weight: 500; }
  .md { font-size: var(--fs-10); color: var(--dim-2); }
  /* Extension icons and the puzzle: size and behavior like the downloads button next to them: it is one row, it must not jump */
  .extButton { display: flex; align-items: center; justify-content: center; flex: none; width: var(--hit); height: var(--hit); padding: 0; border: 0; border-radius: var(--r-xs);
    background: transparent; color: var(--dim); cursor: pointer; transition: background var(--t) var(--ease), color var(--t) var(--ease), transform var(--t-tap) var(--ease); }
  .extButton:hover { background: var(--glass-hi); color: var(--text); }
  .extButton:active { transform: scale(0.92); }
  .extButton img { display: block; border-radius: 3px; }
  .extButton .letter { font-size: var(--fs-11); font-weight: 600; color: var(--text); }
  .chev { color: var(--dim); transition: transform var(--t) var(--ease); }
  :is(.ic, .plus, .dlbtn, .shield, .chip, .extButton, .x):focus-visible { outline: 1px solid var(--ring); outline-offset: 1px; }

  /* ===== macOS, as in Safari: ONE toolbar row (52 px), a tab row (32 px) only while there are two or more tabs ===== */
  /* The header is a container: groups drop out by ITS width (not the window's), so nothing can climb onto the address field. */
  header.mac { container-type: inline-size; }
  .macbar { display: flex; align-items: center; gap: 8px; height: 52px; box-sizing: border-box; flex: none; min-width: 0; overflow: hidden; padding: 0 12px 0 82px; }
  .mtools { margin-left: 4px; }
  .macbar .ic { width: 30px; height: 30px; border-radius: 8px; }
  .mleft { display: flex; align-items: center; flex: none; gap: 2px; }
  /* As in Safari: the address field is a SMALL fixed-size field in the middle, the free room is shared by the two sides (left: window controls and our buttons, right: shield, counter, downloads, profile) */
  .mside { display: flex; align-items: center; flex: 1 0 auto; gap: 2px; }
  .mtools, .mright { display: flex; align-items: center; gap: 2px; }
  .mtools { flex: none; }
  .mright { flex: 1 0 auto; justify-content: flex-end; }
  .mright { gap: 4px; }
  .mtools :global(.extButton) { width: 28px; height: 28px; border-radius: 8px; }
  /* The address field: nearly rectangular (as in Safari), the HOST centered while it is not being edited, the full address and left-aligned text on a press */
  header.mac .addr { position: relative; flex: 0 1 460px; min-width: 150px; height: 34px; margin: 0; padding: 0 6px 0 12px; border-radius: 10px; background: var(--glass); gap: 6px; }
  header.mac .addr input { text-align: center; }
  header.mac .addr input:focus { text-align: left; }
  header.mac .addr:not(:focus-within) input { color: transparent; text-shadow: none; }
  header.mac .addr:focus-within .host { display: none; }
  .host { position: absolute; left: 36px; right: 64px; top: 50%; translate: 0 -50%; text-align: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; pointer-events: none; color: var(--text); font-size: var(--fs-13); }
  header.mac .addrReload { margin-left: 0; flex: none; width: 26px; height: 26px; display: grid; place-items: center; border: 0; border-radius: 8px; background: transparent; color: var(--dim); cursor: pointer; }
  header.mac .addr input { flex: 1; }
  header.mac .addrReload:hover { background: var(--glass-hi); color: var(--text); }
  header.mac .shield { width: 30px; height: 30px; border-radius: 8px; }
  header.mac .dlbtn { width: 30px; height: 30px; border-radius: 8px; }
  header.mac .live { margin: 0 4px; }
  header.mac .chip { border-radius: 10px; }
  /* Narrow window: whole groups leave, in this order (the least important first) */
  @container (max-width: 1060px) { .mtools { display: none; } }
  @container (max-width: 940px) { header.mac .live { display: none; } }
  @container (max-width: 840px) { header.mac .chip .who, header.mac .chip .flag { display: none; } header.mac .chip { padding: 0 8px 0 5px; } }
  @container (max-width: 720px) { header.mac .dlbtn, header.mac .shield, .macbar .newtab { display: none; } }
  /* Tabs: full width, equal, flat; separators between; the close cross is at the LEFT edge of a tab and appears on hover */
  header.mac .tabs { height: 32px; padding: 0; border-top: 1px solid var(--line); }
  header.mac .strip { flex: 1 1 auto; gap: 0; padding: 0; align-items: stretch; }
  header.mac .tab { flex: 1 1 0; max-width: none; min-width: 96px; height: 100%; border-radius: 0; padding: 0 30px; justify-content: center; box-shadow: inset -1px 0 0 var(--line); }
  header.mac .tab::after { inset: 0; border-radius: 0; }
  header.mac .tab.active::before { display: none; }
  header.mac .tab.active { --tab-bg: var(--glass-hi); }
  header.mac .tab .title { flex: 1 1 auto; justify-content: center; text-align: center; }
  header.mac .tab .x { position: absolute; left: 8px; top: 50%; translate: 0 -50%; border-radius: 6px; }
  .strictTag { flex: none; font-size: var(--fs-11); font-weight: 600; color: var(--dim-2); padding: 2px 3px; white-space: nowrap; border: 1px solid var(--line); border-radius: 4px; }
</style>
