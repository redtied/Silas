// "In which profile to open the link?" for links from the system. The address arrives as state from main (the "item" field). We show the domain whole and first
// (punycode, as on the address plate): this decision determines from which IP and in which account the user will enter the site.
// The profile is not chosen for the user: a list with no preselection. The "remember for the domain" box creates a site rule (site-rules.ts).
const S = { url: '', profiles: [], remember: false, request: '' }
const hostAsText = (u) => { try { return new URL(u).host || (new URL(u).protocol === 'file:' ? decodeURIComponent(new URL(u).pathname) : u) } catch { return u } }

function draw() {
  const tt = $('w-body'); tt.replaceChildren()
  const hostName = hostAsText(S.url)
  const tick = makeEl('button', 'w-link'); tick.type = 'button'; tick.setAttribute('role', 'checkbox'); tick.setAttribute('aria-checked', String(S.remember))
  const sq = makeEl('span', 'kv'); sq.style.cssText = 'display:inline-grid;place-items:center;width:18px;height:18px;margin-right:10px;vertical-align:middle;border-radius:var(--r-xs);border:var(--bw,1px) solid var(--line-hi);background:' + (S.remember ? 'var(--chrome)' : 'var(--glass)') + ';color:var(--on-chrome)'
  if (S.remember) sq.append(svg('m5 12 5 5 9-10', 12, 2.4))
  tick.append(sq, tr('choose.remember', { host: hostName })); tick.style.textDecoration = 'none'; tick.onclick = () => { S.remember = !S.remember; draw() }
  const search = makeEl('input', 'field'); search.placeholder = tr('menu.search'); search.value = S.request; search.style.cssText = 'width:100%;margin-bottom:10px'
  search.addEventListener('input', () => { S.request = search.value; list() })
  const sp = makeEl('div', 'js-strip'); sp.style.cssText = 'max-height:260px;overflow:auto;display:flex;flex-direction:column;gap:4px'
  function list() {
    sp.replaceChildren()
    const nn = S.request.trim().toLowerCase()
    for (const p of S.profiles.filter((p) => !nn || p.name.toLowerCase().includes(nn)).slice(0, 200)) {
      const b = makeEl('button', 'choice'); b.type = 'button'; b.style.cssText = 'display:flex;align-items:center;gap:10px;justify-content:flex-start;text-align:left;width:100%;height:40px'
      const avatarEl = makeEl('span', 'avatar'); styleAvatar(avatarEl, p.mark, avatarUrl(S.avatarsUrl, p.avatar), 22)
      const nameText = makeEl('span', '', p.name); nameText.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap'
      b.append(avatarEl, nameText)
      b.onclick = async () => { await bridge.linkChosen(S.url, p.id, S.remember); O.closeSmoothly() }
      sp.append(b)
    }
    if (!sp.children.length) sp.append(makeEl('div', 'w-note', tr('common.nothing')))
  }
  const cancel = button(tr('common.cancel'), () => O.closeSmoothly(), 'btn')
  const bottom = makeEl('div', 'w-bottom'); bottom.append(cancel)
  const address = makeEl('div', 'w-number', hostName); address.style.cssText += ';font-size:var(--fs-18);letter-spacing:0;word-break:break-all'
  tt.append(makeEl('h1', 'w-heading', tr('choose.title')), makeEl('p', 'w-why', tr('choose.lead')), address, makeEl('div', 'w-note', S.url.slice(0, 200)), makeEl('div'), search, sp, ...(S.url.startsWith('file:') ? [] : [tick]), bottom)
  list()
}

const O = overlay({
  async startUp(ss) {
    S.url = ss.element || ''; S.remember = false; S.request = ''
    const rr = await bridge.profiles(); S.profiles = rr.profiles; S.avatarsUrl = rr.avatarsUrl
    await document.fonts.load('600 20px Unbounded')
    draw()
  },
})
