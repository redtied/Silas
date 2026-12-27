// The first-launch and sign-in screen. The number is born and stored in main; the page only shows it and asks the last four digits.
// The screen can be closed only after main has accepted the number (cannotClose + main/settings-window.ts -> canClose), so
// the confirmation cannot be skipped by tampering with the page: the four-digit check is done in main.
// Creation has two steps sharing one pending number; only main can confirm it.
const S = { st: null, number: '', timer: 0 }
const inGroups = (nn) => nn.replace(/(\d{4})(?=\d)/g, '$1 ')
const onlyIt = (ss) => (ss || '').replace(/\D/g, '')
const errorText = (rr) => tr('acc.err.' + rr.error, { s: rr.wait2 ?? 0 })

// A short caption on the button after an action: "Copied" for a second and a half
function tooltip(btn, text, initial) { btn.textContent = text; setTimeout(() => { btn.textContent = initial }, 1500) }

function header(header2, text) { return [makeEl('h1', 'w-heading', tr(header2)), text ? makeEl('p', 'w-why', tr(text)) : null].filter(Boolean) }

// ---------- creation: save the number, then confirm the saved copy ----------
async function createScreen(newAccount) {
  clearInterval(S.timer)
  S.number = await bridge.silasCreateCall()
  const tt = $('w-body')
  const step = (key) => makeEl('p', 'w-step', tr(key))

  function showNumber() {
    tt.replaceChildren(step('acc.new.stepSave'), ...header('acc.new.title', 'acc.new.lead'))
    const nn = makeEl('div', 'w-number', inGroups(S.number))
    const copyIt = button(tr('acc.new.copy'), async (e) => {
      const target = e.currentTarget
      await bridge.silasCopyCall('new')
      tooltip(target, tr('acc.new.copied'), tr('acc.new.copy'))
    }, 'choice')
    const file = button(tr('acc.new.save'), async (e) => {
      const target = e.currentTarget
      const rr = await bridge.silasToFile('new')
      if (rr === 'ok') tooltip(target, tr('acc.new.saved'), tr('acc.new.save'))
    }, 'choice')
    const row = makeEl('div', 'w-row'); row.append(copyIt, file)
    const bottom = makeEl('div', 'w-bottom')
    const next = button(tr('acc.new.savedNext'), confirmNumber, 'btn main'); bottom.append(next)
    tt.append(nn, row, makeEl('p', 'w-warn', tr('acc.new.warn')))
    if (newAccount) tt.append(makeEl('p', 'w-warn', tr('acc.new.fresh')))
    tt.append(bottom)
    if (S.st.mode === 'create') {
      const link = button(tr('acc.new.haveOne'), signInScreen, 'w-link')
      tt.append(link)
    }
    copyIt.focus()
  }

  function confirmNumber() {
    tt.replaceChildren(step('acc.new.stepConfirm'), ...header('acc.new.confirmTitle', 'acc.new.confirmLead'))
    const err = makeEl('div', 'w-err'); err.id = 'w-error'; err.setAttribute('aria-live', 'polite')
    const inputEl = makeEl('input', 'field w-4'); inputEl.inputMode = 'numeric'; inputEl.maxLength = 4; inputEl.placeholder = '0000'; inputEl.spellcheck = false; inputEl.autocomplete = 'off'
    inputEl.setAttribute('aria-describedby', err.id)
    let pending = false, confirmed = false
    const back = button(tr('acc.back'), showNumber, 'btn')
    const sell = button(tr('acc.new.go'), async () => {
      if (pending || confirmed) return
      pending = true; sell.disabled = true; back.disabled = true
      try {
        const rr = await bridge.silasConfirmCall(inputEl.value)
        if ('error' in rr) { err.textContent = errorText(rr); inputEl.select(); return }
        confirmed = true; O.closeSmoothly()
      } finally {
        pending = false; sell.disabled = confirmed || inputEl.value.length !== 4; back.disabled = confirmed
      }
    }, 'btn main'); sell.disabled = true
    inputEl.addEventListener('input', () => { inputEl.value = onlyIt(inputEl.value).slice(0, 4); err.textContent = ''; sell.disabled = pending || confirmed || inputEl.value.length !== 4 })
    inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !sell.disabled) sell.click() })
    const ask = makeEl('label', 'w-ask'); ask.append(makeEl('span', '', tr('acc.new.ask')), inputEl)
    const bottom = makeEl('div', 'w-bottom'); bottom.append(sell, back)
    tt.append(ask, err, bottom)
    inputEl.focus()
  }

  showNumber()
}

// ---------- sign-in ----------
function signInScreen() {
  clearInterval(S.timer)
  const tt = $('w-body'); tt.replaceChildren()
  const err = makeEl('div', 'w-err'); err.id = 'w-error'; err.setAttribute('aria-live', 'polite')
  const inputEl = makeEl('input', 'field w-input'); inputEl.inputMode = 'numeric'; inputEl.placeholder = '0000 0000 0000 0000'; inputEl.maxLength = 19 + 8; inputEl.spellcheck = false; inputEl.autocomplete = 'off'
  inputEl.setAttribute('aria-label', tr('acc.in.title')); inputEl.setAttribute('aria-describedby', err.id)
  const signIn = button(tr('acc.in.go'), async () => {
    const rr = await bridge.silasSignInCall(inputEl.value)
    if ('error' in rr) { err.textContent = errorText(rr); if (rr.wait2) pause(rr.wait2); inputEl.select(); return }
    O.closeSmoothly()
  }, 'btn main')
  signIn.disabled = true
  // The pause after a wrong number is counted by main (and stored on disk); here we only show it and do not let it be pressed early
  let waiting = false
  function pause(sec) {
    clearInterval(S.timer); let rest = sec; waiting = true; signIn.disabled = true; err.textContent = tr('acc.err.pause', { s: sec })
    S.timer = setInterval(() => {
      rest -= 1
      if (rest <= 0) { clearInterval(S.timer); waiting = false; err.textContent = ''; signIn.disabled = onlyIt(inputEl.value).length !== 16 }
      else err.textContent = tr('acc.err.pause', { s: rest })
    }, 1000)
  }
  // Paste and input: everything except digits is dropped (spaces, hyphens, any letters), the rest is grouped by four
  inputEl.addEventListener('input', () => {
    inputEl.value = inGroups(onlyIt(inputEl.value).slice(0, 16))
    if (!waiting) { err.textContent = ''; signIn.disabled = onlyIt(inputEl.value).length !== 16 }
  })
  inputEl.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !signIn.disabled) signIn.click() })
  const fresh = makeEl('button', 'w-link', tr('acc.in.none')); fresh.type = 'button'
  fresh.onclick = () => (S.st.hasNumber ? replacementScreen() : createScreen(true))
  const bottom = makeEl('div', 'w-bottom'); bottom.append(signIn)
  tt.append(...header('acc.in.title', 'acc.in.lead'), inputEl, err)
  // Honestly about the check: there is no saved number, nothing to compare with, any number with a correct check digit is accepted
  if (!S.st.hasNumber) tt.append(makeEl('p', 'w-note', tr('acc.in.honest')))
  tt.append(bottom, fresh, makeEl('p', 'w-note', tr('acc.in.noneNote')))
  if (S.st.wait2 > 0) pause(S.st.wait2)
  inputEl.focus()
}

// ---------- a number already exists on this machine: "create new" will replace it, so a second confirmation ----------
function replacementScreen() {
  const tt = $('w-body'); tt.replaceChildren()
  const back = button(tr('acc.back'), () => signInScreen(), 'btn')
  const yes = button(tr('acc.replace.go'), () => createScreen(true), 'btn main')
  const bottom = makeEl('div', 'w-bottom'); bottom.append(yes, back)
  tt.append(...header('acc.replace.title', 'acc.replace.body'), bottom)
  back.focus()
}

const O = overlay({
  cannotClose: true,
  async startUp() {
    S.st = await bridge.silasStateCall()
    // Font loading is decorative and must not block first-run account creation.
    void document.fonts.load('600 20px Unbounded').catch(() => {})
    if (S.st.mode === 'ok') { O.closeSmoothly(); return }
    if (S.st.mode === 'create') await createScreen(false); else signInScreen()
  },
})
