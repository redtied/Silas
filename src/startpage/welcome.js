// Экран первого запуска и входа. Номер рождается и хранится в main; страница только показывает его и спрашивает последние четыре цифры.
// Закрыть экран можно лишь после того, как main принял номер (нельзяЗакрыть + main/settings-window.ts → можноЗакрыть), так что
// пропустить подтверждение, подменив страницу, нельзя: проверка четырёх цифр делается в main.
// Три экрана: создание (номер + «введи последние четыре»), вход (поле на 16 цифр) и предупреждение перед заменой сохранённого номера.
const S = { сост: null, номер: '', таймер: 0 }
const группами = (н) => н.replace(/(\d{4})(?=\d)/g, '$1 ')
const тольк = (с) => (с || '').replace(/\D/g, '')
const ошибкаТекст = (р) => слово('acc.err.' + р.ошибка, { s: р.подождать ?? 0 })

// Короткая подпись на кнопке после действия: «Скопировано» на полторы секунды
function подсказка(кн, текст, исходный) { кн.textContent = текст; setTimeout(() => { кн.textContent = исходный }, 1500) }

function шапка(заг, текст) { return [элем('h1', 'w-zag', слово(заг)), текст ? элем('p', 'w-zachem', слово(текст)) : null].filter(Boolean) }

// ---------- создание: номер, копировать, в файл, четыре цифры ----------
async function экранСоздания(новыйАккаунт) {
  S.номер = await мост.silasСоздать()
  const т = $('w-telo'); т.replaceChildren()
  const н = элем('div', 'w-nomer', группами(S.номер))
  const копир = кнопка(слово('acc.new.copy'), async (e) => { await мост.silasСкопировать('novyj'); подсказка(e.currentTarget, слово('acc.new.copied'), слово('acc.new.copy')) }, 'vybor')
  const файл = кнопка(слово('acc.new.save'), async (e) => { const р = await мост.silasВФайл('novyj'); if (р === 'ok') подсказка(e.currentTarget, слово('acc.new.saved'), слово('acc.new.save')) }, 'vybor')
  const ряд = элем('div', 'w-ryad'); ряд.append(копир, файл)
  const err = элем('div', 'w-err')
  const вв = элем('input', 'pole w-4'); вв.inputMode = 'numeric'; вв.maxLength = 4; вв.placeholder = '0000'; вв.spellcheck = false; вв.autocomplete = 'off'
  const прод = кнопка(слово('acc.new.go'), async () => {
    const р = await мост.silasПодтвердить(вв.value)
    if ('ошибка' in р) { err.textContent = ошибкаТекст(р); вв.select(); return }
    О.закрытьСПлавно()
  }, 'btn main'); прод.disabled = true
  вв.addEventListener('input', () => { вв.value = тольк(вв.value).slice(0, 4); err.textContent = ''; прод.disabled = вв.value.length !== 4 })
  вв.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !прод.disabled) прод.click() })
  const спросить = элем('label', 'w-sprosi'); спросить.append(элем('span', '', слово('acc.new.ask')), вв)
  const низ = элем('div', 'w-niz'); низ.append(прод)
  const ссылка = элем('button', 'w-ssylka', слово('acc.new.haveOne')); ссылка.type = 'button'; ссылка.onclick = () => экранВхода()
  т.append(...шапка('acc.new.title', 'acc.new.lead'), н, ряд, элем('p', 'w-warn', слово('acc.new.warn')))
  if (новыйАккаунт) т.append(элем('p', 'w-warn', слово('acc.new.fresh')))
  т.append(спросить, err, низ)
  if (S.сост.режим === 'sozdanie') т.append(ссылка) // чистая установка: человек мог просто переустановить Silas и помнить свой номер
  вв.focus()
}

// ---------- вход ----------
function экранВхода() {
  clearInterval(S.таймер)
  const т = $('w-telo'); т.replaceChildren()
  const err = элем('div', 'w-err')
  const вв = элем('input', 'pole w-vvod'); вв.inputMode = 'numeric'; вв.placeholder = '0000 0000 0000 0000'; вв.maxLength = 19 + 8; вв.spellcheck = false; вв.autocomplete = 'off'
  const войти = кнопка(слово('acc.in.go'), async () => {
    const р = await мост.silasВойти(вв.value)
    if ('ошибка' in р) { err.textContent = ошибкаТекст(р); if (р.подождать) пауза(р.подождать); вв.select(); return }
    О.закрытьСПлавно()
  }, 'btn main')
  войти.disabled = true
  // Пауза после неверного номера считает main (и хранит на диске); здесь только показываем и не даём нажать раньше времени
  let ждём = false
  function пауза(сек) {
    clearInterval(S.таймер); let ост = сек; ждём = true; войти.disabled = true; err.textContent = слово('acc.err.pause', { s: сек })
    S.таймер = setInterval(() => {
      ост -= 1
      if (ост <= 0) { clearInterval(S.таймер); ждём = false; err.textContent = ''; войти.disabled = тольк(вв.value).length !== 16 }
      else err.textContent = слово('acc.err.pause', { s: ост })
    }, 1000)
  }
  // Вставка и ввод: всё, кроме цифр, выбрасывается (пробелы, дефисы, любые буквы), остальное группируется по четыре
  вв.addEventListener('input', () => {
    вв.value = группами(тольк(вв.value).slice(0, 16))
    if (!ждём) { err.textContent = ''; войти.disabled = тольк(вв.value).length !== 16 }
  })
  вв.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !войти.disabled) войти.click() })
  const новый = элем('button', 'w-ssylka', слово('acc.in.none')); новый.type = 'button'
  новый.onclick = () => (S.сост.естьНомер ? экранЗамены() : экранСоздания(true))
  const низ = элем('div', 'w-niz'); низ.append(войти)
  т.append(...шапка('acc.in.title', 'acc.in.lead'), вв, err)
  // Честно про проверку: сохранённого номера нет — сравнивать не с чем, принимается любой с верной контрольной цифрой
  if (!S.сост.естьНомер) т.append(элем('p', 'w-zametka', слово('acc.in.honest')))
  т.append(низ, новый, элем('p', 'w-zametka', слово('acc.in.noneNote')))
  if (S.сост.подождать > 0) пауза(S.сост.подождать)
  вв.focus()
}

// ---------- на этой машине номер уже есть: «создать новый» его заменит, поэтому второе подтверждение ----------
function экранЗамены() {
  const т = $('w-telo'); т.replaceChildren()
  const назад = кнопка(слово('acc.back'), () => экранВхода(), 'btn')
  const да = кнопка(слово('acc.replace.go'), () => экранСоздания(true), 'btn main')
  const низ = элем('div', 'w-niz'); низ.append(да, назад)
  т.append(...шапка('acc.replace.title', 'acc.replace.body'), низ)
  назад.focus()
}

const О = оверлей({
  нельзяЗакрыть: true,
  async запуск() {
    S.сост = await мост.silasСостояние()
    await document.fonts.load('600 20px Unbounded')
    if (S.сост.режим === 'ok') { О.закрытьСПлавно(); return }
    if (S.сост.режим === 'sozdanie') await экранСоздания(false); else экранВхода()
  },
})
