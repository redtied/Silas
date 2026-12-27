// The "Passwords" section of app settings: the SHARED VAULT. Passwords of all profiles are visible (with a caption of where from), and personal data for
// autofill (email, nickname, phone). The passwords themselves never come here: only the site and login; copying is done by main.
//
// PRIVACY. "Shared" does not mean "filled in everywhere": an entry bound to a profile is offered only in it, and a password
// of another profile is filled only by what the user chose themselves in the list under the field. Accounts can be linked by one shared
// email, so an entry becomes shared only by an explicit choice "for all profiles".
const PERSONAL_KINDS = () => [['email', tr('ident.email')], ['nick', tr('ident.nick')], ['tel', tr('ident.tel')], ['name', tr('ident.name')]]

const SECTION_PASSWORDS = {
  header2: tr('vault.title'), under: () => tr('vault.sub'),
  async prepare() { S.vault = await bridge.passwordsAllCall(); S.personalCall = await bridge.personalCall(); S.personalKind ??= 'email'; S.personalProfile ??= 0 },
  bodyData() {
    const status = makeEl('div', 'status', S.vaultStatus || '')
    // --- passwords of all profiles ---
    const list = makeEl('div')
    if (!S.vault.length) list.append(makeEl('div', 'empty', tr('pwd.empty')))
    for (const zz of S.vault) {
      const hh = makeEl('button', 'cross'); hh.type = 'button'; hh.title = tr('pwd.remove'); hh.append(svg('m6 6 12 12M18 6 6 18', 13))
      hh.onclick = async () => { await bridge.passwordRemoveCall(zz.profile, zz.host, zz.login); await refresh() }
      const kk = makeEl('div', 'password')
      kk.append(button(tr('pwd.copy'), async () => {
        const okFlag = await bridge.passwordCopyCall(zz.profile, zz.host, zz.login)
        status.style.color = okFlag ? '' : 'var(--danger)'; status.textContent = tr(okFlag ? 'pwd.copied' : 'pwd.copyFail')
      }, 'choice'), hh)
      list.append(line(zz.host, (zz.login || tr('pwd.noLogin')) + ' · ' + zz.profileName + (zz.originBound ? '' : ' · ' + tr('pwd.legacyUnbound')), kk))
    }
    // --- personal data ---
    const pers = makeEl('div')
    if (!S.personalCall.length) pers.append(makeEl('div', 'empty', tr('ident.empty')))
    for (const zz of S.personalCall) {
      const hh = makeEl('button', 'cross'); hh.type = 'button'; hh.title = tr('pwd.remove'); hh.append(svg('m6 6 12 12M18 6 6 18', 13))
      hh.onclick = async () => { await bridge.personalRemoveCall(zz.id); await refresh() }
      const where2 = zz.profile === undefined ? tr('fill.forAll') : (S.vault.find((ss) => ss.profile === zz.profile)?.profileName ?? '#' + zz.profile)
      const nameText = (PERSONAL_KINDS().find((vv) => vv[0] === zz.kind) || [0, zz.kind])[1]
      pers.append(line(zz.value, nameText + (zz.label ? ' · ' + zz.label : '') + ' · ' + where2, hh))
    }
    const kind = dropdown(PERSONAL_KINDS(), S.personalKind, (v) => { S.personalKind = v })
    const prof = dropdown([[0, tr('fill.forAll')], ...[...new Map(S.vault.map((ss) => [ss.profile, ss.profileName])).entries()]], S.personalProfile, (v) => { S.personalProfile = Number(v) })
    const val = makeEl('input', 'field'); val.placeholder = tr('ident.valuePh'); val.maxLength = 200; val.spellcheck = false; val.autocomplete = 'off'; val.style.width = '220px'
    const label = makeEl('input', 'field'); label.placeholder = tr('ident.labelPh'); label.maxLength = 60; label.style.width = '140px'
    const add = button(tr('ident.add'), async () => {
      const rr = await bridge.personalAddCall(S.personalKind, val.value, label.value, S.personalProfile)
      S.vaultStatus = rr.ok ? '' : tr('ident.err.' + (rr.error || 'empty'))
      await refresh()
    }, 'choice')
    return [
      block(tr('vault.passwords'), tr('vault.passwordsHint'), list, status),
      block(tr('ident.title'), tr('ident.hint'), pers, line(tr('ident.kind'), '', kind.el), line(tr('ident.forWhom'), tr('ident.forWhomHint'), prof.el), line('', '', val, label, add)),
    ]
  },
}
APP_SECTIONS.passwords = SECTION_PASSWORDS
