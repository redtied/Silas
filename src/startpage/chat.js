// The chat in the side panel: the contact list and conversation. Two screens, not two columns: at a 360 px panel columns
// are unreadable. All the network and the key live in main (main/chat.ts), the page only shows what was sent.
//
// THE CONTACT'S NAME IS ENTERED BY THE USER. We deliberately do not read names from Nostr (kind 0): anyone assigns such a name,
// and "Friend" in the list may turn out to be someone else's key. Without a name the row shows the start of the npub: that is enough to
// verify the key, and not enough to confuse people.
const S = { ch: null, screen: 'spisok', back: false, text: '', newNpub: '', newName: '', editName: false, status: '' }

const IK = {
  back: 'M10 4 6 8l4 4',
  plus: 'M8 3.5v9M3.5 8h9',
  bin: 'M3.5 5h9M6 5V3.5h4V5M5 5l.6 8h4.8L11 5',
  dispatch: 'M3 13 13 8 3 3l2 5z',
  backup: 'M5.5 5.5h7v7h-7zM3.5 10.5v-7h7',
}

const shortOne = (npub) => (npub ? npub.slice(0, 10) + '…' + npub.slice(-4) : '')
const timeStr = (ms) => {
  const dd = new Date(ms)
  return String(dd.getHours()).padStart(2, '0') + ':' + String(dd.getMinutes()).padStart(2, '0')
}
const nameOr = (kk) => kk.nameText || shortOne(kk.npub)

function icon(pathName, signature, on2, cls) {
  const b = makeEl('button', 'c-ik' + (cls ? ' ' + cls : ''))
  b.type = 'button'
  b.append(svg(pathName, 16, 1.5, 16)) // the chat icons are drawn in a 16x16 grid, not 24x24
  b.setAttribute('aria-label', signature)
  b.dataset.tip = signature
  b.onclick = on2
  return b
}

const reread = async () => { S.ch = await bridge.chatStateCall(); draw() }

/** The connection with relays: how many are connected. Silence about a drop is not allowed: the user would write into the void. */
function link3() {
  const total = S.ch.relays.length
  const has = S.ch.relays.filter((rr) => rr.connected).length
  const rr = makeEl('div', 'c-connection')
  const tt = makeEl('span', 'c-dot' + (has ? ' c-est' : ''))
  rr.append(tt, makeEl('span', '', tr(has ? 'chat.panel.online' : 'chat.panel.offline', { n: String(has), total: String(total) })))
  return rr
}

// --- the "no key" screen: without a key pair the chat does not exist, and that is the first thing to offer ---
function withoutKey() {
  const ee = makeEl('div', 'c-screen')
  ee.append(makeEl('div', 'c-empty-txt', tr('chat.panel.noKey')))
  const rr = makeEl('div', 'c-row'); rr.style.padding = '0 12px 12px'
  const create = makeEl('button', 'c-button c-main', tr('chat.newKeyGo')); create.type = 'button'
  create.onclick = async () => {
    const rr2 = await bridge.chatKeyCall()
    S.status = rr2.ok ? tr('chat.keyMade') : (rr2.error || '')
    await reread()
  }
  rr.append(create)
  ee.append(rr)
  // Your own key from another Nostr client is entered in settings (the Pro section): there is deliberately no nsec field here:
  // a private key is no thing to paste in passing into a narrow panel
  ee.append(makeEl('div', 'c-empty-txt', tr('chat.panel.inSettings')))
  if (S.status) ee.append(makeEl('div', 'c-status', S.status))
  return ee
}

// --- the screen with the contact list ---
function listScreen() {
  const ee = makeEl('div', 'c-screen' + (S.back ? ' c-back' : ''))
  const top = makeEl('div', 'c-top')
  top.append(makeEl('div', 'c-name', tr('chat.panel.title')))
  top.append(icon(IK.plus, tr('chat.panel.add'), () => { S.screen = 'new'; S.back = false; draw() }))
  ee.append(top, link3())

  // Own npub: it must be handed to a contact somewhere, otherwise the chat will not start at all
  const my = makeEl('div', 'c-my')
  const code = makeEl('code', '', shortOne(S.ch.npub))
  code.title = S.ch.npub
  my.append(makeEl('span', '', tr('chat.me') + ':'), code,
    icon(IK.backup, tr('chat.copyNpub'), async (e) => {
      // The npub is no secret, but main puts it on the clipboard: pages have no clipboard access anywhere in the browser
      const okFlag = await bridge.chatNpubCopyCall()
      tooltip(e.currentTarget, tr(okFlag ? 'chat.copied' : 'chat.copyFail'))
    }))
  ee.append(my)

  const sp = makeEl('div', 'c-spisok js-strip')
  if (!S.ch.contacts.length) sp.append(makeEl('div', 'c-empty-txt', tr('chat.panel.noPeers')))
  for (const kk of S.ch.contacts) {
    const b = makeEl('button', 'c-row'); b.type = 'button'
    b.setAttribute('aria-selected', String(kk.npub === S.ch.peer))
    b.append(makeEl('div', 'c-circle', nameOr(kk).replace(/^npub1?/, '').slice(0, 1).toUpperCase()))
    const who = makeEl('div', 'c-who')
    who.append(makeEl('b', '', nameOr(kk)))
    who.append(makeEl('span', kk.nameText ? '' : 'c-key', kk.lastThing || (kk.nameText ? shortOne(kk.npub) : '')))
    b.append(who)
    if (kk.unread > 0) b.append(makeEl('span', 'c-count', String(kk.unread)))
    b.onclick = async () => {
      await bridge.chatSelectCall(kk.npub)
      S.screen = 'chat'; S.back = false; S.text = ''
      await reread()
    }
    sp.append(b)
  }
  ee.append(sp)
  if (S.status) ee.append(makeEl('div', 'c-status', S.status))
  return ee
}

// --- the "add a contact" screen ---
function newScreen() {
  const ee = makeEl('div', 'c-screen')
  const top = makeEl('div', 'c-top')
  top.append(icon(IK.back, tr('common.back'), () => { S.screen = 'spisok'; S.back = true; draw() }))
  top.append(makeEl('div', 'c-name', tr('chat.panel.add')))
  ee.append(top)
  ee.append(makeEl('div', 'c-empty-txt', tr('chat.panel.addHint')))
  const form = makeEl('div', 'c-add')
  const key = makeEl('input'); key.placeholder = tr('chat.peerPh'); key.value = S.newNpub
  key.oninput = () => (S.newNpub = key.value)
  const nameText = makeEl('input'); nameText.placeholder = tr('chat.panel.namePh'); nameText.value = S.newName
  nameText.oninput = () => (S.newName = nameText.value)
  const addIt = makeEl('button', 'c-button c-main', tr('chat.panel.addGo')); addIt.type = 'button'
  addIt.onclick = async () => {
    const rr = await bridge.chatAddCall(S.newNpub, S.newName)
    if (rr && rr.ok) { S.newNpub = ''; S.newName = ''; S.status = ''; S.screen = 'chat' }
    else S.status = (rr && rr.error) || ''
    await reread()
  }
  const row = makeEl('div', 'c-row'); row.append(addIt)
  form.append(key, nameText, row)
  ee.append(form)
  if (S.status) ee.append(makeEl('div', 'c-status', S.status))
  return ee
}

// --- the conversation screen ---
function chatScreen() {
  const kk = S.ch.contacts.find((x) => x.npub === S.ch.peer)
  if (!kk) { S.screen = 'spisok'; return listScreen() }
  const ee = makeEl('div', 'c-screen')
  const top = makeEl('div', 'c-top')
  top.append(icon(IK.back, tr('common.back'), () => { S.screen = 'spisok'; S.back = true; draw() }))
  if (S.editName) {
    // We edit the name right in the row: a dialog (prompt) in Electron hangs the process, and this is already verified
    const field = makeEl('input', 'c-field-name'); field.value = kk.nameText; field.placeholder = tr('chat.panel.namePh')
    field.onkeydown = async (e) => {
      if (e.key === 'Enter') { await bridge.chatNameCall(kk.npub, field.value); S.editName = false; await reread() }
      if (e.key === 'Escape') { S.editName = false; draw() }
    }
    field.onblur = async () => { if (!S.editName) return; await bridge.chatNameCall(kk.npub, field.value); S.editName = false; await reread() }
    top.append(field)
    setTimeout(() => field.focus(), 0)
  } else {
    const nameText = makeEl('button', 'c-name', nameOr(kk)); nameText.type = 'button'
    nameText.title = kk.npub + '\n' + tr('chat.panel.renameTip')
    nameText.onclick = () => { S.editName = true; draw() }
    top.append(nameText)
  }
  top.append(icon(IK.bin, tr('chat.panel.drop'), async () => {
    await bridge.chatRemoveCall(kk.npub)
    S.screen = 'spisok'; S.back = true
    await reread()
  }, 'c-danger'))
  ee.append(top, link3())

  const ribbon = makeEl('div', 'c-strip js-strip')
  if (!S.ch.messages.length) ribbon.append(makeEl('div', 'c-empty-txt', tr('chat.empty')))
  for (const mm of S.ch.messages) {
    const pp = makeEl('div', 'c-bubble' + (mm.mine ? ' c-mine' : ''), mm.text)
    pp.append(makeEl('span', 'c-time', timeStr(mm.when)))
    ribbon.append(pp)
  }
  ee.append(ribbon)
  if (S.status) ee.append(makeEl('div', 'c-status', S.status))

  const bottom = makeEl('div', 'c-bottom')
  const typing = makeEl('textarea', 'c-input'); typing.placeholder = tr('chat.msgPh'); typing.value = S.text
  typing.oninput = () => { S.text = typing.value; typing.style.height = 'auto'; typing.style.height = Math.min(110, typing.scrollHeight) + 'px' }
  const dispatch = async () => {
    if (!S.text.trim()) return
    const rr = await bridge.chatSendCall(S.text, kk.npub)
    S.status = rr && rr.ok ? '' : ((rr && rr.error) || '')
    if (rr && rr.ok) S.text = ''
    await reread()
  }
  // Enter sends, Shift+Enter is a line break: as in all messengers, and there is no reason to retrain the user
  typing.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void dispatch() } }
  const btn = makeEl('button', 'c-send'); btn.type = 'button'
  btn.append(svg(IK.dispatch, 17, 1.5, 16)); btn.setAttribute('aria-label', tr('chat.send')); btn.onclick = dispatch
  bottom.append(typing, btn)
  ee.append(bottom)
  // The feed is always at the bottom: a new message would otherwise appear off-screen
  setTimeout(() => { ribbon.scrollTop = ribbon.scrollHeight }, 0)
  return ee
}

function draw() {
  const root = document.getElementById('chat')
  if (!S.ch) { root.replaceChildren(makeEl('div', 'c-empty-txt', tr('chat.panel.wait'))); return }
  if (!S.ch.has) { root.replaceChildren(withoutKey()); return }
  if (S.screen === 'chat' && !S.ch.peer) S.screen = 'spisok'
  root.replaceChildren(S.screen === 'new' ? newScreen() : S.screen === 'chat' ? chatScreen() : listScreen())
}

// A new message: main says so, the page re-reads. We do not change the screen: the user may be in the list
bridge.onChatNew(() => { void reread() })
void reread()
