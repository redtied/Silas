// Раздел «Резервные копии». Две разные копии (см. main/backup.ts): мелкая «Настройки» по расписанию и полная с данными сайтов — только по кнопке,
// с размером ДО начала и ТОЛЬКО с паролем (в ней куки = вход во все аккаунты). Восстановление: выбрал файл → видно, что внутри → подтвердил.
const байтыТекстом = (б) => (б < 1024 ? слово('scopy.text', { б: б, p1: слово('dl.u.b') }) : б < 1048576 ? `${(б / 1024).toFixed(0)} ${слово('dl.u.kb')}` : б < 1073741824 ? `${(б / 1048576).toFixed(1)} ${слово('dl.u.mb')}` : `${(б / 1073741824).toFixed(2)} ${слово('dl.u.gb')}`)
const датаТекстом = (мс) => new Date(мс).toLocaleString(undefined, { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })

const РАЗДЕЛ_КОПИИ = {
  заг: слово('bk.title'), под: () => слово('bk.sub'),
  async готовить() { S.копии = await мост.копииДанные(); if (!S.восст) S.восст = null },
  тело() {
    const д = S.копии
    if (!д) return [блок('', слово('bk.locked'))]
    const сост = (ключ) => (S.копииСост && S.копииСост.ключ === ключ ? S.копииСост : null)
    const статус = (ключ) => { const с = сост(ключ); const e = элем('div', 'status', с ? с.текст : ''); if (с?.плохо) e.style.color = 'var(--danger)'; return e }
    const поставить = (ключ, текст, плохо = false) => { S.копииСост = { ключ, текст, плохо }; обновить() }

    // ---- мелкая копия
    const авто = тумблер(д.копии.авто, async (в) => { await мост.копииЗадать({ авто: в }) })
    const хранить = выпадашка([['3', '3'], ['7', '7'], ['14', '14'], ['30', '30']], String(д.копии.хранить), async (v) => { await мост.копииЗадать({ хранить: +v }) })
    const папка = элем('div', 'znachenie', д.папка); папка.style.cssText = 'max-width:320px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'; папка.dataset.tip = д.папка
    const выбратьПапку = кнопка(слово('bk.pickFolder'), async () => { if (await мост.копииПапка()) await обновить() }, 'vybor')
    const лёгкая = кнопка(слово('bk.makeNow'), async (e) => {
      e.currentTarget.disabled = true; поставить('light', слово('bk.working'))
      const р = await мост.копииЛёгкая()
      S.копииСост = 'ошибка' in р ? { ключ: 'light', текст: р.ошибка, плохо: true } : { ключ: 'light', текст: слово('bk.done', { size: байтыТекстом(р.байт), path: р.путь }) }
      await обновить()
    }, 'glavnaya')
    const последняя = д.копии.последняя ? слово('bk.last', { date: датаТекстом(д.копии.последняя) }) : слово('bk.never')

    // ---- полная копия: только с паролем
    const п1 = поле('', () => { сверить() }, { ширина: 220, тип: 'password', placeholder: слово('bk.password') })
    const п2 = поле('', () => { сверить() }, { ширина: 220, тип: 'password', placeholder: слово('bk.password2') })
    const полная = кнопка(слово('bk.makeFull'), async (e) => {
      e.currentTarget.disabled = true; поставить('full', слово('bk.workingFull'))
      const р = await мост.копииПолная(п1.value)
      S.копииСост = 'ошибка' in р ? { ключ: 'full', текст: р.ошибка, плохо: true } : { ключ: 'full', текст: слово('bk.done', { size: байтыТекстом(р.байт), path: р.путь }) + (р.пропущено ? ' ' + слово('bk.skipped', { n: р.пропущено }) : '') }
      await обновить()
    }, 'glavnaya')
    const подсказкаПароля = элем('div', 'status')
    function сверить() {
      const ок = п1.value.length >= 8 && п1.value === п2.value
      полная.disabled = !ок
      подсказкаПароля.textContent = !п1.value ? '' : п1.value.length < 8 ? слово('bk.pw.short') : п1.value !== п2.value ? слово('bk.pw.mismatch') : ''
    }
    полная.disabled = true

    // ---- восстановление
    const в = S.восст
    let восстановление
    if (!в) {
      восстановление = [строка(слово('bk.restore'), слово('bk.restoreHint'), кнопка(слово('bk.pickFile'), async () => {
        const р = await мост.копииВыбрать(); if (!р) return
        if ('ошибка' in р) { поставить('restore', р.ошибка, true); return }
        S.восст = р; S.копииСост = null; await обновить()
      }, 'vybor')), статус('restore')]
    } else {
      const пароль = в.зашифрована ? поле('', () => {}, { ширина: 220, тип: 'password', placeholder: слово('bk.password') }) : null
      const ош = элем('div', 'status'); ош.style.color = 'var(--danger)'
      const ряд = (имя, знач) => строка(имя, '', элем('div', 'znachenie', знач))
      восстановление = [
        ряд(слово('bk.s.type'), в.тип === 'polnaya' ? слово('bk.s.full') : слово('bk.s.light')), ряд(слово('bk.s.date'), датаТекстом(в.создана)), ряд(слово('bk.s.profiles'), String(в.профилей)),
        ряд(слово('bk.s.sites'), в.сДанными ? слово('bk.yes') : слово('bk.no')), ряд(слово('bk.s.size'), байтыТекстом(в.байт)),
        пароль ? строка(слово('bk.password'), '', пароль) : null,
        элем('p', 'opis', слово('bk.restoreWarn')), ош,
        строка('', '', кнопка(слово('common.cancel'), async () => { S.восст = null; await обновить() }, 'vybor'), кнопка(слово('bk.restoreGo'), async (e) => {
          e.currentTarget.disabled = true
          const р = await мост.копииВосстановить(в.путь, пароль?.value)
          if ('ошибка' in р) { ош.textContent = р.ошибка; e.currentTarget.disabled = false; return }
          ош.style.color = 'var(--text)'; ош.textContent = слово('bk.restarting')
        }, 'opasnaya')),
      ]
    }

    return [
      блок(слово('bk.light'), слово('bk.lightHint'),
        строка(слово('bk.auto'), последняя, авто), строка(слово('bk.keep'), '', хранить.el),
        строка(слово('bk.folder'), слово('bk.folderHint'), папка, выбратьПапку),
        строка(слово('bk.makeNow'), слово('bk.size', { size: байтыТекстом(д.оценка.настройки.байт) }), лёгкая), статус('light')),
      блок(слово('bk.full'), слово('bk.fullHint'),
        строка(слово('bk.fullSize'), слово('bk.fullSizeHint'), элем('div', 'znachenie', байтыТекстом(д.оценка.полная.байт))),
        строка(слово('bk.password'), слово('bk.pwWhy'), п1), строка(слово('bk.password2'), '', п2), подсказкаПароля,
        строка('', '', полная), статус('full')),
      блок(слово('bk.restoreBlock'), '', ...восстановление),
    ]
  },
}
