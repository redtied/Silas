// Draws the list and reports a click. The text only via textContent: suggestions come from a third-party server.
(function () {
  const z = document.getElementById('z')
  const NS = 'http://www.w3.org/2000/svg'
  silasStart.onAddressTips(({ items, chosen }) => {
    z.textContent = ''
    items.forEach((tt, i) => {
      const ll = document.createElement('li')
      if (i === chosen) ll.className = 'on'
      const s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24')
      const p = document.createElementNS(NS, 'path'); p.setAttribute('d', 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4'); s.append(p)
      const span = document.createElement('span'); span.textContent = tt
      ll.append(s, span)
      // mousedown, not click: by click the header would already have lost focus and managed to hide the layer
      ll.addEventListener('mousedown', (e) => { e.preventDefault(); silasStart.addressTipChoice(i) })
      z.append(ll)
    })
  })
})()
