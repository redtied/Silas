// Разделы приложения: общие (Поиск, Приватность, Внешний вид), для профилей (Аккаунты, Отпечаток, Прокси — общие версии), Pro, О программе. Настройки Silas лежат в settings.json (main).
const ЗАМОК = 'M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13v9h-13z'
const замок = () => { const s = svg(ЗАМОК, 12, 1.8); s.style.cssText = 'vertical-align:-2px;margin-right:5px'; return s }

// Заводской вид стартовой — копия shared/vid.ts (страница автономна)
const ВИД_СТАРТ_ЗАВОД = () => ({ старт: { показ: { znak: true, nadpis: true, poisk: true, karty: true }, порядок: ['znak', 'nadpis', 'poisk', 'karty'], razmerKart: 'm' }, шапка: { left: ['znak', 'nav'], center: ['adres', 'shield'], right: ['chip'] } })
const МОТИВЫ_ПОДПИСИ = { znaki: слово('sapp.poleZnakov'), galaktika: слово('sapp.motivGalaktika'), dozhd: слово('sapp.dampPamyati'), net: слово('sapp.fonBezAnimatsii') }
const РАЗДЕЛЫ_ПРИЛОЖЕНИЯ = {
  // ---------------- Поиск ----------------
  poisk: {
    заг: слово('hotkey.group.poisk'), под: () => слово('sapp.nastroykiPrilozheniya'),
    тело() {
      const движок = выпадашка([['google', 'Google'], ['duckduckgo', 'DuckDuckGo'], ['startpage', 'Startpage']], S.настройки.поисковик, (v) => {
        S.настройки.поисковик = v; мост.задатьНастройки({ поисковик: v })
      })
      const подсказки = тумблер(false); подсказки.disabled = true
      return [блок(слово('sapp.poiskovikPoUmolchaniyu'), '',
        строка(слово('sapp.poiskIzAdresnoyStroki'), слово('sapp.kudaUhoditZaprosEsli'), движок.el),
        строка(слово('sapp.poiskovyePodskazki'), слово('sapp.vyklyuchenyInacheKazhdayaBukva'), подсказки))]
    },
  },

  // ---------------- Приватность ----------------
  privat: {
    заг: слово('hdr.mode.privatnost'), под: () => слово('sapp.nastroykiPrilozheniya'),
    async готовить() { S.исключения = await мост.исключения(); S.пин = await мост.пинСост(); S.перевод = await мост.переводНастройки() },
    тело() {
      const список = S.исключения.map((д) => {
        const х = элем('button', 'krest'); х.type = 'button'; х.title = слово('sapp.snovaBlokirovatNaEtom'); х.append(svg('m6 6 12 12M18 6 6 18', 13))
        х.onclick = async () => { await мост.снятьИсключение(д); await обновить() }
        const с = элем('div', 'stroka'); const л = элем('div', 'levo'); л.append(элем('div', 'znachenie', д)); с.append(л, х); return с
      })
      // ПИН на секреты. Поля держим в S, а не в DOM: раздел перерисовывается после каждого действия.
      const пин = S.пин || { есть: false, снят: true }
      const стат = элем('div', 'status', S.пинСтатус || '')
      const скажи = (т) => { S.пинСтатус = т; стат.textContent = т }
      const полеПина = (ключ, подпись) => { const i = элем('input', 'pole'); i.type = 'password'; i.inputMode = 'numeric'; i.autocomplete = 'off'; i.maxLength = 12; i.placeholder = подпись; i.style.width = '120px'; i.value = S[ключ] || ''; i.oninput = () => (S[ключ] = i.value.replace(/\D/g, '')); return i }
      const блокПина = пин.есть
        ? блок(слово('pin.title'), слово('pin.body'),
            строка(слово('pin.state'), пин.снят ? слово('pin.open') : слово('pin.locked'), элем('div', 'znachenie ' + (пин.снят ? '' : 'beda'), пин.снят ? слово('pin.openShort') : слово('pin.lockedShort'))),
            ...(пин.снят ? [] : [строка(слово('pin.unlock'), слово('pin.unlockHint'), полеПина(слово('sapp.pinvvod'), '••••'),
              кнопка(слово('pin.unlockGo'), async () => {
                const ок = await мост.пинСнять(S.пинВвод || '')
                S.пинВвод = ''
                S.пинСтатус = ок ? '' : слово('pin.wrong')
                S.пин = await мост.пинСост()
                await обновить()
              }, 'glavnaya'))]),
            строка(слово('pin.change'), '', полеПина(слово('sapp.pinstaryy'), слово('pin.old')), полеПина(слово('sapp.pinnovyy'), слово('pin.new')),
              кнопка(слово('pin.changeGo'), async () => {
                const р = await мост.пинЗадать(S.пинСтарый || '', S.пинНовый || '')
                S.пинСтарый = ''; S.пинНовый = ''
                S.пинСтатус = р.ok ? слово('pin.changed') : слово('pin.err.' + (р.ошибка || 'staryj'))
                S.пин = await мост.пинСост()
                await обновить()
              }, 'vybor')),
            строка(слово('pin.off'), слово('pin.offHint'), полеПина(слово('sapp.pinubrat'), '••••'),
              кнопка(слово('pin.offGo'), async () => {
                const р = await мост.пинУбрать(S.пинУбрать || '')
                S.пинУбрать = ''
                S.пинСтатус = р.ok ? слово('pin.removed') : слово('pin.err.' + (р.ошибка || 'staryj'))
                S.пин = await мост.пинСост()
                await обновить()
              }, 'opasno')),
            стат)
        : блок(слово('pin.title'), слово('pin.body'),
            строка(слово('pin.set'), слово('pin.setHint'), полеПина(слово('sapp.pinnovyy'), слово('pin.new')),
              кнопка(слово('pin.setGo'), async () => {
                const р = await мост.пинЗадать('', S.пинНовый || '')
                S.пинНовый = ''
                S.пинСтатус = р.ok ? слово('pin.setDone') : слово('pin.err.' + (р.ошибка || 'korotkij'))
                S.пин = await мост.пинСост()
                await обновить()
              }, 'glavnaya')),
            стат)

      // Перевод страницы. Решение про приватность, поэтому живёт ЗДЕСЬ, а не среди удобств: текст страницы уходит на
      // сервер, и выбирает его человек. Поля держим в S — раздел перерисовывается после каждого действия.
      const п = S.перевод || { сервер: '', ключ: '', язык: 'ru' }
      const полеП = (ключ, было, подпись, ширина) => {
        const i = элем('input', 'pole'); i.type = 'text'; i.autocomplete = 'off'; i.spellcheck = false
        i.placeholder = подпись; i.style.width = ширина
        i.value = S[ключ] !== undefined ? S[ключ] : было
        i.oninput = () => (S[ключ] = i.value)
        return i
      }
      const статП = элем('div', 'status', S.переводСтатус || '')
      const языкП = выпадашка([['ru', слово('sapp.russkiy')], ['en', 'English'], ['de', 'Deutsch'], ['fr', 'Français'], ['es', 'Español'], ['zh', '中文'], ['uk', слово('sapp.ukrayinska')], ['tr', 'Türkçe']], S.переводЯзык !== undefined ? S.переводЯзык : (п.язык || 'ru'), (v) => (S.переводЯзык = v))
      const блокПеревода = блок(слово('app.tr'), слово('app.trHint'),
        строка(слово('app.trServer'), слово('app.trVia'), полеП(слово('sapp.perevodserver'), п.сервер || '', слово('app.trServerPh'), '280px')),
        строка(слово('app.trKey'), '', полеП(слово('sapp.perevodklyuch'), п.ключ || '', слово('app.trKeyPh'), '180px')),
        строка(слово('app.trLang'), '', языкП.el,
          кнопка(слово('app.trSave'), async () => {
            const ок = await мост.переводЗадать({
              сервер: S.переводСервер !== undefined ? S.переводСервер : (п.сервер || ''),
              ключ: S.переводКлюч !== undefined ? S.переводКлюч : (п.ключ || ''),
              язык: S.переводЯзык !== undefined ? S.переводЯзык : (п.язык || 'ru'),
            })
            S.переводСтатус = ок ? слово('app.trSaved') : слово('app.trBad')
            if (ок) { S.переводСервер = undefined; S.переводКлюч = undefined; S.переводЯзык = undefined }
            S.перевод = await мост.переводНастройки()
            await обновить()
          }, 'glavnaya')),
        статП)

      return [
        блок(слово('sapp.blokirovka'), слово('sapp.reklamaITrekeryRezhutsya')),
        блокПина,
        блокПеревода,
        блок(слово('sapp.isklyucheniya'), S.исключения.length ? слово('sapp.saytyGdeBlokirovkaOtklyuchena') : '', ...(список.length ? список : [элем('div', 'pusto', слово('sapp.isklyucheniyNet'))])),
        блок(слово('sapp.statistika'), '', строка(слово('sapp.otpravkaStatistiki'), слово('sapp.eeNetINe'), элем('span', 'znachenie', слово('sapp.vyklyuchenoNavsegda')))),
      ]
    },
  },

  // ---------------- Импорт профилей из другого антидетекта ----------------
  // Два шага: сначала «посмотреть» (что поняли, чего не поняли, что сознательно не переносим), потом «создать».
  // Импорт сорока чужих профилей необратим, и человек должен увидеть результат ДО того, как он появится.
  importprofiley: {
    заг: слово('imp.title'), под: () => слово('imp.sub'),
    тело() {
      const р = S.импорт
      const выбрать = кнопка(слово('imp.pick'), async (e) => {
        e.currentTarget.disabled = true
        const о = await мост.импортВыбрать()
        S.импорт = о && !о.ошибка ? о : null
        S.импортОшибка = о && о.ошибка && о.ошибка !== 'otmena' ? (о.ошибка === 'istochnik' ? слово('imp.errNoAccess') : о.ошибка) : ''
        S.импортИтог = ''
        S.импортВыбраны = о && о.профили ? new Set(о.профили.map((_, i) => i)) : new Set()
        await обновить()
      }, 'glavnaya')

      // Поле «вставить» рядом с кнопкой файла: выгрузка часто приходит сообщением, и человек скорее скопирует текст,
      // чем станет искать, куда её сохранить. Так же сделан импорт куки в профиле.
      const поле_ = элем('textarea', 'pole')
      поле_.placeholder = слово('imp.pastePh'); поле_.rows = 4; поле_.spellcheck = false
      поле_.value = S.импортТекст || ''
      поле_.oninput = () => (S.импортТекст = поле_.value)
      const вставить = кнопка(слово('imp.paste'), async (e) => {
        if (!(S.импортТекст || '').trim()) return
        e.currentTarget.disabled = true
        const о = await мост.импортТекст(S.импортТекст)
        S.импорт = о && !о.ошибка ? о : null
        S.импортОшибка = о && о.ошибка && о.ошибка !== 'otmena' ? (о.ошибка === 'istochnik' ? слово('imp.errNoAccess') : о.ошибка) : ''
        S.импортИтог = ''
        S.импортВыбраны = о && о.профили ? new Set(о.профили.map((_, i) => i)) : new Set()
        await обновить()
      }, 'vybor')

      const блоки = [блок(слово('imp.title'), слово('imp.body'),
        строка(слово('imp.pickRow'), слово('imp.pickHint'), выбрать),
        строка(слово('imp.pasteRow'), слово('imp.pasteHint'), вставить),
        поле_,
        ...(S.импортОшибка ? [строка('', '', элем('span', 'znachenie beda', S.импортОшибка))] : []),
        ...(S.импортИтог ? [строка('', '', элем('span', 'znachenie', S.импортИтог))] : []))]

      if (!р || !р.профили?.length) return блоки

      const строки = р.профили.map((п, i) => {
        const г = тумблер(S.импортВыбраны.has(i), (в) => { if (в) S.импортВыбраны.add(i); else S.импортВыбраны.delete(i) })
        const части = []
        if (п.proxy) части.push(`${п.proxy.tip} ${п.proxy.host}:${п.proxy.port}${п.proxy.login ? ' · ' + п.proxy.login : ''}${п.естьПароль ? ' · ' + слово('imp.withPass') : ''}`)
        if (п.куки) части.push(слово('imp.cookies', { n: String(п.куки) }))
        if (п.понято.length) части.push(слово('imp.got', { list: п.понято.join(', ') }))
        if (п.неПонято.length) части.push(слово('imp.notGot', { list: п.неПонято.join('; ') }))
        if (п.неПереносим.length) части.push(слово('imp.skip', { list: п.неПереносим.join('; ') }))
        return строка(п.name, части.join(' · '), г)
      })

      const создать = кнопка(слово('imp.create', { n: String(S.импортВыбраны.size) }), async (e) => {
        if (!S.импортВыбраны.size) return
        e.currentTarget.disabled = true
        const о = await мост.импортСоздать([...S.импортВыбраны])
        S.импортИтог = слово('imp.done', { n: String(о.создано), c: String(о.сКуки ?? 0) }) + (о.ошибки?.length ? ' · ' + о.ошибки.join('; ') : '')
        S.импорт = null; S.импортВыбраны = new Set()
        await обновить()
      }, 'glavnaya')

      блоки.push(блок(слово('imp.foundTitle', { src: р.источник ?? '' }), слово('imp.foundSub'),
        ...строки,
        ...(р.ошибки?.length ? [строка('', '', элем('span', 'znachenie beda', р.ошибки.join('; ')))] : []),
        строка('', '', создать)))
      return блоки
    },
  },

  // ---------------- Расширения Chrome ----------------
  // Главное на этом экране — не список, а честная граница. Расширение видит в профиле всё, а часть API Electron не отдаёт,
  // поэтому у кошелька не откроется его собственное окно подтверждения. Человек должен прочитать это ДО установки, а не
  // после того, как подпись повиснет.
  // Надписи здесь — через словарь (shared/locales), в отличие от соседних разделов: правило «новое только словарём»
  rasshireniya: {
    заг: слово('ext.title'), под: () => слово('ext.sub'),
    async готовить() { S.расш = await мост.расширения(); S.расшОшибка = S.расшОшибка || '' },
    тело() {
      const добавить = кнопка(слово('ext.add'), async () => {
        const р = await мост.расширениеДобавить()
        S.расшОшибка = р && р.ошибка && р.ошибка !== 'otmena' ? (р.ошибка === 'istochnik' ? слово('ext.errNoAccess') : слово('ext.err', { err: р.ошибка })) : ''
        await обновить()
      }, 'glavnaya')
      const строки = (S.расш || []).map((р) => {
        const х = элем('button', 'krest'); х.type = 'button'; х.title = слово('ext.remove'); х.append(svg('m6 6 12 12M18 6 6 18', 13))
        х.onclick = async () => { await мост.расширениеУбрать(р.путь); S.расшОшибка = ''; await обновить() }
        // Преграда движка (модульный служебный воркер, неизвестные права) видна СРАЗУ в строке расширения:
        // человек должен узнать, что кошелёк тут не заработает, здесь, а не из пустого окна панели.
        const [кПрегр, подрПрегр = ''] = String(р.преграда || '').split('|')
        const преграда = кПрегр === 'ext.beda.swModule' ? слово('ext.bedaShort') : кПрегр === 'ext.beda.prava' ? слово('ext.bedaPravaShort', { чего: подрПрегр }) : ''
        const подпись = р.беда ? слово('ext.failed', { err: р.беда }) : преграда || (р.выклВПрофиле ? слово('ext.offHere') + ' · ' + р.путь : р.путь)
        // «Открыть панель» — единственный способ увидеть интерфейс расширения: своей кнопки на панели у нас нет,
        // а своё окно расширение открыть не может (chrome.windows.create в Electron не реализован).
        const упр = элем('div', 'parol')
        // Тумблер — «в этом профиле»: расширение ставится на браузер, но кошелёк нужен не каждому профилю.
        // Выключение действует сразу, без перезапуска профиля: Electron снимает расширение с живой сессии.
        if (!р.беда) {
          упр.append(тумблер(!р.выклВПрофиле, async (в) => { await мост.расширениеВПрофиле(р.путь, в); await обновить() }))
          упр.append(кнопка(слово('ext.open'), () => мост.расшПанельОткрыть(''), 'vybor'))
        }
        упр.append(х)
        const с = строка(р.имя + (р.версия ? ' · ' + р.версия : ''), подпись, упр)
        if (р.беда || кПрегр === 'ext.beda.swModule') с.classList.add('beda')
        return с
      })
      const поРазу = (т) => { const п = элем('p', 'opis'); п.style.cssText = 'color:var(--text);margin:0'; п.textContent = т; return п }
      return [
        блок(слово('ext.title'), слово('ext.body'),
          строка(слово('ext.open'), слово('ext.openHint'), кнопка(слово('ext.open'), () => мост.расшПанельОткрыть(''), 'vybor')),
          строка(слово('ext.addRow'), слово('ext.addHint'), добавить),
          ...(S.расшОшибка ? [строка('', '', элем('span', 'znachenie beda', S.расшОшибка))] : [])),
        блок(строки.length ? слово('ext.installed') : '', '', ...(строки.length ? строки : [элем('div', 'pusto', слово('ext.none'))])),
        блок(слово('ext.worksTitle'), слово('ext.worksSub'), поРазу(слово('ext.works')), поРазу(слово('ext.worksNot'))),
        блок(слово('ext.riskTitle'), '', поРазу(слово('ext.risk'))),
      ]
    },
  },

  // ---------------- Библиотека прокси ----------------
  biblio: {
    заг: слово('sapp.proksi'), под: () => слово('sapp.obschayaBibliotekaDlyaVseh'),
    async готовить() { S.библ = await мост.проксиСписок() },
    тело() {
      const н = S.настройки.новыйПрофиль
      const вар = [['', слово('sapp.bezProksi')], ...S.библ.map((з) => [String(з.id), `${з.name} · ${з.host}:${з.port}`])]
      const поУмолч = строка(слово('sapp.proksiPoUmolchaniyuDlya'), слово('sapp.mozhnoNeZadavatProfil'), выпадашка(вар, н.proxyBibId !== undefined ? String(н.proxyBibId) : '', (v) => { н.proxyBibId = v === '' ? undefined : +v; мост.задатьНастройки({ новыйПрофиль: { proxyBibId: v === '' ? null : +v } }) }).el)
      const сост = (з) => {
        const s = элем('span', 'shar'); 
        if (з.ok === true) s.textContent = слово('sapp.ms', { n: з.geo ? з.geo.ms : '' })
        else if (з.ok === false) { s.className = 'shar plohoy'; s.textContent = слово('sapp.neOtvechaet') }
        else { s.className = 'shar net'; s.textContent = слово('sapp.neProveren') }
        return s
      }
      const таблица = элем('table', 'tabl')
      const гол = элем('tr'); for (const т of [слово('sapp.imya'), слово('pro.ord.addr'), слово('sapp.strana'), слово('sapp.sostoyanie'), слово('hdr.chip.profiles'), '', '']) гол.append(элем('th', '', т)); таблица.append(гол)
      for (const з of S.библ) {
        const р = элем('tr')
        const х = элем('button', 'krest'); х.type = 'button'; х.title = слово('sapp.udalitIzBiblioteki'); х.append(svg('m6 6 12 12M18 6 6 18', 13))
        х.onclick = async () => {
          const о = await мост.проксиУдалить(з.id)
          if (о.ok) return обновить()
          // Прокси используют профили — предупреждаем и называем их, удаляем только после подтверждения
          S.предупреждение = { id: з.id, имена: о.используют }; обновить()
        }
        const адрес = элем('td', 'adr', `${з.host}:${з.port}`); адрес.title = з.parol ? слово('sapp.parolSohranenZashifrovan') : ''
        const с = элем('td'); с.append(сост(з)); const к = элем('td'); к.append(х)
        // Проверка одной записи: результат пишется в библиотеку, строка перерисовывается
        const пр = кнопка(слово('sapp.proverit'), async (e) => {
          const b = e.currentTarget; b.disabled = true; b.textContent = слово('sapp.proveryayu')
          const о = await мост.проксиПроверить({ bibId: з.id })
          if (!о.ok) { b.textContent = о.error.slice(0, 40); b.title = о.error; setTimeout(обновить, 3000) } else await обновить()
        }, 'vybor')
        const кп = элем('td'); кп.append(пр)
        р.append(элем('td', '', з.name), адрес, элем('td', '', з.geo ? з.geo.countryCode : '—'), с, элем('td', '', String(з.profiles)), кп, к)
        таблица.append(р)
      }
      const внизу = элем('div'); внизу.style.cssText = 'display:flex;gap:8px;margin-top:16px;flex-wrap:wrap'
      внизу.append(
        кнопка(слово('sapp.importSpiskom'), () => { $('itext').value = ''; $('ierr').textContent = ''; $('iveil').classList.add('open'); $('itext').focus() }, 'glavnaya'),
        кнопка(слово('sapp.proveritVse'), async (e) => {
          const b = e.currentTarget; b.disabled = true; b.textContent = слово('sapp.proveryayu')
          await мост.проксиПроверить({ all: true }); await обновить()
        }),
      )
      const пред = S.предупреждение
      const плашка = пред ? (() => {
        const п = элем('div', 'stroka'); const л = элем('div', 'levo')
        л.append(элем('div', 'nm', слово('sapp.proksiIspolzuyutProfili', { spisok: пред.имена.join(', ') })), элем('div', 'pod', слово('sapp.esliUdalitProfiliSohranyat')))
        п.append(л, кнопка(слово('sapp.udalitVseRavno'), async () => { await мост.проксиУдалить(пред.id, true); S.предупреждение = null; await обновить() }, 'opasnaya'), кнопка(слово('common.cancel'), () => { S.предупреждение = null; обновить() }))
        return п
      })() : null
      return [блок(слово('sapp.sohranennye'), слово('sapp.chtobyNeVbivatOdno'),
        S.библ.length ? таблица : элем('div', 'pusto', слово('sapp.bibliotekaPustaImportiruySpiso')), плашка, внизу), блок(слово('sapp.poUmolchaniyu'), '', поУмолч)]
    },
  },

  // ---------------- Аккаунт Silas ---------------- (sections-akkaunt.js)
  akkaunt: РАЗДЕЛ_АККАУНТ,
  kopii: РАЗДЕЛ_КОПИИ, // sections-kopii.js
  sajty: РАЗДЕЛ_САЙТЫ, // sections-sajty.js
  klavishi: РАЗДЕЛ_КЛАВИШИ, // sections-klavishi.js

  // ---------------- Отпечаток (общие значения для НОВЫХ профилей) ----------------
  otpechatok: {
    заг: слово('sapp.otpechatok'), под: () => слово('sapp.obschieZnacheniyaDlyaNovyh'),
    // Лицензию тянем здесь же: в этом разделе две возможности из Pro (шаблон страны и массовая правка), и показывать
    // замок человеку, у которого Pro ЕСТЬ, — враньё в лицо. Раньше замок был прибит гвоздями, без всякой проверки.
    async готовить() { [S.опции, S.лиц] = await Promise.all([мост.опции(), мост.proЛицензия()]) },
    тело() {
      const н = S.настройки.новыйПрофиль
      const задать = (п) => { Object.assign(н, п); мост.задатьНастройки({ новыйПрофиль: п }) }
      // Значения по умолчанию: готовые варианты из пулов реальных сочетаний. «Случайное» — у каждого нового профиля своё.
      const о = S.опции, фп = (н.fp ??= {})
      const сохранитьФп = () => { const чисто = { ...фп }; for (const к of Object.keys(чисто)) if (чисто[к] === undefined) delete чисто[к]; н.fp = чисто; мост.задатьНастройки({ новыйПрофиль: { fp: чисто } }) }
      const экр = о.screens.filter((s, i, а) => а.findIndex((t) => t.width === s.width && t.height === s.height) === i)
      const ПОЛЯ = [
        [слово('sapp.yazyki'), 'languages', о.languages.map((л, i) => [String(i), л.join(', ')]), (v) => о.languages[+v], (x) => о.languages.findIndex((л) => л.join() === x.join()), false],
        [слово('pv.screen'), 'screen', экр.map((s, i) => [String(i), `${s.width} × ${s.height}`]), (v) => ({ ...экр[+v] }), null, true],
        [слово('sapp.yadraProtsessora'), 'cores', о.cores.map((n) => [String(n), String(n)]), (v) => +v, (x) => String(x), true],
        [слово('sapp.pamyatGb'), 'memory', о.memory.map((n) => [String(n), String(n)]), (v) => +v, (x) => String(x), true],
        [слово('sapp.videokarta'), 'gpu', о.gpus.map((г, i) => [String(i), г]), (v) => +v, (x) => String(x), true],
        [слово('pv.tz'), 'timezone', о.timezones.map((т) => [т, т]), (v) => v, (x) => x, false],
      ]
      const строкиФп = ПОЛЯ.map(([имя, ключ, вар, взять, найти, опасно]) => {
        const текущий = фп[ключ] === undefined ? '' : ключ === 'screen' ? String(вар.findIndex(([, т]) => т === `${фп.screen.width} × ${фп.screen.height}`)) : ключ === 'languages' ? String(найти(фп.languages)) : String(найти(фп[ключ]))
        const в = выпадашка([['', слово('sapp.sluchaynoeDlyaKazhdogoProfilya')], ...вар], текущий, (v) => { фп[ключ] = v === '' ? undefined : взять(v); сохранитьФп() })
        return строка(имя, опасно ? слово('sapp.odnoZnachenieUVseh') : '', в.el)
      })
      const режимы = элем('div', 'parol')
      for (const [к, т] of [['privatnost', слово('hdr.mode.privatnost')], ['profili', слово('hdr.mode.profili')]]) режимы.append(кнопка(т, () => { задать({ режим: к }); обновить() }, н.режим === к ? 'glavnaya' : ''))
      // ШАБЛОН СТРАНЫ ПО УМОЛЧАНИЮ. Отдельного поля в настройках не заводим: шаблон — это и есть три значения отпечатка
      // (язык, пояс, экран), и он просто кладёт их в те же «значения по умолчанию». Поэтому и выбранную страну не храним,
      // а узнаём обратно по значениям: что совпало — то и показываем в списке.
      const естьПро = S.лиц?.статус === 'pro'
      const шаблоны = S.опции?.шаблоны ?? []
      const шаблон = (() => {
        if (!естьПро || !шаблоны.length) { const с = элем('span', 'znachenie'); с.style.color = 'var(--dim-2)'; с.append(замок(), 'Pro'); return с }
        const совпал = шаблоны.find((ш) => ш.timezone === фп.timezone && фп.screen && ш.screen.width === фп.screen.width && ш.screen.height === фп.screen.height && фп.languages && ш.languages.join() === фп.languages.join())
        return выпадашка([['', слово('sapp.nePrimenyat')], ...шаблоны.map((ш) => [ш.страна, слово('sapp.text', { имя: ш.имя, timezone: ш.timezone })])], совпал?.страна ?? '', (v) => {
          const ш = шаблоны.find((x) => x.страна === v)
          if (!ш) { фп.languages = undefined; фп.timezone = undefined; фп.screen = undefined } // «Не применять» снимает ровно то, что шаблон ставил
          else { фп.languages = [...ш.languages]; фп.timezone = ш.timezone; фп.screen = { ...ш.screen } }
          сохранитьФп(); обновить()
        }).el
      })()
      const перекл = (имя, подпись, ключ, доп) => строка(имя, подпись, тумблер(н[ключ], (в) => { задать({ [ключ]: в }); if (доп) обновить() }))
      const предупр = элем('div', 'zamok', слово('sapp.zagolovkiSecChUa'))
      const всем = (() => {
        const пл = элем('div', 'stroka'); const л = элем('div', 'levo')
        // Массовые операции УЖЕ работают — они живут в «Все профили», где видно, к кому именно применяешь. Здесь была
        // мёртвая кнопка с замком и подписью «лицензия ещё не подключена»: у человека с Pro это выглядело обманом.
        л.append(элем('div', 'nm', слово('sapp.primenitKoVsemProfilyam')), элем('div', 'pod', естьПро
          ? слово('sapp.massovyeOperatsiiVVse')
          : слово('sapp.massovayaPravkaProfileyVhodit')))
        const б = естьПро ? кнопка(слово('sapp.otkrytVseProfili'), () => мост.открытьМенеджер()) : (() => { const к = кнопка('', () => {}, ''); к.disabled = true; к.append(замок(), 'Pro'); return к })()
        пл.append(л, б); return пл
      })()
      return [
        блок(слово('sapp.rezhimPoUmolchaniyu'), слово('sapp.novyyProfilZaberetEti'),
          строка(слово('sapp.rezhimOtpechatka'), '', режимы), строка(слово('tpl.title'), слово('sapp.gotovyeNaboryPodStranu'), шаблон)),
        блок(слово('sapp.znacheniyaPoUmolchaniyu'), слово('sapp.novyyProfilVRezhime'), ...строкиФп),
        блок(слово('sapp.soglasovanieSProksi'), '',
          перекл(слово('sapp.chasovoyPoyasPodStranu'), слово('sapp.poyasPodmenyaetsyaNastoyaschim'), 'sinhroPoyas'),
        перекл(слово('pwd.lang'), слово('sapp.navigatorLanguagesIAccept'), 'sinhroYazyk'),
          перекл(слово('sapp.geolokatsiyaPoStraneProksi'), слово('sapp.tochkaRyadomSIp'), 'geoPoStrane'),
          перекл(слово('sapp.skryvatLokalnyeAdresaWebrtc'), слово('sapp.zvonkiRabotayutAdresaSeti'), 'skrytWebrtc'),
          перекл(слово('sapp.perepisyvatClientHints'), слово('sapp.zagolovkiSecChUa2'), 'clientHints', true),
          н.clientHints ? null : предупр),
        блок(слово('sapp.massovyeOperatsii'), '', всем),
      ]
    },
  },

  // ---------------- О программе ----------------
  o: {
    заг: слово('sapp.oProgramme'), под: () => 'Silas',
    async готовить() { S.порт = await мост.портативный(); S.обн = await мост.обновление() },
    тело() {
      const п = S.порт || { включён: false, метка: '', отказ: '' }
      const о = S.обн || { включено: false, версия: '', есть: null }
      // Обновления: только проверка. Автообновления нет намеренно — без подписи кода это значило бы «скачай и
      // запусти наш exe не глядя» (main/obnovlenie.ts).
      const блокОбн = блок(слово('upd.title'), слово('upd.body'),
        строка(слово('upd.check'), о.включено ? слово('upd.now', { в: о.версия }) : слово('upd.noUrl'),
          тумблер(S.настройки.обновления !== false, (в) => { S.настройки.обновления = в; мост.задатьНастройки({ обновления: в }) }),
          кнопка(слово('upd.checkGo'), async (e) => {
            e.currentTarget.disabled = true
            S.обн = await мост.обновление(true)
            S.обнСтатус = S.обн?.есть ? слово('upd.found', { в: S.обн.есть.версия }) : слово('upd.none')
            await обновить()
          }, 'vybor')),
        ...(о.есть ? [строка(слово('upd.newVer', { в: о.есть.версия }), о.есть.заметки || '', элем('div', 'znachenie', о.есть.адрес))] : []),
        ...(S.обнСтатус ? [строка('', '', элем('span', 'znachenie', S.обнСтатус))] : []))
      return [блок('Silas ' + (о.версия || ''), слово('sapp.privatnyyBrauzerSProfilyami')),
        блокОбн,
        // Портативный режим включается файлом-меткой рядом с программой, поэтому здесь не тумблер, а состояние и путь
        блок(слово('port.title'), слово('port.body'),
          строка(слово('port.state'), п.включён ? слово('port.on') : слово('port.off'), элем('div', 'znachenie ' + (п.включён ? 'ok' : ''), п.включён ? слово('port.onShort') : слово('port.offShort'))),
          строка(слово('port.mark'), слово('port.markHint'), элем('div', 'znachenie', п.метка || '—')),
          ...(п.отказ ? [строка('', '', элем('span', 'znachenie beda', слово('port.fail', { err: п.отказ })))] : []),
          строка(слово('port.limit'), слово('port.limitHint'), элем('div', 'znachenie', '')))]
    },
  },
  // ---------------- Внешний вид: темы, редактор, раскладка ----------------
  // Тема — данные: палитра токенов + параметры формы/движения/прокрутки + мотив фона. Свою тему можно править: изменения сразу видны
  // на живом интерфейсе и тут же пишутся в файл (кнопки «Сохранить» нет). Встроенные темы не правятся — только «Дублировать и править копию».
  vid: {
    заг: слово('sapp.vneshniyVid'), под: () => слово('sapp.temyTsvetaFormaI'),
    async готовить() { S.темы = await мост.темыСписок(); S.вид = await мост.видДать() },
    тело() {
      const { темы, текущая } = S.темы
      const тема = S.темы.действующая || темы.find((т) => т.imya === текущая)
      const встроена = (S.темы.встроенные || [слово('sapp.stal'), слово('sapp.galaktika'), слово('sapp.terminal')]).includes(тема.imya)
      const завод = темы.find((т) => т.imya === 'Сталь')
      const ошибка = элем('div', 'oshibki-temy'); ошибка.hidden = true
      const показатьОшибки = (список, заг) => { ошибка.hidden = false; ошибка.replaceChildren(элем('div', 'nm', заг), ...список.map((с) => элем('div', 'pod', '· ' + с))) }
      const правка = async (п, перерисовать) => {
        const р = await мост.темаПравка(п)
        if ('ошибки' in р) { показатьОшибки(р.ошибки, слово('sapp.pravkaNePrinyata')); return }
        ошибка.hidden = true
        if (перерисовать) { S.темы = await мост.темыСписок(); await обновить() }
      }
      const отложено = {}
      const отложить = (ключ, ф) => { clearTimeout(отложено[ключ]); отложено[ключ] = setTimeout(ф, 140) } // ползунок не шлёт правку на каждый пиксель
      const ПАР = { radius: .5, stekloProzr: .055, skorostAnim: 1, bezDvizheniya: false, polzunok: 'tonkiy', polzunokVsegda: false, shriftZag: 'unbounded', shriftTekst: 'onest', razmerTeksta: 'm', bukvZag: -0.03, kromka: 'obychnaya', ikony: 'obychnye', tochkiMotiva: 'beliy' } // заводские параметры (копия shared/theme.ts)
      const п = { ...ПАР, ...(тема.parametry || {}) }
      // стрелка «вернуть заводское»: видна только у изменённого значения
      const вернуть = (изменено, при) => { const б = элем('button', 'vernut'); б.type = 'button'; б.dataset.tip = слово('common.reset'); б.setAttribute('aria-label', слово('common.reset')); б.append(svg(ИКОНА.вернуть, 14, 2)); б.hidden = !изменено; б.onclick = при; return б }
      // Свой слайдер (slider.js): мышь, колесо в фокусе, стрелки, Shift — мелкий шаг, двойной клик — заводское значение, число рядом
      const ползунок = (знач, мин, макс, шаг, при, зав) => {
        const w = элем('div', 'polza'); w.style.cssText = 'width:240px;margin:0'
        w.append(слайдер({ мин, макс, шаг, значение: знач, заводское: зав ?? знач, при, число: true })); return w
      }
      const ряд = (имя, пояснение, контрол, изменено, при) => { const к = элем('div', 'kontrol'); к.append(вернуть(изменено, при), контрол); return строка(имя, пояснение, к) }

      // --- карточки тем + верхний ряд действий
      // Превью темы: если у темы есть свой фон (картинка или видео), в карточке рисуем ЕГО, а не мотив. Было наоборот, и
      // получалось вранье: человек ставит свою картинку, а в превью по-прежнему звёзды. Из-за этого же казалось, что
      // «Положение по горизонтали/вертикали» не работают — их эффект на стартовой, а в настройках его негде увидеть.
      let обновитьПревьюФона = () => {}
      const фонВКарточку = (хол, т) => {
        const ф = т.fonStranicy, база = S.темы.медиа
        if (!ф || !база) return false
        const r = хол.getBoundingClientRect()
        const ш = Math.max(1, Math.round(r.width)) || 240, в = Math.max(1, Math.round(r.height)) || 120
        хол.width = ш; хол.height = в
        const к = хол.getContext('2d')
        const нарисовать = (исх, иш, ив) => {
          if (!иш || !ив || !хол.isConnected) return
          к.clearRect(0, 0, ш, в)
          к.save()
          // Размытие задано в пикселях полного экрана — в маленьком превью его надо уменьшить, иначе картинка превращается в пятно
          if (ф.razmytie > 0) к.filter = `blur(${Math.max(1, Math.round((ф.razmytie * ш) / 1280))}px)`
          if (ф.rezhim === 'plitka') { const у = к.createPattern(исх, 'repeat'); if (у) { к.fillStyle = у; к.fillRect(0, 0, ш, в) } }
          else {
            // Размытый слой светлеет по краям — рисуем с запасом 6%, как на самой стартовой (fon.js)
            const м = (ф.rezhim === 'contain' ? Math.min(ш / иш, в / ив) : Math.max(ш / иш, в / ив)) * (ф.razmytie > 0 ? 1.06 : 1)
            const цш = иш * м, цв = ив * м
            к.drawImage(исх, ((ш - цш) * (ф.x ?? 50)) / 100, ((в - цв) * (ф.y ?? 50)) / 100, цш, цв)
          }
          к.restore()
          if (ф.zatemnenie > 0) { к.globalAlpha = ф.zatemnenie / 100; к.fillStyle = т.tokeny.fon; к.fillRect(0, 0, ш, в); к.globalAlpha = 1 }
        }
        const адрес = база + ф.file
        if (/\.(mp4|webm)$/i.test(ф.file)) {
          // Первый кадр видео: ждём данные, отматываем чуть вперёд (нулевой кадр у некоторых файлов пустой), рисуем и отпускаем файл
          const вд = document.createElement('video'); вд.muted = true; вд.playsInline = true; вд.preload = 'auto'
          const снять = () => { вд.removeAttribute('src'); вд.load() }
          вд.onloadeddata = () => { нарисовать(вд, вд.videoWidth, вд.videoHeight); try { вд.currentTime = 0.1 } catch { снять() } }
          вд.onseeked = () => { нарисовать(вд, вд.videoWidth, вд.videoHeight); снять() }
          вд.onerror = снять
          вд.src = адрес
        } else { const и = new Image(); и.onload = () => нарисовать(и, и.naturalWidth, и.naturalHeight); и.src = адрес }
        return true
      }
      const карточки = темы.map((т) => {
        const к = элем('div', 'tema' + (т.imya === текущая ? ' on' : ''))
        const хол = document.createElement('canvas'); хол.style.background = т.tokeny.fon // цвет из проверенной темы (#rrggbb)
        к.append(хол)
        const низ = элем('div', 'tema-niz'), л = элем('div')
        const свая = !(S.темы.встроенные || [слово('sapp.stal'), слово('sapp.galaktika'), слово('sapp.terminal')]).includes(т.imya)
        // Подпись должна говорить о том, что человек видит на превью: со своим фоном это картинка или видео, а не мотив
        const свойФон = т.fonStranicy ? (/\.(mp4|webm)$/i.test(т.fonStranicy.file) ? слово('sapp.vidVideo') : слово('sapp.vidKartinka')) : ''
        л.append(элем('div', 'nm', т.imya), элем('div', 'pod', [свая ? слово('sapp.moya') : слово('sapp.vstroennaya'), свойФон || МОТИВЫ_ПОДПИСИ[т.motiv]].join(' · ')))
        const б = кнопка(т.imya === текущая ? слово('sapp.vybrana') : слово('bk.pickFolder'), async () => { await мост.темаВыбрать(т.imya); await обновить() }, т.imya === текущая ? '' : 'glavnaya')
        б.disabled = т.imya === текущая
        низ.append(л, б); к.append(низ)
        requestAnimationFrame(() => {
          try {
            if (!фонВКарточку(хол, т)) { МОТИВ.миниатюра(хол, т); return }
            if (т.imya === текущая) обновитьПревьюФона = () => { try { фонВКарточку(хол, тема) } catch { /* превью не критично */ } }
          } catch { /* превью не критично */ }
        })
        return к
      })
      const сетка = элем('div', 'temy'); сетка.append(...карточки)

      const создание = элем('div', 'plashka-temy'); создание.hidden = true
      const имяНовой = поле('', () => {}, { ширина: 200, placeholder: слово('sapp.imyaTemy'), max: 40 })
      let основа = 'zavod'
      const выбор = элем('div', 'parol')
      const кнЗав = кнопка(слово('sapp.sZavodskoy'), () => { основа = 'zavod'; кнЗав.classList.add('glavnaya'); кнТек.classList.remove('glavnaya') }, 'glavnaya')
      const кнТек = кнопка(слово('sapp.sTekuschey'), () => { основа = 'tekushchaya'; кнТек.classList.add('glavnaya'); кнЗав.classList.remove('glavnaya') })
      выбор.append(кнЗав, кнТек)
      создание.append(элем('div', 'nm', слово('sapp.novayaTema')), элем('div', 'pod', слово('sapp.imyaISChego')), имяНовой, выбор,
        кнопка(слово('chat.newKeyGo'), async () => {
          const р = await мост.темаСоздать(имяНовой.value, основа)
          if ('ошибки' in р) { показатьОшибки(р.ошибки, слово('sapp.temaNeSozdana')); return }
          S.темы = await мост.темыСписок(); await обновить()
        }, 'glavnaya'), кнопка(слово('common.cancel'), () => { создание.hidden = true }))
      const ряд1 = элем('div'); ряд1.style.cssText = 'display:flex;gap:8px;margin-top:14px;flex-wrap:wrap'
      ряд1.append(
        кнопка(слово('sapp.sozdatTemu'), () => { создание.hidden = !создание.hidden; имяНовой.focus() }, 'glavnaya'),
        кнопка(слово('sapp.dublirovatTekuschuyu'), async () => { const р = await мост.темаДублировать(); if ('ошибки' in р) показатьОшибки(р.ошибки, слово('sapp.neProdublirovano')); else { S.темы = await мост.темыСписок(); await обновить() } }),
        кнопка(слово('sapp.importirovat'), async () => { const р = await мост.темыИмпорт(); if ('ok' in р) { S.темы = await мост.темыСписок(); await обновить() } else if ('ошибки' in р) показатьОшибки(р.ошибки, слово('sapp.temaNeImportirovana')) }),
        кнопка(слово('sapp.eksportirovat'), () => мост.темаЭкспорт()), кнопка(слово('sapp.otkrytPapkuTem'), () => мост.темыПапка()),
        кнопка(слово('sapp.sbrositKZavodskoy'), async () => { await мост.темаСброс(); S.темы = await мост.темыСписок(); await обновить() }, 'opasno'),
      )

      // --- управление своей темой / предупреждение для встроенной
      const управление = элем('div', 'plashka-temy')
      if (встроена) {
        управление.append(элем('div', 'nm', слово('sapp.vstroennayaTemaEeNelzya', { imya: тема.imya })),
          кнопка(слово('sapp.dublirovatIPravitKopiyu'), async () => { const р = await мост.темаДублировать(); if ('ошибки' in р) показатьОшибки(р.ошибки, слово('sapp.neProdublirovano')); else { S.темы = await мост.темыСписок(); await обновить() } }, 'glavnaya'))
      } else {
        const имя = поле(тема.imya, () => {}, { ширина: 190, max: 40 })
        const подтв = элем('div', 'pod'); подтв.hidden = true
        const удалить = кнопка(слово('sapp.udalitTemu'), () => { подтв.hidden = false }, 'opasno')
        подтв.append(слово('sapp.udalitFaylTemyBudet', { imya: тема.imya }), кнопка(слово('sapp.udalit'), async () => { await мост.темаУдалить(); S.темы = await мост.темыСписок(); await обновить() }, 'opasno'), кнопка(слово('common.cancel'), () => { подтв.hidden = true }))
        управление.append(элем('div', 'nm', слово('sapp.svoyaTemaPravkiSohranyayutsya')), имя,
          кнопка(слово('sapp.pereimenovat'), async () => { const р = await мост.темаПереименовать(имя.value); if ('ошибки' in р) показатьОшибки(р.ошибки, слово('sapp.nePereimenovano')); else { S.темы = await мост.темыСписок(); await обновить() } }),
          кнопка(слово('sapp.dublirovat'), async () => { const р = await мост.темаДублировать(); if (!('ошибки' in р)) { S.темы = await мост.темыСписок(); await обновить() } }), удалить, подтв)
      }

      // --- образец: шапка, карточка, кнопка, поле, плашка — на тех же токенах, что и живой интерфейс
      const образец = элем('div', 'obrazec')
      образец.innerHTML = '<div class="ob-shapka"><span class="ob-tochka"></span><span>' + слово('sapp.obrazets') + '</span></div><div class="ob-telo"><div class="ob-karta"><span class="ob-ava"></span><div><div class="nm">' + слово('sapp.obrazetsProfil') + '</div><div class="pod">' + слово('hdr.mode.privatnost') + '</div></div></div><div class="ob-prav"><button class="knopka glavnaya" type="button" tabindex="-1">' + слово('sapp.obrazetsKnopka') + '</button><input class="pole" placeholder="' + слово('sapp.obrazetsPole') + '" tabindex="-1"></div></div><div class="ob-plashka">' + слово('sapp.obrazetsPlashka') + '</div>'

      // --- фон: мотив и его настройки (значения уходят в тему); ↺ у изменённого
      const н = тема.nastrojkiMotiva
      const мотив = выпадашка([['znaki', слово('sapp.znaki')], ['galaktika', слово('sapp.galaktika')], ['dozhd', слово('sapp.dampPamyati2')], ['net', слово('sapp.bezFona')]], тема.motiv, (v) => правка({ motiv: v }, true))
      const фон = [строка(слово('sapp.motiv'), слово('sapp.fonStartovoyStranitsy'), мотив.el)]
      const настр = (имя, подп, ключ, мин, макс, шаг, зав, окр) => ряд(имя, подп, ползунок(н[ключ] ?? зав, мин, макс, шаг, (v) => отложить(ключ, () => правка({ nastrojkiMotiva: { [ключ]: +v.toFixed(окр) } })), зав), н[ключ] !== undefined && н[ключ] !== зав, () => правка({ nastrojkiMotiva: { [ключ]: null } }, true))
      if (тема.motiv === 'galaktika') {
        фон.push(настр(слово('sapp.plotnost'), слово('sapp.skolkoTochekPotolok1200'), 'tochek', 100, 1200, 50, 1200, 0))
        фон.push(настр(слово('sapp.skorostMotiva'), слово('sapp.vraschenieRadS'), 'skorost', 0, 0.05, 0.001, 0.015, 3))
        фон.push(настр(слово('sapp.yarkost'), слово('sapp.svechenieTochekIYadra'), 'svechenie', 0.2, 2, 0.05, 1, 2))
      } else if (тема.motiv === 'dozhd') {
        фон.push(настр(слово('sapp.plotnost'), слово('sapp.dolyaKolonokSimvolovOt'), 'plotnost', 0.15, 1, 0.05, 0.45, 2))
        фон.push(настр(слово('sapp.skorostMotiva'), слово('sapp.mnozhitelPadeniyaSimvolov'), 'skorost', 0.2, 2, 0.05, 0.6, 2))
        фон.push(настр(слово('sapp.yarkost'), слово('sapp.naskolkoYarokSledSimvolov'), 'yarkost', 0.2, 1.5, 0.05, 0.7, 2))
      } else if (тема.motiv === 'znaki') {
        фон.push(настр(слово('sapp.plotnost'), слово('sapp.skolkoZnakovNaEkrane'), 'znakov', 30, 180, 10, 180, 0))
      } else фон.push(строка(слово('sapp.setkaTochek'), слово('sapp.myagkayaTochechnayaSetkaNa'), тумблер(н.setka !== false, (в) => правка({ nastrojkiMotiva: { setka: в } }))))

      // --- цвета группами: меняешь токен группы — меняется везде сразу. Тот же диалог цвета, что у метки профиля.
      const ЯРЛЫКИ = { tekst: слово('sapp.osnovnoyTekst'), steel: слово('sapp.priglushennyyTekstIZnachki'), kromka: слово('sapp.kromkaIFokus'), steelHi: слово('sapp.aktsentSvetlyy'), hromTemny: слово('sapp.hromTemnyy'), hromSredny: слово('sapp.hromSredniy'), hromSvetly: слово('sapp.hromSvetlyy'), opasnost: слово('sapp.oshibka'), uspeh: слово('sapp.uspeh'), vnimanie: слово('sapp.vnimanie'), steklo: слово('sapp.tsvetStekla'), svechenie: слово('sapp.svechenie'), fon: слово('sapp.fonStranitsy'), panel: слово('hotkey.group.paneli'), panelNiz: слово('sapp.uglublennyePaneli'), p1: слово('sapp.metka1'), p2: слово('sapp.metka2'), p3: слово('sapp.metka3'), p4: слово('sapp.metka4'), p5: слово('sapp.metka5'), p6: слово('sapp.metka6') }
      const ГРУППЫ = [[слово('sapp.tekst'), ['tekst', 'steel']], [слово('sapp.liniiIKromki'), ['kromka']], [слово('sapp.aktsentIFokus'), ['steelHi', 'hromTemny', 'hromSredny', 'hromSvetly']], [слово('sapp.sostoyaniya'), ['opasnost', 'uspeh', 'vnimanie']], [слово('sapp.steklo'), ['steklo']], [слово('sapp.svechenie'), ['svechenie']], [слово('sapp.fon'), ['fon', 'panel', 'panelNiz']], [слово('sapp.metkiProfiley'), ['p1', 'p2', 'p3', 'p4', 'p5', 'p6']]]
      // Заводские значения «успех/внимание» для редактора темы — данные для выбора цвета, а не оформление (исключение из правила токенов, 15.11.2026)
      const НЕОБ = { uspeh: '#4ee08a', vnimanie: '#e0c24e', steklo: null }
      const значение = (к) => тема.tokeny[к] ?? (к === 'steklo' ? тема.tokeny.tekst : НЕОБ[к])
      const заводское = (к) => завод.tokeny[к] ?? (к === 'steklo' ? завод.tokeny.tekst : НЕОБ[к])
      const цвета = элем('div')
      for (const [гимя, ключи] of ГРУППЫ) {
        const г = элем('div', 'gruppa-tokenov'); г.append(элем('div', 'gn', гимя))
        const сеть = элем('div', 'tokeny')
        for (const к of ключи) {
          const кр = элем('button', 'kr'); кр.type = 'button'; кр.title = значение(к); кр.style.background = значение(к)
          const ячейка = элем('div', 'tok'); ячейка.append(кр, элем('div', 'pod', ЯРЛЫКИ[к]), вернуть(значение(к).toLowerCase() !== заводское(к).toLowerCase(), () => правка({ tokeny: { [к]: заводское(к) } }, true)))
          кр.onclick = () => МЕТКА.открыть({ метка: { cvet: значение(к), tip: 'solid' } }, (р) => правка({ tokeny: { [к]: р.metka.cvet } }, true), true)
          сеть.append(ячейка)
        }
        г.append(сеть); цвета.append(г)
      }

      // --- форма, стекло, движение, прокрутка
      const форма = [
        ряд(слово('sapp.radiusy'), слово('sapp.otOstryhUglovDo'), ползунок(п.radius, 0, 1, 0.05, (v) => отложить('r', () => правка({ parametry: { radius: +v.toFixed(2) } })), ПАР.radius), п.radius !== ПАР.radius, () => правка({ parametry: { radius: null } }, true)),
        ряд(слово('sapp.prozrachnostStekla'), слово('sapp.zalivkaKartochekPoleyI'), ползунок(п.stekloProzr, 0.02, 0.2, 0.005, (v) => отложить('g', () => правка({ parametry: { stekloProzr: +v.toFixed(3) } })), ПАР.stekloProzr), п.stekloProzr !== ПАР.stekloProzr, () => правка({ parametry: { stekloProzr: null } }, true)),
        ряд(слово('sapp.skorostAnimatsiy'), слово('sapp.mnozhitel051'), ползунок(п.skorostAnim, 0.5, 1.5, 0.05, (v) => отложить('a', () => правка({ parametry: { skorostAnim: +v.toFixed(2) } })), ПАР.skorostAnim), п.skorostAnim !== ПАР.skorostAnim, () => правка({ parametry: { skorostAnim: null } }, true)),
        ряд(слово('sapp.otklyuchitDvizhenie'), слово('sapp.animatsiiInterfeysaMgnovennyeS'), тумблер(п.bezDvizheniya, (в) => правка({ parametry: { bezDvizheniya: в } }, true)), п.bezDvizheniya !== ПАР.bezDvizheniya, () => правка({ parametry: { bezDvizheniya: null } }, true)),
        ряд(слово('sapp.polzunokProkrutki'), слово('sapp.shirina'), выпадашка([['tonkiy', слово('sapp.tonkiy')], ['obychnyy', слово('sapp.obychnyy')]], п.polzunok, (v) => правка({ parametry: { polzunok: v } }, true)).el, п.polzunok !== ПАР.polzunok, () => правка({ parametry: { polzunok: null } }, true)),
        ряд(слово('sapp.polzunokVsegdaViden'), слово('sapp.inachePoyavlyaetsyaPriProkrutk'), тумблер(п.polzunokVsegda, (в) => правка({ parametry: { polzunokVsegda: в } }, true)), п.polzunokVsegda !== ПАР.polzunokVsegda, () => правка({ parametry: { polzunokVsegda: null } }, true)),
      ]
      // --- фон страницы из файла: картинка или видео копируются в userData/themes/media; сеть запрещена на уровне формата темы
      const ф = тема.fonStranicy
      const ФЗ = { rezhim: 'cover', x: 50, y: 50, zatemnenie: 35, razmytie: 0 } // копия ФОН_ЗАВОДСКОЙ из shared/theme.ts
      const видеоФон = !!ф && /\.(mp4|webm)$/i.test(ф.file)
      const предупр = элем('div', 'pod'); предупр.hidden = true
      const предупредить = (т) => { предупр.hidden = false; предупр.textContent = т }
      const фонБлок = []
      const выбрать = кнопка(ф ? слово('sapp.zamenitFayl') : слово('imp.pick'), async () => {
        const р = await мост.темаФон()
        if ('отмена' in р) return
        if ('ошибки' in р) { показатьОшибки(р.ошибки, слово('sapp.fonNePostavlen')); return }
        ошибка.hidden = true
        S.темы = await мост.темыСписок(); await обновить()
      }, 'glavnaya')
      const убратьФон = кнопка(слово('sapp.ubratFon'), () => правка({ fonStranicy: null }, true))
      убратьФон.hidden = !ф
      const действия = элем('div', 'parol'); действия.append(выбрать, убратьФон)
      фонБлок.push(строка(слово('sapp.kartinkaIliVideo'), ф ? слово('sapp.faylSkopirovan', { vid: видеоФон ? слово('sapp.vidVideo') : слово('sapp.vidKartinka') }) : слово('sapp.jpgPngWebpGif'), действия))
      if (ф) {
        const режимы = видеоФон ? [['cover', слово('sapp.zapolnit')], ['contain', слово('sapp.vpisat')]] : [['cover', слово('sapp.zapolnit')], ['contain', слово('sapp.vpisat')], ['plitka', слово('sapp.plitkoy')]]
        // Правим и локальную копию фона: тогда превью текущей темы перерисовывается сразу, без полной перестройки экрана
        // (полная перестройка на каждый шаг ползунка дёргала бы весь список тем).
        const пф = (к, зн) => { ф[к] = зн; обновитьПревьюФона(); return правка({ fonStranicy: { [к]: зн } }) }
        const фс = (имя, подп, ключ, мин, макс, шаг) => ряд(имя, подп, ползунок(ф[ключ] ?? ФЗ[ключ], мин, макс, шаг, (v) => отложить('f' + ключ, () => пф(ключ, v)), ФЗ[ключ]), (ф[ключ] ?? ФЗ[ключ]) !== ФЗ[ключ], () => правка({ fonStranicy: { [ключ]: ФЗ[ключ] } }, true))
        фонБлок.push(
          строка(слово('sapp.zapolnenie'), '', выпадашка(режимы, ф.rezhim, (v) => пф('rezhim', v)).el),
          фс(слово('sapp.polozheniePoGorizontali'), слово('sapp.kakayaChastKartinkiOstaetsya'), 'x', 0, 100, 1),
          фс(слово('sapp.polozheniePoVertikali'), '', 'y', 0, 100, 1),
          фс(слово('sapp.zatemnenie'), слово('sapp.poUmolchaniyu35Na'), 'zatemnenie', 0, 80, 1),
          фс(слово('sapp.razmytiePx'), слово('sapp.razmytieSloyaDaetNagruzku'), 'razmytie', 0, 20, 1),
        )
        if (видеоФон) {
          if (S.темы.фонБайт > 50 * 1048576) предупредить(слово('sapp.faylMbBolshe50', { p1: Math.round(S.темы.фонБайт / 1048576) }))
          const проба = document.createElement('video'); проба.muted = true; проба.preload = 'metadata'
          проба.onloadedmetadata = () => { if (проба.videoHeight > 1080) предупредить(слово('sapp.vyshe1080pNaEtoy', { videoWidth: проба.videoWidth, videoHeight: проба.videoHeight })); проба.removeAttribute('src'); проба.load() }
          if (S.темы.медиа) проба.src = S.темы.медиа + ф.file
          фонБлок.push(предупр)
        }
      }
      // --- типографика, кромки, иконки, точки мотива (шрифты только встроенные: внешних шрифтов тема не может подгрузить)
      const пер = (имя, под, ключ, варианты) => ряд(имя, под, выпадашка(варианты, п[ключ], (v) => правка({ parametry: { [ключ]: v } }, true)).el, п[ключ] !== ПАР[ключ], () => правка({ parametry: { [ключ]: null } }, true))
      const вид2 = [
        пер(слово('sapp.shriftZagolovkov'), слово('sapp.tolkoIzVstroennyhV'), 'shriftZag', [['unbounded', 'Unbounded'], ['onest', 'Onest'], ['mono', 'JetBrains Mono']]),
        пер(слово('sapp.shriftTeksta'), '', 'shriftTekst', [['onest', 'Onest'], ['unbounded', 'Unbounded'], ['mono', 'JetBrains Mono']]),
        пер(слово('sapp.razmerTeksta'), слово('sapp.stranitsySilasNastroykiI'), 'razmerTeksta', [['s', слово('sapp.melkiy')], ['m', слово('sapp.obychnyy')], ['l', слово('sapp.krupnyy')]]),
        ряд(слово('sapp.mezhbukvennoeRasstoyanieZagolo'), слово('sapp.otritsatelnoePlotnee'), ползунок(п.bukvZag, -0.06, 0.1, 0.005, (v) => отложить('bz', () => правка({ parametry: { bukvZag: +v.toFixed(3) } })), ПАР.bukvZag), п.bukvZag !== ПАР.bukvZag, () => правка({ parametry: { bukvZag: null } }, true)),
        пер(слово('sapp.tolschinaKromok'), слово('sapp.kartochkiPolyaPaneli'), 'kromka', [['tonkaya', слово('sapp.tonkie')], ['obychnaya', слово('sapp.obychnye')], ['tolstaya', слово('sapp.tolstye')]]),
        пер(слово('sapp.liniyaIkonok'), '', 'ikony', [['tonkie', слово('sapp.tonkie')], ['obychnye', слово('sapp.obychnye')]]),
        пер(слово('sapp.tsvetTochekMotiva'), слово('sapp.belyyNeytralnyyIliPo'), 'tochkiMotiva', [['beliy', слово('sapp.belyy')], ['akcent', слово('sapp.poAktsentu')]]),
      ]
      // --- поверхности: чем залиты карточка профиля, поле поиска, панели и кнопки. «Окно в фон» — сквозь элемент виден фон страницы.
      // Цвет выбирается тем же диалогом, что и у токенов. Картинки/видео у элементов нет намеренно (видеослои на каждую карточку убьют слабую машину).
      const ТИПЫ_ВСЕ = { splosh: слово('sapp.sploshnaya'), gradient: слово('sapp.gradient'), metallik: слово('sapp.metallik'), steklo: слово('sapp.steklo'), okno: слово('sapp.oknoVFon'), matovaya: слово('sapp.matovaya'), kartinka: слово('sapp.kartinka') }
      const ПРОЗР_ТИП = { splosh: 1, gradient: 0.9, metallik: 0.5, steklo: 0.08, okno: 0.04, matovaya: 0.6, kartinka: 1 }
      const ЗАТЕМ_ТИП = { splosh: 0, gradient: 0, metallik: 0, steklo: 0, okno: 0, matovaya: 0.2, kartinka: 0.35 }
      // Размытие подложки есть только там, где под элементом лежат пиксели той же страницы. Окна поверх вкладки и шапка их не видят — вместо размытия «матовая»
      const ЭЛ_ПОВ = [
        ['karta', слово('sapp.kartochkaProfilya'), ['splosh', 'gradient', 'metallik', 'steklo', 'okno', 'matovaya', 'kartinka'], true],
        ['poisk', слово('sapp.polePoiska'), ['splosh', 'gradient', 'metallik', 'steklo', 'okno', 'matovaya', 'kartinka'], true],
        ['panel', слово('sapp.oknaIPaneliNastroyki'), ['splosh', 'gradient', 'metallik', 'steklo', 'matovaya', 'kartinka'], false],
        ['knopka', слово('sapp.knopki'), ['splosh', 'gradient', 'metallik', 'steklo', 'matovaya', 'kartinka'], false],
        ['shapka', слово('sapp.shapkaBrauzera'), ['splosh', 'gradient', 'metallik', 'steklo', 'matovaya', 'kartinka'], false],
      ]
      const поверхности = ЭЛ_ПОВ.map(([э, имя, типы, размытие]) => {
        const в = (тема.poverkhnosti || {})[э]
        const задать = (п, перерисовать) => правка({ poverkhnosti: { [э]: п } }, перерисовать)
        const тип = выпадашка([['', слово('sapp.zavodskaya')], ...типы.map((к) => [к, ТИПЫ_ВСЕ[к]])], в && типы.includes(в.tip) ? в.tip : '', (v) => v ? задать({ tip: v, prozr: ПРОЗР_ТИП[v], zatem: ЗАТЕМ_ТИП[v], ...(['splosh', 'gradient', 'matovaya'].includes(v) && !в ? { cvet: тема.tokeny.panel } : {}) }, true) : задать(null, true))
        const р = строка(имя, размытие ? '' : слово('sapp.uOkonPoverhVkladki'), тип.el)
        if (!в || !типы.includes(в.tip)) return р
        const цв = (ключ, подп) => { const кр = элем('button', 'kr'); кр.type = 'button'; кр.title = подп; кр.style.background = в[ключ]; кр.onclick = () => МЕТКА.открыть({ метка: { cvet: в[ключ], tip: 'solid' } }, (рез) => задать({ [ключ]: рез.metka.cvet }, true), true); return кр }
        const доп = элем('div', 'tokeny'); доп.style.cssText = 'display:flex;flex-wrap:wrap;gap:14px;align-items:center;margin-top:8px'
        const ползунокПов = (подп, ключ, мин, макс, шаг) => { const л = элем('div', 'tok'); л.append(элем('div', 'pod', подп), ползунок(в[ключ], мин, макс, шаг, (v) => отложить('pv' + э + ключ, () => задать({ [ключ]: +v.toFixed(3) })))); return л }
        if (в.tip === 'kartinka') {
          const выбор = кнопка(в.file ? слово('sapp.zamenitKartinku') : слово('sapp.vybratKartinku'), async () => {
            const рез = await мост.темаКартинкаПов(э)
            if ('отмена' in рез) return
            if ('ошибки' in рез) { показатьОшибки(рез.ошибки, слово('sapp.kartinkaNePostavlena')); return }
            ошибка.hidden = true; S.темы = await мост.темыСписок(); await обновить()
          }, 'glavnaya')
          доп.append(выбор, выпадашка([['cover', слово('sapp.zapolnit')], ['contain', слово('sapp.vpisat')], ['plitka', слово('sapp.plitkoy')]], в.rezhim, (v) => задать({ rezhim: v })).el,
            ползунокПов(слово('sapp.poGorizontali'), 'x', 0, 100, 1), ползунокПов(слово('sapp.poVertikali'), 'y', 0, 100, 1), ползунокПов(слово('sapp.zatemnenie2'), 'zatem', 0, 0.8, 0.01), ползунокПов(слово('sapp.razmytiePx'), 'razmytie', 0, 20, 1))
        } else if (в.tip === 'matovaya') {
          доп.append(цв('cvet', слово('sapp.tsvet')), ползунокПов(слово('sapp.prozrachnost'), 'prozr', 0.05, 1, 0.01), ползунокПов(слово('sapp.zatemnenie2'), 'zatem', 0, 0.8, 0.01))
        } else {
          if (в.tip !== 'metallik') доп.append(цв('cvet', слово('sapp.tsvet')))
          if (в.tip === 'gradient') доп.append(цв('cvet2', слово('sapp.vtoroyTsvet')))
          if (в.tip !== 'splosh') доп.append(ползунокПов(слово('sapp.prozrachnost'), 'prozr', 0.02, 1, 0.01))
          if ((в.tip === 'steklo' || в.tip === 'okno') && размытие) доп.append(ползунокПов(слово('sapp.razmytiePx'), 'razmytie', 0, 30, 1))
          if (в.tip === 'gradient' || в.tip === 'metallik') доп.append(ползунокПов(слово('sapp.ugol'), 'ugol', 0, 360, 5))
        }
        р.append(доп); return р
      })
      // --- точечные цвета: переопределение цвета текста, фона, кромки, свечения у ОДНОГО элемента; ↺ — вернуть к общему
      const ЭЛ_ТОЧ = [['shapka', слово('sapp.shapka')], ['znak', слово('sapp.znakVShapke')], ['nav', слово('sapp.knopkiNavigatsii')], ['adres', слово('hdr.el.adres')], ['shield', слово('hdr.el.shield')], ['chip', слово('sapp.chipProfilya')], ['nadpis', слово('sapp.nadpisSilas')], ['poisk', слово('sapp.polePoiska')], ['karta', слово('sapp.kartochkiProfiley')], ['panel', слово('sapp.oknaIPaneli')], ['knopka', слово('sapp.knopki')]]
      const КЛ_ТОЧ = [['tekst', слово('sapp.tekst')], ['fon', слово('sapp.fon')], ['kromka', слово('sapp.kromka')], ['svechenie', слово('sapp.svechenie')]]
      const точечные = ЭЛ_ТОЧ.map(([э, имя]) => {
        const ц = (тема.tochechnye || {})[э] || {}
        const ряд2 = элем('div', 'tokeny'); ряд2.style.cssText = 'display:flex;flex-wrap:wrap;gap:14px;justify-content:flex-end;align-items:flex-start'
        for (const [к, подп] of КЛ_ТОЧ) {
          const ячейка = элем('div', 'tok'), кр = элем('button', 'kr'); кр.type = 'button'; кр.title = подп
          кр.style.background = ц[к] || 'transparent'; if (!ц[к]) кр.style.border = '1px dashed var(--line-hi)'
          кр.onclick = () => МЕТКА.открыть({ метка: { cvet: ц[к] || тема.tokeny.tekst, tip: 'solid' } }, (рез) => правка({ tochechnye: { [э]: { [к]: рез.metka.cvet } } }, true), true)
          ячейка.append(кр, элем('div', 'pod', подп), вернуть(!!ц[к], () => правка({ tochechnye: { [э]: { [к]: null } } }, true)))
          ряд2.append(ячейка)
        }
        const р = строка(имя, Object.keys(ц).length ? слово('sapp.pereopredeleno') : слово('sapp.kakUTemy'), ряд2)
        р.dataset.tochka = э
        if (S.элемент === э) { р.style.outline = '1px solid var(--ring)'; р.style.borderRadius = 'var(--r)'; setTimeout(() => р.scrollIntoView({ block: 'center' }), 250) }
        return р
      })
      const редактор = элем('div', встроена ? 'zapreshcheno' : '')
      редактор.append(образец, блок(слово('sapp.poverhnosti'), слово('sapp.chemZalitKazhdyyTip'), ...поверхности),
        блок(слово('sapp.tochechnyeTsveta'), слово('sapp.tsvetTekstaFonKromka'), ...точечные), блок(слово('sapp.tipografikaILinii'), слово('sapp.menyaetTekuschuyuTemu'), ...вид2), блок(слово('sapp.fon'), слово('sapp.menyaetTekuschuyuTemuNastroyki'), ...фон),
        блок(слово('sapp.fonStranitsyKartinkaIli'), слово('sapp.tolkoFonStartovoyStranitsy'), ...фонБлок),
        блок(слово('sapp.tsveta'), слово('sapp.gruppyTokenovMenyaeshTsvet'), цвета),
        блок(слово('sapp.formaStekloDvizhenie'), '', ...форма))

      // --- раскладка шапки и стартовой (хранится отдельно от темы, в settings.json)
      const шапка = элем('div'); шапка.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap'
      шапка.append(
        кнопка(слово('sapp.nastroitShapku'), () => мост.шапкаНастроить(), 'glavnaya'),
        кнопка(слово('sapp.sbrositRaskladku'), async () => { const р = JSON.parse(JSON.stringify(S.вид)); Object.assign(р, ВИД_СТАРТ_ЗАВОД()); S.вид = р; await мост.видЗадать(р); await обновить() }),
      )
      const ст = S.вид.старт
      const ПОДП = { znak: слово('hdr.el.znak'), nadpis: слово('sapp.nadpisSilas'), poisk: слово('hotkey.group.poisk'), karty: слово('sapp.kartochkiProfiley') }
      const сохранитьВид = async () => { await мост.видЗадать(S.вид); await обновить() }
      ст.svoi = ст.svoi || []
      const РАЗМ = [['s', слово('sapp.melkiy')], ['m', слово('sapp.obychnyy')], ['l', слово('sapp.krupnyy')]], ВЫР = [['left', слово('sapp.sleva')], ['center', слово('sapp.poTsentru')], ['right', слово('sapp.sprava')]]
      const новыйId = () => 's' + Math.random().toString(36).slice(2, 8).padEnd(5, '0')
      const добавить = async (б) => { ст.svoi.push(б); ст.порядок.push(б.id); await сохранитьВид() }
      const убратьБлок = async (id) => { ст.svoi = ст.svoi.filter((б) => б.id !== id); ст.порядок = ст.порядок.filter((x) => x !== id); delete ст.показ[id]; await сохранитьВид() }
      const строкиСтарта = ст.порядок.map((э, i) => {
        const упр = элем('div', 'parol')
        const вв = кнопкаИкона(ИКОНА.вверх, слово('common.up'), async () => { if (i > 0) { [ст.порядок[i - 1], ст.порядок[i]] = [ст.порядок[i], ст.порядок[i - 1]]; await сохранитьВид() } }, 'vybor'); вв.disabled = i === 0
        const вн = кнопкаИкона(ИКОНА.вниз, слово('common.down'), async () => { if (i < ст.порядок.length - 1) { [ст.порядок[i + 1], ст.порядок[i]] = [ст.порядок[i], ст.порядок[i + 1]]; await сохранитьВид() } }, 'vybor'); вн.disabled = i === ст.порядок.length - 1
        const б = ст.svoi.find((x) => x.id === э)
        if (!б) { упр.append(тумблер(ст.показ[э], async (в) => { ст.показ[э] = в; await сохранитьВид() }), вв, вн); return строка(ПОДП[э], '', упр) }
        // свой блок: правка, размер, выравнивание, порядок, удаление
        const правит = (п) => { Object.assign(б, п); return сохранитьВид() }
        // Подтверждение НА МЕСТЕ кнопки: раньше оно рисовалось рядом, и в ряд стояли две одинаковые «Удалить». Ширину ячейки
        // фиксируем по исходной кнопке, чтобы строка не прыгала при смене «Удалить» ↔ «Удалить? Да / Нет».
        const удал = элем('span', ''); удал.style.cssText = 'display:inline-flex;align-items:center;gap:6px'
        const кнУдал = кнопка(слово('sapp.udalit'), () => {
          удал.style.minWidth = удал.offsetWidth + 'px'
          кнУдал.hidden = true; вопрос.hidden = false
        }, 'opasno')
        const вопрос = элем('span', ''); вопрос.hidden = true; вопрос.style.cssText = 'display:inline-flex;align-items:center;gap:6px'
        вопрос.append(слово('sapp.udalit2'), кнопка(слово('sapp.da'), () => убратьБлок(б.id), 'opasno'), кнопка(слово('sapp.net'), () => { вопрос.hidden = true; кнУдал.hidden = false }))
        удал.append(кнУдал, вопрос)
        const подтв = элем('div', 'pod'); подтв.hidden = true
        упр.append(выпадашка(РАЗМ, б.razmer, (v) => правит({ razmer: v })).el, выпадашка(ВЫР, б.vyravn, (v) => правит({ vyravn: v })).el, вв, вн, удал)
        const р = строка(б.tip === 'tekst' ? слово('sapp.svoyTekst') : слово('sapp.svoyaKartinka'), б.tip === 'tekst' ? '' : б.file, упр)
        if (б.tip !== 'tekst') { р.append(подтв); return р }
        const т = document.createElement('textarea'); т.className = 'pole'; т.rows = 3; т.maxLength = 400; т.value = б.tekst; т.placeholder = слово('sapp.tekstNaStartovoyDo')
        т.style.cssText = 'width:100%;margin-top:8px;resize:vertical;min-height:60px;user-select:text'
        т.onchange = () => правит({ tekst: т.value }) // по уходу из поля, а не на каждую букву: страница перерисовывается целиком
        р.append(т, подтв); return р
      })
      const добавитьСтроку = элем('div', 'parol'); добавитьСтроку.style.cssText = 'margin-top:10px;display:flex;gap:8px;flex-wrap:wrap'
      const лимит = ст.svoi.length >= 12
      const кнТекст = кнопка(слово('sapp.dobavitTekst'), () => добавить({ id: новыйId(), tip: 'tekst', tekst: слово('sapp.novyyTekst'), file: '', razmer: 'm', vyravn: 'center' }), 'glavnaya')
      const кнКарт = кнопка(слово('sapp.dobavitKartinku'), async () => {
        const р = await мост.видКартинка()
        if ('отмена' in р) return
        if ('ошибки' in р) { предупрВид.hidden = false; предупрВид.textContent = р.ошибки.join('; '); return }
        await добавить({ id: новыйId(), tip: 'kartinka', tekst: '', file: р.файл, razmer: 'm', vyravn: 'center' })
      })
      кнТекст.disabled = кнКарт.disabled = лимит
      const предупрВид = элем('div', 'pod'); предупрВид.hidden = true
      const кнРасст = кнопка(слово('sapp.rasstavitBlokiMyshyu'), async () => {
        const ок = await мост.стартНастроить()
        if (!ок) { предупрВид.hidden = false; предупрВид.textContent = слово('sapp.snachalaOtkroyStartovuyuStrani') }
      }, 'glavnaya')
      добавитьСтроку.append(кнРасст, кнТекст, кнКарт); if (лимит) добавитьСтроку.append(элем('div', 'pod', слово('sapp.maksimum12SvoihBlokov')))
      const размер = выпадашка([['s', слово('sapp.malenkie')], ['m', слово('sapp.srednie')], ['l', слово('sapp.krupnye')]], ст.razmerKart, async (v) => { ст.razmerKart = v; await сохранитьВид() })

      // Язык интерфейса. Смена перезагружает наши внутренние страницы (иначе остались бы куски старого языка) —
      // вкладки человека и сайты при этом не трогаются. На отпечаток язык интерфейса не влияет: сайтам уходит
      // язык из профиля и страны прокси.
      const язык = выпадашка([['ru', 'Русский'], ['en', 'English']], мост.язык(), async (v) => { await мост.языкЗадать(v) })

      return [
        блок(слово('sapp.yazyk'), слово('sapp.yazykHint'), строка(слово('sapp.yazykStroka'), слово('sapp.yazykStrokaHint'), язык.el)),
        блок(слово('sapp.temy'), слово('sapp.temaEtoDannyeTsveta'),
          ряд1, создание, сетка, управление, ошибка),
        редактор,
        блок(слово('sapp.shapka'), слово('sapp.blokiShapkiZnakNavigatsiya'), шапка),
        блок(слово('sapp.startovayaStranitsa'), слово('sapp.chtoPokazyvatIV'), ...строкиСтарта, добавитьСтроку, предупрВид, строка(слово('sapp.razmerKartochek'), '', размер.el)),
        блок(слово('sapp.animatsiyaFona'), '',
          строка(слово('sapp.zamedlitFon'), слово('sapp.fonEdetMedlenneeI'),
            тумблер(S.настройки.замедлитьФон, (в) => { S.настройки.замедлитьФон = в; мост.задатьНастройки({ замедлитьФон: в }) }))),
      ]
    },
  },
  // ---------------- Поведение: сон профилей ----------------
  povedenie: {
    заг: слово('sapp.povedenie'), под: () => слово('sapp.profiliIPamyat'),
    тело() {
      const с = S.настройки.сон
      const сохранить = (п) => { Object.assign(с, п); мост.задатьНастройки({ сон: п }) }
      const минуты = выпадашка([['0', слово('sleep.never')], ['15', слово('sapp.15Minut')], ['30', слово('sapp.30Minut')], ['60', слово('sleep.hour')], ['120', слово('sapp.2Chasa')], ['240', слово('sapp.4Chasa')]], String(с.минут), (v) => сохранить({ минут: +v }))
      const потолок = выпадашка([3, 5, 8, 10, 15, 20, 30].map((n) => [String(n), String(n)]), String(с.потолок), (v) => сохранить({ потолок: +v }))
      // Сон отдельных вкладок — своя настройка, не часть сна профиля: профиль бывает нужен открытым, а его десять фоновых вкладок нет
      const вкладки = выпадашка([['0', слово('sleep.never')], ['10', слово('sleep.min', { n: 10 })], ['20', слово('sleep.min', { n: 20 })], ['30', слово('sleep.min', { n: 30 })], ['60', слово('sleep.hour')], ['120', слово('sleep.hours', { n: 2 })]], String(с.вкладкиМинут ?? 30), (v) => сохранить({ вкладкиМинут: +v }))
      return [
        блок(слово('sleep.tabsTitle'), слово('sleep.tabsBody'),
          строка(слово('sleep.tabsRow'), слово('sleep.tabsHint'), вкладки.el)),
        блок(слово('sapp.sonProfiley'), слово('sapp.hranitProfileyMozhnoSkolko'),
          строка(слово('sapp.avtosonPoBezdeystviyu'), слово('sapp.profilVKotoromTy'), минуты.el),
          строка(слово('sapp.potolokZhivyhProfiley'), слово('sapp.otkroeshBolsheUsnetTot'), потолок.el)),
        блок(слово('sapp.chtoTeryaetsyaPriSne'), '', (() => { const п = элем('p', 'opis'); п.style.cssText = 'color:var(--text);margin:0'; п.textContent = слово('sapp.nezakonchennayaFormaNaStranits'); return п })()),
        блок(слово('sapp.diskovoeMesto'), слово('sapp.ogranichitRazmerKeshaOdnogo'),
          строка(слово('sapp.chistitKeshProfilyaKotoryy'), '', тумблер(с.чисткаКэша, (в) => сохранить({ чисткаКэша: в })))),
      ]
    },
  },
  // ---------------- Pro ----------------
  pro: {
    заг: 'Pro', под: () => слово('sapp.litsenziyaIVozmozhnosti'),
    тело() {
      const закрыто = () => { const s = элем('span', 'znachenie'); s.style.color = 'var(--dim-2)'; s.append(замок(), 'Pro'); return s }
      return [
        блок(слово('pro.lic.title'), слово('sapp.klyuchProveryaetsyaNaMeste')),
        // Панели ИИ здесь больше нет: она сделана и работает БЕЗ ключей API — человек логинится на самих сайтах,
        // в партиции своего профиля. Прежняя строка про «свой ключ» осталась от старого замысла и теперь врала бы.
        блок(слово('sapp.vozmozhnosti'), слово('sapp.otkryvayutsyaSPro'),
          строка(слово('pro.feat.vpn'), слово('sapp.wireguardLyubogoProvaydera'), закрыто()),
          строка(слово('chat.title'), слово('sapp.bezServerovCherezPublichnye'), закрыто())),
      ]
    },
  },
}

// ---- диалог импорта прокси
$('i-otmena').onclick = () => $('iveil').classList.remove('open')
$('iveil').addEventListener('mousedown', (e) => { if (e.target === $('iveil')) $('iveil').classList.remove('open') })
$('i-gotovo').onclick = async () => {
  const р = await мост.проксиИмпорт($('itext').value)
  $('ierr').textContent = р.ошибки.length ? слово('sapp.dobavleno', { n: р.добавлено }) + '\n' + р.ошибки.slice(0, 8).join('\n') + (р.ошибки.length > 8 ? слово('sapp.iEsche', { p1: р.ошибки.length - 8 }) : '') : ''
  $('ierr').style.whiteSpace = 'pre-line'
  if (р.добавлено) { if (!р.ошибки.length) $('iveil').classList.remove('open'); await обновить() }
}