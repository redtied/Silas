// Silas settings (the app): a big window, sections on the left, content on the right. There are no profile sections here:
// the profile is configured in its own panel (profile.html). The sections are in sections-app.js. Everything here applies at once
// (search engine, toggles), so there is no draft and no "Save".
const S = {
  section: 'account', lib: [], settings: { slowDownBackground: false, searchEngine: 'google' }, error: '', startUp: 0, render: 0,
}
function markChanged() { /* app fields write themselves, nothing for the header to mark */ }

const SECTIONS = () => APP_SECTIONS

function side() {
  const nn = $('side'); nn.replaceChildren()
  const title2 = makeEl('div', 'title'), logo = document.createElement('canvas')
  logo.width = logo.height = 56; logo.style.cssText = 'width:28px;height:28px'
  logo.getContext('2d').drawImage(mark(56, 'C', getComputedStyle(document.documentElement).getPropertyValue('--text').trim()), 0, 0)
  title2.append(logo, makeEl('b', '', tr('menu.silasSettings'))); nn.append(title2)
  const group = (nameText, keys) => {
    if (nameText) nn.append(makeEl('div', 'group', nameText))
    for (const kk of keys) {
      const b = makeEl('button', 'section'); b.type = 'button'; b.dataset.r = kk
      b.setAttribute('aria-current', String(kk === S.section))
      b.append(svg(PATHS[kk], 16, 1.6), SECTIONS()[kk].header2)
      b.onclick = () => open(kk)
      nn.append(b)
    }
  }
  group(tr('sset.general'), ['account', 'backups', 'sites', 'hotkeys', 'search', 'privacy', 'passwords', 'kind', 'features', 'behavior', 'extensions'])
  group(tr('sset.profiles'), ['fingerprint', 'library', 'profileImport'])
  // Pro and "About" are at the bottom, above the version line
  const bottom = makeEl('div'); bottom.style.marginTop = 'auto'; nn.append(bottom)
  for (const kk of ['pro', 'o']) {
    const b = makeEl('button', 'section'); b.type = 'button'; b.dataset.r = kk
    b.setAttribute('aria-current', String(kk === S.section))
    b.append(svg(PATHS[kk], 16, 1.6), SECTIONS()[kk].header2)
    b.onclick = () => open(kk)
    nn.append(b)
  }  nn.append(makeEl('div', 'bottom', 'Silas · MIT'))
}

function headerAction() {
  const pp = $('right'); pp.replaceChildren()
  if (S.error) pp.append(makeEl('span', 'status', S.error))
}

async function open(key) {
  const render = ++S.render
  S.section = key; S.numberVisible = null; S.replacement = null // the number is hidden again, the number change is cancelled
  S.deviceRefresh = key === 'account' // network check on entering, not on redraws
  for (const b of document.querySelectorAll('.section')) b.setAttribute('aria-current', String(b.dataset.r === key))
  const rr = SECTIONS()[key]
  $('heading').textContent = rr.header2
  $('subheading').textContent = rr.under()
  const ss = $('scroll')
  const bodyData = makeEl('div', 'section-body')
  ss.replaceChildren(bodyData); ss.scrollTop = 0
  headerAction()
  try { if (rr.prepare) await rr.prepare() } catch (error) { if (render !== S.render) return; throw error }
  if (render !== S.render || ss.firstElementChild !== bodyData) return
  bodyData.replaceChildren(...rr.bodyData().flat().filter(Boolean))
}
// Redraw the current section in place
async function refresh() {
  const render = ++S.render
  const ss = $('scroll'), pos = ss.scrollTop
  const rr = SECTIONS()[S.section]
  const bodyData = ss.firstElementChild
  // an in-place rebuild must not replay the section's appearance again: the class stays until the next opening (a new body is created there)
  if (!bodyData) return
  bodyData.classList.add('na-place')
  try { if (rr.prepare) await rr.prepare() } catch (error) { if (render !== S.render) return; throw error }
  if (render !== S.render || ss.firstElementChild !== bodyData) return
  bodyData.replaceChildren(...rr.bodyData().flat().filter(Boolean))
  ss.scrollTop = pos
  $('subheading').textContent = rr.under()
  headerAction()
}

overlay({
  async startUp(ss) {
    const my = ++S.startUp; ++S.render
    S.libChecks=new Map();S.libChecking=null
    for (const vv of ['iveil']) $(vv).classList.remove('open')
    S.section = ss.section in SECTIONS() ? ss.section : 'account'
    S.element = typeof ss.element === 'string' ? ss.element : ''
    await document.fonts.load('700 100px Unbounded', 'S') // without this canvas draws the mark with the system font
    const settings = await bridge.settings()
    if (my !== S.startUp) return
    S.settings = settings
    side()
    await open(S.section)
  },
  closeTop() { if (S.keysCatching) { S.keysCatching(); return true } // Esc in "press a combination" mode cancels the capture and does not close the panel
    if ($('mveil').classList.contains('open')) { $('mark-cancel').click(); return true } if ($('iveil').classList.contains('open')) { $('i-cancel').click(); return true } return false },
})
