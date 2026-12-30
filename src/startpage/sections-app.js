// The app sections: general (Search, Privacy, Appearance), for profiles (Accounts, Fingerprint, Proxy: shared versions), Pro, About. Silas settings lie in settings.json (main).
const LOCK = 'M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13v9h-13z'
const padlock = () => { const s = svg(LOCK, 12, 1.8); s.style.cssText = 'vertical-align:-2px;margin-right:5px'; return s }

// The factory look of the start page is a copy of shared/look.ts (the page is standalone)
const START_LOOK_FACTORY = () => ({ start: { display: { mark: true, caption: true, search: true, cards: true }, order: ['mark', 'caption', 'search', 'cards'], sizeCard: 'm' }, header: { left: ['mark', 'nav'], center: ['address', 'shield'], right: ['chip'] } })
// The language names are in the native language, not translated (the user must find their own even if the interface is in a foreign one)
const LANGUAGE_LABELS = { ru: 'Русский', en: 'English' }
const MOTIF_LABELS = { signs: tr('sapp.glyphField'), galaxy: tr('sapp.galaxy2'), rain: tr('sapp.memoryDump'), net: tr('sapp.noAnimation') }
const APP_SECTIONS = {
  features: {
    header2: tr('features.title'), under: () => tr('features.subtitle'),
    bodyData() {
      const switches = S.settings.features || (S.settings.features = {})
      const item = (id) => line(tr('features.' + id), tr('features.' + id + 'Hint'), switchEl(switches[id] !== false, (enabled) => {
        switches[id] = enabled
        bridge.setSettings({ features: { [id]: enabled } })
      }))
      return [
        block(tr('features.ai'), tr('features.aiHint'), ...['claude', 'gpt', 'agent'].map(item)),
        block(tr('features.tools'), tr('features.toolsHint'), ...['translation', 'sync', 'chat'].map(item)),
        block('', tr('features.profileTools')),
      ]
    },
  },
  // ---------------- Search ----------------
  search: {
    header2: tr('hotkey.group.find'), under: () => tr('sapp.appSettings'),
    bodyData() {
      const engine = dropdown([['google', 'Google'], ['duckduckgo', 'DuckDuckGo'], ['startpage', 'Startpage']], S.settings.searchEngine, (v) => {
        S.settings.searchEngine = v; bridge.setSettings({ searchEngine: v })
      })
      const tips = switchEl(S.settings.searchTips === true, (vv) => { S.settings.searchTips = vv; bridge.setSettings({ searchTips: vv }) })
      return [block(tr('sapp.defaultSearchEngine'), '',
        line(tr('sapp.searchFromAddressBar'), tr('sapp.whereQueryGoesWhenNot'), engine.el),
        line(tr('sapp.searchSuggestions'), tr('sapp.offDefaultOtherwiseEveryLetter'), tips))]
    },
  },

  // ---------------- Privacy ----------------
  privacy: {
    header2: tr('hdr.mode.privacy'), under: () => tr('sapp.appSettings'),
    async prepare() { S.exceptions = await bridge.exceptions(); S.pin = await bridge.pinStateCall(); S.translation = await bridge.translationSettingsCall() },
    bodyData() {
      const list = S.exceptions.map((dd) => {
        const hh = makeEl('button', 'cross'); hh.type = 'button'; hh.title = tr('sapp.blockAgainSite'); hh.append(svg('m6 6 12 12M18 6 6 18', 13))
        hh.onclick = async () => { await bridge.removeException(dd); await refresh() }
        const ss = makeEl('div', 'row'); const ll = makeEl('div', 'left'); ll.append(makeEl('div', 'value', dd)); ss.append(ll, hh); return ss
      })
      // The PIN for secrets. We keep the fields in S, not in the DOM: the section is redrawn after every action.
      const pin = S.pin || { has: false, detached: true }
      const stat = makeEl('div', 'status', S.pinStatus || '')
      const tell = (tt) => { S.pinStatus = tt; stat.textContent = tt }
      const pinField = (key, signature) => { const i = makeEl('input', 'field'); i.type = 'password'; i.inputMode = 'numeric'; i.autocomplete = 'off'; i.maxLength = 12; i.placeholder = signature; i.style.width = '120px'; i.value = S[key] || ''; i.oninput = () => (S[key] = i.value.replace(/\D/g, '')); return i }
      const pinBlock = pin.has
        ? block(tr('pin.title'), tr('pin.body'),
            line(tr('pin.state'), pin.detached ? tr('pin.open') : tr('pin.locked'), makeEl('div', 'value ' + (pin.detached ? '' : 'trouble'), pin.detached ? tr('pin.openShort') : tr('pin.lockedShort'))),
            ...(pin.detached ? [] : [line(tr('pin.unlock'), tr('pin.unlockHint'), pinField('pinInput', '••••'),
              button(tr('pin.unlockGo'), async () => {
                const okFlag = await bridge.pinReleaseCall(S.pinInput || '')
                S.pinInput = ''
                S.pinStatus = okFlag ? '' : tr('pin.wrong')
                S.pin = await bridge.pinStateCall()
                await refresh()
              }, 'main'))]),
            line(tr('pin.change'), '', pinField('pinOld', tr('pin.old')), pinField('pinNew', tr('pin.new')),
              button(tr('pin.changeGo'), async () => {
                const rr = await bridge.pinSetCall(S.pinOld || '', S.pinNew || '')
                S.pinOld = ''; S.pinNew = ''
                S.pinStatus = rr.ok ? tr('pin.changed') : tr('pin.err.' + (rr.error || 'old'))
                S.pin = await bridge.pinStateCall()
                await refresh()
              }, 'choice')),
            line(tr('pin.off'), tr('pin.offHint'), pinField('pinRemoveCall', '••••'),
              button(tr('pin.offGo'), async () => {
                const rr = await bridge.pinRemoveCall(S.pinRemoveCall || '')
                S.pinRemoveCall = ''
                S.pinStatus = rr.ok ? tr('pin.removed') : tr('pin.err.' + (rr.error || 'old'))
                S.pin = await bridge.pinStateCall()
                await refresh()
              }, 'danger')),
            stat)
        : block(tr('pin.title'), tr('pin.body'),
            line(tr('pin.set'), tr('pin.setHint'), pinField('pinNew', tr('pin.new')),
              button(tr('pin.setGo'), async () => {
                const rr = await bridge.pinSetCall('', S.pinNew || '')
                S.pinNew = ''
                S.pinStatus = rr.ok ? tr('pin.setDone') : tr('pin.err.' + (rr.error || 'short'))
                S.pin = await bridge.pinStateCall()
                await refresh()
              }, 'main')),
            stat)

      // Page translation. A privacy decision, so it lives HERE and not among conveniences: the page text goes to
      // a server, and the user chooses it. We keep the fields in S: the section is redrawn after every action.
      const pp = S.translation || { server: 'https://translate.google.com', key: '', language: 'ru' }
      let savedProvider = 'custom'
      try {
        const host = new URL(pp.server).hostname
        if (host === 'translate.google.com' || host === 'translate.googleapis.com') savedProvider = 'google'
        else if (host === 'deepl.com' || host.endsWith('.deepl.com')) savedProvider = 'deepl'
      } catch { /* an empty address disables the custom service */ }
      const provider = S.translationProvider || savedProvider
      const providerP = dropdown([['google', 'Google Translate'], ['deepl', 'DeepL API'], ['custom', tr('app.trCustom')]], provider, (value) => { S.translationProvider = value; void refresh() })
      const fieldP = (key, was, signature, widthPx) => {
        const i = makeEl('input', 'field'); i.type = 'text'; i.autocomplete = 'off'; i.spellcheck = false
        i.placeholder = signature; i.style.width = widthPx
        i.value = S[key] !== undefined ? S[key] : was
        i.oninput = () => (S[key] = i.value)
        return i
      }
      const statP = makeEl('div', 'status', S.translationStatus || '')
      const languageP = dropdown([['ru', tr('sapp.russian')], ['en', 'English'], ['de', 'Deutsch'], ['fr', 'Français'], ['es', 'Español'], ['zh', '中文'], ['uk', tr('sapp.ukrayinska')], ['tr', 'Türkçe']], S.translationLanguage !== undefined ? S.translationLanguage : (pp.language || 'ru'), (v) => (S.translationLanguage = v))
      const translationBlock = block(tr('app.tr'), tr('app.trHint'),
        line(tr('app.trService'), tr('app.trVia'), providerP.el),
        ...(provider === 'custom' ? [line(tr('app.trServer'), '', fieldP('translationServer', pp.server || '', tr('app.trServerPh'), '280px'))] : []),
        ...(provider !== 'google' ? [line(tr('app.trKey'), '', fieldP('translationKey', pp.key || '', tr('app.trKeyPh'), '180px'))] : []),
        line(tr('app.trLang'), '', languageP.el,
          button(tr('app.trSave'), async () => {
            const okFlag = await bridge.translationSetCall({
              server: provider === 'google' ? 'https://translate.google.com' : provider === 'deepl' ? 'https://api.deepl.com' : S.translationServer !== undefined ? S.translationServer : (pp.server || ''),
              key: provider === 'google' ? '' : S.translationKey !== undefined ? S.translationKey : (pp.key || ''),
              language: S.translationLanguage !== undefined ? S.translationLanguage : (pp.language || 'ru'),
            })
            S.translationStatus = okFlag ? tr('app.trSaved') : tr('app.trBad')
            if (okFlag) { S.translationServer = undefined; S.translationKey = undefined; S.translationLanguage = undefined; S.translationProvider = undefined }
            S.translation = await bridge.translationSettingsCall()
            await refresh()
          }, 'main')),
        statP)

      return [
        block(tr('sapp.blocking'), tr('sapp.adsTrackersCutBothNetwork')),
        pinBlock,
        translationBlock,
        block(tr('sapp.exceptions'), S.exceptions.length ? tr('sapp.sitesWhereBlockingOffException') : '', ...(list.length ? list : [makeEl('div', 'empty', tr('sapp.noExceptions'))])),
        block(tr('sapp.statistics'), '', line(tr('sapp.sendingStatistics'), tr('sapp.eeNetINe'), makeEl('span', 'value', tr('sapp.offGood')))),
      ]
    },
  },

  // ---------------- Importing profiles from another anti-detect browser ----------------
  // Two steps: first "preview" (what we understood, what we did not, what we deliberately do not carry over), then "create".
  // Importing forty foreign profiles is irreversible, and the user must see the result BEFORE it appears.
  profileImport: {
    header2: tr('imp.title'), under: () => tr('imp.sub'),
    bodyData() {
      const rr = S.importIt
      const select = button(tr('imp.pick'), async (e) => {
        e.currentTarget.disabled = true
        const oo = await bridge.importPickCall()
        S.importIt = oo && !oo.error ? oo : null
        S.importError = oo && oo.error && oo.error !== 'cancel' ? (oo.error === 'source' ? tr('imp.errNoAccess') : oo.error) : ''
        S.importResult = ''
        S.importChosen = oo && oo.profiles ? new Set(oo.profiles.map((_, i) => i)) : new Set()
        await refresh()
      }, 'main')

      // A "paste" field next to the file button: an export often comes as a message, and the user will sooner copy the text
      // than look for where to save it. The cookie import in a profile is built the same way.
      const field_ = makeEl('textarea', 'field')
      field_.placeholder = tr('imp.pastePh'); field_.rows = 4; field_.spellcheck = false
      field_.value = S.importTextCall || ''
      field_.oninput = () => (S.importTextCall = field_.value)
      const paste = button(tr('imp.paste'), async (e) => {
        if (!(S.importTextCall || '').trim()) return
        e.currentTarget.disabled = true
        const oo = await bridge.importTextCall(S.importTextCall)
        S.importIt = oo && !oo.error ? oo : null
        S.importError = oo && oo.error && oo.error !== 'cancel' ? (oo.error === 'source' ? tr('imp.errNoAccess') : oo.error) : ''
        S.importResult = ''
        S.importChosen = oo && oo.profiles ? new Set(oo.profiles.map((_, i) => i)) : new Set()
        await refresh()
      }, 'choice')

      const blocks = [block(tr('imp.title'), tr('imp.body'),
        line(tr('imp.pickRow'), tr('imp.pickHint'), select),
        line(tr('imp.pasteRow'), tr('imp.pasteHint'), paste),
        field_,
        ...(S.importError ? [line('', '', makeEl('span', 'value trouble', S.importError))] : []),
        ...(S.importResult ? [line('', '', makeEl('span', 'value', S.importResult))] : []))]

      if (!rr || !rr.profiles?.length) return blocks

      const lines = rr.profiles.map((pp, i) => {
        const gg = switchEl(S.importChosen.has(i), (vv) => { if (vv) S.importChosen.add(i); else S.importChosen.delete(i) })
        const parts = []
        if (pp.proxy) parts.push(`${pp.proxy.type} ${pp.proxy.host}:${pp.proxy.port}${pp.proxy.login ? ' · ' + pp.proxy.login : ''}${pp.hasPassword ? ' · ' + tr('imp.withPass') : ''}`)
        if (pp.cookies) parts.push(tr('imp.cookies', { n: String(pp.cookies) }))
        if (pp.understood.length) parts.push(tr('imp.got', { list: pp.understood.join(', ') }))
        if (pp.notUnderstood.length) parts.push(tr('imp.notGot', { list: pp.notUnderstood.join('; ') }))
        if (pp.notPortable.length) parts.push(tr('imp.skip', { list: pp.notPortable.join('; ') }))
        return line(pp.name, parts.join(' · '), gg)
      })

      const create = button(tr('imp.create', { n: String(S.importChosen.size) }), async (e) => {
        if (!S.importChosen.size) return
        e.currentTarget.disabled = true
        const oo = await bridge.importCreateCall([...S.importChosen])
        S.importResult = tr('imp.done', { n: String(oo.createdOnes), c: String(oo.withCookies ?? 0) }) + (oo.errors?.length ? ' · ' + oo.errors.join('; ') : '')
        S.importIt = null; S.importChosen = new Set()
        await refresh()
      }, 'main')

      blocks.push(block(tr('imp.foundTitle', { src: rr.source ?? '' }), tr('imp.foundSub'),
        ...lines,
        ...(rr.errors?.length ? [line('', '', makeEl('span', 'value trouble', rr.errors.join('; ')))] : []),
        line('', '', create)))
      return blocks
    },
  },

  // ---------------- Chrome extensions ----------------
  // The main thing on this screen is not the list but the honest limit. An extension sees everything in a profile, while some Electron API is not provided,
  // so a wallet's own confirmation window will not open. The user must read this BEFORE installing, and not
  // after the signature hangs.
  // The captions here go via the dictionary (shared/locales), unlike the neighboring sections: the rule "new only via the dictionary"
  extensions: {
    header2: tr('ext.title'), under: () => tr('ext.sub'),
    async prepare() { S.ext = await bridge.extensions(); S.extError = S.extError || '' },
    bodyData() {
      const add = button(tr('ext.add'), async () => {
        const rr = await bridge.extensionAddCall()
        S.extError = rr && rr.error && rr.error !== 'cancel' ? (rr.error === 'source' ? tr('ext.errNoAccess') : tr('ext.err', { err: rr.error })) : ''
        await refresh()
      }, 'main')
      const lines = (S.ext || []).map((rr) => {
        const hh = makeEl('button', 'cross'); hh.type = 'button'; hh.title = tr('ext.remove'); hh.append(svg('m6 6 12 12M18 6 6 18', 13))
        hh.onclick = async () => { await bridge.extensionRemoveCall(rr.pathName); S.extError = ''; await refresh() }
        // The engine obstacle (a module service worker, unknown permissions) is visible AT ONCE in the extension row:
        // the user must learn that the wallet will not work here from here, and not from an empty panel window.
        const [toBarrier, subBarrier = ''] = String(rr.barrier || '').split('|')
        const barrier = toBarrier === 'ext.trouble.swModule' ? tr('ext.troubleShort') : toBarrier === 'ext.trouble.prava' ? tr('ext.troublePravaShort', { what2: subBarrier }) : ''
        const signature = rr.trouble ? tr('ext.failed', { err: rr.trouble }) : barrier || (rr.offInProfile ? tr('ext.offHere') + ' · ' + rr.pathName : rr.pathName)
        // "Open the panel" is the only way to see the extension interface: we have no button of its own on the panel,
        // and an extension cannot open its own window (chrome.windows.create is not implemented in Electron).
        const ctrl = makeEl('div', 'password')
        // The toggle is "in this profile": an extension is installed on the browser, but not every profile needs a wallet.
        // Turning off acts at once, without a profile restart: Electron removes the extension from a live session.
        if (!rr.trouble) {
          ctrl.append(switchEl(!rr.offInProfile, async (vv) => { await bridge.extensionInProfileCall(rr.pathName, vv); await refresh() }))
          ctrl.append(button(tr('ext.open'), () => bridge.extPanelOpenCall(''), 'choice'))
        }
        ctrl.append(hh)
        const ss = line(rr.nameText + (rr.version ? ' · ' + rr.version : ''), signature, ctrl)
        if (rr.trouble || toBarrier === 'ext.trouble.swModule') ss.classList.add('trouble')
        return ss
      })
      const byOne = (tt) => { const pp = makeEl('p', 'description'); pp.style.cssText = 'color:var(--text);margin:0'; pp.textContent = tt; return pp }
      return [
        block(tr('ext.title'), tr('ext.body'),
          line(tr('ext.open'), tr('ext.openHint'), button(tr('ext.open'), () => bridge.extPanelOpenCall(''), 'choice')),
          line(tr('ext.addRow'), tr('ext.addHint'), add),
          ...(S.extError ? [line('', '', makeEl('span', 'value trouble', S.extError))] : [])),
        block(lines.length ? tr('ext.installed') : '', '', ...(lines.length ? lines : [makeEl('div', 'empty', tr('ext.none'))])),
        block(tr('ext.worksTitle'), tr('ext.worksSub'), byOne(tr('ext.works')), byOne(tr('ext.worksNot'))),
        block(tr('ext.riskTitle'), '', byOne(tr('ext.risk'))),
      ]
    },
  },

  // ---------------- Proxy library ----------------
  library: {
    header2: tr('sapp.proxies'), under: () => tr('sapp.oneSharedLibraryAllProfiles'),
    async prepare() { S.lib = await bridge.proxyListCall() },
    bodyData() {
      const nn = S.settings.newProfile
      const options = [['', tr('sapp.noProxy')], ...S.lib.map((zz) => [String(zz.id), `${zz.name} · ${zz.host}:${zz.port}`])]
      const byDefault = line(tr('sapp.defaultProxyNewProfiles'), tr('sapp.optionalProfileCopiesWhenCreated'), dropdown(options, nn.proxyLibraryId !== undefined ? String(nn.proxyLibraryId) : '', (v) => { nn.proxyLibraryId = v === '' ? undefined : +v; bridge.setSettings({ newProfile: { proxyLibraryId: v === '' ? null : +v } }) }).el)
      const st = (zz) => {
        const s = makeEl('span', 'dot'); 
        if (zz.ok === true) s.textContent = tr('sapp.ms', { n: zz.geo ? zz.geo.ms : '' })
        else if (zz.ok === false) { s.className = 'dot bad'; s.textContent = tr('sapp.notResponding') }
        else { s.className = 'dot net'; s.textContent = tr('sapp.notChecked') }
        return s
      }
      const table = makeEl('table', 'table')
      const head = makeEl('tr'); for (const tt of [tr('sapp.name'), tr('pro.ord.addr'), tr('sapp.country'), tr('sapp.status'), tr('hdr.chip.profiles'), '', '']) head.append(makeEl('th', '', tt)); table.append(head)
      for (const zz of S.lib) {
        const rr = makeEl('tr')
        const hh = makeEl('button', 'cross'); hh.type = 'button'; hh.title = tr('sapp.removeFromLibrary'); hh.append(svg('m6 6 12 12M18 6 6 18', 13))
        hh.onclick = async () => {
          const oo = await bridge.proxyDeleteCall(zz.id)
          if (oo.ok) return refresh()
          // Profiles use the proxy: we warn and name them, delete only after confirmation
          S.warning = { id: zz.id, names: oo.using }; refresh()
        }
        const address = makeEl('td', 'adr', `${zz.host}:${zz.port}`); address.title = zz.password ? tr('sapp.passwordSavedEncrypted') : ''
        const ss = makeEl('td'); ss.append(st(zz)); const kk = makeEl('td'); kk.append(hh)
        // Checking one entry: the result is written to the library, the row is redrawn
        const pr = button(tr('sapp.check'), async (e) => {
          const b = e.currentTarget; b.disabled = true; b.textContent = tr('sapp.checking')
          const oo = await bridge.proxyCheckCall({ libraryId: zz.id })
          if (!oo.ok) { b.textContent = oo.error.slice(0, 40); b.title = oo.error; setTimeout(refresh, 3000) } else await refresh()
        }, 'choice')
        const kp = makeEl('td'); kp.append(pr)
        rr.append(makeEl('td', '', zz.name), address, makeEl('td', '', zz.geo ? zz.geo.countryCode : '—'), ss, makeEl('td', '', String(zz.profiles)), kp, kk)
        table.append(rr)
      }
      const atBottom = makeEl('div'); atBottom.style.cssText = 'display:flex;gap:8px;margin-top:16px;flex-wrap:wrap'
      atBottom.append(
        button(tr('sapp.importList'), () => { $('itext').value = ''; $('ierr').textContent = ''; $('iveil').classList.add('open'); $('itext').focus() }, 'main'),
        button(tr('sapp.checkAll'), async (e) => {
          const b = e.currentTarget; b.disabled = true; b.textContent = tr('sapp.checking')
          await bridge.proxyCheckCall({ all: true }); await refresh()
        }),
      )
      const prev = S.warning
      const plate = prev ? (() => {
        const pp = makeEl('div', 'row'); const ll = makeEl('div', 'left')
        ll.append(makeEl('div', 'nm', tr('sapp.proxyUsedProfiles', { spisok: prev.names.join(', ') })), makeEl('div', 'pod', tr('sapp.ifRemoveProfilesKeepAddress')))
        pp.append(ll, button(tr('sapp.removeAnyway'), async () => { await bridge.proxyDeleteCall(prev.id, true); S.warning = null; await refresh() }, 'danger'), button(tr('common.cancel'), () => { S.warning = null; refresh() }))
        return pp
      })() : null
      return [block(tr('sapp.saved'), tr('sapp.soDonTTypeSame'),
        S.lib.length ? table : makeEl('div', 'empty', tr('sapp.libraryEmptyImportList')), plate, atBottom), block(tr('sapp.defaults'), '', byDefault)]
    },
  },

  // ---------------- Silas account ---------------- (sections-account.js)
  account: SECTION_ACCOUNT,
  backups: SECTION_BACKUPS, // sections-backups.js
  sites: SECTION_SITES, // sections-sites.js
  hotkeys: SECTION_HOTKEYS, // sections-hotkeys.js

  // ---------------- Fingerprint (shared values for NEW profiles) ----------------
  fingerprint: {
    header2: tr('sapp.fingerprint'), under: () => tr('sapp.sharedValuesNewProfiles'),
    // We pull the license here too: this section has two Pro features (the country template and bulk edit), and showing
    // a lock to a user who HAS Pro is a lie to their face. Before, the lock was nailed on, with no check at all.
    async prepare() { [S.options, S.faces] = await Promise.all([bridge.options(), bridge.proLicenseCall()]) },
    bodyData() {
      const nn = S.settings.newProfile
      const set = (pp) => { Object.assign(nn, pp); bridge.setSettings({ newProfile: pp }) }
      // Default values: ready options from pools of real combinations. "Random" means each new profile has its own.
      const oo = S.options, fp = (nn.fp ??= {})
      const saveFp = () => { const clean2 = { ...fp }; for (const kk of Object.keys(clean2)) if (clean2[kk] === undefined) delete clean2[kk]; nn.fp = clean2; bridge.setSettings({ newProfile: { fp: clean2 } }) }
      const scr = oo.screens.filter((s, i, aa) => aa.findIndex((t) => t.width === s.width && t.height === s.height) === i)
      const FIELDS = [
        [tr('sapp.languages'), 'languages', oo.languages.map((ll, i) => [String(i), ll.join(', ')]), (v) => oo.languages[+v], (x) => oo.languages.findIndex((ll) => ll.join() === x.join()), false],
        [tr('pv.screen'), 'screen', scr.map((s, i) => [String(i), `${s.width} × ${s.height}`]), (v) => ({ ...scr[+v] }), null, true],
        [tr('sapp.cpuCores'), 'cores', oo.cores.map((n) => [String(n), String(n)]), (v) => +v, (x) => String(x), true],
        [tr('sapp.memoryGb'), 'memory', oo.memory.map((n) => [String(n), String(n)]), (v) => +v, (x) => String(x), true],
        [tr('sapp.graphicsCard'), 'gpu', oo.gpus.map((gg, i) => [String(i), gg]), (v) => +v, (x) => String(x), true],
        [tr('pv.tz'), 'timezone', oo.timezones.map((tt) => [tt, tt]), (v) => v, (x) => x, false],
      ]
      const fpRows = FIELDS.map(([nameText, key, options, take, find, dangerous]) => {
        const currentOne = fp[key] === undefined ? '' : key === 'screen' ? String(options.findIndex(([, tt]) => tt === `${fp.screen.width} × ${fp.screen.height}`)) : key === 'languages' ? String(find(fp.languages)) : String(find(fp[key]))
        const vv = dropdown([['', tr('sapp.randomEachProfile')], ...options], currentOne, (v) => { fp[key] = v === '' ? undefined : take(v); saveFp() })
        return line(nameText, dangerous ? tr('sapp.oneValueEveryNewProfile') : '', vv.el)
      })
      const modes = makeEl('div', 'password')
      for (const [kk, tt] of [['privacy', tr('hdr.mode.privacy')], ['profiles', tr('hdr.mode.profiles')]]) modes.append(button(tt, () => { set({ mode: kk }); refresh() }, nn.mode === kk ? 'main' : ''))
      // THE COUNTRY TEMPLATE BY DEFAULT. We do not add a separate field in settings: a template is exactly the three fingerprint values
      // (language, zone, screen), and it simply puts them into the same "default values". So we also do not store the chosen country,
      // and learn it back from the values: what matched is what we show in the list.
      const hasProFlag = S.faces?.status === 'pro'
      const templates = S.options?.templates ?? []
      const template = (() => {
        if (!hasProFlag || !templates.length) { const ss = makeEl('span', 'value'); ss.style.color = 'var(--dim-2)'; ss.append(padlock(), 'Pro'); return ss }
        const matched2 = templates.find((sh) => sh.timezone === fp.timezone && fp.screen && sh.screen.width === fp.screen.width && sh.screen.height === fp.screen.height && fp.languages && sh.languages.join() === fp.languages.join())
        return dropdown([['', tr('sapp.doNotApply')], ...templates.map((sh) => [sh.country, tr('sapp.text2', { nameText: sh.nameText, timezone: sh.timezone })])], matched2?.country ?? '', (v) => {
          const sh = templates.find((x) => x.country === v)
          if (!sh) { fp.languages = undefined; fp.timezone = undefined; fp.screen = undefined } // "Do not apply" removes exactly what the template set
          else { fp.languages = [...sh.languages]; fp.timezone = sh.timezone; fp.screen = { ...sh.screen } }
          saveFp(); refresh()
        }).el
      })()
      const switchIt = (nameText, signature, key, extra) => line(nameText, signature, switchEl(nn[key], (vv) => { set({ [key]: vv }); if (extra) refresh() }))
      const warn = makeEl('div', 'lock', tr('sapp.secChUaHeadersNo'))
      const toAll = (() => {
        const pl = makeEl('div', 'row'); const ll = makeEl('div', 'left')
        // Bulk operations ALREADY work: they live in "All profiles", where you can see exactly whom you apply to. Here there was
        // a dead button with a lock and the caption "license not connected yet": for a user with Pro it looked like deception.
        ll.append(makeEl('div', 'nm', tr('sapp.applyAllProfiles')), makeEl('div', 'pod', hasProFlag
          ? tr('sapp.bulkActionsAllProfilesTick')
          : tr('sapp.bulkProfileEditingPartPro')))
        const bb = hasProFlag ? button(tr('sapp.openAllProfiles'), () => bridge.openManager()) : (() => { const kk = button('', () => {}, ''); kk.disabled = true; kk.append(padlock(), 'Pro'); return kk })()
        pl.append(ll, bb); return pl
      })()
      return [
        block(tr('sapp.defaultMode'), tr('sapp.newProfileTakesTheseValues'),
          line(tr('sapp.fingerprintMode'), '', modes), line(tr('tpl.title'), tr('sapp.readyMadeSetsPerCountry'), template)),
        block(tr('sapp.defaultValues'), tr('sapp.newProfileAntidetectModeGets'), ...fpRows),
        block(tr('sapp.matchingProxy'), '',
          switchIt(tr('sapp.timeZoneProxySCountry'), tr('sapp.zoneSpoofedRealEngine'), 'syncZone'),
        switchIt(tr('pwd.lang'), tr('sapp.navigatorLanguagesAcceptLanguageCome'), 'syncLanguage'),
          switchIt(tr('sapp.geolocationProxySCountry'), tr('sapp.pointNearIpDifferentEach'), 'geoByCountry'),
          switchIt(tr('sapp.hideLocalWebrtcAddresses'), tr('sapp.callsWorkNetworkAddressesStay'), 'hideWebrtc'),
          switchIt(tr('sapp.rewriteClientHints'), tr('sapp.secChUaHeadersMatch'), 'clientHints', true),
          nn.clientHints ? null : warn),
        block(tr('sapp.bulkActions'), '', toAll),
      ]
    },
  },

  // ---------------- About ----------------
  o: {
    header2: tr('sapp.about'), under: () => 'Silas',
    async prepare() { S.port = await bridge.portable(); S.upd = await bridge.update() },
    bodyData() {
      const pp = S.port || { enabled: false, label: '', refusal: '', windowsBuild: false }
      const oo = S.upd || { isEnabled: false, version: '', has: null }
      // Updates: only a check. There is deliberately no auto-update: without code signing it would mean "download and
      // run our exe without looking" (main/updater.ts).
      const checkNow = button(tr('upd.checkGo'), async (e) => {
        e.currentTarget.disabled = true
        S.upd = await bridge.update(true)
        S.updateStatus = S.upd?.has ? tr('upd.found', { vv: S.upd.has.version }) : tr('upd.none')
        await refresh()
      }, 'choice')
      checkNow.disabled = S.settings.updates === false || !oo.isEnabled
      const updateBlock = block(tr('upd.title'), tr('upd.body'),
        line(tr('upd.check'), S.settings.updates === false ? tr('upd.disabled') : oo.isEnabled ? tr('upd.now', { vv: oo.version }) : tr('upd.noUrl'),
          switchEl(S.settings.updates !== false, (vv) => { S.settings.updates = vv; S.updateStatus = ''; bridge.setSettings({ updates: vv }); void refresh() }),
          checkNow),
        ...(oo.has ? [line(tr('upd.newVer', { vv: oo.has.version }), oo.has.notes || '', makeEl('div', 'value', oo.has.address))] : []),
        ...(S.updateStatus ? [line('', '', makeEl('span', 'value', S.updateStatus))] : []))
      return [block('Silas ' + (oo.version || ''), tr('sapp.privateBrowserProfilesOpenSource')),
        updateBlock,
        // Portable mode is turned on by a marker file next to the program, so here is not a toggle but the state and the path
        block(tr('port.title'), tr(pp.windowsBuild ? 'port.body' : 'port.bodyOther'),
          line(tr('port.state'), pp.enabled ? tr('port.on') : tr('port.off'), makeEl('div', 'value ' + (pp.enabled ? 'ok' : ''), pp.enabled ? tr('port.onShort') : tr('port.offShort'))),
          ...(pp.windowsBuild ? [line(tr('port.mark'), tr('port.markHint'), makeEl('div', 'value', pp.label || '—'))] : []),
          ...(pp.refusal ? [line('', '', makeEl('span', 'value trouble', tr('port.fail', { err: pp.refusal })))] : []),
          line(tr('port.limit'), tr('port.limitHint'), makeEl('div', 'value', '')))]
    },
  },
  // ---------------- Appearance: themes, editor, layout ----------------
  // A theme is data: a token palette + shape/motion/scroll parameters + a background motif. A custom theme can be edited: the changes are visible at once
  // on the live interface and written to the file right away (there is no "Save" button). Built-in themes are not edited: only "Duplicate and edit the copy".
  kind: {
    header2: tr('sapp.appearance'), under: () => tr('sapp.themesColorsShapeLayout'),
    async prepare() { S.themes = await bridge.themesListCall(); S.kind = await bridge.lookGiveCall() },
    bodyData() {
      const { themes, current } = S.themes
      const theme = S.themes.effective || themes.find((tt) => tt.name === current)
      const builtInFlag = (S.themes.builtIn || [tr('sapp.steel'), tr('sapp.galaxy'), tr('sapp.terminal')]).includes(theme.name)
      const factoryFlag = themes.find((tt) => tt.name === 'Steel')
      const error = makeEl('div', 'errors-themes'); error.hidden = true
      const showErrors = (list, header2) => { error.hidden = false; error.replaceChildren(makeEl('div', 'nm', header2), ...list.map((ss) => makeEl('div', 'pod', '· ' + ss))) }
      const edit = async (pp, redraw) => {
        const rr = await bridge.themeEditCall(pp)
        if ('errors' in rr) { showErrors(rr.errors, tr('sapp.changeNotAccepted')); return }
        error.hidden = true
        if (redraw) { S.themes = await bridge.themesListCall(); await refresh() }
      }
      const deferred = {}
      const defer = (key, ff) => { clearTimeout(deferred[key]); deferred[key] = setTimeout(ff, 140) } // the slider does not send an edit on every pixel
      const PAIR = { radius: .5, glassAlpha: .055, speedAnim: 1, withoutMotion: false, scrollbar: 'thin', scrollbarAlways: false, fontHeading: 'unbounded', fontText: 'onest', sizeText: 'm', letterHeading: -0.03, edge: 'regular', icons: 'regular', dotsMotif: 'white', cursor: 'net' } // factory parameters (a copy of shared/theme.ts)
      const pp = { ...PAIR, ...(theme.params || {}) }
      // the "back to factory" arrow: visible only on a changed value
      const giveBack = (changed2, on2) => { const bb = makeEl('button', 'restore'); bb.type = 'button'; bb.dataset.tip = tr('common.reset'); bb.setAttribute('aria-label', tr('common.reset')); bb.append(svg(ICON2.giveBack, 14, 2)); bb.hidden = !changed2; bb.onclick = on2; return bb }
      // Our own slider (slider.js): mouse, wheel in focus, arrows, Shift is a fine step, double click is the factory value, the number beside
      const slider = (val, minVal, maxVal, step, on2, fac) => {
        const w = makeEl('div', 'sliderRow'); w.style.cssText = 'width:240px;margin:0'
        w.append(sliderEl({ minVal, maxVal, step, value: val, factory: fac ?? val, on2, num: true })); return w
      }
      const row = (nameText, hintText, control, changed2, on2) => { const kk = makeEl('div', 'control'); kk.append(giveBack(changed2, on2), control); return line(nameText, hintText, kk) }

      // --- theme cards + the top action row
      // Theme preview: if a theme has its own background (a picture or video), we draw IT in the card, not the motif. It used to be the opposite, and
      // it was a lie: the user sets their own picture, and the preview still showed stars. Because of this it also seemed that
      // "Horizontal/vertical position" did not work: their effect is on the start page, and in settings there is nowhere to see it.
      let refreshBackgroundPreview = () => {}
      const backgroundToCard = (cnv, tt) => {
        const ff = tt.backgroundPage, base2 = S.themes.media
        if (!ff || !base2) return false
        const r = cnv.getBoundingClientRect()
        const sh = Math.max(1, Math.round(r.width)) || 240, vv = Math.max(1, Math.round(r.height)) || 120
        cnv.width = sh; cnv.height = vv
        const kk = cnv.getContext('2d')
        const draw = (src2, ish, iv) => {
          if (!ish || !iv || !cnv.isConnected) return
          kk.clearRect(0, 0, sh, vv)
          kk.save()
          // The blur is set in full-screen pixels: in a small preview it must be reduced, otherwise the picture turns into a spot
          if (ff.blur > 0) kk.filter = `blur(${Math.max(1, Math.round((ff.blur * sh) / 1280))}px)`
          if (ff.mode === 'tile') { const uu = kk.createPattern(src2, 'repeat'); if (uu) { kk.fillStyle = uu; kk.fillRect(0, 0, sh, vv) } }
          else {
            // The blurred layer lightens at the edges: we draw with a 6% margin, as on the start page itself (background.js)
            const mm = (ff.mode === 'contain' ? Math.min(sh / ish, vv / iv) : Math.max(sh / ish, vv / iv)) * (ff.blur > 0 ? 1.06 : 1)
            const cw = ish * mm, col = iv * mm
            kk.drawImage(src2, ((sh - cw) * (ff.x ?? 50)) / 100, ((vv - col) * (ff.y ?? 50)) / 100, cw, col)
          }
          kk.restore()
          if (ff.dim > 0) { kk.globalAlpha = ff.dim / 100; kk.fillStyle = tt.tokens.background; kk.fillRect(0, 0, sh, vv); kk.globalAlpha = 1 }
        }
        const address = base2 + ff.file
        if (/\.(mp4|webm)$/i.test(ff.file)) {
          // The first video frame: we wait for data, rewind a little forward (the zero frame of some files is empty), draw and release the file
          const vd = document.createElement('video'); vd.muted = true; vd.playsInline = true; vd.preload = 'auto'
          const detach = () => { vd.removeAttribute('src'); vd.load() }
          vd.onloadeddata = () => { draw(vd, vd.videoWidth, vd.videoHeight); try { vd.currentTime = 0.1 } catch { detach() } }
          vd.onseeked = () => { draw(vd, vd.videoWidth, vd.videoHeight); detach() }
          vd.onerror = detach
          vd.src = address
        } else { const ii = new Image(); ii.onload = () => draw(ii, ii.naturalWidth, ii.naturalHeight); ii.src = address }
        return true
      }
      const previewQueue = []
      const cards3 = themes.map((tt) => {
        const kk = makeEl('div', 'theme' + (tt.name === current ? ' on' : ''))
        const cnv = document.createElement('canvas'); cnv.style.background = tt.tokens.background // a color from a validated theme (#rrggbb)
        kk.append(cnv)
        const bottom = makeEl('div', 'theme-bottom'), ll = makeEl('div')
        const ownOne2 = !(S.themes.builtIn || [tr('sapp.steel'), tr('sapp.galaxy'), tr('sapp.terminal')]).includes(tt.name)
        // The caption must say what the user sees in the preview: with their own background it is a picture or video, not a motif
        const ownBackground = tt.backgroundPage ? (/\.(mp4|webm)$/i.test(tt.backgroundPage.file) ? tr('sapp.vidVideo') : tr('sapp.image2')) : ''
        ll.append(makeEl('div', 'nm', tt.name), makeEl('div', 'pod', [ownOne2 ? tr('sapp.mine') : tr('sapp.built'), ownBackground || MOTIF_LABELS[tt.motif]].join(' · ')))
        const bb = button(tt.name === current ? tr('sapp.selected') : tr('bk.pickFolder'), async () => { await bridge.themePickCall(tt.name); await refresh() }, tt.name === current ? '' : 'main')
        bb.disabled = tt.name === current
        bottom.append(ll, bb); kk.append(bottom)
        // THE LAG OF THE "APPEARANCE" TAB (complaint 2026-12-04): all previews were drawn at once in one frame: for each big background picture
        // decoding and scaling, for each shader theme its own WebGL context. On a weak machine the tab froze for seconds.
        // Now previews are drawn one at a time (a ~40 ms pause between them) and only when the card enters the visible area.
        const drawPreview = () => {
          try {
            if (!backgroundToCard(cnv, tt)) { MOTIF.thumbnail(cnv, tt); return }
            if (tt.name === current) refreshBackgroundPreview = () => { try { backgroundToCard(cnv, theme) } catch { /* the preview is not critical */ } }
          } catch { /* the preview is not critical */ }
        }
        previewQueue.push({ cnv, drawPreview })
        return kk
      })
      const grid = makeEl('div', 'themes'); grid.append(...cards3)
      // We start the queue after the grid got into the page: a card is needed only when it is visible (IntersectionObserver)
      requestAnimationFrame(() => {
        const readyOnes = []
        let running = false
        const step = () => {
          const pp = readyOnes.shift()
          if (!pp) { running = false; return }
          if (pp.cnv.isConnected) pp.drawPreview()
          setTimeout(step, 40)
        }
        const observer = typeof IntersectionObserver === 'function' ? new IntersectionObserver((req) => {
          for (const zz of req) if (zz.isIntersecting) { observer.unobserve(zz.target); const pp = previewQueue.find((x) => x.cnv === zz.target); if (pp) { readyOnes.push(pp); if (!running) { running = true; step() } } }
        }) : null
        for (const pp of previewQueue) { if (observer) observer.observe(pp.cnv); else pp.drawPreview() }
      })

      const creation = makeEl('div', 'plate-themes'); creation.hidden = true
      const newNameField = field('', () => {}, { widthPx: 200, placeholder: tr('sapp.themeName'), max: 40 })
      let base = 'factory'
      const choice = makeEl('div', 'password')
      const btnFactory = button(tr('sapp.fromFactoryTheme'), () => { base = 'factory'; btnFactory.classList.add('main'); btnCurrent.classList.remove('main') }, 'main')
      const btnCurrent = button(tr('sapp.fromCurrentOne'), () => { base = 'current'; btnCurrent.classList.add('main'); btnFactory.classList.remove('main') })
      choice.append(btnFactory, btnCurrent)
      creation.append(makeEl('div', 'nm', tr('sapp.newTheme')), makeEl('div', 'pod', tr('sapp.nameStartingPointEditorOpens')), newNameField, choice,
        button(tr('chat.newKeyGo'), async () => {
          const rr = await bridge.themeCreateCall(newNameField.value, base)
          if ('errors' in rr) { showErrors(rr.errors, tr('sapp.themeNotCreated')); return }
          S.themes = await bridge.themesListCall(); await refresh()
        }, 'main'), button(tr('common.cancel'), () => { creation.hidden = true }))
      const row1 = makeEl('div'); row1.style.cssText = 'display:flex;gap:8px;margin-top:14px;flex-wrap:wrap'
      row1.append(
        button(tr('sapp.createTheme'), () => { creation.hidden = !creation.hidden; newNameField.focus() }, 'main'),
        button(tr('sapp.duplicateCurrentOne'), async () => { const rr = await bridge.themeDuplicateCall(); if ('errors' in rr) showErrors(rr.errors, tr('sapp.notDuplicated')); else { S.themes = await bridge.themesListCall(); await refresh() } }),
        button(tr('sapp.import'), async () => { const rr = await bridge.themesImportCall(); if ('ok' in rr) { S.themes = await bridge.themesListCall(); await refresh() } else if ('errors' in rr) showErrors(rr.errors, tr('sapp.themeNotImported')) }),
        button(tr('sapp.export'), () => bridge.themeExportCall()), button(tr('sapp.openThemesFolder'), () => bridge.themesFolderCall()),
        button(tr('sapp.resetFactory'), async () => { await bridge.themeResetCall(); S.themes = await bridge.themesListCall(); await refresh() }, 'danger'),
      )

      // --- managing your own theme / a warning for a built-in one
      const controls = makeEl('div', 'plate-themes')
      if (builtInFlag) {
        controls.append(makeEl('div', 'nm', tr('sapp.builtThemeCannotEditedDeleted', { name: theme.name })),
          button(tr('sapp.duplicateEditCopy'), async () => { const rr = await bridge.themeDuplicateCall(); if ('errors' in rr) showErrors(rr.errors, tr('sapp.notDuplicated')); else { S.themes = await bridge.themesListCall(); await refresh() } }, 'main'))
      } else {
        const nameText = field(theme.name, () => {}, { widthPx: 190, max: 40 })
        const confirmed = makeEl('div', 'pod'); confirmed.hidden = true
        const deleteIt = button(tr('sapp.deleteTheme'), () => { confirmed.hidden = false }, 'danger')
        confirmed.append(tr('sapp.deleteThemeFileErased', { name: theme.name }), button(tr('sapp.delete'), async () => { await bridge.themeDeleteCall(); S.themes = await bridge.themesListCall(); await refresh() }, 'danger'), button(tr('common.cancel'), () => { confirmed.hidden = true }))
        controls.append(makeEl('div', 'nm', tr('sapp.ownThemeChangesSavedImmediately')), nameText,
          button(tr('sapp.rename'), async () => { const rr = await bridge.themeRenameCall(nameText.value); if ('errors' in rr) showErrors(rr.errors, tr('sapp.notRenamed')); else { S.themes = await bridge.themesListCall(); await refresh() } }),
          button(tr('sapp.duplicate'), async () => { const rr = await bridge.themeDuplicateCall(); if (!('errors' in rr)) { S.themes = await bridge.themesListCall(); await refresh() } }), deleteIt, confirmed)
      }

      // --- sample: header, card, button, field, plate: on the same tokens as the live interface
      const sample = makeEl('div', 'sample')
      sample.innerHTML = '<div class="ob-header"><span class="ob-dot"></span><span>' + tr('sapp.preview') + '</span></div><div class="ob-body"><div class="ob-card"><span class="ob-avatar"></span><div><div class="nm">' + tr('sapp.obrazetsProfil') + '</div><div class="pod">' + tr('hdr.mode.privacy') + '</div></div></div><div class="ob-right"><button class="button main" type="button" tabindex="-1">' + tr('sapp.button') + '</button><input class="field" placeholder="' + tr('sapp.inputField') + '" tabindex="-1"></div></div><div class="ob-plate">' + tr('sapp.messageBanner') + '</div>'

      // --- background: motif and its settings (values go into the theme); the reset arrow on a changed one
      const nn = theme.settingsMotif
      const motif = dropdown([['signs', tr('sapp.glyphs')], ['galaxy', tr('sapp.galaxy')], ['rain', tr('sapp.memoryDump2')], ['ship', tr('sapp.ship')], ['neon', tr('sapp.neon')], ['liquid', tr('sapp.liquidShader')], ['net', tr('sapp.noBackground')]], theme.motif, (v) => edit({ motif: v }, true))
      const background = [line(tr('sapp.motif'), tr('sapp.startPageBackground'), motif.el)]
      const setup = (nameText, caption, key, minVal, maxVal, step, fac, round2) => row(nameText, caption, slider(nn[key] ?? fac, minVal, maxVal, step, (v) => defer(key, () => edit({ settingsMotif: { [key]: +v.toFixed(round2) } })), fac), nn[key] !== undefined && nn[key] !== fac, () => edit({ settingsMotif: { [key]: null } }, true))
      if (theme.motif === 'galaxy') {
        background.push(setup(tr('sapp.density'), tr('sapp.howManyPointsCap1200'), 'dots', 100, 1200, 50, 1200, 0))
        background.push(setup(tr('sapp.motifSpeed'), tr('sapp.rotationRadS'), 'speed', 0, 0.05, 0.001, 0.015, 3))
        background.push(setup(tr('sapp.brightness'), tr('sapp.glowPointsCore'), 'glow', 0.2, 2, 0.05, 1, 2))
      } else if (theme.motif === 'rain') {
        background.push(setup(tr('sapp.density'), tr('sapp.shareSymbolColumnsOutMaximum'), 'density', 0.15, 1, 0.05, 0.45, 2))
        background.push(setup(tr('sapp.motifSpeed'), tr('sapp.symbolFallMultiplier'), 'speed', 0.2, 2, 0.05, 0.6, 2))
        background.push(setup(tr('sapp.brightness'), tr('sapp.howBrightSymbolTrail'), 'brightness', 0.2, 1.5, 0.05, 0.7, 2))
      } else if (theme.motif === 'neon' || theme.motif === 'liquid') {
        background.push(setup(tr('sapp.motifSpeed'), tr('sapp.speedWavesRoll'), 'speed', 0.2, 2, 0.05, 1, 2))
      } else if (theme.motif === 'ship') {
        background.push(setup(tr('sapp.waves'), tr('sapp.wavesHint'), 'waves', 0.2, 1.6, 0.05, 0.7, 2))
        background.push(setup(tr('sapp.motifSpeed'), tr('sapp.speedWavesRoll'), 'speed', 0.2, 2, 0.05, 0.8, 2))
      } else if (theme.motif === 'signs') {
        background.push(setup(tr('sapp.density'), tr('sapp.howManyGlyphsScreenIf'), 'signs', 30, 180, 10, 180, 0))
      } else background.push(line(tr('sapp.dotGrid'), tr('sapp.softDotGridBackground'), switchEl(nn.grid !== false, (vv) => edit({ settingsMotif: { grid: vv } }))))

      // --- colors in groups: change a group token and it changes everywhere at once. The same color dialog as for the profile mark.
      const SHORTCUT_LABELS = { text: tr('sapp.mainText'), steel: tr('sapp.mutedTextIcons'), edge: tr('sapp.edgeFocus'), steelHi: tr('sapp.accentLight'), chromeDark: tr('sapp.chromeDark'), chromeMedium: tr('sapp.chromeMedium'), chromeLight: tr('sapp.chromeLight'), danger: tr('sapp.error'), success: tr('sapp.success'), attention: tr('sapp.warning'), glass: tr('sapp.glassColor'), glow: tr('sapp.glow'), background: tr('sapp.pageBackground'), panel: tr('hotkey.group.panels'), panelBottom: tr('sapp.recessedPanels'), p1: tr('sapp.label1'), p2: tr('sapp.label2'), p3: tr('sapp.label3'), p4: tr('sapp.label4'), p5: tr('sapp.label5'), p6: tr('sapp.label6') }
      const GROUPS = [[tr('sapp.text2'), ['text', 'steel']], [tr('sapp.linesEdges'), ['edge']], [tr('sapp.accentFocus'), ['steelHi', 'chromeDark', 'chromeMedium', 'chromeLight']], [tr('sapp.states'), ['danger', 'success', 'attention']], [tr('sapp.glass'), ['glass']], [tr('sapp.glow'), ['glow']], [tr('sapp.background'), ['background', 'panel', 'panelBottom']], [tr('sapp.profileLabels'), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']]]
      // Factory "success/warning" values for the theme editor are data for color choice, not styling (an exception to the token rule, 2026-11-15)
      const OPT = { success: '#4ee08a', attention: '#e0c24e', glass: null }
      const value = (kk) => theme.tokens[kk] ?? (kk === 'glass' ? theme.tokens.text : OPT[kk])
      const factory = (kk) => factoryFlag.tokens[kk] ?? (kk === 'glass' ? factoryFlag.tokens.text : OPT[kk])
      const colors = makeEl('div')
      for (const [gname, keys] of GROUPS) {
        const gg = makeEl('div', 'group-tokens'); gg.append(makeEl('div', 'gn', gname))
        const networkId = makeEl('div', 'tokens')
        for (const kk of keys) {
          const cr = makeEl('button', 'kr'); cr.type = 'button'; cr.title = value(kk); cr.style.background = value(kk)
          const cell = makeEl('div', 'tok'); cell.append(cr, makeEl('div', 'pod', SHORTCUT_LABELS[kk]), giveBack(value(kk).toLowerCase() !== factory(kk).toLowerCase(), () => edit({ tokens: { [kk]: factory(kk) } }, true)))
          cr.onclick = () => LABEL.open({ label: { color: value(kk), type: 'solid' } }, (rr) => edit({ tokens: { [kk]: rr.mark.color } }, true), true)
          networkId.append(cell)
        }
        gg.append(networkId); colors.append(gg)
      }

      // --- shape, glass, motion, scroll
      const form = [
        row(tr('sapp.radii'), tr('sapp.fromSharpCornersRoundOnes'), slider(pp.radius, 0, 1, 0.05, (v) => defer('r', () => edit({ params: { radius: +v.toFixed(2) } })), PAIR.radius), pp.radius !== PAIR.radius, () => edit({ params: { radius: null } }, true)),
        row(tr('sapp.glassOpacity'), tr('sapp.fillCardsFieldsPanels'), slider(pp.glassAlpha, 0.02, 0.2, 0.005, (v) => defer('g', () => edit({ params: { glassAlpha: +v.toFixed(3) } })), PAIR.glassAlpha), pp.glassAlpha !== PAIR.glassAlpha, () => edit({ params: { glassAlpha: null } }, true)),
        row(tr('sapp.animationSpeed'), tr('sapp.multiplier0515'), slider(pp.speedAnim, 0.5, 1.5, 0.05, (v) => defer('a', () => edit({ params: { speedAnim: +v.toFixed(2) } })), PAIR.speedAnim), pp.speedAnim !== PAIR.speedAnim, () => edit({ params: { speedAnim: null } }, true)),
        row(tr('sapp.turnOffMotion'), tr('sapp.interfaceAnimationsInstantSystemReduce'), switchEl(pp.withoutMotion, (vv) => edit({ params: { withoutMotion: vv } }, true)), pp.withoutMotion !== PAIR.withoutMotion, () => edit({ params: { withoutMotion: null } }, true)),
        row(tr('sapp.scrollbar'), tr('sapp.width'), dropdown([['thin', tr('sapp.thin2')], ['regular', tr('sapp.regular2')]], pp.scrollbar, (v) => edit({ params: { scrollbar: v } }, true)).el, pp.scrollbar !== PAIR.scrollbar, () => edit({ params: { scrollbar: null } }, true)),
        row(tr('sapp.alwaysShowScrollbar'), tr('sapp.otherwiseAppearsWhileScrollingFades'), switchEl(pp.scrollbarAlways, (vv) => edit({ params: { scrollbarAlways: vv } }, true)), pp.scrollbarAlways !== PAIR.scrollbarAlways, () => edit({ params: { scrollbarAlways: null } }, true)),
      ]
      // --- the page background from a file: a picture or video are copied into userData/themes/media; the network is forbidden at the theme format level
      const ff = theme.backgroundPage
      const FZ = { mode: 'cover', x: 50, y: 50, dim: 35, blur: 0 } // a copy of BACKGROUND_FACTORY from shared/theme.ts
      const videoBackground = !!ff && /\.(mp4|webm)$/i.test(ff.file)
      const warn = makeEl('div', 'pod'); warn.hidden = true
      const warnUser = (tt) => { warn.hidden = false; warn.textContent = tt }
      const backgroundBlock = []
      const select = button(ff ? tr('sapp.replaceFile') : tr('imp.pick'), async () => {
        const rr = await bridge.themeBackgroundCall()
        if ('cancel' in rr) return
        if ('errors' in rr) { showErrors(rr.errors, tr('sapp.backgroundNotSet')); return }
        error.hidden = true
        S.themes = await bridge.themesListCall(); await refresh()
      }, 'main')
      const removeBackground = button(tr('sapp.removeBackground'), () => edit({ backgroundPage: null }, true))
      removeBackground.hidden = !ff
      const actions = makeEl('div', 'password'); actions.append(select, removeBackground)
      backgroundBlock.push(line(tr('sapp.imageVideo'), ff ? tr('sapp.fileCopiedIntoThemesFolder', { kind: videoBackground ? tr('sapp.vidVideo') : tr('sapp.image2') }) : tr('sapp.jpgPngWebpGif'), actions))
      if (ff) {
        const modes = videoBackground ? [['cover', tr('sapp.fill')], ['contain', tr('sapp.fit')]] : [['cover', tr('sapp.fill')], ['contain', tr('sapp.fit')], ['tile', tr('sapp.tile')]]
        // We edit the local copy of the background too: then the current theme's preview is redrawn at once, without a full screen rebuild
        // (a full rebuild on every slider step would jerk the whole theme list).
        const pf = (kk, sgn) => { ff[kk] = sgn; refreshBackgroundPreview(); return edit({ backgroundPage: { [kk]: sgn } }) }
        const fs = (nameText, caption, key, minVal, maxVal, step) => row(nameText, caption, slider(ff[key] ?? FZ[key], minVal, maxVal, step, (v) => defer('f' + key, () => pf(key, v)), FZ[key]), (ff[key] ?? FZ[key]) !== FZ[key], () => edit({ backgroundPage: { [key]: FZ[key] } }, true))
        backgroundBlock.push(
          line(tr('sapp.fillMode'), '', dropdown(modes, ff.mode, (v) => pf('mode', v)).el),
          fs(tr('sapp.horizontalPosition'), tr('sapp.whichPartImageStaysFrame'), 'x', 0, 100, 1),
          fs(tr('sapp.verticalPosition'), '', 'y', 0, 100, 1),
          fs(tr('sapp.dimming'), tr('sapp.default35BusyImageText'), 'dim', 0, 80, 1),
          fs(tr('sapp.blurPx'), tr('sapp.blurringLayerLoadsWeakMachine'), 'blur', 0, 20, 1),
        )
        if (videoBackground) {
          if (S.themes.backgroundByte > 50 * 1048576) warnUser(tr('sapp.fileMbOver50Mb', { p1: Math.round(S.themes.backgroundByte / 1048576) }))
          const probe = document.createElement('video'); probe.muted = true; probe.preload = 'metadata'
          probe.onloadedmetadata = () => { if (probe.videoHeight > 1080) warnUser(tr('sapp.above1080pMachineBackgroundStutter', { videoWidth: probe.videoWidth, videoHeight: probe.videoHeight })); probe.removeAttribute('src'); probe.load() }
          if (S.themes.media) probe.src = S.themes.media + ff.file
          backgroundBlock.push(warn)
        }
      }
      // --- typography, edges, icons, motif dots (only built-in fonts: a theme cannot load external fonts)
      const per = (nameText, under, key, variants) => row(nameText, under, dropdown(variants, pp[key], (v) => edit({ params: { [key]: v } }, true)).el, pp[key] !== PAIR[key], () => edit({ params: { [key]: null } }, true))
      const look2 = [
        per(tr('sapp.headingFont'), tr('sapp.onlyFromOnesBuiltInto'), 'fontHeading', [['unbounded', 'Unbounded'], ['onest', 'Onest'], ['mono', 'JetBrains Mono']]),
        per(tr('sapp.bodyFont'), '', 'fontText', [['onest', 'Onest'], ['unbounded', 'Unbounded'], ['mono', 'JetBrains Mono']]),
        per(tr('sapp.textSize'), tr('sapp.silasPagesSettingsStartPage'), 'sizeText', [['s', tr('sapp.small2')], ['m', tr('sapp.regular2')], ['l', tr('sapp.large2')]]),
        row(tr('sapp.headingLetterSpacing'), tr('sapp.negativeTighter'), slider(pp.letterHeading, -0.06, 0.1, 0.005, (v) => defer('bz', () => edit({ params: { letterHeading: +v.toFixed(3) } })), PAIR.letterHeading), pp.letterHeading !== PAIR.letterHeading, () => edit({ params: { letterHeading: null } }, true)),
        per(tr('sapp.edgeThickness'), tr('sapp.cardsFieldsPanels'), 'edge', [['thin', tr('sapp.thin2')], ['regular', tr('sapp.regular2')], ['thick', tr('sapp.thick')]]),
        per(tr('sapp.iconStroke'), '', 'icons', [['thin', tr('sapp.thin2')], ['regular', tr('sapp.regular2')]]),
        per(tr('sapp.cursorEffect'), tr('sapp.cursorHint'), 'cursor', [['net', tr('sapp.cursorNet')], ['sparks', tr('sapp.sparks')], ['stars', tr('sapp.stardust')]]),
        per(tr('sapp.motifDotColor'), tr('sapp.neutralWhiteThemeAccent'), 'dotsMotif', [['white', tr('sapp.white')], ['accent', tr('sapp.accent')]]),
      ]
      // --- surfaces: what the profile card, search field, panels and buttons are filled with. "Window into the background" means the page background is visible through the element.
      // The color is chosen with the same dialog as for tokens. Elements deliberately have no pictures/video (video layers on every card would kill a weak machine).
      const TYPES_ALL = { solid: tr('sapp.solid'), gradient: tr('sapp.gradient'), metallic: tr('sapp.metallic'), glass: tr('sapp.glass'), window: tr('sapp.windowBackground'), matte: tr('sapp.frosted'), picture: tr('sapp.image') }
      const OPACITY_TYPE = { solid: 1, gradient: 0.9, metallic: 0.5, glass: 0.08, window: 0.04, matte: 0.6, picture: 1 }
      const DIMMING_TYPE = { solid: 0, gradient: 0, metallic: 0, glass: 0, window: 0, matte: 0.2, picture: 0.35 }
      // Backdrop blur exists only where pixels of the same page lie under the element. Windows over a tab and the header do not see them: instead of blur "matte"
      const EL_SURF = [
        ['card', tr('sapp.profileCard'), ['solid', 'gradient', 'metallic', 'glass', 'window', 'matte', 'picture'], true],
        ['search', tr('sapp.searchField'), ['solid', 'gradient', 'metallic', 'glass', 'window', 'matte', 'picture'], true],
        ['panel', tr('sapp.windowsPanelsSettingsProfileManager'), ['solid', 'gradient', 'metallic', 'glass', 'matte', 'picture'], false],
        ['button', tr('sapp.buttons'), ['solid', 'gradient', 'metallic', 'glass', 'matte', 'picture'], false],
        ['header', tr('sapp.browserHeader'), ['solid', 'gradient', 'metallic', 'glass', 'matte', 'picture'], false],
      ]
      const surfaces = EL_SURF.map(([ee, nameText, types, blurAmount]) => {
        const vv = (theme.surfaces || {})[ee]
        const set = (pp, redraw) => edit({ surfaces: { [ee]: pp } }, redraw)
        const type = dropdown([['', tr('sapp.factory')], ...types.map((kk) => [kk, TYPES_ALL[kk]])], vv && types.includes(vv.type) ? vv.type : '', (v) => v ? set({ type: v, alpha: OPACITY_TYPE[v], dim: DIMMING_TYPE[v], ...(['solid', 'gradient', 'matte'].includes(v) && !vv ? { color: theme.tokens.panel } : {}) }, true) : set(null, true))
        const rr = line(nameText, blurAmount ? '' : tr('sapp.blurNotAvailableWindowsOver'), type.el)
        if (!vv || !types.includes(vv.type)) return rr
        const col = (key, caption) => { const cr = makeEl('button', 'kr'); cr.type = 'button'; cr.title = caption; cr.style.background = vv[key]; cr.onclick = () => LABEL.open({ label: { color: vv[key], type: 'solid' } }, (resultVal) => set({ [key]: resultVal.mark.color }, true), true); return cr }
        const extra = makeEl('div', 'tokens'); extra.style.cssText = 'display:flex;flex-wrap:wrap;gap:14px;align-items:center;margin-top:8px'
        const sliderTurn = (caption, key, minVal, maxVal, step) => { const ll = makeEl('div', 'tok'); ll.append(makeEl('div', 'pod', caption), slider(vv[key], minVal, maxVal, step, (v) => defer('pv' + ee + key, () => set({ [key]: +v.toFixed(3) })))); return ll }
        if (vv.type === 'picture') {
          const choice = button(vv.file ? tr('sapp.replaceImage') : tr('sapp.chooseImage'), async () => {
            const resultVal = await bridge.themePictureTurnCall(ee)
            if ('cancel' in resultVal) return
            if ('errors' in resultVal) { showErrors(resultVal.errors, tr('sapp.imageNotSet')); return }
            error.hidden = true; S.themes = await bridge.themesListCall(); await refresh()
          }, 'main')
          extra.append(choice, dropdown([['cover', tr('sapp.fill')], ['contain', tr('sapp.fit')], ['tile', tr('sapp.tile')]], vv.mode, (v) => set({ mode: v })).el,
            sliderTurn(tr('sapp.horizontal'), 'x', 0, 100, 1), sliderTurn(tr('sapp.vertical'), 'y', 0, 100, 1), sliderTurn(tr('sapp.dimming2'), 'dim', 0, 0.8, 0.01), sliderTurn(tr('sapp.blurPx'), 'blur', 0, 20, 1))
        } else if (vv.type === 'matte') {
          extra.append(col('color', tr('sapp.color')), sliderTurn(tr('sapp.opacity'), 'alpha', 0.05, 1, 0.01), sliderTurn(tr('sapp.dimming2'), 'dim', 0, 0.8, 0.01))
        } else {
          if (vv.type !== 'metallic') extra.append(col('color', tr('sapp.color')))
          if (vv.type === 'gradient') extra.append(col('color2', tr('sapp.secondColor')))
          if (vv.type !== 'solid') extra.append(sliderTurn(tr('sapp.opacity'), 'alpha', 0.02, 1, 0.01))
          if ((vv.type === 'glass' || vv.type === 'window') && blurAmount) extra.append(sliderTurn(tr('sapp.blurPx'), 'blur', 0, 30, 1))
          if (vv.type === 'gradient' || vv.type === 'metallic') extra.append(sliderTurn(tr('sapp.angle'), 'angle', 0, 360, 5))
        }
        rr.append(extra); return rr
      })
      // --- per-element colors: overriding text, background, edge, glow color for ONE element; the reset arrow returns to the shared one
      const EL_DOT = [['header', tr('sapp.header')], ['mark', tr('sapp.headerLogo')], ['nav', tr('sapp.navigationButtons')], ['address', tr('hdr.el.addressBar')], ['shield', tr('hdr.el.shield')], ['chip', tr('sapp.profileChip')], ['caption', tr('sapp.silasWordmark')], ['search', tr('sapp.searchField')], ['card', tr('sapp.profileCards')], ['panel', tr('sapp.windowsPanels')], ['button', tr('sapp.buttons')]]
      const KEY_DOT = [['text', tr('sapp.text2')], ['background', tr('sapp.background')], ['edge', tr('sapp.edge')], ['glow', tr('sapp.glow')]]
      const dotOnes = EL_DOT.map(([ee, nameText]) => {
        const cc = (theme.spot || {})[ee] || {}
        const row2 = makeEl('div', 'tokens'); row2.style.cssText = 'display:flex;flex-wrap:wrap;gap:14px;justify-content:flex-end;align-items:flex-start'
        for (const [kk, caption] of KEY_DOT) {
          const cell = makeEl('div', 'tok'), cr = makeEl('button', 'kr'); cr.type = 'button'; cr.title = caption
          cr.style.background = cc[kk] || 'transparent'; if (!cc[kk]) cr.style.border = '1px dashed var(--line-hi)'
          cr.onclick = () => LABEL.open({ label: { color: cc[kk] || theme.tokens.text, type: 'solid' } }, (resultVal) => edit({ spot: { [ee]: { [kk]: resultVal.mark.color } } }, true), true)
          cell.append(cr, makeEl('div', 'pod', caption), giveBack(!!cc[kk], () => edit({ spot: { [ee]: { [kk]: null } } }, true)))
          row2.append(cell)
        }
        const rr = line(nameText, Object.keys(cc).length ? tr('sapp.overridden') : tr('sapp.sameTheme'), row2)
        rr.dataset.dot = ee
        if (S.element === ee) { rr.style.outline = '1px solid var(--ring)'; rr.style.borderRadius = 'var(--r)'; setTimeout(() => rr.scrollIntoView({ block: 'center' }), 250) }
        return rr
      })
      const editor = makeEl('div', builtInFlag ? 'forbidden' : '')
      editor.append(sample, block(tr('sapp.surfaces'), tr('sapp.whatEachKindElementFilled'), ...surfaces),
        block(tr('sapp.perElementColors'), tr('sapp.textColorBackgroundEdgeGlow'), ...dotOnes), block(tr('sapp.typographyLines'), tr('sapp.changesCurrentTheme'), ...look2), block(tr('sapp.background'), tr('sapp.changesCurrentThemeMotifSettings'), ...background),
        block(tr('sapp.pageBackgroundImageVideo'), tr('sapp.startPageBackgroundOnlyVideo'), ...backgroundBlock),
        block(tr('sapp.colors'), tr('sapp.tokenGroupsChangeColorChanges'), colors),
        block(tr('sapp.shapeGlassMotion'), '', ...form))

      // --- the header and start page layout (stored separately from the theme, in settings.json)
      const header = makeEl('div'); header.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap'
      header.append(
        ...(/Mac/i.test(navigator.platform) ? [] : [button(tr('sapp.customizeHeader'), () => bridge.headerConfigure(), 'main')]),
        button(tr('sapp.resetLayout'), async () => { const rr = JSON.parse(JSON.stringify(S.kind)); Object.assign(rr, START_LOOK_FACTORY()); S.kind = rr; await bridge.setLook(rr); await refresh() }),
      )
      const markStyle = S.kind.start
      const LABELS_UPPER = { mark: tr('hdr.el.mark'), caption: tr('sapp.silasWordmark'), search: tr('hotkey.group.find'), cards: tr('sapp.profileCards') }
      const saveLook = async () => { await bridge.setLook(S.kind); await refresh() }
      markStyle.own = markStyle.own || []
      const SIZE_UPPER = [['s', tr('sapp.small2')], ['m', tr('sapp.regular2')], ['l', tr('sapp.large2')]], ALIGN = [['left', tr('sapp.left')], ['center', tr('sapp.center')], ['right', tr('sapp.right')]]
      const newId = () => 's' + Math.random().toString(36).slice(2, 8).padEnd(5, '0')
      const add = async (bb) => { markStyle.own.push(bb); markStyle.order.push(bb.id); await saveLook() }
      const removeBlock = async (id) => { markStyle.own = markStyle.own.filter((bb) => bb.id !== id); markStyle.order = markStyle.order.filter((x) => x !== id); delete markStyle.display[id]; await saveLook() }
      const startRows = markStyle.order.map((ee, i) => {
        const ctrl = makeEl('div', 'password')
        const inputEl = iconButton(ICON2.up, tr('common.up'), async () => { if (i > 0) { [markStyle.order[i - 1], markStyle.order[i]] = [markStyle.order[i], markStyle.order[i - 1]]; await saveLook() } }, 'choice'); inputEl.disabled = i === 0
        const inside2 = iconButton(ICON2.down, tr('common.down'), async () => { if (i < markStyle.order.length - 1) { [markStyle.order[i + 1], markStyle.order[i]] = [markStyle.order[i], markStyle.order[i + 1]]; await saveLook() } }, 'choice'); inside2.disabled = i === markStyle.order.length - 1
        const bb = markStyle.own.find((x) => x.id === ee)
        if (!bb) { ctrl.append(switchEl(markStyle.display[ee], async (vv) => { markStyle.display[ee] = vv; await saveLook() }), inputEl, inside2); return line(LABELS_UPPER[ee], '', ctrl) }
        // own block: edit, size, alignment, order, deletion
        const edits = (pp) => { Object.assign(bb, pp); return saveLook() }
        // Confirmation IN PLACE OF the button: before, it was drawn beside, and two identical "Delete" stood in a row. We fix the cell width
        // by the original button so the row does not jump when "Delete" <-> "Delete? Yes / No" switches.
        const del = makeEl('span', ''); del.style.cssText = 'display:inline-flex;align-items:center;gap:6px'
        const btnDelete = button(tr('sapp.delete'), () => {
          del.style.minWidth = del.offsetWidth + 'px'
          btnDelete.hidden = true; question.hidden = false
        }, 'danger')
        const question = makeEl('span', ''); question.hidden = true; question.style.cssText = 'display:inline-flex;align-items:center;gap:6px'
        question.append(tr('sapp.delete2'), button(tr('sapp.da'), () => removeBlock(bb.id), 'danger'), button(tr('sapp.net'), () => { question.hidden = true; btnDelete.hidden = false }))
        del.append(btnDelete, question)
        const confirmed = makeEl('div', 'pod'); confirmed.hidden = true
        ctrl.append(dropdown(SIZE_UPPER, bb.size, (v) => edits({ size: v })).el, dropdown(ALIGN, bb.align, (v) => edits({ align: v })).el, inputEl, inside2, del)
        const rr = line(bb.type === 'text' ? tr('sapp.customText') : tr('sapp.customImage'), bb.type === 'text' ? '' : bb.file, ctrl)
        if (bb.type !== 'text') { rr.append(confirmed); return rr }
        const tt = document.createElement('textarea'); tt.className = 'field'; tt.rows = 3; tt.maxLength = 400; tt.value = bb.text; tt.placeholder = tr('sapp.startPageTextUp400')
        tt.style.cssText = 'width:100%;margin-top:8px;resize:vertical;min-height:60px;user-select:text'
        tt.onchange = () => edits({ text: tt.value }) // on leaving the field, not on every letter: the page is redrawn entirely
        rr.append(tt, confirmed); return rr
      })
      const addRow = makeEl('div', 'password'); addRow.style.cssText = 'margin-top:10px;display:flex;gap:8px;flex-wrap:wrap'
      const limitValue = markStyle.own.length >= 12
      const btnText = button(tr('sapp.addText'), () => add({ id: newId(), type: 'text', text: tr('sapp.newText'), file: '', size: 'm', align: 'center' }), 'main')
      const btnPicture = button(tr('sapp.addImage'), async () => {
        const rr = await bridge.lookPictureCall()
        if ('cancel' in rr) return
        if ('errors' in rr) { lookWarning.hidden = false; lookWarning.textContent = rr.errors.join('; '); return }
        await add({ id: newId(), type: 'picture', text: '', file: rr.file, size: 'm', align: 'center' })
      })
      btnText.disabled = btnPicture.disabled = limitValue
      const lookWarning = makeEl('div', 'pod'); lookWarning.hidden = true
      const btnArrange = button(tr('sapp.arrangeBlocksMouse'), async () => {
        const okFlag = await bridge.startConfigure()
        if (!okFlag) { lookWarning.hidden = false; lookWarning.textContent = tr('sapp.openStartPageFirstNew') }
      }, 'main')
      addRow.append(btnArrange, btnText, btnPicture); if (limitValue) addRow.append(makeEl('div', 'pod', tr('sapp.up12CustomBlocks')))
      const size = dropdown([['s', tr('sapp.small2')], ['m', tr('sapp.medium')], ['l', tr('sapp.large2')]], markStyle.sizeCard, async (v) => { markStyle.sizeCard = v; await saveLook() })

      // Interface language. Changing it reloads our internal pages (otherwise pieces of the old language would remain):
      // the user's tabs and sites are not touched. The interface language does not affect the fingerprint: sites get
      // the language from the profile and the proxy country.
      const language = dropdown(LANGUAGES.map((kk) => [kk, LANGUAGE_LABELS[kk] || kk]), bridge.language(), async (v) => { await bridge.setLanguageCall(v) })

      return [
        block(tr('sapp.interfaceLanguage'), tr('sapp.languageBrowserItselfMenusSettings'), line(tr('sapp.language'), tr('sapp.languageRowHint'), language.el)),
        block(tr('sapp.themes'), tr('sapp.themeDataColorsShapeBackground'),
          row1, creation, grid, controls, error),
        editor,
        block(tr('sapp.header'), tr('sapp.headerBlocksLogoNavigationAddress'), header),
        block(tr('sapp.startPage'), tr('sapp.whatShowWhatOrderCustom'), ...startRows, addRow, lookWarning, line(tr('sapp.cardSize'), '', size.el)),
        block(tr('sapp.pageTheme'), tr('sapp.pageThemeHint'),
          line(tr('sapp.pageThemeLine'), '', dropdown([['light', tr('sapp.pageThemeLight')], ['dark', tr('sapp.pageThemeDark')], ['system', tr('sapp.pageThemeSystem')]], S.settings.pageTheme || 'light', (v) => { S.settings.pageTheme = v; bridge.setSettings({ pageTheme: v }) }).el)),
        block(tr('sapp.backgroundAnimation'), '',
          line(tr('sapp.slowBackground'), tr('sapp.backgroundMovesSlowerUpdatesLess'),
            switchEl(S.settings.slowDownBackground, (vv) => { S.settings.slowDownBackground = vv; bridge.setSettings({ slowDownBackground: vv }) }))),
      ]
    },
  },
  // ---------------- Behavior: profile sleep ----------------
  behavior: {
    header2: tr('sapp.behavior'), under: () => tr('sapp.profilesMemory'),
    bodyData() {
      const ss = S.settings.sleep
      const save = (pp) => { Object.assign(ss, pp); bridge.setSettings({ sleep: pp }) }
      const minutesList = dropdown([['0', tr('sleep.never')], ['15', tr('sapp.15Minutes')], ['30', tr('sapp.30Minutes')], ['60', tr('sleep.hour')], ['120', tr('sapp.2Hours')], ['240', tr('sapp.4Hours')]], String(ss.minutes), (v) => save({ minutes: +v }))
      const ceiling = dropdown([3, 5, 8, 10, 15, 20, 30].map((n) => [String(n), String(n)]), String(ss.ceiling), (v) => save({ ceiling: +v }))
      // Sleep of individual tabs is a separate setting, not part of profile sleep: a profile may be needed open, while its ten background tabs are not
      const tabList = dropdown([['0', tr('sleep.never')], ['10', tr('sleep.min', { n: 10 })], ['20', tr('sleep.min', { n: 20 })], ['30', tr('sleep.min', { n: 30 })], ['60', tr('sleep.hour')], ['120', tr('sleep.hours', { n: 2 })]], String(ss.tabMinutes ?? 30), (v) => save({ tabMinutes: +v }))
      return [
        block(tr('sleep.tabsTitle'), tr('sleep.tabsBody'),
          line(tr('sleep.tabsRow'), tr('sleep.tabsHint'), tabList.el)),
        block(tr('sapp.profileSleep'), tr('sapp.storeManyProfilesLikeBut'),
          line(tr('sapp.autoSleepWhenIdle'), tr('sapp.profileHavenTUsedLong'), minutesList.el),
          line(tr('sapp.liveProfileLimit'), tr('sapp.openMoreOneUsedLeast'), ceiling.el)),
        block(tr('sapp.whatLostDuringSleep'), '', (() => { const pp = makeEl('p', 'description'); pp.style.cssText = 'color:var(--text);margin:0'; pp.textContent = tr('sapp.unfinishedFormPageVideoHasn'); return pp })()),
        block(tr('sapp.diskSpace'), tr('sapp.electronDoesnTLetUs'),
          line(tr('sapp.clearCacheProfileHasSlept'), '', switchEl(ss.cacheCleaning, (vv) => save({ cacheCleaning: vv })))),
      ]
    },
  },
  // ---------------- Pro ----------------
  pro: {
    header2: 'Pro', under: () => tr('sapp.licenseFeatures'),
    bodyData() {
      const closed = () => { const s = makeEl('span', 'value'); s.style.color = 'var(--dim-2)'; s.append(padlock(), 'Pro'); return s }
      return [
        block(tr('pro.lic.title'), tr('sapp.keyCheckedLocallySignatureDate')),
        // The AI panel is no longer here: it is built and works WITHOUT API keys: the user signs in on the sites themselves,
        // in their profile partition. The former line about "your own key" is left from the old idea and would now lie.
        block(tr('sapp.features'), tr('sapp.unlockedPro'),
          line(tr('pro.feat.vpn'), tr('sapp.wireguardFromAnyProvider'), closed()),
          line(tr('chat.title'), tr('sapp.noServersThroughPublicRelays'), closed())),
      ]
    },
  },
}

// ---- the proxy import dialog
$('i-cancel').onclick = () => $('iveil').classList.remove('open')
$('iveil').addEventListener('mousedown', (e) => { if (e.target === $('iveil')) $('iveil').classList.remove('open') })
$('i-done').onclick = async () => {
  const rr = await bridge.proxyImportCall($('itext').value)
  $('ierr').textContent = rr.errors.length ? tr('sapp.addedNotParsed', { n: rr.added }) + '\n' + rr.errors.slice(0, 8).join('\n') + (rr.errors.length > 8 ? tr('sapp.more', { p1: rr.errors.length - 8 }) : '') : ''
  $('ierr').style.whiteSpace = 'pre-line'
  if (rr.added) { if (!rr.errors.length) $('iveil').classList.remove('open'); await refresh() }
}
