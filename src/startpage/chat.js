// Чат в боковой панели: список собеседников и переписка. Два экрана, а не две колонки — в панели 360 px колонки
// нечитаемы. Вся сеть и ключ живут в main (main/chat.ts), страница только показывает присланное.
//
// ИМЯ СОБЕСЕДНИКА ВПИСЫВАЕТ ЧЕЛОВЕК. Имён из Nostr (kind 0) мы не читаем намеренно: такое имя назначает кто угодно,
// и «Друг» в списке может оказаться чужим ключом. Без имени строка показывает начало npub — этого хватает, чтобы
// сверить ключ, и не хватает, чтобы перепутать людей.
const S = { ч: null, экран: 'spisok', назад: false, текст: '', новыйNpub: '', новоеИмя: '', правкаИмени: false, статус: '' }

const ИК = {
  назад: 'M10 4 6 8l4 4',
  плюс: 'M8 3.5v9M3.5 8h9',
  корзина: 'M3.5 5h9M6 5V3.5h4V5M5 5l.6 8h4.8L11 5',
  послать: 'M3 13 13 8 3 3l2 5z',
  копия: 'M5.5 5.5h7v7h-7zM3.5 10.5v-7h7',
}

const короткий = (npub) => (npub ? npub.slice(0, 10) + '…' + npub.slice(-4) : '')
const времяСтр = (мс) => {
  const д = new Date(мс)
  return String(д.getHours()).padStart(2, '0') + ':' + String(д.getMinutes()).padStart(2, '0')
}
const имяИли = (к) => к.имя || короткий(к.npub)

function значок(путь, подпись, при, класс) {
  const b = элем('button', 'c-ik' + (класс ? ' ' + класс : ''))
  b.type = 'button'
  b.append(svg(путь, 16, 1.5, 16)) // значки чата нарисованы в сетке 16×16, а не 24×24
  b.setAttribute('aria-label', подпись)
  b.dataset.tip = подпись
  b.onclick = при
  return b
}

const перечитать = async () => { S.ч = await мост.чатСост(); нарисовать() }

/** Связь с релеями: сколько подключено. Молчать про обрыв нельзя — человек будет писать в пустоту. */
function связь() {
  const всего = S.ч.релеи.length
  const есть = S.ч.релеи.filter((р) => р.подключён).length
  const р = элем('div', 'c-svyaz')
  const т = элем('span', 'c-tochka' + (есть ? ' c-est' : ''))
  р.append(т, элем('span', '', слово(есть ? 'chat.panel.online' : 'chat.panel.offline', { n: String(есть), всего: String(всего) })))
  return р
}

// --- экран «нет ключа»: без пары ключей чат не существует, и это первое, что надо предложить ---
function безКлюча() {
  const э = элем('div', 'c-ekran')
  э.append(элем('div', 'c-pusto-txt', слово('chat.panel.noKey')))
  const р = элем('div', 'c-ryad'); р.style.padding = '0 12px 12px'
  const создать = элем('button', 'c-knopka c-glav', слово('chat.newKeyGo')); создать.type = 'button'
  создать.onclick = async () => {
    const р2 = await мост.чатКлюч()
    S.статус = р2.ok ? слово('chat.keyMade') : (р2.ошибка || '')
    await перечитать()
  }
  р.append(создать)
  э.append(р)
  // Свой ключ из другого клиента Nostr вводится в настройках (раздел Pro): здесь поля для nsec нет намеренно —
  // приватный ключ не место вставлять в узкую панель мимоходом
  э.append(элем('div', 'c-pusto-txt', слово('chat.panel.inSettings')))
  if (S.статус) э.append(элем('div', 'c-status', S.статус))
  return э
}

// --- экран со списком собеседников ---
function экранСписка() {
  const э = элем('div', 'c-ekran' + (S.назад ? ' c-nazad' : ''))
  const верх = элем('div', 'c-verh')
  верх.append(элем('div', 'c-imya', слово('chat.panel.title')))
  верх.append(значок(ИК.плюс, слово('chat.panel.add'), () => { S.экран = 'novyy'; S.назад = false; нарисовать() }))
  э.append(верх, связь())

  // Свой npub: его надо куда-то отдать собеседнику, иначе чат не начнётся вовсе
  const мой = элем('div', 'c-moy')
  const код = элем('code', '', короткий(S.ч.npub))
  код.title = S.ч.npub
  мой.append(элем('span', '', слово('chat.me') + ':'), код,
    значок(ИК.копия, слово('chat.copyNpub'), async (e) => {
      // npub не секрет, но в буфер его кладёт main: доступа к буферу у страниц нет нигде в браузере
      const ок = await мост.чатNpubКопировать()
      подсказка(e.currentTarget, слово(ок ? 'chat.copied' : 'chat.copyFail'))
    }))
  э.append(мой)

  const сп = элем('div', 'c-spisok js-polosa')
  if (!S.ч.контакты.length) сп.append(элем('div', 'c-pusto-txt', слово('chat.panel.noPeers')))
  for (const к of S.ч.контакты) {
    const b = элем('button', 'c-stroka'); b.type = 'button'
    b.setAttribute('aria-selected', String(к.npub === S.ч.собеседник))
    b.append(элем('div', 'c-krug', имяИли(к).replace(/^npub1?/, '').slice(0, 1).toUpperCase()))
    const кто = элем('div', 'c-kto')
    кто.append(элем('b', '', имяИли(к)))
    кто.append(элем('span', к.имя ? '' : 'c-klyuch', к.последнее || (к.имя ? короткий(к.npub) : '')))
    b.append(кто)
    if (к.непрочитано > 0) b.append(элем('span', 'c-schet', String(к.непрочитано)))
    b.onclick = async () => {
      await мост.чатВыбрать(к.npub)
      S.экран = 'perepiska'; S.назад = false; S.текст = ''
      await перечитать()
    }
    сп.append(b)
  }
  э.append(сп)
  if (S.статус) э.append(элем('div', 'c-status', S.статус))
  return э
}

// --- экран «добавить собеседника» ---
function экранНового() {
  const э = элем('div', 'c-ekran')
  const верх = элем('div', 'c-verh')
  верх.append(значок(ИК.назад, слово('common.back'), () => { S.экран = 'spisok'; S.назад = true; нарисовать() }))
  верх.append(элем('div', 'c-imya', слово('chat.panel.add')))
  э.append(верх)
  э.append(элем('div', 'c-pusto-txt', слово('chat.panel.addHint')))
  const форма = элем('div', 'c-dobavit')
  const ключ = элем('input'); ключ.placeholder = слово('chat.peerPh'); ключ.value = S.новыйNpub
  ключ.oninput = () => (S.новыйNpub = ключ.value)
  const имя = элем('input'); имя.placeholder = слово('chat.panel.namePh'); имя.value = S.новоеИмя
  имя.oninput = () => (S.новоеИмя = имя.value)
  const доб = элем('button', 'c-knopka c-glav', слово('chat.panel.addGo')); доб.type = 'button'
  доб.onclick = async () => {
    const р = await мост.чатДобавить(S.новыйNpub, S.новоеИмя)
    if (р && р.ok) { S.новыйNpub = ''; S.новоеИмя = ''; S.статус = ''; S.экран = 'perepiska' }
    else S.статус = (р && р.ошибка) || ''
    await перечитать()
  }
  const ряд = элем('div', 'c-ryad'); ряд.append(доб)
  форма.append(ключ, имя, ряд)
  э.append(форма)
  if (S.статус) э.append(элем('div', 'c-status', S.статус))
  return э
}

// --- экран переписки ---
function экранПереписки() {
  const к = S.ч.контакты.find((x) => x.npub === S.ч.собеседник)
  if (!к) { S.экран = 'spisok'; return экранСписка() }
  const э = элем('div', 'c-ekran')
  const верх = элем('div', 'c-verh')
  верх.append(значок(ИК.назад, слово('common.back'), () => { S.экран = 'spisok'; S.назад = true; нарисовать() }))
  if (S.правкаИмени) {
    // Имя правим прямо в строке: диалоговое окно (prompt) в Electron вешает процесс, и это уже проверено
    const поле = элем('input', 'c-pole-imya'); поле.value = к.имя; поле.placeholder = слово('chat.panel.namePh')
    поле.onkeydown = async (e) => {
      if (e.key === 'Enter') { await мост.чатИмя(к.npub, поле.value); S.правкаИмени = false; await перечитать() }
      if (e.key === 'Escape') { S.правкаИмени = false; нарисовать() }
    }
    поле.onblur = async () => { if (!S.правкаИмени) return; await мост.чатИмя(к.npub, поле.value); S.правкаИмени = false; await перечитать() }
    верх.append(поле)
    setTimeout(() => поле.focus(), 0)
  } else {
    const имя = элем('button', 'c-imya', имяИли(к)); имя.type = 'button'
    имя.title = к.npub + '\n' + слово('chat.panel.renameTip')
    имя.onclick = () => { S.правкаИмени = true; нарисовать() }
    верх.append(имя)
  }
  верх.append(значок(ИК.корзина, слово('chat.panel.drop'), async () => {
    await мост.чатУбрать(к.npub)
    S.экран = 'spisok'; S.назад = true
    await перечитать()
  }, 'c-opasno'))
  э.append(верх, связь())

  const лента = элем('div', 'c-lenta js-polosa')
  if (!S.ч.сообщения.length) лента.append(элем('div', 'c-pusto-txt', слово('chat.empty')))
  for (const м of S.ч.сообщения) {
    const п = элем('div', 'c-puzyr' + (м.моё ? ' c-moyo' : ''), м.текст)
    п.append(элем('span', 'c-vremya', времяСтр(м.когда)))
    лента.append(п)
  }
  э.append(лента)
  if (S.статус) э.append(элем('div', 'c-status', S.статус))

  const низ = элем('div', 'c-niz')
  const ввод = элем('textarea', 'c-vvod'); ввод.placeholder = слово('chat.msgPh'); ввод.value = S.текст
  ввод.oninput = () => { S.текст = ввод.value; ввод.style.height = 'auto'; ввод.style.height = Math.min(110, ввод.scrollHeight) + 'px' }
  const послать = async () => {
    if (!S.текст.trim()) return
    const р = await мост.чатОтправить(S.текст, к.npub)
    S.статус = р && р.ok ? '' : ((р && р.ошибка) || '')
    if (р && р.ok) S.текст = ''
    await перечитать()
  }
  // Enter отправляет, Shift+Enter — перенос строки: так во всех мессенджерах, и переучивать человека незачем
  ввод.onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void послать() } }
  const кн = элем('button', 'c-poslat'); кн.type = 'button'
  кн.append(svg(ИК.послать, 17, 1.5, 16)); кн.setAttribute('aria-label', слово('chat.send')); кн.onclick = послать
  низ.append(ввод, кн)
  э.append(низ)
  // Лента всегда внизу: новое сообщение иначе появлялось бы за кадром
  setTimeout(() => { лента.scrollTop = лента.scrollHeight }, 0)
  return э
}

function нарисовать() {
  const корень = document.getElementById('chat')
  if (!S.ч) { корень.replaceChildren(элем('div', 'c-pusto-txt', слово('chat.panel.wait'))); return }
  if (!S.ч.есть) { корень.replaceChildren(безКлюча()); return }
  if (S.экран === 'perepiska' && !S.ч.собеседник) S.экран = 'spisok'
  корень.replaceChildren(S.экран === 'novyy' ? экранНового() : S.экран === 'perepiska' ? экранПереписки() : экранСписка())
}

// Новое сообщение: main говорит, страница перечитывает. Экран при этом не меняем — человек может быть в списке
мост.наЧатНовое(() => { void перечитать() })
void перечитать()
