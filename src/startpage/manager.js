// Менеджер «Все профили». Таблица ВИРТУАЛИЗИРОВАНА: на сотне профилей обычный список лагает на прокрутке, поэтому в DOM
// только видимые строки плюс запас (~25 штук), остальное — высота-распорка. Место на диске считает main по запросу и кэширует.
//
// ВЫБОР СТРОК И МАССОВЫЕ ДЕЙСТВИЯ. Выбор живёт в S.выбрано (id, а не индексы): строки виртуализированы, индекс меняется
// при фильтре и сортировке, а id — нет. «Выбрать все» выбирает ОТФИЛЬТРОВАННЫЕ: человек сначала ищет «магазины», потом
// жмёт выбрать все — он имеет в виду найденное, а не сотню профилей целиком.
// Удаление спрашивает подтверждение прямо в панели (не диалогом: в Electron модальный диалог вешает процесс).
const S = {
  данные: null, запрос: '', сортировка: 'imya', группа: '*', выбрано: new Set(), место: new Map(), запуск: 0, список: [],
  библ: [], последняя: null, подтвержу: false, массГруппа: '', массПрокси: '', массСтатус: '',
}
const ВЫСОТА = 54, ЗАПАС = 6
function отметить() { /* поля поиска ничего не отмечают */ }
const РЕЖ = { privatnost: слово('hdr.mode.privatnost'), profili: слово('hdr.mode.profili') }
const СОСТ = { aktiven: слово('man.aktiven'), zhivoy: слово('man.zhivoy'), spit: слово('man.spit') }

const размер = (б) => (б == null ? '…' : б < 1024 ? слово('man.0Kb') : б < 1048576 ? слово('man.kb', { n: Math.round(б / 1024) }) : б < 1073741824 ? слово('man.mb', { n: (б / 1048576).toFixed(1) }) : слово('man.gb', { n: (б / 1073741824).toFixed(2) }))
const давно = (мс) => {
  if (!мс) return слово('man.escheNeZahodili')
  const м = Math.round((Date.now() - мс) / 60000)
  return м < 1 ? слово('man.tolkoChto') : м < 60 ? слово('man.minNazad', { м: м }) : м < 1440 ? слово('man.chNazad', { p1: Math.round(м / 60) }) : слово('man.dnNazad', { p1: Math.round(м / 1440) })
}

function отфильтровать() {
  const q = S.запрос.trim().toLowerCase()
  let с = S.данные.строки.filter((p) => (S.группа === '*' || (S.группа === '' ? !p.gruppa : p.gruppa === S.группа)) && (!q || p.name.toLowerCase().includes(q) || p.notes.toLowerCase().includes(q)))
  if (S.сортировка === 'imya') с.sort((a, b) => a.name.localeCompare(b.name, 'ru'))
  else if (S.сортировка === 'vhod') с.sort((a, b) => b.poslednijVhod - a.poslednijVhod)
  else с.sort((a, b) => (S.место.get(b.id) ?? -1) - (S.место.get(a.id) ?? -1))
  S.список = с
}

function строкаПрофиля(p, i) {
  const р = элем('div', 'm-ryad' + (S.выбрано.has(p.id) ? ' on' : ''))
  р.style.top = i * ВЫСОТА + 'px'; р.dataset.id = p.id
  // Галочка выбора — своя кнопка, а не клик по строке: клик по строке уже значит «зайти в профиль»
  const г = элем('button', 'm-gal' + (S.выбрано.has(p.id) ? ' on' : ''))
  г.type = 'button'; г.dataset.gal = p.id
  г.setAttribute('aria-label', слово('man.pick'))
  г.setAttribute('aria-pressed', String(S.выбрано.has(p.id)))
  if (S.выбрано.has(p.id)) г.append(svg('M5 13l4 4 10-10', 14, 2))
  г.onclick = (e) => {
    e.stopPropagation()
    // Shift — выбрать всё от прошлой отметки до этой: так выбирают десяток строк, а не щёлкают по каждой
    if (e.shiftKey && S.последняя != null) {
      const a = S.список.findIndex((x) => x.id === S.последняя), b = S.список.findIndex((x) => x.id === p.id)
      if (a >= 0 && b >= 0) for (const х of S.список.slice(Math.min(a, b), Math.max(a, b) + 1)) S.выбрано.add(х.id)
    } else if (S.выбрано.has(p.id)) S.выбрано.delete(p.id)
    else S.выбрано.add(p.id)
    S.последняя = p.id
    нарисоватьСтроки(); низ()
  }
  const имя = элем('div', 'm-imya')
  const ава = оформитьАву(элем('span', 'ava'), p.metka, урлАвы(S.данные.avatarsUrl, p.avatar), 30)
  const т = элем('div'); т.style.minWidth = 0; т.append(элем('div', 'nm', p.name), элем('div', 'gr', [p.gruppa, давно(p.poslednijVhod)].filter(Boolean).join(' · ')))
  имя.append(ава, т)
  имя.onclick = () => { мост.менеджерВыбрать(p.id); О.закрытьСПлавно() } // зайти в профиль
  const сост = элем('span', 'm-sost ' + p.состояние, СОСТ[p.состояние])
  const место = элем('div', 'dim', размер(S.место.get(p.id))); место.dataset.m = p.id
  const д = элем('div', 'm-deistv')
  д.append(
    кнопка(слово('bk.s.light'), () => { мост.настройкиПрофиля(p.id) }, 'vybor'),
    ...(p.состояние === 'zhivoy' ? [кнопка(слово('man.usypit'), async () => { await мост.менеджерУснуть(p.id); await загрузить() }, 'vybor')] : []),
    кнопка(слово('man.kesh'), async (e) => { e.currentTarget.disabled = true; await мост.менеджерКэш(p.id); S.место.delete(p.id); await загрузить(); запроситьМесто() }, 'vybor'),
  )
  р.append(г, имя, элем('div', 'dim', РЕЖ[p.mode]), элем('div', 'dim', p.proxy || слово('man.bezProksi')), элем('div', 'dim', String(p.tabs || '—')), сост, место, д)
  return р
}

// Рисуем только строки в окне прокрутки (+ запас сверху и снизу)
function нарисоватьСтроки() {
  const с = $('m-svitok'), всего = S.список.length
  $('m-prostor').style.height = всего * ВЫСОТА + 'px'
  const от = Math.max(0, Math.floor(с.scrollTop / ВЫСОТА) - ЗАПАС)
  const до = Math.min(всего, Math.ceil((с.scrollTop + с.clientHeight) / ВЫСОТА) + ЗАПАС)
  const узлы = []
  for (let i = от; i < до; i++) узлы.push(строкаПрофиля(S.список[i], i))
  if (!всего) { const п = элем('div', 'm-pusto', слово('common.nothing')); п.style.position = 'absolute'; п.style.inset = '0'; узлы.push(п) }
  $('m-prostor').replaceChildren(...узлы)
  window.Полоса?.обновить($('m-svitok')) // высота распорки изменилась — ползунок пересчитывается по ПОЛНОЙ длине списка
}

// Место: сначала видимые строки, потом по кусочкам остальные (для сводки и сортировки). Кэширует main (5 минут)
let таймерМеста = null, фон = 0
function запроситьМесто() {
  clearTimeout(таймерМеста)
  таймерМеста = setTimeout(async () => {
    const с = $('m-svitok')
    const от = Math.floor(с.scrollTop / ВЫСОТА), до = Math.ceil((с.scrollTop + с.clientHeight) / ВЫСОТА)
    const видимые = S.список.slice(от, до).map((p) => p.id).filter((id) => !S.место.has(id))
    if (видимые.length) await принятьМесто(await мост.менеджерМесто(видимые))
    const мой = ++фон
    const остальные = S.данные.строки.map((p) => p.id).filter((id) => !S.место.has(id))
    for (let i = 0; i < остальные.length && мой === фон; i += 10) { await принятьМесто(await мост.менеджерМесто(остальные.slice(i, i + 10))); await new Promise((r) => setTimeout(r, 60)) }
  }, 150)
}
async function принятьМесто(р) {
  for (const [id, б] of Object.entries(р)) S.место.set(+id, б)
  for (const el of document.querySelectorAll('[data-m]')) el.textContent = размер(S.место.get(+el.dataset.m))
  низ()
  if (S.сортировка === 'mesto') { отфильтровать(); нарисоватьСтроки() }
}

function шапка() {
  const г = $('m-golova'); г.replaceChildren()
  // В первой клетке — «выбрать всё найденное»: не весь список, а то, что человек сейчас видит после поиска и фильтра
  const всеВыбраны = S.список.length > 0 && S.список.every((p) => S.выбрано.has(p.id))
  const в = элем('button', 'm-gal' + (всеВыбраны ? ' on' : ''))
  в.type = 'button'; в.id = 'm-vse'
  в.setAttribute('aria-label', слово('man.pickAll'))
  в.dataset.tip = слово('man.pickAll')
  if (всеВыбраны) в.append(svg('M5 13l4 4 10-10', 14, 2))
  в.onclick = () => {
    if (всеВыбраны) for (const p of S.список) S.выбрано.delete(p.id)
    else for (const p of S.список) S.выбрано.add(p.id)
    шапка(); нарисоватьСтроки(); низ()
  }
  const клетка = (т) => элем('div', '', т)
  г.append(в, клетка(слово('hdr.el.chip')), клетка(слово('sprof.rezhim')), клетка(слово('sapp.proksi')), клетка(слово('hotkey.group.vkladki')), клетка(слово('sapp.sostoyanie')), клетка(слово('man.mesto')), клетка(''))
}

function инструменты() {
  const и = $('m-instr'); и.replaceChildren()
  const поиск = поле(S.запрос, (v) => { S.запрос = v; обновитьСписок() }, { ширина: 220, placeholder: слово('man.poiskPoImeniI') })
  const группы = [...new Set(S.данные.строки.map((p) => p.gruppa).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'ru'))
  const г = выпадашка([['*', слово('man.vseGruppy')], ...группы.map((x) => [x, x]), ['', слово('man.bezGruppy')]], S.группа, (v) => { S.группа = v; обновитьСписок() })
  const с = выпадашка([['imya', слово('man.poImeni')], ['vhod', слово('man.poPoslednemuVhodu')], ['mesto', слово('man.poMestu')]], S.сортировка, (v) => { S.сортировка = v; обновитьСписок(); if (v === 'mesto') запроситьМесто() })
  и.append(поиск, г.el, с.el)
}

function обновитьСписок() {
  отфильтровать(); $('m-svitok').scrollTop = 0; шапка(); нарисоватьСтроки(); запроситьМесто(); низ()
}

function низ() {
  const д = S.данные, всего = д.строки.length
  const известно = д.строки.filter((p) => S.место.has(p.id))
  const сумма = известно.reduce((a, p) => a + S.место.get(p.id), 0)
  $('m-schet').textContent = слово('man.iz', { length: S.список.length, всего: всего })
  $('m-svodka').textContent = слово('man.svodka', { vsego: всего, zhivyh: д.живых, potolok: д.потолок, mesto: известно.length < всего ? слово('man.mestoPart', { summa: размер(сумма), izvestno: известно.length, vsego: всего }) : размер(сумма) })
  const к = $('m-knopki'); к.replaceChildren()
  // Итог массового действия показываем ВСЕГДА, а не только пока что-то выбрано: удаление само снимает выделение,
  // и сообщение «удалено 3, пропущено 1» пропадало вместе с панелью — ровно в тот момент, когда его надо прочитать.
  const статус = () => (S.массСтатус ? [элем('div', 'm-status', S.массСтатус)] : [])
  // Выбрано хоть что-то — панель массовых действий вместо общих кнопок: иначе человек путает «усыпить выбранные»
  // и «усыпить все», а это разные вещи
  if (S.выбрано.size) { к.append(...массовые(), ...статус()); return }
  к.append(...статус(),
    кнопка(слово('man.usypitVseKromeAktivnogo'), async (e) => { e.currentTarget.disabled = true; await мост.менеджерУснутьВсех(); await загрузить() }, 'vybor'),
    кнопка(слово('man.ochistitKeshUSpyaschih'), async (e) => { e.currentTarget.disabled = true; await мост.менеджерКэшСпящих(); S.место.clear(); await загрузить(); запроситьМесто() }, 'vybor'),
  )
}

// Панель действий над выбранными. Состояние (подтверждение удаления, открытые поля) живёт в S, а не в DOM:
// таблица перерисовывается на каждое действие, и DOM-состояние пропало бы вместе с кнопками.
function массовые() {
  const ids = () => [...S.выбрано]
  // Текст итога живёт в S и рисуется в низ(): после перерисовки этот узел уже другой
  const сказать = (т) => { S.массСтатус = т; низ() }
  const после = async (т) => { S.массСтатус = т; S.место.clear(); await загрузить(); запроситьМесто(); низ() }

  const счёт = элем('span', 'm-vybrano', слово('man.picked', { n: String(S.выбрано.size) }))
  const снять = кнопка(слово('man.unpick'), () => { S.выбрано.clear(); S.подтвержу = false; S.массСтатус = ''; шапка(); нарисоватьСтроки(); низ() }, 'vybor')
  const спать = кнопка(слово('man.sleep'), async (e) => {
    e.currentTarget.disabled = true
    const n = await мост.менеджерСонПачка(ids())
    await после(слово('man.slept', { n: String(n) }))
  }, 'vybor')

  // Группа: пустое значение — убрать группу, это нужно не реже, чем задать
  const поле_ = элем('input', 'pole'); поле_.placeholder = слово('man.groupPh'); поле_.maxLength = 40; поле_.value = S.массГруппа || ''
  поле_.oninput = () => (S.массГруппа = поле_.value)
  поле_.style.width = '150px'
  const группа = кнопка(слово('man.group'), async (e) => {
    e.currentTarget.disabled = true
    const n = await мост.менеджерГруппаПачка(ids(), S.массГруппа || '')
    S.массГруппа = ''
    await после(слово('man.grouped', { n: String(n) }))
  }, 'vybor')

  // Прокси из библиотеки: в менеджере назначаем только ссылкой на запись — пароль остаётся в библиотеке
  const вар = [['', слово('man.proxyPick')], ['0', слово('man.proxyOff')], ...S.библ.map((з) => [String(з.id), `${з.name} · ${з.host}:${з.port}`])]
  const вып = выпадашка(вар, S.массПрокси || '', (v) => (S.массПрокси = v))
  const прокси = кнопка(слово('man.proxySet'), async (e) => {
    if (S.массПрокси === '' || S.массПрокси === undefined) { сказать(слово('man.proxyPick')); return }
    e.currentTarget.disabled = true
    const р = await мост.менеджерПроксиПачка(ids(), Number(S.массПрокси))
    await после(р.живых ? слово('man.proxyDoneLive', { n: String(р.сколько), live: String(р.живых) }) : слово('man.proxyDone', { n: String(р.сколько) }))
  }, 'vybor')

  // Удаление — двумя нажатиями и с числом в надписи. Модального диалога нет намеренно: в Electron он вешает процесс
  const удалить = S.подтвержу
    ? кнопка(слово('man.delYes', { n: String(S.выбрано.size) }), async (e) => {
        e.currentTarget.disabled = true
        const р = await мост.менеджерУдалитьПачка(ids())
        S.выбрано.clear(); S.подтвержу = false
        await после(р.пропущено ? слово('man.delDoneSkip', { n: String(р.удалено), s: String(р.пропущено) }) : слово('man.delDone', { n: String(р.удалено) }))
      }, 'opasno')
    : кнопка(слово('man.del'), () => { S.подтвержу = true; низ() }, 'opasno')

  // Проверка на склейку: два профиля с одного IP для сайта — один человек, и никакой отпечаток этого не спасёт
  const проверитьIP = кнопка(слово('man.ipCheck'), async (e) => {
    e.currentTarget.disabled = true
    сказать(слово('man.ipChecking', { n: String(S.выбрано.size) }))
    const р = await мост.менеджерПроверитьIP(ids())
    S.ip = р
    сказать(итогIP(р))
    await загрузить()
  }, 'vybor')

  return [счёт, спать, поле_, группа, вып.el, прокси, проверитьIP, удалить, снять]
}

// Разбор проверки IP: нас интересует не «работает ли прокси», а СОВПАДАЮТ ли адреса у разных профилей
function итогIP(р) {
  const записи = Object.entries(р)
  const имя = (id) => (S.данные.строки.find((p) => p.id === +id)?.name) || ('#' + id)
  const сломаны = записи.filter(([, з]) => !з.ok)
  const поIP = new Map()
  for (const [id, з] of записи) if (з.ok && з.ip) { if (!поIP.has(з.ip)) поIP.set(з.ip, []); поIP.get(з.ip).push(имя(id)) }
  const склейки = [...поIP.entries()].filter(([, кто]) => кто.length > 1)
  const части = []
  if (склейки.length) части.push(слово('man.ipSame', { list: склейки.map(([ip, кто]) => `${ip}: ${кто.join(', ')}`).join(' · ') }))
  else if (поIP.size) части.push(слово('man.ipAllDiff', { n: String(поIP.size) }))
  const безПрокси = записи.filter(([, з]) => з.безПрокси)
  if (безПрокси.length > 1) части.push(слово('man.ipNoProxy', { n: String(безПрокси.length) }))
  if (сломаны.length) части.push(слово('man.ipFail', { n: String(сломаны.length), err: сломаны[0][1].ошибка || '' }))
  return части.join(' — ')
}

async function загрузить() {
  S.данные = await мост.менеджерДанные()
  S.библ = await мост.проксиСписок() // для массового назначения прокси
  S.выбрано = new Set([...S.выбрано].filter((id) => S.данные.строки.some((p) => p.id === id)))
  if (!S.выбрано.size) S.подтвержу = false // профили сменились — подтверждение удаления сбрасываем
  отфильтровать(); инструменты(); шапка(); нарисоватьСтроки(); низ()
}

$('m-svitok').addEventListener('scroll', () => { requestAnimationFrame(нарисоватьСтроки); запроситьМесто() }, { passive: true })

const О = оверлей({
  async запуск() {
    S.запрос = ''; S.группа = '*'; S.выбрано.clear(); S.место.clear()
    S.подтвержу = false; S.массСтатус = ''; S.массГруппа = ''; S.массПрокси = ''; S.последняя = null
    await document.fonts.load('700 100px Unbounded', 'S')
    await загрузить()
    $('m-svitok').scrollTop = 0
    запроситьМесто()
  },
  закрытьВерхний() { return false },
})

// Профиль создали или удалили (в этом окне или в другом) — таблица перечитывается сразу, без закрытия и открытия менеджера
мост?.наПрофили?.(() => { if (S.данные) загрузить() })
