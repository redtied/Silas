// Раздел «Аккаунт» общих настроек: номер Silas, тариф, место под ключ Pro, смена номера, выход (plan.md 8б).
// Номер на странице появляется только по «Показать» и исчезает по «Скрыть»; копирование и запись в файл делает main, страница номер в
// буфер и на диск не пишет. Смена номера — те же четыре шага, что и при первом запуске: сначала предупреждение, потом новый номер,
// потом последние четыре цифры; старый остаётся в силе, пока новый не подтверждён.
const ТОЧКИ = '•••• •••• •••• ••••'
const ШАРИК_ГЛАЗ = 'M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12zM12 9.2a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6z'
const РАЗДЕЛ_АККАУНТ = {
  заг: слово('acc.set.title'), под: () => слово('acc.set.sub'),
  async готовить() {
    S.лиц = await мост.proЛицензия() // тариф считает лицензия (main/license.ts), а не аккаунт
    S.silas = await мост.silasСостояние() // номер и режим замены сбрасывает открыть() в settings.js: обновить() вызывает готовить() на каждую перерисовку
    // Список устройств отвечает СРАЗУ тем, что известно, и обновляется фоном: ждать тут сеть нельзя — раздел
    // рисуется только после готовить(), а слой настроек снимается, если страница молчит дольше трёх секунд.
    try { S.устройства = await мост.устройства() } catch { S.устройства = null }
    // Свежий список пришёл с релеев — перерисоваться. Подписываемся один раз на жизнь страницы
    if (!S.устрПодписка) { S.устрПодписка = true; мост.наУстройства(async () => { if (S.раздел === 'akkaunt') await обновить() }) }
  },
  тело() {
    const а = S.silas
    const группами = (н) => н.replace(/(\d{4})(?=\d)/g, '$1 ')
    const мойЦвет = 'font-variant-numeric:tabular-nums;letter-spacing:.06em'
    const дата = (мс) => new Date(мс).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })
    const подсказка = (кн, текст, исходный) => { кн.textContent = текст; setTimeout(() => { кн.textContent = исходный }, 1500) }
    const копировать = (что) => кнопка(слово('acc.new.copy'), async (e) => { await мост.silasСкопировать(что); подсказка(e.currentTarget, слово('acc.new.copied'), слово('acc.new.copy')) }, 'vybor')
    const вФайл = (что) => кнопка(слово('acc.new.save'), async (e) => { if (await мост.silasВФайл(что) === 'ok') подсказка(e.currentTarget, слово('acc.new.saved'), слово('acc.new.save')) }, 'vybor')

    // ---- смена номера: предупреждение → новый номер + четыре цифры
    if (S.замена === 'warn') {
      return [блок(слово('acc.replace.title'), слово('acc.replace.body'), строка('', '',
        кнопка(слово('acc.back'), () => { S.замена = null; обновить() }, 'vybor'),
        кнопка(слово('acc.replace.go'), async () => { S.замена = { номер: await мост.silasСоздать() }; обновить() }, 'opasnaya')))]
    }
    if (S.замена && S.замена.номер) {
      const н = элем('div', 'znachenie', группами(S.замена.номер)); н.style.cssText = мойЦвет + ';font-size: var(--fs-20);user-select:text'
      const err = элем('div', 'status'); err.style.color = 'var(--danger)'
      const вв = элем('input', 'pole'); вв.inputMode = 'numeric'; вв.maxLength = 4; вв.placeholder = '0000'; вв.style.cssText = 'width:92px;text-align:center;' + мойЦвет; вв.spellcheck = false; вв.autocomplete = 'off'
      const дальше = кнопка(слово('acc.new.go'), async () => {
        const р = await мост.silasПодтвердить(вв.value)
        if ('ошибка' in р) { err.textContent = слово('acc.err.' + р.ошибка, { s: р.подождать ?? 0 }); вв.select(); return }
        S.замена = null; await обновить()
      }, 'glavnaya'); дальше.disabled = true
      вв.addEventListener('input', () => { вв.value = вв.value.replace(/\D/g, '').slice(0, 4); err.textContent = ''; дальше.disabled = вв.value.length !== 4 })
      вв.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !дальше.disabled) дальше.click() })
      return [блок(слово('acc.new.title'), слово('acc.new.warn'),
        строка('', '', н, копировать('novyj'), вФайл('novyj')),
        строка(слово('acc.new.ask'), '', вв), err,
        строка('', '', кнопка(слово('acc.back'), () => { S.замена = null; обновить() }, 'vybor'), дальше))]
    }

    // ---- обычный вид
    const н = элем('div', 'znachenie', S.номерВиден ? группами(S.номерВиден) : ТОЧКИ); н.style.cssText = мойЦвет + ';font-size: var(--fs-16);min-width:190px' + (S.номерВиден ? ';user-select:text' : '')
    const глаз = кнопка('', async (e) => {
      S.номерВиден = S.номерВиден ? null : await мост.silasНомер()
      await обновить()
    }, 'vybor'); глаз.prepend(svg(ШАРИК_ГЛАЗ, 14, 1.7)); глаз.append(' ' + (S.номерВиден ? слово('acc.set.hide') : слово('acc.set.show'))); глаз.style.cssText = 'display:inline-flex;align-items:center;gap:6px'
    const правая = элем('div', 'parol'); правая.append(н, глаз, копировать('tekushchij'), вФайл('tekushchij'))
    правая.style.flexWrap = 'wrap'

    // Ввод ключа и покупка живут в разделе Pro (sections-pro.js): здесь только дорога туда, чтобы не держать два поля под один ключ
    const ключ = кнопка(слово('acc.set.keyGo'), () => открыть('pro'), 'vybor')

    // ---- устройства аккаунта ----
    // Это УЧЁТ, а не замок, и так и написано: сервера проверки нет, код открыт. Защищает от «номер дал знакомому»,
    // а не от того, кто правит исходники. Список лежит на релеях Nostr под ключом, выведенным из номера.
    const у = S.устройства
    const когда = (мс) => (мс ? new Date(мс).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—')
    const блокУстройств = (() => {
      const статус = элем('div', 'status', S.устрСтатус || '')
      if (!у) return блок(слово('devs.title'), слово('devs.body'), элем('div', 'pusto', слово('devs.noLink')))
      // Список ещё читается с релеев: показываем это словами, а не пустотой, и не держим открытие настроек
      if (у.идёт && !у.список.length) return блок(слово('devs.title'), слово('devs.body'), элем('div', 'pusto', слово('devs.loading')))
      const строки = у.список.map((д) => {
        const правая = элем('div', 'parol'); правая.style.flexWrap = 'wrap'
        if (д.это) {
          // Своё устройство можно подписать: в списке из пяти «DESKTOP-4F2K» не говорит ничего
          const поле = элем('input', 'pole'); поле.style.width = '160px'; поле.spellcheck = false; поле.autocomplete = 'off'
          поле.value = S.устрИмя !== undefined ? S.устрИмя : д.имя
          поле.oninput = () => (S.устрИмя = поле.value)
          правая.append(поле, кнопка(слово('devs.rename'), async () => {
            await мост.устройствоИмя(S.устрИмя !== undefined ? S.устрИмя : д.имя)
            S.устрИмя = undefined
            S.устрСтатус = слово('devs.renamed')
            await обновить()
          }, 'vybor'))
        } else {
          правая.append(кнопка(слово('devs.kick'), async () => {
            const р = await мост.устройствоВыгнать(д.ид)
            S.устрСтатус = р && р.ok ? слово('devs.kicked') : слово((р && р.ошибка) || 'devs.notSaved')
            await обновить()
          }, 'opasno'))
        }
        return строка(д.имя || слово('devs.noName'), слово('sacc.text', { ос: д.ос, p1: слово('devs.seen'), p2: когда(д.видел), p3: д.это ? ' · ' + слово('devs.this') : '' }), правая)
      })
      return блок(слово('devs.title'), слово('devs.body'),
        строка(слово('devs.count'), слово('devs.countHint'), элем('div', 'znachenie' + (у.список.length >= у.предел ? ' beda' : ''), слово('sacc.text2', { length: у.список.length, предел: у.предел }))),
        ...(строки.length ? строки : [элем('div', 'pusto', слово('devs.empty'))]),
        статус)
    })()

    return [
      блок('', слово('acc.set.honest'),
        строка(слово('acc.set.number'), слово('acc.set.numberHint'), правая),
        строка(слово('acc.set.status'), '', элем('div', 'znachenie', S.лиц.статус === 'pro' ? слово('acc.set.proUntil', { date: дата(S.лиц.до) }) : S.лиц.статус === 'istek' ? слово('pro.lic.was', { date: дата(S.лиц.до) }) : слово('acc.set.free'))),
        строка(слово('acc.set.key'), слово('acc.set.keyHint'), ключ)),
      блокУстройств,
      блок('', '', строка(слово('acc.set.change'), слово('acc.set.changeHint'), кнопка(слово('acc.set.change'), () => { S.замена = 'warn'; обновить() }, 'opasno'))),
      блок('', '', строка(слово('acc.set.out'), слово('acc.set.outHint'), кнопка(слово('acc.set.out'), async () => { await мост.silasВыйти() }, 'opasno'))),
    ]
  },
}
