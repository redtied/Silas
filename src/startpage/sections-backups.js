// The "Backups" section. Two different copies (see main/backup.ts): a small "Settings" one on a schedule and a full one with site data only on a button,
// with the size BEFORE starting and ONLY with a password (in it cookies = sign-in to all accounts). Restore: pick a file -> see what is inside -> confirm.
const bytesAsText = (bb) => (bb < 1024 ? tr('scopy.text', { bb: bb, p1: tr('dl.u.b') }) : bb < 1048576 ? `${(bb / 1024).toFixed(0)} ${tr('dl.u.kb')}` : bb < 1073741824 ? `${(bb / 1048576).toFixed(1)} ${tr('dl.u.mb')}` : `${(bb / 1073741824).toFixed(2)} ${tr('dl.u.gb')}`)
const dateAsText = (ms) => new Date(ms).toLocaleString(window.__silasLanguage, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })

const SECTION_BACKUPS = {
  header2: tr('bk.title'), under: () => tr('bk.sub'),
  async prepare() { S.backups = await bridge.backupsDataCall(); if (!S.restoreIt) S.restoreIt = null },
  bodyData() {
    const dd = S.backups
    if (!dd) return [block('', tr('bk.locked'))]
    const st = (key) => (S.backupsStatus && S.backupsStatus.key === key ? S.backupsStatus : null)
    const status = (key) => { const ss = st(key); const e = makeEl('div', 'status', ss ? ss.text : ''); if (ss?.bad) e.style.color = 'var(--danger)'; return e }
    const place = (key, text, bad = false) => { S.backupsStatus = { key, text, bad }; refresh() }

    // ---- the small copy
    const auto = switchEl(dd.backups.auto, async (vv) => { await bridge.backupsSetCall({ auto: vv }) })
    const keep = dropdown([['3', '3'], ['7', '7'], ['14', '14'], ['30', '30']], String(dd.backups.keep), async (v) => { await bridge.backupsSetCall({ keep: +v }) })
    const folder = makeEl('div', 'value', dd.folder); folder.style.cssText = 'max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'; folder.dataset.tip = dd.folder
    const pickFolder = button(tr('bk.pickFolder'), async () => { if (await bridge.backupsFolderCall()) await refresh() }, 'choice')
    const light = button(tr('bk.makeNow'), async (e) => {
      e.currentTarget.disabled = true; place('light', tr('bk.working'))
      const rr = await bridge.backupsLightCall()
      S.backupsStatus = 'error' in rr ? { key: 'light', text: rr.error, bad: true } : { key: 'light', text: tr('bk.done', { size: bytesAsText(rr.byte), path: rr.pathName }) }
      await refresh()
    }, 'main')
    const lastOne = dd.backups.lastOne ? tr('bk.last', { date: dateAsText(dd.backups.lastOne) }) : tr('bk.never')

    // ---- the full copy: only with a password
    const p1 = field('', () => { compare() }, { widthPx: 220, type: 'password', placeholder: tr('bk.password') })
    const p2 = field('', () => { compare() }, { widthPx: 220, type: 'password', placeholder: tr('bk.password2') })
    const full = button(tr('bk.makeFull'), async (e) => {
      e.currentTarget.disabled = true; place('full', tr('bk.workingFull'))
      const rr = await bridge.backupsFullCall(p1.value)
      S.backupsStatus = 'error' in rr ? { key: 'full', text: rr.error, bad: true } : { key: 'full', text: tr('bk.done', { size: bytesAsText(rr.byte), path: rr.pathName }) + (rr.skipped ? ' ' + tr('bk.skipped', { n: rr.skipped }) : '') }
      await refresh()
    }, 'main')
    const passwordHint = makeEl('div', 'status')
    function compare() {
      const okFlag = p1.value.length >= 8 && p1.value === p2.value
      full.disabled = !okFlag
      passwordHint.textContent = !p1.value ? '' : p1.value.length < 8 ? tr('bk.pw.short') : p1.value !== p2.value ? tr('bk.pw.mismatch') : ''
    }
    full.disabled = true

    // ---- restore
    const vv = S.restoreIt
    let recovery
    if (!vv) {
      recovery = [line(tr('bk.restore'), tr('bk.restoreHint'), button(tr('bk.pickFile'), async () => {
        const rr = await bridge.backupsPickCall(); if (!rr) return
        if ('error' in rr) { place('restore', rr.error, true); return }
        S.restoreIt = rr; S.backupsStatus = null; await refresh()
      }, 'choice')), status('restore')]
    } else {
      const password = vv.encrypted ? field('', () => {}, { widthPx: 220, type: 'password', placeholder: tr('bk.password') }) : null
      const errVal = makeEl('div', 'status'); errVal.style.color = 'var(--danger)'
      const row = (nameText, val) => line(nameText, '', makeEl('div', 'value', val))
      recovery = [
        row(tr('bk.s.type'), vv.type === 'full' ? tr('bk.s.full') : tr('bk.s.light')), row(tr('bk.s.date'), dateAsText(vv.created)), row(tr('bk.s.profiles'), String(vv.profilesCount)),
        row(tr('bk.s.sites'), vv.withData ? tr('bk.yes') : tr('bk.no')), row(tr('bk.s.size'), bytesAsText(vv.byte)),
        password ? line(tr('bk.password'), '', password) : null,
        makeEl('p', 'description', tr('bk.restoreWarn')), errVal,
        line('', '', button(tr('common.cancel'), async () => { S.restoreIt = null; await refresh() }, 'choice'), button(tr('bk.restoreGo'), async (e) => {
          e.currentTarget.disabled = true
          const rr = await bridge.backupsRestoreCall(vv.pathName, password?.value)
          if ('error' in rr) { errVal.textContent = rr.error; e.currentTarget.disabled = false; return }
          errVal.style.color = 'var(--text)'; errVal.textContent = tr('bk.restarting')
        }, 'danger')),
      ]
    }

    return [
      block(tr('bk.light'), tr('bk.lightHint'),
        line(tr('bk.auto'), lastOne, auto), line(tr('bk.keep'), '', keep.el),
        line(tr('bk.folder'), tr('bk.folderHint'), folder, pickFolder),
        line(tr('bk.makeNow'), tr('bk.size', { size: bytesAsText(dd.estimate.settings.byte) }), light), status('light')),
      block(tr('bk.full'), tr('bk.fullHint'),
        line(tr('bk.fullSize'), tr('bk.fullSizeHint'), makeEl('div', 'value', bytesAsText(dd.estimate.full.byte))),
        line(tr('bk.password'), tr('bk.pwWhy'), p1), line(tr('bk.password2'), '', p2), passwordHint,
        line('', '', full), status('full')),
      block(tr('bk.restoreBlock'), '', ...recovery),
    ]
  },
}
