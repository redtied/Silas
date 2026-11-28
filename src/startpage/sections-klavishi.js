// Раздел «Горячие клавиши»: список с ПЕРЕНАЗНАЧЕНИЕМ. Таблицу сочетаний и переопределения хранит main (hotkeys.ts); контракт моста:
//   мост.клавиши() → [{ ид, группа, имя, сочетание, заводское, своё }]
//   мост.клавишуЗадать(ид, сочетание | null) → { ok: true } | { ошибка: 'zanyato', кем: ид } | { ошибка: 'nelzya' };  null — вернуть заводское
//   мост.клавишиСброс() → всё к заводским
// Сочетание — строка ФИЗИЧЕСКИХ кодов («Ctrl+Shift+KeyT», «Ctrl+Digit1», «Alt+ArrowLeft»), не символов: на русской раскладке Ctrl+Е — тот же Ctrl+T.
// Пока моста нет (feature-detect по мост.клавиши), экран работает на заглушке в памяти с теми же правилами — изменения тогда не сохраняются.
// «Снять сочетание» (Backspace) в контракте отдельно не описано: шлём пустую строку '' — согласовать с main (см. отчёт).
const СТРЕЛКИ = { ArrowLeft: 'M15 6l-6 6 6 6', ArrowRight: 'm9 6 6 6-6 6', ArrowUp: 'M6 15l6-6 6 6', ArrowDown: 'M6 9l6 6 6-6' }
// Digit1to9 и Wheel — псевдокоды для нередактируемых строк (main/hotkeys.ts, ФИКСИРОВАННЫЕ): таких клавиш нет, а показать надо
const ПОДПИСИ_КОДОВ = { Escape: 'Esc', PageUp: 'PgUp', PageDown: 'PgDn', Minus: '−', Equal: '+', NumpadAdd: '+', NumpadSubtract: '−', Backquote: '`', Comma: ',', Period: '.', Slash: '/', Backspace: '⌫', Space: 'Space', Digit1to9: '1…9', Wheel: 'колесо', Enter: 'Enter' }
const МОДИФИКАТОРЫ = ['Ctrl', 'Shift', 'Alt']

// ---------- заглушка (пока main не отдал мост) ----------
const ЗАВОДСКИЕ_ЗАГЛУШКИ = [
  ['kb.g.tabs', 'kb.newTab', 'Ctrl+KeyT'], ['kb.g.tabs', 'kb.closeTab', 'Ctrl+KeyW'], ['kb.g.tabs', 'kb.reopenTab', 'Ctrl+Shift+KeyT'], ['kb.g.tabs', 'kb.nextTab', 'Ctrl+Tab'], ['kb.g.tabs', 'kb.prevTab', 'Ctrl+Shift+Tab'],
  ...Array.from({ length: 8 }, (_, i) => ['kb.g.tabs', 'kb.tabN', `Ctrl+Digit${i + 1}`]), ['kb.g.tabs', 'kb.lastTab', 'Ctrl+Digit9'],
  ['kb.g.nav', 'kb.back', 'Alt+ArrowLeft'], ['kb.g.nav', 'kb.forward', 'Alt+ArrowRight'], ['kb.g.nav', 'kb.reload', 'Ctrl+KeyR'], ['kb.g.nav', 'kb.hardReload', 'Ctrl+Shift+KeyR'], ['kb.g.nav', 'kb.stop', 'Escape'], ['kb.g.nav', 'kb.address', 'Ctrl+KeyL'],
  ['kb.g.find', 'kb.find', 'Ctrl+KeyF'], ['kb.g.zoom', 'kb.zoomIn', 'Ctrl+Equal'], ['kb.g.zoom', 'kb.zoomOut', 'Ctrl+Minus'], ['kb.g.zoom', 'kb.zoomReset', 'Ctrl+Digit0'], ['kb.g.downloads', 'kb.downloads', 'Ctrl+KeyJ'],
]
function заглушкаМоста() {
  const строки = ЗАВОДСКИЕ_ЗАГЛУШКИ.map(([группа, имя, з], i) => ({ ид: 'stub' + i, группа, имя, сочетание: з, заводское: з, своё: false, фикс: false }))
  return {
    заглушка: true,
    клавиши: async () => строки.map((с) => ({ ...с })),
    клавишуЗадать: async (ид, с) => {
      const р = строки.find((x) => x.ид === ид); if (!р) return { ошибка: 'nelzya' }
      const новое = с === null ? р.заводское : с
      const кто = новое && строки.find((x) => x.ид !== ид && x.сочетание === новое)
      if (кто) return { ошибка: 'zanyato', кем: кто.ид }
      р.сочетание = новое; р.своё = новое !== р.заводское; return { ok: true }
    },
    клавишиСброс: async () => { for (const р of строки) { р.сочетание = р.заводское; р.своё = false } },
  }
}
const ИСТОЧНИК = () => (typeof мост.клавиши === 'function' ? мост : (S.клЗаглушка ??= заглушкаМоста()))

// ---------- что можно назначать ----------
// Возвращает ключ словаря с причиной отказа или '' (можно). main проверяет то же самое сам; это нужно, чтобы сказать человеку до обращения к нему.
function почемуНельзя(с) {
  const ч = с.split('+'), код = ч[ч.length - 1], мод = new Set(ч.slice(0, -1))
  if (мод.has('Meta') || мод.has('Win')) return 'kb.no.system'
  const ф = /^F([1-9]|1[0-2])$/.test(код)
  if (!мод.has('Ctrl') && !мод.has('Alt') && !ф) return 'kb.no.bare' // одиночная клавиша и Shift+клавиша — это набор текста
  if (мод.has('Alt') && !мод.has('Ctrl') && !мод.has('Shift') && код === 'F4') return 'kb.no.system'
  if (мод.has('Ctrl') && мод.has('Alt') && (код === 'Delete' || код === 'Backspace')) return 'kb.no.system'
  if (мод.has('Ctrl') && мод.has('Shift') && код === 'Escape') return 'kb.no.system'
  if (мод.has('Alt') && !мод.has('Ctrl') && (код === 'Tab' || код === 'Escape')) return 'kb.no.system'
  if (мод.has('Ctrl') && !мод.has('Alt') && !мод.has('Shift') && ['KeyC', 'KeyV', 'KeyX', 'KeyA', 'KeyZ', 'KeyY'].includes(код)) return 'kb.no.edit' // нужны полям ввода
  return ''
}
function изСобытия(e) {
  if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return null // одна клавиша-модификатор — ещё не сочетание
  const ч = []
  if (e.metaKey) ч.push('Meta'); if (e.ctrlKey) ч.push('Ctrl'); if (e.altKey) ч.push('Alt'); if (e.shiftKey) ч.push('Shift')
  return [...ч, e.code].join('+')
}
function клавиша(т) {
  const k = элем('kbd', 'klavisha')
  if (СТРЕЛКИ[т]) { k.append(svg(СТРЕЛКИ[т], 12, 2.2)); k.setAttribute('aria-label', т) }
  else k.textContent = МОДИФИКАТОРЫ.includes(т) || т === 'Meta' ? (т === 'Meta' ? 'Win' : т) : /^Key[A-Z]$/.test(т) ? т.slice(3) : /^Digit\d$/.test(т) ? т.slice(5) : /^Numpad\d$/.test(т) ? 'Num ' + т.slice(6) : ПОДПИСИ_КОДОВ[т] ?? т
  return k
}
const показатьСочетание = (с) => { const р = элем('span', 'klavishi-ryad'); (с ? с.split('+') : []).forEach((т) => р.append(клавиша(т))); return р }

// ---------- экран ----------
const РАЗДЕЛ_КЛАВИШИ = {
  заг: слово('kb.title'), под: () => слово('kb.sub'),
  async готовить() { S.клСтроки = await ИСТОЧНИК().клавиши() },
  тело() {
    const источник = ИСТОЧНИК(); let строки = S.клСтроки || []
    const имя = (ид) => { const с = строки.find((x) => x.ид === ид); return с ? слово(с.имя) : ид }
    const поиск = элем('input', 'pole'); поиск.placeholder = слово('kb.search'); поиск.value = S.клЗапрос || ''; поиск.style.cssText = 'width:100%;margin-bottom:6px'; поиск.spellcheck = false
    const список = элем('div'), низ = элем('div')
    let ловит = null, ловитИд = null // ловитИд — строка в режиме «нажми сочетание»; ловит — её живые узлы, обновляются при каждой отрисовке
    const обновитьДанные = async () => { S.клСтроки = строки = await источник.клавиши(); рисовать() }
    function закончитьЛовлю() { if (!ловитИд) return; document.removeEventListener('keydown', нажато, true); ловит = null; ловитИд = null; S.клавишиЛовит = null }
    // Esc отменяет, Backspace снимает, остальное — кандидат: показываем СРАЗУ, проверяем, говорим что занято и чем
    async function нажато(e) {
      e.preventDefault(); e.stopPropagation()
      if (!ловит) return
      const б = !e.ctrlKey && !e.altKey && !e.shiftKey && !e.metaKey
      if (e.key === 'Escape' && б) { закончитьЛовлю(); рисовать(); return }
      if (e.key === 'Backspace' && б) { закончитьЛовлю(); await источник.клавишуЗадать(ловит?.ид ?? S.клЦель, ''); await обновитьДанные(); return }
      const с = изСобытия(e)
      if (!с) { ловит.ячейка.replaceChildren(показатьСочетание([e.ctrlKey && 'Ctrl', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean).join('+'))); return }
      const ид = ловит.ид
      ловит.ячейка.replaceChildren(показатьСочетание(с)) // нажатое видно сразу, до сохранения
      const запрет = почемуНельзя(с)
      if (запрет) { ловит.сообщение.textContent = слово(запрет); ловит.сообщение.style.color = 'var(--danger)'; return }
      const р = await источник.клавишуЗадать(ид, с)
      if (р.ok) { закончитьЛовлю(); await обновитьДанные(); return }
      if (р.ошибка === 'zanyato') {
        const кем = р.кем
        ловит.сообщение.style.color = 'var(--text)'; ловит.сообщение.replaceChildren(слово('kb.taken', { name: имя(кем) }), ' ')
        ловит.сообщение.append(кнопка(слово('kb.take'), async () => {
          закончитьЛовлю(); await источник.клавишуЗадать(кем, ''); await источник.клавишуЗадать(ид, с); await обновитьДанные()
        }, 'vybor'))
        return
      }
      ловит.сообщение.textContent = слово('kb.no.system'); ловит.сообщение.style.color = 'var(--danger)'
    }
    function рисовать() {
      список.replaceChildren(); низ.replaceChildren(); ловит = null
      const з = (S.клЗапрос || '').trim().toLowerCase()
      let есть = false
      const группы = [...new Set(строки.map((р) => р.группа))]
      for (const г of группы) {
        const видимые = строки.filter((р) => р.группа === г && (!з || слово(р.имя).toLowerCase().includes(з) || (р.сочетание || '').toLowerCase().includes(з)))
        if (!видимые.length) continue
        есть = true
        список.append(блок(слово(г), '', ...видимые.map((р) => {
          const ячейка = элем('div', 'klavishi'), сообщение = элем('div', 'status')
          ячейка.append(показатьСочетание(р.сочетание))
          // Нередактируемая строка: показываем наравне с остальными, но без ловли, без «вернуть» и без курсора-руки.
          // Таких ровно столько, сколько стоит в коде намертво (номер вкладки в самой клавише, Esc по обстановке, колесо).
          if (р.фикс) {
            const упр = элем('div', 'klavishi-upr'); упр.append(ячейка)
            const ряд = строка(слово(р.имя), слово('kb.fixed'), упр)
            ряд.classList.add('klavishi-stroka', 'fiks')
            const обёртка = элем('div', 'klavishi-obertka'); обёртка.append(ряд); return обёртка
          }
          // слот «вернуть заводское» есть всегда (прячется visibility), чтобы строка не меняла ширину и высоту при смене состояния
          const вернуть = элем('button', 'vernut'); вернуть.type = 'button'; вернуть.setAttribute('aria-label', слово('common.reset')); вернуть.dataset.tip = слово('common.reset')
          вернуть.append(svg(ИКОНА.вернуть, 14, 2)); вернуть.classList.toggle('skryt', !р.своё); вернуть.tabIndex = р.своё ? 0 : -1
          вернуть.onclick = async (e) => { e.stopPropagation(); await источник.клавишуЗадать(р.ид, null); await обновитьДанные() }
          const упр = элем('div', 'klavishi-upr'); упр.append(ячейка, вернуть)
          const ряд = строка(слово(р.имя), '', упр)
          ряд.classList.add('klavishi-stroka'); if (р.фикс) ряд.classList.add('fiks'); else { ряд.tabIndex = 0; ряд.setAttribute('role', 'button') } // «фикс» — переназначению не подлежит: только показываем
          if (ловитИд === р.ид) { ряд.classList.add('lovit'); ячейка.replaceChildren(элем('span', 'klavishi-ili', слово('kb.capture'))); сообщение.textContent = слово('kb.captureHint'); ловит = { ид: р.ид, ячейка, сообщение } }
          const запустить = () => { if (ловитИд === р.ид) return; закончитьЛовлю(); ловитИд = р.ид; S.клЦель = р.ид; S.клавишиЛовит = () => { закончитьЛовлю(); рисовать() }; document.addEventListener('keydown', нажато, true); рисовать() }
          if (!р.фикс) ряд.addEventListener('click', (e) => { if (e.target.closest('button')) return; запустить() })
          if (!р.фикс) ряд.addEventListener('keydown', (e) => { if (!ловит && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); запустить() } })
          const обёртка = элем('div', 'klavishi-obertka'); обёртка.append(ряд, сообщение); return обёртка
        })))
      }
      if (!есть) список.append(элем('div', 'pusto', слово('common.nothing')))
      const изменено = строки.some((р) => р.своё && !р.фикс)
      const сбросить = кнопка(слово('kb.resetAll'), async () => { закончитьЛовлю(); await источник.клавишиСброс(); await обновитьДанные() }, 'vybor'); сбросить.disabled = !изменено
      низ.append(строка('', '', сбросить))
    }
    поиск.addEventListener('input', () => { S.клЗапрос = поиск.value; закончитьЛовлю(); рисовать() })
    рисовать()
    return [блок('', слово('kb.hintEdit') + (источник.заглушка ? ' ' + слово('kb.stub') : ''), поиск), список, низ]
  },
}
