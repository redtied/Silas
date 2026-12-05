// The side panel header: the "Chat" and "Extensions" tabs, extension choice, refresh, width, close.
// The tab content lives in the neighbor view, main decides everything (main/side-panel.ts): here only buttons and what was sent.
//
// TABS AS ICONS, NOT WORDS. The panel header is 38 px tall and 360 px wide: two word-tabs would eat the room of the extension
// name, and in another language ("Extensions") would eat even more. An icon + a tooltip do not grow.
const S = { uid: '', widthPx: 0, bookmark: 'ext', chat: false, unread: 0, extensions: [] }

const ICONS = {
  refresh: 'M13 8a5 5 0 1 1-1.6-3.7M13 2.5V5h-2.5',
  widthPx: 'M3 8h10M3 8l2.5-2.5M3 8l2.5 2.5M13 8l-2.5-2.5M13 8l-2.5 2.5',
  cross: 'm4 4 8 8M12 4l-8 8',
  // A pin: pins the extension icon in the header, as in Chrome, but each profile has its own pinning
  pushpin: 'M9.5 1.8 14 6.3l-2 .6-1.1 3.3-3.4-3.4-3.8 5 5-3.8L5.3 4.3 8.6 3.2z',
  bubble: 'M2.5 7.3c0-2.1 2.5-3.8 5.5-3.8s5.5 1.7 5.5 3.8-2.5 3.8-5.5 3.8c-.7 0-1.4-.1-2-.3L3.5 12.5l.6-1.9c-1-.7-1.6-1.7-1.6-2.8z',
  puzzle: 'M6.4 2.2a1.5 1.5 0 013 0V3h1.9c.4 0 .7.3.7.7v1.9h.8a1.5 1.5 0 010 3h-.8v1.9c0 .4-.3.7-.7.7H9.4v.8a1.5 1.5 0 01-3 0v-.8H4.5a.7.7 0 01-.7-.7V9.4H3a1.5 1.5 0 010-3h.8V4.5c0-.4.3-.7.7-.7h1.9z',
}

function iconEl(pathName, signature, on2) {
  const b = makeEl('button', 'p-ik')
  b.type = 'button'
  b.append(svg(pathName, 15, 1.5, 16)) // the panel header icons are drawn in a 16x16 grid
  b.setAttribute('aria-label', signature)
  b.dataset.tip = signature
  b.onclick = on2
  return b
}

/** A tab: the same icon but with a "selected" state and with an unread dot on chat. */
function bookmark(pathName, signature, key, circle) {
  const b = iconEl(pathName, signature, () => { if (S.bookmark !== key) { S.bookmark = key; draw(); bridge.extPanelTabCall(key) } })
  b.classList.add('p-pin')
  b.setAttribute('aria-pressed', String(S.bookmark === key))
  if (circle > 0) b.append(makeEl('span', 'p-circle', String(circle)))
  return b
}

function draw() {
  const sh = document.getElementById('header')
  sh.replaceChildren()
  const row = makeEl('div', 'p-choice')
  // The tab strip exists only with live Pro: without it there is no chat at all, and showing a tab with a lock would be lying
  if (S.chat) {
    const closeP = makeEl('div', 'p-bookmarks')
    closeP.append(bookmark(ICONS.bubble, tr('panel.tab.chat'), 'chat', S.unread), bookmark(ICONS.puzzle, tr('panel.tab.ext'), 'ext', 0))
    row.append(closeP)
  }
  const onChatPage = S.chat && S.bookmark === 'chat'
  let currentOne2 = null
  if (!onChatPage) {
    for (const rr of S.extensions) {
      const b = makeEl('button', 'p-plate', rr.nameText)
      b.type = 'button'
      b.title = rr.nameText
      b.setAttribute('aria-pressed', String(rr.uid === S.uid))
      // An extension may have no page of its own at all: we say so in advance rather than show emptiness
      if (!rr.hasPage) b.dataset.tip = tr('ext.panelNoPage')
      b.onclick = () => { if (rr.uid !== S.uid) { S.uid = rr.uid; draw(); bridge.extPanelSelectCall(rr.uid) } }
      row.append(b)
    }
    if (!S.extensions.length) row.append(makeEl('span', 'p-empty', tr('ext.panelEmpty')))
    currentOne2 = S.extensions.find((rr) => rr.uid === S.uid)
    if (currentOne2 && !currentOne2.hasPage) row.append(makeEl('span', 'p-empty', tr('ext.panelNoPage')))
  }
  const rightSide = makeEl('div', 'p-right')
  // The pin applies to the SHOWN extension: a pinned one gets an icon in the header and opens from there with one press
  if (currentOne2) {
    const bb = iconEl(ICONS.pushpin, tr(currentOne2.pinned ? 'ext.unpin' : 'ext.pin'), () => {
      currentOne2.pinned = !currentOne2.pinned
      bridge.pinExtension(currentOne2.uid, currentOne2.pinned)
      draw()
    })
    bb.setAttribute('aria-pressed', String(!!currentOne2.pinned))
    if (currentOne2.pinned) bb.classList.add('p-ik-on')
    rightSide.append(bb)
  }
  // "Refresh" on chat is pointless: the chat page re-reads itself as soon as a message arrives
  if (!onChatPage) rightSide.append(iconEl(ICONS.refresh, tr('ai.reload'), () => bridge.extPanelRefreshCall()))
  rightSide.append(
    iconEl(ICONS.widthPx, tr('ai.width'), () => bridge.extPanelWiderCall()),
    iconEl(ICONS.cross, tr('ai.close'), () => bridge.extPanelCloseCall()),
  )
  sh.append(row, rightSide)
}

bridge.onExtPanelState((ss) => {
  if (!ss) return
  S.uid = ss.uid || ''
  S.widthPx = ss.widthPx
  S.bookmark = ss.bookmark === 'chat' ? 'chat' : 'ext'
  S.chat = !!ss.chat
  S.unread = Number(ss.unread) || 0
  S.extensions = Array.isArray(ss.extensions) ? ss.extensions : []
  draw()
})
draw()
