// Страница ошибки (error.html). Всё, что пришло в адресе, показываем только через textContent.
(() => {
  const q = new URLSearchParams(location.search)
  const код = Number(q.get('c')) || 0, имя = q.get('d') || '', адрес = q.get('u') || '', прокси = q.get('p') || '', профиль = q.get('n') || ''
  let серт = null; try { серт = JSON.parse(q.get('i') || 'null') } catch { /* без сведений о сертификате */ }
  const хост = (() => { try { return new URL(адрес).hostname } catch { return адрес } })()
  const элем = (т, к, текст) => { const e = document.createElement(т); if (к) e.className = к; if (текст !== undefined) e.textContent = текст; return e }
  const эт = (код >= -299 && код <= -200) // сертификат
  const ПРОКСИ_КОДЫ = ['ERR_PROXY_CONNECTION_FAILED', 'ERR_TUNNEL_CONNECTION_FAILED', 'ERR_SOCKS_CONNECTION_FAILED', 'ERR_PROXY_AUTH_UNSUPPORTED']

  let заг = слово('err.openFail'), текст = слово('err.openFailText'), вне = '', подроб = ''
  if (прокси === 'ошибка' || ПРОКСИ_КОДЫ.includes(имя)) {
    заг = слово('err.proxyDown')
    текст = профиль ? слово('err.proxyTextNamed', { name: профиль }) : слово('err.proxyText')
    вне = слово('err.proxyNotDirect')
  } else if (эт) {
    заг = слово('err.insecure')
    текст = слово('err.certText', { host: хост })
    const ОПИС = {
      ERR_CERT_AUTHORITY_INVALID: слово('err.cert.authority'),
      ERR_CERT_COMMON_NAME_INVALID: слово('err.cert.name'),
      ERR_CERT_DATE_INVALID: слово('err.cert.date'),
      ERR_CERT_REVOKED: слово('err.cert.revoked'),
      ERR_CERT_WEAK_SIGNATURE_ALGORITHM: слово('err.cert.weak'),
      ERR_CERT_INVALID: слово('err.cert.invalid'),
    }
    подроб = слово('err.certWhat', { why: ОПИС[имя] || слово('err.cert.unknown') })
    if (серт) подроб += ' ' + слово('err.certWho', { to: серт.subject || '—', by: серт.issuer || '—', from: серт.from || '—', till: серт.to || '—' })
    вне = q.get('x') === '1' ? '' : слово('err.certNoBypass')
  } else {
    const ТЕКСТЫ = {
      ERR_NAME_NOT_RESOLVED: [слово('err.dns.t', { host: хост }), слово('err.dns.d', { host: хост })],
      ERR_INTERNET_DISCONNECTED: [слово('err.offline.t', { host: хост }), слово('err.offline.d', { host: хост })],
      ERR_CONNECTION_REFUSED: [слово('err.refused.t', { host: хост }), слово('err.refused.d', { host: хост })],
      ERR_CONNECTION_TIMED_OUT: [слово('err.timeout.t', { host: хост }), слово('err.timeout.d', { host: хост })],
      ERR_TIMED_OUT: [слово('err.timeout.t', { host: хост }), слово('err.timeout.d', { host: хост })],
      ERR_CONNECTION_RESET: [слово('err.reset.t', { host: хост }), слово('err.reset.d', { host: хост })],
      ERR_CONNECTION_CLOSED: [слово('err.closed.t', { host: хост }), слово('err.closed.d', { host: хост })],
      ERR_ADDRESS_UNREACHABLE: [слово('err.unreach.t', { host: хост }), слово('err.unreach.d', { host: хост })],
      ERR_EMPTY_RESPONSE: [слово('err.empty.t', { host: хост }), слово('err.empty.d', { host: хост })],
      ERR_TOO_MANY_REDIRECTS: [слово('err.redirects.t', { host: хост }), слово('err.redirects.d', { host: хост })],
      ERR_BLOCKED_BY_CLIENT: [слово('err.blocked.t', { host: хост }), слово('err.blocked.d', { host: хост })],
    }
    ;[заг, текст] = ТЕКСТЫ[имя] || [слово('err.openFail'), слово('err.notLoaded')]
    if (прокси === 'возможно') вне = слово('err.proxyMaybe')
  }

  const м = document.getElementById('m')
  document.title = заг
  const знак = элем('div', 'znak ' + (эт ? 'warn' : 'bad'))
  знак.innerHTML = '' // фиксированная иконка из нашего кода, не из данных
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('width', '20'); svg.setAttribute('height', '20'); svg.setAttribute('fill', 'none')
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', 'M12 7v6M12 17h.01'); p.setAttribute('stroke', 'currentColor'); p.setAttribute('stroke-width', '2'); p.setAttribute('stroke-linecap', 'round'); svg.append(p); знак.append(svg)
  м.append(знак, элем('h1', '', заг), элем('p', 'tekst', текст))
  if (вне) м.append(элем('div', 'vazhno', вне))
  м.append(элем('div', 'adres', адрес))
  const ряд = элем('div', 'ryad')
  const обн = элем('button', 'glav', слово('err.reload')); обн.type = 'button'; обн.onclick = () => window.silasErr?.обновить()
  ряд.append(обн)
  if (прокси === 'ошибка' || прокси === 'возможно') { const пр = элем('button', '', слово('err.checkProxy')); пр.type = 'button'; пр.onclick = () => window.silasErr?.проверитьПрокси(); ряд.append(пр) }
  м.append(ряд)
  // Обход сертификата: не на первом экране, а в «Подробностях», и только через второй экран с повторным подтверждением (см. main/cert-exceptions.ts)
  const показатьРиск = () => {
    document.title = слово('cert.risk.title')
    const н = элем('button', 'glav', слово('cert.risk.back')); н.type = 'button'; н.onclick = () => location.reload()
    const да = элем('button', 'opas', слово('cert.risk.confirm', { host: хост })); да.type = 'button'; да.onclick = () => { да.disabled = true; window.silasErr?.исключение() }
    const р = элем('div', 'ryad'); р.append(н, да)
    const знакР = знак.cloneNode(true); знакР.className = 'znak bad'
    м.replaceChildren(знакР, элем('h1', '', слово('cert.risk.title')), элем('p', 'tekst', слово('cert.risk.body', { host: хост })), элем('div', 'vazhno', слово('cert.risk.scope')), элем('div', 'adres', адрес), р, элем('p', 'kod', слово('cert.risk.hint')))
    н.focus() // безопасная кнопка в фокусе: случайный Enter не принимает риск
  }
  if (подроб) {
    const д = элем('details'); д.append(элем('summary', '', слово('cert.details.title')), элем('p', '', подроб))
    if (эт && q.get('x') === '1') { const р = элем('button', 'ssylka', слово('cert.risk.open')); р.type = 'button'; р.onclick = показатьРиск; д.append(р) }
    м.append(д)
  }
  if (имя) м.append(элем('div', 'kod', `${имя} (${код})`))
})()
