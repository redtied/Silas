// Раздел «Pro» общих настроек: состояние лицензии, ввод ключа и покупка (plan.md 8, 8в). Отдельный файл: подключается одной
// строкой в settings.html после sections-app.js и занимает место раздела pro (последняя строка этого файла).
//
// Страница ничего не решает и ничего не знает: ключ проверяет main, заявку хранит main, в буфер кладёт main. Сюда приходит готовый
// вывод. Причина простая — страницу можно подменить, а main нет.
//
// В сеть раздел сам не ходит: пока человек не нажал «Выбрать способ оплаты», к серверу покупки не уходит ни одного запроса. Открыл
// настройки посмотреть — никто об этом не узнал. Исключение одно: уже созданная заявка, её состояние спрашиваем раз в минуту,
// пока раздел на экране.
{ const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = 'pro.css'; document.head.append(l) }

const PRO = { лиц: null, пок: null, меню: null, тариф: '', способ: '', ввод: '', итог: null, сеть: '', занят: false, отмена: false, таймер: 0, тик: 0, осталось: null }
const PRO_ИКОНА = { копия: 'M9 9h11v11H9zM5 15V4h11', вставка: 'M8 5h8v3H8zM6 6.5H5v14h14v-14h-1M12 11v6M9 14l3 3 3-3' }

const proДата = (мс) => new Date(мс).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })
const proМомент = (мс) => new Date(мс).toLocaleString(undefined, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })
const proОсталось = (до) => { const м = Math.max(0, Math.floor((до - Date.now()) / 60000)); return слово('pro.ord.left', { h: Math.floor(м / 60), m: м % 60 }) }
const proЖдём = (з) => !!з && (з.статус === 'zhdet' || з.статус === 'oplachena' || з.статус === 'prosrochena')

// Раз в полминуты обновляем «осталось» на месте (без перерисовки: она заново проиграла бы вход блоков), раз в минуту спрашиваем
// заявку. Перерисовка — только когда что-то действительно изменилось. Оверлей закрыт или открыт другой раздел — молчим.
function proТик() {
  if (S.раздел !== 'pro' || document.hidden) return
  const з = PRO.пок && PRO.пок.заявка
  if (PRO.осталось && з) PRO.осталось.textContent = proОсталось(з.до)
  if (++PRO.тик % 2 === 0 && proЖдём(з) && !PRO.занят) void proСпросить(false)
}
async function proСпросить(явно) {
  const было = PRO.пок && PRO.пок.заявка ? PRO.пок.заявка.статус : ''
  if (явно) { PRO.занят = true; await обновить() }
  const п = await мост.proПроверить()
  PRO.занят = false
  // Фоновый опрос об ошибке связи молчит: человек ничего не нажимал, а «нет связи» раз в минуту — это шум. Явная проверка говорит.
  const сеть = явно ? п.ошибка || '' : PRO.сеть
  const стало = п.заявка ? п.заявка.статус : ''
  if (S.раздел !== 'pro') return
  if (явно || стало !== было || сеть !== PRO.сеть) { PRO.сеть = сеть; await обновить() }
}

function proКопия(что, подпись) {
  const b = кнопка('', async () => {
    if (!(await мост.proСкопировать(что))) return
    т.textContent = слово('pro.ord.copied'); setTimeout(() => { т.textContent = подпись }, 1500)
  }, 'vybor')
  const т = элем('span', '', подпись)
  b.append(svg(PRO_ИКОНА.копия, 13, 1.7), т)
  return b
}

// QR адреса: матрицу посчитал main, здесь только рисуем одним контуром. Картинок извне нет и быть не может (CSP: img-src без сети)
function proQr(строки) {
  const n = строки.length, обёртка = элем('div', 'pro-qr')
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  let d = ''
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (строки[r][c] === '1') d += `M${c} ${r}h1v1h-1z`
  s.setAttribute('viewBox', `0 0 ${n} ${n}`); s.setAttribute('shape-rendering', 'crispEdges'); s.setAttribute('role', 'img'); s.setAttribute('aria-label', слово('pro.ord.qr'))
  p.setAttribute('d', d); p.setAttribute('fill', 'currentColor'); s.append(p); обёртка.append(s)
  return обёртка
}

function proЛицензия() {
  const л = PRO.лиц
  const тариф = элем('div', 'znachenie', л.статус === 'pro' ? слово('pro.lic.until', { date: proДата(л.до) }) : л.статус === 'istek' ? слово('pro.lic.was', { date: proДата(л.до) }) : слово('pro.lic.free'))
  const дети = [строка(слово('pro.lic.status'), л.статус === 'istek' ? слово('pro.lic.wasNote') : '', тариф)]
  if (л.датаСтранная) дети.push(элем('p', 'pro-zametka', слово('pro.lic.clock')))
  if (!л.проверкаЕсть) { дети.push(элем('p', 'pro-zametka', слово('pro.lic.nocheck'))); return блок(слово('pro.lic.title'), слово('pro.lic.body'), дети) }

  const итог = элем('div', 'pro-itog'); итог.setAttribute('role', 'status')
  const показать = (р) => {
    итог.className = 'pro-itog' + (р && 'ошибка' in р ? ' beda' : '')
    итог.textContent = !р ? '' : 'ok' in р ? слово('pro.key.ok', { date: proДата(р.до) }) : 'пусто' in р ? слово('pro.key.empty') : слово('pro.err.' + р.ошибка, { date: р.до ? proДата(р.до) : '' })
  }
  const вв = элем('input', 'pole pro-kluch'); вв.value = PRO.ввод; вв.placeholder = 'SILAS-…'; вв.spellcheck = false; вв.autocomplete = 'off'; вв.maxLength = 400
  вв.setAttribute('aria-label', слово('pro.key.name'))
  const применить = кнопка(слово('pro.key.apply'), async () => {
    применить.disabled = true
    const р = await мост.proКлюч(PRO.ввод)
    PRO.итог = р
    if ('ok' in р) { PRO.ввод = ''; await обновить(); return }
    показать(р); применить.disabled = false; вв.select()
  }, 'glavnaya'); применить.disabled = !PRO.ввод.trim()
  вв.addEventListener('input', () => { PRO.ввод = вв.value; PRO.итог = null; показать(null); применить.disabled = !вв.value.trim() })
  вв.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !применить.disabled) применить.click() })
  const вставить = кнопка('', async () => {
    const т = await мост.proВставить()
    if (!т) { показать({ пусто: true }); return }
    вв.value = PRO.ввод = т; PRO.итог = null; показать(null); применить.disabled = false; вв.focus()
  }, 'vybor'); вставить.append(svg(PRO_ИКОНА.вставка, 13, 1.7), слово('pro.key.paste'))
  const ряд = элем('div', 'parol'); ряд.append(вв, вставить, применить)
  показать(PRO.итог)
  дети.push(строка(слово('pro.key.name'), слово('pro.key.hint'), ряд), итог)
  // Решено 21.11.2026: код открыт ЦЕЛИКОМ, проверка Pro — честный флаг, который видно в исходниках. Мы его не прячем,
  // и сказать об этом человеку должны мы сами, а не он — найдя его в коде. Это та же честность, что и в разделе
  // «чего мы не умеем»: браузер приватности ловят на вранье один раз и навсегда.
  дети.push(элем('p', 'pro-zametka', слово('pro.lic.open')))
  return блок(слово('pro.lic.title'), слово('pro.lic.body'), дети)
}

function proЗаявка(з) {
  const к = элем('div', 'pro-zayavka'), инфо = элем('div', 'pro-info')
  const шапка = элем('div', 'pro-shapka'); шапка.append(элем('b', '', слово('pro.ord.pay', { asset: з.подпись, net: з.сеть })), элем('span', 'status', слово('pro.ord.days', { days: з.дней })))
  инфо.append(шапка)
  PRO.осталось = null
  if (з.статус === 'zhdet') {
    const адрес = элем('div', 'pro-adres', з.адрес), сумма = элем('div', 'pro-summa'); сумма.append(элем('b', '', з.сумма), элем('span', '', з.подпись))
    const поле = (имя, знач, кн) => { const р = элем('div', 'pro-pole'), л = элем('div', 'pro-levo'); л.append(элем('div', 'pro-metka', имя), знач); р.append(л, кн); return р }
    // Сумма стоит первой и крупнее адреса: её переписывание руками с телефона — главный источник переводов, которые потом не опознать
    инфо.append(поле(слово('pro.ord.sum'), сумма, proКопия('summa', слово('pro.ord.copy'))), поле(слово('pro.ord.addr'), адрес, proКопия('adres', слово('pro.ord.copy'))),
      элем('p', 'pro-vazhno', слово('pro.ord.exact')), элем('p', 'pro-zametka', слово('pro.ord.onlyNet', { asset: з.подпись, net: з.сеть })))
    const срок = элем('p', 'pro-zametka', слово('pro.ord.until', { date: proМомент(з.до) }) + ' · '); PRO.осталось = элем('span', '', proОсталось(з.до)); срок.append(PRO.осталось)
    инфо.append(срок)
    к.append(proQr(з.qr))
  }
  const сост = элем('div', 'pro-sost ' + з.статус); сост.setAttribute('role', 'status')
  const ошКлюча = з.статус === 'vydana' && з.ошибкаКлюча
  сост.append(элем('i', 'pro-tochka'), элем('b', '', слово('pro.st.' + з.статус)))
  const пояснение = ошКлюча ? слово('pro.st.vydanaErr') + ' ' + слово('pro.err.' + з.ошибкаКлюча, { date: '' }) : з.статус === 'zhdet' || з.статус === 'oplachena' || з.статус === 'prosrochena' ? слово('pro.st.' + з.статус + 'Note') : ''
  инфо.append(сост); if (пояснение) инфо.append(элем('p', 'pro-zametka', пояснение))
  инфо.append(элем('p', 'pro-zametka', слово(з.черезПрокси ? 'pro.ord.viaProxy' : 'pro.ord.direct')))
  if (PRO.сеть) инфо.append(элем('p', 'pro-itog beda', слово('pro.net.' + PRO.сеть)))

  const кнопки = элем('div', 'pro-knopki')
  const забыть = async () => { PRO.отмена = false; PRO.сеть = ''; PRO.пок = await мост.proЗабыть(); await обновить() }
  if (PRO.отмена) {
    инфо.append(элем('p', 'pro-vazhno', слово('pro.ord.cancelWarn')))
    кнопки.append(кнопка(слово('pro.ord.keep'), () => { PRO.отмена = false; обновить() }, 'vybor'), кнопка(слово('pro.ord.cancelSure'), забыть, 'opasnaya'))
  } else {
    if (ошКлюча) кнопки.append(proКопия('kluch', слово('pro.ord.copyKey')))
    if (proЖдём(з)) { const b = кнопка(слово(PRO.занят ? 'pro.buy.loading' : 'pro.ord.check'), () => proСпросить(true), 'vybor'); b.disabled = PRO.занят; кнопки.append(b) }
    // Оплаченную заявку отменить нельзя: по ней придёт ключ. Ждущую — только через «точно?», просроченную и отменённую просто убираем
    if (з.статус === 'zhdet') кнопки.append(кнопка(слово('pro.ord.cancel'), () => { PRO.отмена = true; обновить() }, 'vybor'))
    else if (з.статус !== 'oplachena') кнопки.append(кнопка(слово('pro.ord.new'), з.статус === 'prosrochena' ? () => { PRO.отмена = true; обновить() } : забыть, 'vybor'))
  }
  инфо.append(кнопки); к.append(инфо)
  return к
}

function proВыбор() {
  const м = PRO.меню
  if (!м.тарифы.some((т) => т.id === PRO.тариф)) PRO.тариф = м.тарифы[0].id
  const ключ = (с) => с.asset + ':' + с.network
  if (!м.способы.some((с) => ключ(с) === PRO.способ)) PRO.способ = ключ(м.способы[0])
  const цена = (ц) => (ц % 100 ? (ц / 100).toFixed(2) : String(ц / 100))
  // Сначала монета, потом её сети. Одной грядой пары «монета · сеть» не читаются: их уже девять, и человек выбирает
  // не из монет, а из мешанины.
  let монета = (м.способы.find((с) => ключ(с) === PRO.способ) ?? м.способы[0]).asset
  // ВАЖНО: плашки перерисовываются НА МЕСТЕ, без общего обновить(). Полная перестройка раздела проигрывает анимацию
  // появления заново, и выбор монеты выглядит как мигание всего экрана. Движение остаётся у кнопок, выбор — мгновенный.
  const ряд = () => элем('div', 'pro-plashki')
  const пометить = (р, текущее) => { for (const b of р.children) b.setAttribute('aria-pressed', String(b.dataset.v === текущее)) }
  const плашка = (v, т, при) => { const b = кнопка(т, () => при(v), 'pro-plashka'); b.dataset.v = v; return b }

  // Срок читается месяцами, а не днями: «180 дн.» человек в голове делит сам, а «6 мес.» — нет. Год отдельным словом, потому
  // что «12 мес.» и «365 дн.» одинаково мимо. Дни остаются запасным видом: сервер может отдать срок, который в месяцы не ложится.
  const подписьСрока = (т) => {
    if (т.дней === 365 || т.дней === 366) return слово('pro.buy.planYr', { price: цена(т.центов) })
    const мес = т.дней / 30
    return Number.isInteger(мес) ? слово('pro.buy.planMo', { n: мес, price: цена(т.центов) }) : слово('pro.buy.planItem', { days: т.дней, price: цена(т.центов) })
  }
  // Цена за месяц — рядом, тусклым: без неё выгода длинного тарифа считается в голове, а значит не считается. Показываем только
  // там, где она что-то добавляет: у месячного тарифа это та же цифра второй раз.
  const заМесяц = (т) => (т.дней < 60 ? '' : слово('pro.buy.perMo', { price: цена(Math.round((т.центов * 30) / т.дней)) }))

  const рядТарифов = ряд(), рядМонет = ряд(), рядСетей = ряд()
  рядТарифов.append(...м.тарифы.map((т) => {
    const b = плашка(т.id, подписьСрока(т), (v) => { PRO.тариф = v; пометить(рядТарифов, PRO.тариф) })
    const вмес = заМесяц(т)
    if (вмес) b.append(элем('i', 'pro-vmes', вмес))
    return b
  }))
  пометить(рядТарифов, PRO.тариф)

  const сетиМонеты = () => м.способы.filter((с) => с.asset === монета)
  const нарисоватьСети = () => {
    рядСетей.replaceChildren(...сетиМонеты().map((с) => плашка(ключ(с), с.сеть, (v) => { PRO.способ = v; пометить(рядСетей, PRO.способ) })))
    пометить(рядСетей, PRO.способ)
  }
  рядМонет.append(...[...new Map(м.способы.map((с) => [с.asset, с.подпись]))].map(([a, подпись]) => плашка(a, подпись, (v) => {
    if (v === монета) return
    монета = v
    const первая = сетиМонеты()[0]
    if (первая) PRO.способ = ключ(первая) // у новой монеты своя первая сеть, иначе остался бы способ от прежней
    пометить(рядМонет, монета)
    нарисоватьСети()
  })))
  пометить(рядМонет, монета)
  нарисоватьСети()
  const создать = кнопка(слово(PRO.занят ? 'pro.buy.loading' : 'pro.buy.create'), async () => {
    const [asset, network] = PRO.способ.split(':')
    PRO.занят = true; PRO.сеть = ''; await обновить()
    const п = await мост.proСоздать(asset, network, PRO.тариф)
    PRO.занят = false; PRO.сеть = п.ошибка || ''; PRO.пок = п
    await обновить()
  }, 'glavnaya'); создать.disabled = PRO.занят
  return [
    строка(слово('pro.buy.plan'), '', рядТарифов),
    элем('div', 'pro-metka', слово('pro.buy.coin')),
    рядМонет,
    элем('div', 'pro-metka', слово('pro.buy.net')),
    рядСетей,
    элем('p', 'pro-zametka', слово('pro.buy.sumNote') + ' ' + слово('pro.buy.what')),
    PRO.сеть ? элем('p', 'pro-itog beda', слово('pro.net.' + PRO.сеть)) : null,
    (() => { const р = элем('div', 'pro-knopki'); р.append(создать); return р })(),
  ]
}

function proПокупка() {
  const п = PRO.пок, заг = слово(PRO.лиц.статус === 'pro' ? 'pro.buy.titleMore' : 'pro.buy.title')
  if (п.заявка) return блок(заг, '', proЗаявка(п.заявка))
  if (!п.настроено) return блок(заг, слово('pro.buy.off'))
  if (PRO.меню) return блок(заг, слово('pro.buy.body'), proВыбор())
  const начать = кнопка(слово(PRO.занят ? 'pro.buy.loading' : 'pro.buy.start'), async () => {
    PRO.занят = true; PRO.сеть = ''; await обновить()
    const р = await мост.proМеню()
    PRO.занят = false
    if ('ok' in р) PRO.меню = р.ok; else PRO.сеть = р.ошибка
    await обновить()
  }, 'glavnaya'); начать.disabled = PRO.занят
  const р = элем('div', 'pro-knopki'); р.append(начать)
  return блок(заг, слово('pro.buy.body'), PRO.сеть ? элем('p', 'pro-itog beda', слово('pro.net.' + PRO.сеть)) : null, р)
}

// ---- VPN: свои конфиги WireGuard. Туннель поднимает установленный клиент WireGuard (Windows не даст сделать это
// из обычного процесса), а приватный ключ из конфига на эту страницу не приходит вовсе — только имя и адрес узла.
function proВпн() {
  const в = PRO.впн || { pro: false, клиент: '', список: [] }
  const статус = элем('div', 'status', PRO.впнСтатус || '')
  const скажи = (т) => { PRO.впнСтатус = т; статус.textContent = т }

  const имя = элем('input', 'pole'); имя.placeholder = слово('vpn.namePh'); имя.maxLength = 32; имя.style.width = '160px'
  имя.value = PRO.впнИмя || ''; имя.oninput = () => (PRO.впнИмя = имя.value)
  const поле = элем('textarea', 'pole'); поле.rows = 5; поле.spellcheck = false; поле.placeholder = слово('vpn.confPh')
  поле.value = PRO.впнКонфиг || ''; поле.oninput = () => (PRO.впнКонфиг = поле.value)
  const добавить = кнопка(слово('vpn.add'), async (e) => {
    e.currentTarget.disabled = true
    const р = await мост.впнДобавить(PRO.впнИмя || '', PRO.впнКонфиг || '')
    if (р.ok) { PRO.впнИмя = ''; PRO.впнКонфиг = '' }
    PRO.впнСтатус = р.ok ? слово('vpn.added') : (р.ошибка || '')
    PRO.впн = await мост.впнСписок()
    await обновить()
  }, 'glavnaya')

  // Кнопки «включить/выключить» здесь больше нет, и это не упрощение: туннель теперь не системный, он поднимается
  // ВНУТРИ профиля, который его выбрал (настройки профиля → Сеть и прокси), и гаснет с его последней вкладкой.
  // Кнопка «включить» в общем списке означала бы «на всю машину» — ровно то, от чего мы ушли.
  const строки = в.список.map((з) => {
    const упр = элем('div', 'parol')
    const х = элем('button', 'krest'); х.type = 'button'; х.title = слово('vpn.remove'); х.append(svg('m6 6 12 12M18 6 6 18', 13))
    х.onclick = async () => { await мост.впнУбрать(з.имя); PRO.впн = await мост.впнСписок(); PRO.впнСтатус = ''; await обновить() }
    упр.append(элем('div', 'znachenie ' + (з.включён ? 'ok' : ''), слово(з.включён ? 'vpn.inUse' : 'vpn.idle')), х)
    const под = [з.узел, з.адрес, з.dns ? 'DNS ' + з.dns : ''].filter(Boolean).join(' · ')
    return строка(з.имя, под, упр)
  })

  return блок(слово('vpn.title'), слово('vpn.body'),
    строка(слово('vpn.client'), в.клиент ? слово('vpn.helperOk') : слово('vpn.helperNo'), элем('div', 'znachenie ' + (в.клиент ? 'ok' : 'beda'), слово(в.клиент ? 'vpn.clientOk' : 'vpn.clientNo'))),
    ...(в.pro ? [] : [строка('', '', элем('span', 'znachenie', слово('vpn.needPro')))]),
    ...(строки.length ? строки : [элем('div', 'pusto', слово('vpn.empty'))]),
    строка(слово('vpn.addRow'), слово('vpn.addHint'), имя, добавить),
    поле, статус)
}

// ---- Сценарии: свой JS в своей же странице, по кнопке. Расписаний нет намеренно (см. main/skripty.ts): скрипт,
// который стартует сам, — это бот, а сайты ловят не «скрипт», а нечеловеческую регулярность.
function proСценарии() {
  const список = PRO.скрипты || []
  const статус = элем('div', 'status', PRO.скрСтатус || '')

  const имя = элем('input', 'pole'); имя.placeholder = слово('scr.namePh'); имя.maxLength = 40; имя.style.width = '170px'
  имя.value = PRO.скрИмя || ''; имя.oninput = () => (PRO.скрИмя = имя.value)
  const код = элем('textarea', 'pole'); код.rows = 5; код.spellcheck = false; код.placeholder = слово('scr.codePh')
  код.value = PRO.скрКод || ''; код.oninput = () => (PRO.скрКод = код.value)
  const сохранить = кнопка(слово('scr.save'), async (e) => {
    e.currentTarget.disabled = true
    const р = await мост.сценарийЗаписать(PRO.скрИмя || '', PRO.скрКод || '')
    PRO.скрСтатус = р.ok ? слово('scr.saved') : (р.ошибка || '')
    if (р.ok) { PRO.скрИмя = ''; PRO.скрКод = '' }
    PRO.скрипты = await мост.сценарии()
    await обновить()
  }, 'glavnaya')

  const строки = список.map((с) => {
    const упр = элем('div', 'parol')
    упр.append(кнопка(слово('scr.run'), async (e) => {
      e.currentTarget.disabled = true
      const р = await мост.сценарийЗапустить(с.имя)
      PRO.скрСтатус = р.ok ? слово('scr.ran', { ответ: String(р.ответ ?? '').slice(0, 120) }) : (р.ошибка || '')
      await обновить()
    }, 'vybor'))
    упр.append(кнопка(слово('scr.edit'), async () => { PRO.скрИмя = с.имя; PRO.скрКод = с.код; PRO.скрСтатус = ''; await обновить() }, 'vybor'))
    const х = элем('button', 'krest'); х.type = 'button'; х.title = слово('scr.remove'); х.append(svg('m6 6 12 12M18 6 6 18', 13))
    х.onclick = async () => { await мост.сценарийУбрать(с.имя); PRO.скрипты = await мост.сценарии(); PRO.скрСтатус = ''; await обновить() }
    упр.append(х)
    return строка(с.имя, слово('scr.size', { n: String(с.код.length) }), упр)
  })

  return блок(слово('scr.title'), слово('scr.body'),
    ...(строки.length ? строки : [элем('div', 'pusto', слово('scr.empty'))]),
    строка(слово('scr.addRow'), слово('scr.addHint'), имя, сохранить),
    код, статус)
}

// ---- Локальный API: НЕ CDP. Свой маленький сервер на 127.0.0.1 с токеном (main/api.ts — там же, почему не CDP).
function proApi() {
  const а = PRO.api || { включён: false, порт: 18422, токен: '' }
  const статус = элем('div', 'status', PRO.apiСтатус || '')
  const порт = элем('input', 'pole'); порт.type = 'number'; порт.value = String(а.порт); порт.style.width = '110px'
  порт.min = '1025'; порт.max = '65535'
  порт.oninput = () => (PRO.apiПорт = Number(порт.value) || а.порт)

  const переключить = тумблер(а.включён, async (в) => {
    const р = await мост.apiВключить(в, PRO.apiПорт || а.порт)
    PRO.apiСтатус = р.ошибка || (в ? слово('api.on', { порт: String(р.порт ?? а.порт) }) : слово('api.off'))
    PRO.api = await мост.apiСост()
    await обновить()
  })
  const токен = элем('div', 'znachenie', а.токен ? а.токен : '—')
  const копир = кнопка(слово('api.copy'), async (e) => {
    if (!а.токен) return
    try { await navigator.clipboard.writeText(а.токен); подсказка(e.currentTarget, слово('api.copied')) } catch { /* буфер недоступен */ }
  }, 'vybor')
  const новый = кнопка(слово('api.newToken'), async () => {
    const р = await мост.apiТокен()
    PRO.apiСтатус = р.ошибка || слово('api.tokenNew')
    PRO.api = await мост.apiСост()
    await обновить()
  }, 'opasno')
  const пример = элем('p', 'opis')
  пример.style.cssText = 'color:var(--text);margin:0;font-family:var(--font-mono, monospace);font-size:var(--fs-11);white-space:pre-wrap'
  пример.textContent = `curl -H "Authorization: Bearer ${а.токен || слово('spro.tokenPh')}" http://127.0.0.1:${а.порт}/profili\n`
    + `curl -X POST -H "Authorization: Bearer ${а.токен || слово('spro.tokenPh')}" -H "Content-Type: application/json" -d "{\\"url\\":\\"https://example.org\\"}" http://127.0.0.1:${а.порт}/profil/1/vkladka`

  return блок(слово('api.title'), слово('api.body'),
    строка(слово('api.on.row'), слово('api.onHint'), порт, переключить),
    строка(слово('api.token'), слово('api.tokenHint'), токен, копир, новый),
    строка(слово('api.howto'), '', элем('div', 'znachenie', '')),
    пример, статус)
}

// ---- P2P-чат на Nostr. Приватный ключ сюда не приходит: страница видит только npub, релеи и сообщения.
// Главное, что должно быть на экране, — честная граница: релей не читает текст, но ВИДИТ, кто с кем и когда.
function proЧат() {
  const ч = PRO.чат
  if (!ч) return null
  const статус = элем('div', 'status', PRO.чатСтатус || '')
  const скажи = (т) => { PRO.чатСтатус = т; статус.textContent = т }
  const перечитать = async () => { PRO.чат = await мост.чатСост(); await обновить() }

  if (!ч.есть) {
    const ключВвод = элем('input', 'pole'); ключВвод.placeholder = слово('chat.nsecPh'); ключВвод.style.width = '260px'
    ключВвод.value = PRO.чатNsec || ''; ключВвод.oninput = () => (PRO.чатNsec = ключВвод.value)
    return блок(слово('chat.title'), слово('chat.body'),
      строка(слово('chat.newKey'), слово('chat.newKeyHint'), кнопка(слово('chat.newKeyGo'), async () => {
        const р = await мост.чатКлюч(); PRO.чатСтатус = р.ok ? слово('chat.keyMade') : (р.ошибка || ''); await перечитать()
      }, 'glavnaya')),
      строка(слово('chat.haveKey'), слово('chat.haveKeyHint'), ключВвод, кнопка(слово('chat.haveKeyGo'), async () => {
        const р = await мост.чатКлючВвести(PRO.чатNsec || '')
        PRO.чатСтатус = р.ok ? слово('chat.keyTaken') : (р.ошибка || '')
        PRO.чатNsec = ''
        await перечитать()
      }, 'vybor')),
      статус)
  }

  // ПЕРЕПИСКИ ЗДЕСЬ БОЛЬШЕ НЕТ. Она переехала в боковую панель (кнопка чата в шапке): два места для одного и того же
  // — это два места, где надо чинить, и человек не понимает, какое настоящее. В настройках остаётся то, чему здесь
  // и место: ключ, его экспорт и релеи.

  // Релеи: список с галочкой подключения, правится строкой через запятую
  const релеи = элем('input', 'pole')
  релеи.value = PRO.чатРелеи !== undefined ? PRO.чатРелеи : ч.релеи.map((р) => р.адрес).join(', ')
  релеи.oninput = () => (PRO.чатРелеи = релеи.value)
  const задатьРелеи = кнопка(слово('chat.relaysSet'), async () => {
    await мост.чатРелеи(String(PRO.чатРелеи ?? '').split(',').map((с) => с.trim()).filter(Boolean))
    PRO.чатРелеи = undefined
    скажи(слово('chat.relaysDone'))
    await перечитать()
  }, 'vybor')
  const живые = ч.релеи.filter((р) => р.подключён).length

  const свой = элем('div', 'parol')
  свой.append(элем('div', 'znachenie', ч.npub.slice(0, 20) + '…'),
    кнопка(слово('chat.copyNpub'), async (e) => { try { await navigator.clipboard.writeText(ч.npub); подсказка(e.currentTarget, слово('chat.copied')) } catch { /* буфер недоступен */ } }, 'vybor'),
    кнопка(слово('chat.copyNsec'), async (e) => { const ок = await мост.чатКлючСкопировать(); подсказка(e.currentTarget, слово(ок ? 'chat.nsecCopied' : 'chat.copyFail')) }, 'opasno'))

  return блок(слово('chat.title'), слово('chat.body'),
    строка(слово('chat.me'), слово('chat.meHint'), свой),
    строка(слово('chat.relays'), слово('chat.relaysHint', { n: String(живые), всего: String(ч.релеи.length) }), релеи, задатьРелеи),
    строка(слово('chat.wherePanel'), слово('chat.wherePanelHint'),
      кнопка(слово('chat.clear'), async () => { await мост.чатОчистить(); скажи(слово('chat.cleared')); await перечитать() }, 'vybor')),
    статус)
}

const РАЗДЕЛ_PRO = {
  заг: 'Pro', под: () => слово('pro.sub'),
  async готовить() {
    const [л, п, в, ск, апи, ч] = await Promise.all([мост.proЛицензия(), мост.proПокупка(), мост.впнСписок(), мост.сценарии(), мост.apiСост(), мост.чатСост()])
    // Заявка исчезла, а Pro появился — ключ пришёл и подставился сам, пока раздел был закрыт или между тиками
    PRO.лиц = л; PRO.пок = п; PRO.впн = в; PRO.скрипты = ск; PRO.api = апи; PRO.чат = ч
    // Новое сообщение в чате: main говорит, страница перечитывает переписку. Подписываемся один раз
    if (!PRO.чатПодписка) { PRO.чатПодписка = true; мост.наЧатНовое(async () => { PRO.чат = await мост.чатСост(); if (S.раздел === 'pro') await обновить() }) }
    if (!п.заявка) { PRO.отмена = false; PRO.осталось = null }
    if (!PRO.таймер) PRO.таймер = setInterval(proТик, 30000)
    // Открыли раздел с живой заявкой — спрашиваем сразу, а не через минуту: человек пришёл именно узнать, не пришёл ли ключ
    if (proЖдём(п.заявка) && Date.now() - (PRO.спросил || 0) > 55000) { PRO.спросил = Date.now(); setTimeout(() => { void proСпросить(false) }, 0) }
  },
  тело() {
    return [
      proЛицензия(),
      proПокупка(),
      proВпн(),
      proСценарии(),
      proApi(),
      proЧат(),
      proВозможности(),
    ]
  },
}
РАЗДЕЛЫ_ПРИЛОЖЕНИЯ.pro = РАЗДЕЛ_PRO
