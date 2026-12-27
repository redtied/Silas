// The AI panel header: service choice, refresh, width, "open in a tab", close. It decides nothing itself, it only asks main.
// The user signs in to claude.ai and chatgpt.com THEMSELVES, on the sites themselves, in their profile partition: we do not ask for API keys
// and do not front tokens. So there are no fields or settings here, only switches.
//
// LINK WITH THE BROWSER (item 9). Two buttons and a list of links, and the user decides everything:
//   "From the page" gives the chat the address, title and selected text of the tab they are reading;
//   "Links" collects addresses from the answer and shows them as buttons: only what they clicked is opened.
// We deliberately did NOT parse the AI answer as commands: the panel shows an ordinary site, and giving its text the right
// to open anything in the user's profile is a hole, not a convenience.
const S = { service: 'claude', widthPx: 460, address: '', links2: [], said: '' }

// Captions via the dictionary (shared/locales), like everything new in the interface: otherwise the translation would later have to be dug out of the code
const SERVICES = [
  ['claude', tr('ai.claude')],
  ['gpt', tr('ai.gpt')],
  ['agent', tr('ai.agent')],
]
const ICONS = {
  refresh: 'M13 8a5 5 0 1 1-1.6-3.7M13 2.5V5h-2.5',
  widthPx: 'M3 8h10M3 8l2.5-2.5M3 8l2.5 2.5M13 8l-2.5-2.5M13 8l-2.5 2.5',
  tab: 'M6 3h7v7M13 3 7 9M3 6v7h7',
  cross: 'm4 4 8 8M12 4l-8 8',
  fromPageCall: 'M8 11V3M5 6l3-3 3 3M3 13h10', // arrow up: from the page into the chat
  agentSnapshotCall: 'M3 5.5V3.5h2M11 3.5h2v2M13 10.5v2h-2M5 12.5H3v-2M6 8h4', // crosshair frame: a snapshot for the agent
  agentPerformCall: 'M5 3.5l7 4.5-7 4.5z', // "play": run the answer
  links2: 'M6.5 9.5l3-3M5 11a2.5 2.5 0 0 1 0-3.5l1.5-1.5M11 5a2.5 2.5 0 0 1 0 3.5L9.5 10',
}

function iconEl(pathName, signature, on2) {
  const b = makeEl('button', 'p-ik')
  b.type = 'button'
  b.append(svg(pathName, 14, 1.6))
  b.setAttribute('aria-label', signature)
  b.dataset.tip = signature
  b.onclick = on2
  return b
}

function draw() {
  const sh = document.getElementById('header')
  sh.replaceChildren()
  const row = makeEl('div', 'p-choice')
  for (const [key, nameText] of SERVICES) {
    if (S.services && !S.services.includes(key)) continue
    const b = makeEl('button', 'p-plate', nameText)
    b.type = 'button'
    b.setAttribute('aria-pressed', String(key === S.service))
    b.onclick = () => { if (key !== S.service) { S.service = key; draw(); bridge.aiServiceCall(key) } }
    row.append(b)
  }
  const rightSide = makeEl('div', 'p-right')
  rightSide.append(
    iconEl(ICONS.fromPageCall, tr('ai.fromPage'), () => { S.said = ''; bridge.aiFromPageCall() }),
    ...(!S.services || S.services.includes('agent') ? [
      iconEl(ICONS.agentSnapshotCall, tr('ai.agentSnap'), () => { S.said = ''; bridge.aiAgentSnapshotCall() }),
      iconEl(ICONS.agentPerformCall, tr('ai.agentRun'), () => { S.said = ''; bridge.aiAgentPerformCall() }),
    ] : []),
    iconEl(ICONS.links2, tr('ai.links'), () => { S.said = ''; bridge.aiLinksCall() }),
    iconEl(ICONS.refresh, tr('ai.reload'), () => bridge.aiRefreshCall()),
    iconEl(ICONS.widthPx, tr('ai.width'), () => bridge.aiWiderCall()),
    iconEl(ICONS.tab, tr('ai.toTab'), () => bridge.aiToTabCall()),
    iconEl(ICONS.cross, tr('ai.close'), () => bridge.aiCloseCall()),
  )
  sh.append(row, rightSide)

  // The second row appears only when there is something to show: the header is narrow, and keeping an empty strip in it is not allowed.
  // We draw into a PERMANENT container (#bottom) and clear it each time: otherwise rows pile up one under another, and the user
  // sees an old answer instead of a new one (found by the test bench).
  const bottom = document.getElementById('bottom')
  bottom.replaceChildren()
  const hasBottom = !!S.said || S.links2.length > 0
  bottom.className = hasBottom ? 'p-lower' : ''
  if (S.said) bottom.append(makeEl('span', 'p-empty', tr(S.said)))
  for (const url of S.links2.slice(0, 12)) {
    const b = makeEl('button', 'p-plate', shortly(url))
    b.type = 'button'; b.title = url
    b.onclick = () => bridge.openAi(url)
    bottom.append(b)
  }
  // A cross at the links row. Without it there was NOTHING TO REMOVE the list with: it covered the top of the site and hung until
  // you close the whole panel (the owner's complaint 2026-11-27).
  if (hasBottom) {
    const uu = iconEl(ICONS.cross, tr('ai.hideLinks'), () => { S.links2 = []; S.said = ''; draw() })
    uu.classList.add('p-remove')
    bottom.append(uu)
  }
  // The panel header is a separate view of fixed height, and whatever does not fit Chromium simply cuts off: exactly
  // why the links looked "crooked and shabby", climbing onto the site. Now the page computes the height and asks main
  // to expand the view exactly to the content.
  reportHeight()
}

let previousHeight = 0
function reportHeight() {
  // We let the layout settle: right after replaceChildren the sizes are still the old ones. With a timer, NOT
  // requestAnimationFrame: a covered window has no frames, rAF never happens there, and the header would stay
  // cut off (exactly how the test bench caught it).
  setTimeout(() => {
    const vv = Math.min(220, Math.ceil(document.body.scrollHeight))
    if (vv > 0 && vv !== previousHeight) { previousHeight = vv; bridge.aiHeightCall(vv) }
  }, 50)
}

// We show a link as the host and the path tail: the full address does not fit in a button, and the domain is what the user decides by
function shortly(url) {
  try {
    const u = new URL(url)
    const pathName = u.pathname.replace(/\/$/, '')
    const tail = pathName.length > 14 ? '…' + pathName.slice(-12) : pathName
    return u.hostname.replace(/^www\./, '') + tail
  } catch { return url.slice(0, 24) }
}

bridge.onAiState((ss) => {
  if (!ss) return
  S.service = ss.service === 'gpt' ? 'gpt' : ss.service === 'agent' ? 'agent' : 'claude'
  S.widthPx = ss.widthPx
  S.services = Array.isArray(ss.services) ? ss.services : undefined
  S.address = ss.address || ''
  S.links2 = Array.isArray(ss.links2) ? ss.links2 : []
  draw()
})
// A short answer to an action: "given to chat", "copied", "no links found". Via the dictionary, like everything else
bridge.onAiSay((key) => { S.said = typeof key === 'string' ? key : ''; draw() })
draw()
