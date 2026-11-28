// Панель профиля: компактный оверлей с тремя вкладками (Аккаунт / Отпечаток / Сеть и прокси), черновик и сохранение.
// Содержимое вкладок — sections-profile.js. Настройки приложения сюда не попадают: это отдельное окно (settings.html).
// Все поля работают с ЧЕРНОВИКОМ: меняешь — внизу появляются «Отменить» и «Сохранить», до них ничего не фиксируется.
// Это важно для отпечатка: «Сгенерировать новый» показывает значения сразу, а сохранение их только фиксирует.
const S = {
  профильId: null, новый: false, раздел: 'akkaunt', данные: null, черновик: null, исходник: '', опции: null, значения: null,
  библ: [], ошибка: '', проверка: '', запуск: 0, сбой: null, // сбой: {вид:'net-profilya'|'istochnik', id} — почему профиль не открылся
}
const снимок = (д) => JSON.stringify({ ...д, png: д.png ? д.png.length : 0 })
const грязный = () => !!S.черновик && снимок(S.черновик) !== S.исходник
const РАЗДЕЛЫ = () => РАЗДЕЛЫ_ПРОФИЛЯ
const ВКЛАДКИ = ['akkaunt', 'otpechatok', 'set']
// Заголовки вкладок — из таблицы разделов, но «Отпечаток» и «Сеть» в панели короче
const ИМЕНА = { akkaunt: слово('hdr.el.chip'), otpechatok: слово('sapp.otpechatok'), set: слово('sprof.setIProksi') }

function отметить() { низ() }

function вкладки() {
  const н = $('p-vkladki'); н.replaceChildren()
  if (S.сбой) return
  for (const к of ВКЛАДКИ) {
    const b = элем('button'); b.type = 'button'; b.dataset.r = к; b.setAttribute('role', 'tab')
    b.setAttribute('aria-selected', String(к === S.раздел))
    b.append(svg(ПУТИ[к], 15, 1.6), ИМЕНА[к])
    b.onclick = () => открыть(к)
    н.append(b)
  }
}

// Шапка: метка/аватарка, имя полем ввода, режим (у нового профиля — «Новый профиль»)
function шапка() {
  const имя = $('p-imya'), ава = $('p-ava')
  ава.replaceChildren()
  if (S.сбой) { имя.textContent = ''; $('p-podp').textContent = слово('prof.profilNeOtkrylsya'); return }
  const д = S.черновик
  ава.append(оформитьАву(элем('span', 'ava'), д.metka, урлПревьюАвы(), 44))
  имя.textContent = д.name
  подпись()
}
function подпись() {
  const д = S.черновик
  $('p-podp').textContent = S.новый ? слово('menu.newProfile') : (РЕЖИМЫ[д.mode] ?? '')
}
function низ() {
  const п = $('pravo'); п.replaceChildren()
  $('p-status').textContent = S.ошибка
  if (!S.черновик || !грязный()) return
  п.append(кнопка(слово('dl.cancel'), отменить), кнопка(слово('pwd.save'), сохранить, 'glavnaya'))
}

async function открыть(ключ) {
  S.раздел = ключ
  for (const b of document.querySelectorAll('.p-vkladki button')) b.setAttribute('aria-selected', String(b.dataset.r === ключ))
  const с = $('svitok')
  if (S.сбой) { с.replaceChildren(экранОшибки()); return }
  const р = РАЗДЕЛЫ()[ключ]
  const тело = элем('div', слово('sset.razdelTelo'))
  с.replaceChildren(тело); с.scrollTop = 0
  низ()
  if (р.готовить) await р.готовить()
  тело.replaceChildren(...р.тело().flat().filter(Boolean))
}
// Перерисовать текущую вкладку на месте (после «Сгенерировать», смены режима, проверки прокси)
async function обновить() {
  if (S.сбой) return
  const с = $('svitok'), поз = с.scrollTop
  const р = РАЗДЕЛЫ()[S.раздел]
  const тело = с.firstElementChild
  if (р.готовить) await р.готовить()
  тело.replaceChildren(...р.тело().flat().filter(Boolean))
  с.scrollTop = поз
  подпись(); низ()
}
function экранОшибки() {
  const с = S.сбой
  const причина = с.вид === 'istochnik' ? слово('prof.oknoOtkrytoNeIz') : слово('prof.profilNeNaydenVozmozhno', { id: с.id })
  return блок(слово('prof.profilNeOtkrylsya'), причина, кнопка(слово('common.close'), () => О.закрытьСПлавно(), 'glavnaya'))
}

// ---- профиль: загрузка, черновик, сохранение, удаление
function новыйЧерновик(p) {
  return {
    id: p.id, name: p.name, mode: p.mode, seed: p.seed, metka: structuredClone(p.metka), notes: p.notes || '', gruppa: p.gruppa || '', skachPapka: p.skachPapka || '', skachSprashivat: p.skachSprashivat === true, svoi: p.svoi ? [...p.svoi] : undefined, geoPoStrane: p.geoPoStrane !== false, clientHints: p.clientHints !== false,
    proxy: p.proxy ? { ...p.proxy } : undefined, proxyGeo: p.proxyGeo, sinhroPoyas: p.sinhroPoyas !== false, skrytWebrtc: p.skrytWebrtc !== false, fp: structuredClone(p.fp || {}),
    parol: undefined, totp: undefined, proxyParol: undefined, png: null, убрать: false,
  }
}
async function загрузитьПрофиль() {
  const д = await мост.профиль(S.профильId)
  if (!д || д.ошибка) {
    S.сбой = { вид: д?.ошибка === 'istochnik' ? 'istochnik' : 'net-profilya', id: S.профильId }
    console.warn(слово('prof.profilNeZagruzhen'), S.сбой)
    return
  }
  S.данные = д
  S.черновик = новыйЧерновик(д.profile)
  S.исходник = снимок(S.черновик)
}
// true — сохранено. Панель НЕ закрывается: перечитываем профиль и остаёмся на той же вкладке.
async function сохранить() {
  const д = S.черновик
  S.ошибка = ''
  const ошибка = await мост.сохранить({
    id: д.id, name: д.name, mode: д.mode, seed: д.seed, metka: д.metka, notes: д.notes, gruppa: д.gruppa, skachPapka: д.skachPapka, skachSprashivat: д.skachSprashivat, svoi: д.svoi, geoPoStrane: д.geoPoStrane, clientHints: д.clientHints, proxy: д.proxy, proxyGeo: д.proxyGeo,
    sinhroPoyas: д.sinhroPoyas, skrytWebrtc: д.skrytWebrtc, fp: д.fp, proxyParol: д.proxyParol, avatarPng: д.png || undefined, убратьАватар: д.убрать || undefined,
  })
  if (ошибка) { S.ошибка = ошибка; низ(); return false }
  S.новый = false
  await загрузитьПрофиль(); шапка(); await обновить()
  return true
}
async function отменить() { S.ошибка = ''; S.черновик = новыйЧерновик(S.данные.profile); S.исходник = снимок(S.черновик); шапка(); await обновить() }

function показатьУдаление() {
  $('ud-tekst').textContent = слово('prof.kukiParoliINastroyki', { name: S.черновик.name })
  $('udal').hidden = false; $('ud-nazad').focus()
}
$('ud-nazad').onclick = () => { $('udal').hidden = true }
$('ud-da').onclick = () => {
  const id = S.профильId
  $('udal').hidden = true
  S.черновик = null // закрытие после удаления не должно спрашивать про несохранённое
  мост.удалить(id)
  О.закрытьСПлавно()
}

const О = оверлей({
  // Каждый показ: состояние {профильId, новый} из main. Профиль перечитывается заново, черновик сбрасывается.
  async запуск(с) {
    const мой = ++S.запуск
    Object.assign(S, { профильId: Number.isInteger(с.профильId) ? с.профильId : null, новый: !!с.новый, раздел: ВКЛАДКИ.includes(с.раздел) ? с.раздел : 'akkaunt', данные: null, черновик: null, исходник: '', ошибка: '', проверка: '', сбой: null })
    $('udal').hidden = true; $('mveil').classList.remove('open')
    await document.fonts.load('700 100px Unbounded', 'S')
    S.опции = await мост.опции()
    S.настройки = await мост.настройки()
    if (S.профильId === null) S.сбой = { вид: 'net-profilya', id: '?' }
    else await загрузитьПрофиль()
    if (мой !== S.запуск) return // за время загрузки пришло новое состояние
    вкладки(); шапка(); низ()
    await открыть(S.раздел)
  },
  грязный,
  сохранить,
  отбросить() { S.черновик = null },
  закрытьВерхний() {
    if ($('udal').hidden === false) { $('udal').hidden = true; return true }
    if ($('mveil').classList.contains('open')) { $('metka-otmena').click(); return true }
    return false
  },
})
