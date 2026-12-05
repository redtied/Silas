// The autofill list. It only draws and reports the choice: main decides everything. The item text is inserted via textContent,
// not innerHTML: values (an email, a login from a site) come from foreign data, and markup has nowhere to come from in them.
(function () {
  const SIGNS = {
    key: '<circle cx="8" cy="12" r="3.5"/><path d="M11.5 12H21M17 12v3M20 12v2.5"/>',
    gen: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>',
    other: '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.6-3.3 2.8-5 5.5-5s4.9 1.7 5.5 5M16 6.5h5M18.5 4v5"/>',
    email: '<rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="M4 7.5l8 6 8-6"/>',
    tel: '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 18h2"/>',
    nick: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5 20c.8-4 3.5-6 7-6s6.2 2 7 6"/>',
  }
  const NS = 'http://www.w3.org/2000/svg'
  const z = document.getElementById('z')
  // The cursor over the list: while it is there, focus leaving the field (a click on the list itself takes it away) must not hide the list
  z.addEventListener('mouseenter', () => silasStart.autofillOverCall(true))
  z.addEventListener('mouseleave', () => silasStart.autofillOverCall(false))
  silasStart.onAutofill((items) => {
    z.textContent = ''
    for (const pp of items) {
      const b = document.createElement('button')
      b.type = 'button'; b.className = 'p' + (pp.id === 'g' ? ' gen' : '')
      const s = document.createElementNS(NS, 'svg')
      s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor')
      s.setAttribute('stroke-width', '1.7'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round')
      s.innerHTML = SIGNS[pp.mark] || SIGNS.key // the mark is from our own table, not from data
      const t = document.createElement('span'); t.className = 't'
      const a = document.createElement('b'); a.textContent = pp.text
      const c = document.createElement('i'); c.textContent = pp.under
      t.append(a, c); b.append(s, t)
      // mousedown, not click: by click the field would already have lost focus, and there would be nowhere to insert
      b.addEventListener('mousedown', (e) => { e.preventDefault(); silasStart.autofillChoiceCall(pp.id) })
      z.append(b)
    }
  })
})()
