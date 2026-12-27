// Shared by overlay pages (settings.html is app settings, profile.html is the profile panel): the bridge and the markup builders.
// Each page defines mark() itself: what to do when a field is changed (the profile panel shows "Save").
const bridge = window.silasStart

// ---- markup builders (everything via textContent, nothing from data gets into innerHTML)
function block(header2, desc, ...children) {
  const b = makeEl('div', 'block')
  if (header2) b.append(makeEl('h3', '', header2))
  if (desc) b.append(makeEl('p', 'description', desc))
  b.append(...children.flat().filter(Boolean))
  return b
}
function line(nameText, hintText, ...controlsEl) {
  const s = makeEl('div', 'row'), ll = makeEl('div', 'left')
  ll.append(makeEl('div', 'nm', nameText)); if (hintText) ll.append(makeEl('div', 'pod', hintText))
  const controls = controlsEl.flat().filter(Boolean)
  // The text is visible beside these controls, but a screen reader needs the name too.
  // Only label an unambiguous single field or switch; multi-control rows have individual captions.
  if (typeof nameText === 'string' && nameText.trim() && controls.length === 1) {
    const control = controls[0]
    const target = control.matches?.('.toggle, input, select, textarea') ? control : control.matches?.('.dd') ? control.querySelector('.choice') : null
    if (target && !target.hasAttribute('aria-label') && !target.hasAttribute('aria-labelledby')) target.setAttribute('aria-label', nameText)
  }
  s.append(ll, ...controls)
  return s
}
function field(value, on2, { widthPx = 240, type = 'text', placeholder = '', max } = {}) {
  const i = makeEl('input', 'field'); i.type = type; i.value = value ?? ''; i.placeholder = placeholder; i.style.width = typeof widthPx === 'number' ? widthPx + 'px' : widthPx
  i.spellcheck = false; i.autocomplete = 'off'; if (max) i.maxLength = max
  i.addEventListener('input', () => { on2(i.value); markChanged() })
  return i
}
// An icon button: inline SVG instead of a character (up down reset x are font glyphs, different on different fonts); the caption goes into aria-label and the hover tooltip
function iconButton(pathName, signature, on2, cls = '') { const b = makeEl('button', 'button icon ' + cls); b.type = 'button'; b.append(svg(pathName, 14, 2)); b.setAttribute('aria-label', signature); b.dataset.tip = signature; b.onclick = on2; return b }
const ICON2 = { up: 'M12 19V5M6 11l6-6 6 6', down: 'M12 5v14M6 13l6 6 6-6', giveBack: 'M4 12a8 8 0 1 0 2.4-5.7M4 4v4h4' }
function button(text, on2, cls = '') { const b = makeEl('button', 'button ' + cls, text); b.type = 'button'; b.onclick = on2; return b }

// ---- section icons
const PATHS = {
  features: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4',
  account: 'M12 11.4a3.4 3.4 0 1 0 0-6.8 3.4 3.4 0 0 0 0 6.8zM5 20c.7-3.6 3.5-5.4 7-5.4s6.3 1.8 7 5.4',
  fingerprint: 'M12 4a6 6 0 0 0-6 6v3M12 4a6 6 0 0 1 6 6v6M9 10a3 3 0 0 1 6 0v8M12 10v9M6 17v2',
  set: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM4 12h16M12 4c2.2 2.3 2.2 13.7 0 16M12 4c-2.2 2.3-2.2 13.7 0 16',
  accounts: 'M12 11.4a3.4 3.4 0 1 0 0-6.8 3.4 3.4 0 0 0 0 6.8zM5 20c.7-3.6 3.5-5.4 7-5.4s6.3 1.8 7 5.4',
  o: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 11v5M12 8v.01',
  behavior: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2',
  backups: 'M12 4v10M8 10l4 4 4-4M5 18h14',
  hotkeys: 'M3.5 7.5h17v9h-17zM7 11h.01M10.5 11h.01M14 11h.01M17.5 11h.01M8 14h8',
  sites: 'M4 6h7v5H4zM13 13h7v5h-7zM11 8.5h2.5V15M13.5 15.5H13',
  search: 'M11 4.6a6.4 6.4 0 1 0 0 12.8 6.4 6.4 0 0 0 0-12.8zM16 16l4 4',
  passwords: 'M8 11V8a4 4 0 0 1 8 0v3M5.5 11h13v9h-13zM12 14.5v2.5',
  privacy: 'M12 3.5 5 6.5v5c0 4.4 3 7.7 7 9 4-1.3 7-4.6 7-9v-5l-7-3z',
  library: 'M5.5 5h13a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM5.5 13h13a2 2 0 0 1 2 2v2a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2v-2a2 2 0 0 1 2-2z',
  kind: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 4a8 8 0 0 1 0 16z',
  pro: 'M12 3.5 14.3 9l5.7.4-4.4 3.8 1.4 5.6L12 15.8 7 18.8l1.4-5.6L4 9.4 9.7 9 12 3.5z',
  // Extensions: a module inserted into the browser: a block with two pins on the left. A puzzle in lines at 16 px turns into mush.
  extensions: 'M9 6h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H9V6zM9 9.5H4M9 14.5H4',
  // Profile import: an arrow into a box: "move in here"
  profileImport: 'M12 4v9M8.5 9.5l3.5 3.5 3.5-3.5M5 16v3h14v-3',
}

