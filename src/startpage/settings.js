// Настройки Silas (приложение): большое окно, слева разделы, справа содержимое. Профильных разделов здесь нет —
// профиль настраивается в своей панели (profile.html). Разделы лежат в sections-app.js. Здесь всё применяется сразу
// (поисковик, тумблеры), поэтому черновика и «Сохранить» нет.
const S = {
  раздел: 'akkaunt', библ: [], настройки: { замедлитьФон: false, поисковик: 'google' }, ошибка: '', запуск: 0,
}
function отметить() { /* поля приложения пишут сами, шапке отмечать нечего */ }

const РАЗДЕЛЫ = () => РАЗДЕЛЫ_ПРИЛОЖЕНИЯ

function бок() {
  const н = $('bok'); н.replaceChildren()
  const титул = элем('div', 'titul'), лого = document.createElement('canvas')
  лого.width = лого.height = 56; лого.style.cssText = 'width:28px;height:28px'
  лого.getContext('2d').drawImage(знак(56, 'C', getComputedStyle(document.documentElement).getPropertyValue('--text').trim()), 0, 0)
  титул.append(лого, элем('b', '', слово('menu.silasSettings'))); н.append(титул)
  const группа = (имя, ключи) => {
    if (имя) н.append(элем('div', 'gruppa', имя))
    for (const к of ключи) {
      const b = элем('button', 'razdel'); b.type = 'button'; b.dataset.r = к
      b.setAttribute('aria-current', String(к === S.раздел))
      b.append(svg(ПУТИ[к], 16, 1.6), РАЗДЕЛЫ()[к].заг)
      b.onclick = () => открыть(к)
      н.append(b)
    }
  }
  группа(слово('sset.obschee'), ['akkaunt', 'kopii', 'sajty', 'klavishi', 'poisk', 'privat', 'vid', 'povedenie', 'rasshireniya'])
  группа(слово('sset.dlyaProfiley'), ['otpechatok', 'biblio', 'importprofiley'])
  // Pro и «О программе» — внизу, над строкой версии
  const низ = элем('div'); низ.style.marginTop = 'auto'; н.append(низ)
  for (const к of ['pro', 'o']) {
    const b = элем('button', 'razdel'); b.type = 'button'; b.dataset.r = к
    b.setAttribute('aria-current', String(к === S.раздел))
    b.append(svg(ПУТИ[к], 16, 1.6), РАЗДЕЛЫ()[к].заг)
    b.onclick = () => открыть(к)
    н.append(b)
  }  н.append(элем('div', 'niz', 'Silas 0.0.1 · MIT'))
}

function шапкаДействия() {
  const п = $('pravo'); п.replaceChildren()
  if (S.ошибка) п.append(элем('span', 'status', S.ошибка))
}

async function открыть(ключ) {
  S.раздел = ключ; S.номерВиден = null; S.замена = null // номер снова скрыт, смена номера отменена
  for (const b of document.querySelectorAll('.razdel')) b.setAttribute('aria-current', String(b.dataset.r === ключ))
  const р = РАЗДЕЛЫ()[ключ]
  $('zag').textContent = р.заг
  $('podzag').textContent = р.под()
  const с = $('svitok')
  const тело = элем('div', слово('sset.razdelTelo'))
  с.replaceChildren(тело); с.scrollTop = 0
  шапкаДействия()
  if (р.готовить) await р.готовить()
  тело.replaceChildren(...р.тело().flat().filter(Boolean))
}
// Перерисовать текущий раздел на месте
async function обновить() {
  const с = $('svitok'), поз = с.scrollTop
  const р = РАЗДЕЛЫ()[S.раздел]
  const тело = с.firstElementChild
  // перестройка на месте не должна проигрывать появление раздела заново: класс остаётся до следующего открытия (там тело создаётся новое)
  тело.classList.add('na-meste')
  if (р.готовить) await р.готовить()
  тело.replaceChildren(...р.тело().flat().filter(Boolean))
  с.scrollTop = поз
  $('podzag').textContent = р.под()
  шапкаДействия()
}

оверлей({
  async запуск(с) {
    const мой = ++S.запуск
    for (const в of ['iveil']) $(в).classList.remove('open')
    S.раздел = с.раздел in РАЗДЕЛЫ() ? с.раздел : 'akkaunt'
    S.элемент = typeof с.элемент === 'string' ? с.элемент : ''
    await document.fonts.load('700 100px Unbounded', 'S') // без этого canvas нарисует знак системным шрифтом
    S.настройки = await мост.настройки()
    if (мой !== S.запуск) return
    бок()
    await открыть(S.раздел)
  },
  закрытьВерхний() { if (S.клавишиЛовит) { S.клавишиЛовит(); return true } // Esc в режиме «нажми сочетание» отменяет ловлю, а не закрывает панель
    if ($('mveil').classList.contains('open')) { $('metka-otmena').click(); return true } if ($('iveil').classList.contains('open')) { $('i-otmena').click(); return true } return false },
})
