// The wallet in the side panel: a QR for connection with the phone, the account, the network and the list of sites that asked it.
// There are no private keys here and there cannot be: the wallet on the phone signs (main/wallet.ts).
const K = { ss: null, status: '' }

const reread = async () => { K.ss = await bridge.walletStateCall(); draw() }
const shortly = (aa) => (aa && aa.length > 14 ? aa.slice(0, 8) + '…' + aa.slice(-6) : aa || '')
const NETWORK_NAMES = { '0x1': 'Ethereum', '0x89': 'Polygon', '0x38': 'BNB Chain', '0xa4b1': 'Arbitrum', '0xa': 'Optimism', '0x2105': 'Base', '0xa86a': 'Avalanche', '0x64': 'Gnosis', '0xe708': 'Linea', '0x82750': 'Scroll', '0x144': 'zkSync Era', '0x13e31': 'Blast', '0x1388': 'Mantle', '0x92': 'Sonic' }

/** We draw the QR from the matrix computed in main (rows of '0' and '1'): exactly as on the payment screen. */
function qr(lines) {
  const n = lines.length
  const c = makeEl('canvas', 'k-qr')
  c.width = c.height = n
  const g = c.getContext('2d')
  g.fillStyle = '#fff'; g.fillRect(0, 0, n, n)
  g.fillStyle = '#000'
  for (let r = 0; r < n; r++) for (let x = 0; x < n; x++) if (lines[r][x] === '1') g.fillRect(x, r, 1, 1)
  return c
}

function step(number, text) {
  const rr = makeEl('div', 'k-step')
  rr.append(makeEl('b', '', String(number)), makeEl('span', '', text))
  return rr
}

function draw() {
  const root = document.getElementById('wallet')
  if (!K.ss) { root.replaceChildren(makeEl('div', 'c-empty-txt', tr('wc.wait'))); return }
  const ss = K.ss
  const ee = makeEl('div', 'c-screen')
  const top = makeEl('div', 'c-top')
  top.append(makeEl('div', 'c-name', tr('wc.title')))
  ee.append(top)

  if (!ss.configured) {
    ee.append(makeEl('div', 'c-empty-txt', tr('wc.noProjectLong')))
    root.replaceChildren(ee)
    return
  }

  if (ss.linked) {
    const line1 = makeEl('div', 'k-count')
    const code = makeEl('code', '', shortly(ss.address)); code.title = ss.address
    line1.append(makeEl('span', 'k-dot'), code, makeEl('span', 'k-set', NETWORK_NAMES[ss.networkId] || ss.networkId))
    ee.append(line1)
    // The network choice for this profile's sites (the same as wallet_switchEthereumChain, but by hand)
    const choice = makeEl('select', 'c-set'); choice.title = tr('wc.network')
    for (const [uid, nameText] of Object.entries(NETWORK_NAMES)) { const oo = makeEl('option', '', nameText); oo.value = uid; if (uid === ss.networkId) oo.selected = true; choice.append(oo) }
    choice.onchange = async () => { await bridge.switchWalletChain(choice.value); await reread() }
    ee.append(choice)
    // The second account, if the phone gave Solana too (Phantom gives both)
    if (ss.solAddress) {
      const line2 = makeEl('div', 'k-count')
      const code2 = makeEl('code', '', shortly(ss.solAddress)); code2.title = ss.solAddress
      line2.append(makeEl('span', 'k-dot'), code2, makeEl('span', 'k-set', 'Solana'))
      ee.append(line2)
    }
    ee.append(makeEl('div', 'c-empty-txt', tr('wc.connected')))
    if (ss.sites.length) ee.append(makeEl('div', 'k-sites', tr('wc.sites') + ' ' + ss.sites.join(', ')))
    const row = makeEl('div', 'c-row'); row.style.padding = '0 14px 12px'
    const ans = makeEl('button', 'c-button', tr('wc.unlink')); ans.type = 'button'
    ans.onclick = async () => { await bridge.unlinkWallet(); await reread() }
    row.append(ans)
    ee.append(row)
  } else if (ss.waiting && ss.qr.length) {
    ee.append(qr(ss.qr))
    ee.append(step(1, tr('wc.step1')), step(2, tr('wc.step2')), step(3, tr('wc.step3')))
  } else {
    ee.append(makeEl('div', 'c-empty-txt', tr('wc.body')))
    const row = makeEl('div', 'c-row'); row.style.padding = '0 14px 12px'
    const sv = makeEl('button', 'c-button c-main', tr('wc.link')); sv.type = 'button'
    sv.onclick = async () => {
      sv.disabled = true
      const rr = await bridge.linkWallet()
      K.status = rr && rr.error ? rr.error : ''
      await reread()
    }
    row.append(sv)
    ee.append(row)
  }
  if (ss.trouble || K.status) ee.append(makeEl('div', 'c-status', ss.trouble || K.status))
  root.replaceChildren(ee)
}

bridge.onWallet(() => { void reread() })
void reread()
