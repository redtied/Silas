// The error page (error.html). Everything that came in the address we show only via textContent.
(() => {
  const q = new URLSearchParams(location.search)
  const code = Number(q.get('c')) || 0, nameText = q.get('d') || '', address = q.get('u') || '', proxyCfg = q.get('p') || '', profile = q.get('n') || ''
  let cert = null; try { cert = JSON.parse(q.get('i') || 'null') } catch { /* without certificate details */ }
  const hostName = (() => { try { return new URL(address).hostname } catch { return address } })()
  const makeEl = (tt, kk, text) => { const e = document.createElement(tt); if (kk) e.className = kk; if (text !== undefined) e.textContent = text; return e }
  const http = q.get('h') === '1' && Number.isInteger(code) && code >= 400 && code <= 599
  const this3 = (code >= -299 && code <= -200) // certificate
  const PROXY_CODES = ['ERR_PROXY_CONNECTION_FAILED', 'ERR_TUNNEL_CONNECTION_FAILED', 'ERR_SOCKS_CONNECTION_FAILED', 'ERR_PROXY_AUTH_UNSUPPORTED']

  let header2 = tr('err.openFail'), text = tr('err.openFailText'), outside = '', details = ''
  if (http) {
    header2 = tr('err.httpTitle', { status: code })
    text = tr('err.httpText', { host: hostName, status: code })
    outside = tr('err.httpNote')
  } else if (proxyCfg === 'error' || PROXY_CODES.includes(nameText)) {
    header2 = tr('err.proxyDown')
    text = profile ? tr('err.proxyTextNamed', { name: profile }) : tr('err.proxyText')
    outside = tr('err.proxyNotDirect')
  } else if (this3) {
    header2 = tr('err.insecure')
    text = tr('err.certText', { host: hostName })
    const DESCS = {
      ERR_CERT_AUTHORITY_INVALID: tr('err.cert.authority'),
      ERR_CERT_COMMON_NAME_INVALID: tr('err.cert.name'),
      ERR_CERT_DATE_INVALID: tr('err.cert.date'),
      ERR_CERT_REVOKED: tr('err.cert.revoked'),
      ERR_CERT_WEAK_SIGNATURE_ALGORITHM: tr('err.cert.weak'),
      ERR_CERT_INVALID: tr('err.cert.invalid'),
    }
    details = tr('err.certWhat', { why: DESCS[nameText] || tr('err.cert.unknown') })
    if (cert) details += ' ' + tr('err.certWho', { to: cert.subject || '—', by: cert.issuer || '—', from: cert.from || '—', till: cert.to || '—' })
    outside = q.get('x') === '1' ? '' : tr('err.certNoBypass')
  } else {
    const TEXTS = {
      ERR_NAME_NOT_RESOLVED: [tr('err.dns.t', { host: hostName }), tr('err.dns.d', { host: hostName })],
      ERR_INTERNET_DISCONNECTED: [tr('err.offline.t', { host: hostName }), tr('err.offline.d', { host: hostName })],
      ERR_CONNECTION_REFUSED: [tr('err.refused.t', { host: hostName }), tr('err.refused.d', { host: hostName })],
      ERR_CONNECTION_TIMED_OUT: [tr('err.timeout.t', { host: hostName }), tr('err.timeout.d', { host: hostName })],
      ERR_TIMED_OUT: [tr('err.timeout.t', { host: hostName }), tr('err.timeout.d', { host: hostName })],
      ERR_CONNECTION_RESET: [tr('err.reset.t', { host: hostName }), tr('err.reset.d', { host: hostName })],
      ERR_CONNECTION_CLOSED: [tr('err.closed.t', { host: hostName }), tr('err.closed.d', { host: hostName })],
      ERR_ADDRESS_UNREACHABLE: [tr('err.unreach.t', { host: hostName }), tr('err.unreach.d', { host: hostName })],
      ERR_EMPTY_RESPONSE: [tr('err.empty.t', { host: hostName }), tr('err.empty.d', { host: hostName })],
      ERR_TOO_MANY_REDIRECTS: [tr('err.redirects.t', { host: hostName }), tr('err.redirects.d', { host: hostName })],
      ERR_BLOCKED_BY_CLIENT: [tr('err.blocked.t', { host: hostName }), tr('err.blocked.d', { host: hostName })],
    }
    ;[header2, text] = TEXTS[nameText] || [tr('err.openFail'), tr('err.notLoaded')]
    if (proxyCfg === 'possible') outside = tr('err.proxyMaybe')
  }

  const mm = document.getElementById('m')
  document.title = header2
  const mark = makeEl('div', 'mark ' + (this3 ? 'warn' : 'bad'))
  mark.innerHTML = '' // a fixed icon from our code, not from data
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '20'); svg.setAttribute('height', '20'); svg.setAttribute('fill', 'none')
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', 'M12 7v6M12 17h.01'); p.setAttribute('stroke', 'currentColor'); p.setAttribute('stroke-width', '2'); p.setAttribute('stroke-linecap', 'round'); svg.append(p); mark.append(svg)
  mm.append(mark, makeEl('h1', '', header2), makeEl('p', 'text', text))
  if (outside) mm.append(makeEl('div', 'important', outside))
  mm.append(makeEl('div', 'address', address))
  const row = makeEl('div', 'row')
  const upd = makeEl('button', 'main', tr('err.reload')); upd.type = 'button'; upd.onclick = () => window.silasErr?.refresh()
  row.append(upd)
  if (http && q.get('external') === '1') { const ext = makeEl('button', '', tr('err.externalOpen')); ext.type = 'button'; ext.id = 'external-browser'; ext.onclick = async () => { ext.disabled = true; try { await window.silasErr?.openExternal() } finally { ext.disabled = false } }; row.append(ext) }
  if (proxyCfg === 'error' || proxyCfg === 'possible') { const pr = makeEl('button', '', tr('err.checkProxy')); pr.type = 'button'; pr.onclick = () => window.silasErr?.checkProxy(); row.append(pr) }
  mm.append(row)
  // The certificate bypass: not on the first screen but in "Details", and only through a second screen with a repeated confirmation (see main/cert-exceptions.ts)
  const showRisk = () => {
    document.title = tr('cert.risk.title')
    const nn = makeEl('button', 'main', tr('cert.risk.back')); nn.type = 'button'; nn.onclick = () => location.reload()
    const yes = makeEl('button', 'danger', tr('cert.risk.confirm', { host: hostName })); yes.type = 'button'; yes.onclick = () => { yes.disabled = true; window.silasErr?.exception() }
    const rr = makeEl('div', 'row'); rr.append(nn, yes)
    const signR = mark.cloneNode(true); signR.className = 'mark bad'
    mm.replaceChildren(signR, makeEl('h1', '', tr('cert.risk.title')), makeEl('p', 'text', tr('cert.risk.body', { host: hostName })), makeEl('div', 'important', tr('cert.risk.scope')), makeEl('div', 'address', address), rr, makeEl('p', 'code', tr('cert.risk.hint')))
    nn.focus() // the safe button is in focus: an accidental Enter does not accept the risk
  }
  if (details) {
    const dd = makeEl('details'); dd.append(makeEl('summary', '', tr('cert.details.title')), makeEl('p', '', details))
    if (this3 && q.get('x') === '1') { const rr = makeEl('button', 'link', tr('cert.risk.open')); rr.type = 'button'; rr.onclick = showRisk; dd.append(rr) }
    mm.append(dd)
  }
  if (nameText && !http) mm.append(makeEl('div', 'code', `${nameText} (${code})`))
})()
