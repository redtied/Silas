// Диалог «Метка и аватарка»: семь пресетов, «Свой цвет» (hex, тип заливки, ползунки), картинка.
// Всё из design/proba-cvet.html. Нативный <input type=color> и пипетка выкинуты. HSL — источник правды для ползунков;
// в профиле хранится hex, который ввёл человек, а поднятый до видимости (видимый) идёт только в кромку и свечение.
// Снаружи: МЕТКА.открыть({ метка, avatar, avatarsUrl }, при) — при({ metka, png, убрать }) на «Применить».
const МЕТКА = (() => {
  let цвет = ПРЕСЕТЫ[0], тип = 'solid', альфа = 0.6
  let лицо = { avatar: undefined, avatarsUrl: '', png: null, убрать: false }
  let превьюUrl = null
  let приПрименить = null
  const кружкиПробы = ['av-knopka', 'av-bolshoy']
  const метка = () => ({ cvet: цвет, tip: тип, ...(тип === 'glass' ? { alpha: альфа } : {}) })

  function перерисовать() {
    if (превьюUrl) { URL.revokeObjectURL(превьюUrl); превьюUrl = null }
    let url = ''
    if (лицо.png) url = превьюUrl = URL.createObjectURL(new Blob([лицо.png], { type: 'image/png' }))
    else if (лицо.avatar && !лицо.убрать) url = урлАвы(лицо.avatarsUrl, лицо.avatar)
    оформитьАву($('face-prev'), метка(), url)
    for (const id of кружкиПробы) оформитьАву($(id), метка(), '')
    $('face-kod').textContent = цвет
    const [h, s, l] = вhsl(цвет)
    $('s').style.setProperty('--pol', `linear-gradient(90deg, ${вhex(h, 0, l)}, ${вhex(h, 100, l)})`)
    $('l').style.setProperty('--pol', `linear-gradient(90deg, #000, ${вhex(h, s, 50)}, #fff)`)
    $('a').style.setProperty('--pol', `linear-gradient(90deg, transparent, ${цвет})`)
    $('podpis').textContent = видимый(цвет) === цвет ? '' : слово('metka.dark')
    for (const b of $('dots').children) b.setAttribute('aria-pressed', String(b.dataset.c === цвет))
    $('f-img-del').hidden = !(лицо.png || (лицо.avatar && !лицо.убрать))
  }
  function подписи() {
    $('v-h').textContent = $('h').value + '°'; $('v-s').textContent = $('s').value + '%'
    $('v-l').textContent = $('l').value + '%'; $('v-a').textContent = Math.round(альфа * 100) + '%'
  }
  function вHSL(ц) { const [h, s, l] = вhsl(ц); $('h').value = h; $('s').value = s; $('l').value = l; подписи() }
  function изHSL() {
    цвет = вhex(+$('h').value, +$('s').value, +$('l').value)
    $('hex').value = цвет.slice(1); $('hexpole').classList.remove('ploho')
    подписи(); перерисовать()
  }

  $('dots').replaceChildren(...ПРЕСЕТЫ.map((c) => {
    const b = элем('button'); b.type = 'button'; b.dataset.c = c; b.title = c; b.style.setProperty('--pc', c); b.append(элем('i'))
    b.onclick = () => { цвет = c; $('hex').value = c.slice(1); $('hexpole').classList.remove('ploho'); вHSL(c); перерисовать() }
    return b
  }))
  $('tipy').replaceChildren(...ТИПЫ.map((к) => {
    const b = элем('button', '', ИМЕНА_ТИПОВ[к]); b.type = 'button'; b.dataset.k = к
    b.onclick = () => {
      тип = к
      for (const д of $('tipy').children) д.setAttribute('aria-pressed', String(д.dataset.k === тип))
      $('blok-alfa').hidden = тип !== 'glass'
      перерисовать()
    }
    return b
  }))
  // Ввод hex: «#4EA3FF», «4ea3ff», «#abc». rgb() не разбираем — для этого ползунки. Невалидное — только красная кромка поля.
  $('hex').addEventListener('input', () => {
    const ц = разобрать($('hex').value)
    $('hexpole').classList.toggle('ploho', !ц && $('hex').value.trim() !== '')
    if (ц) { цвет = ц; вHSL(ц); перерисовать() }
  })
  for (const i of ['h', 's', 'l']) $(i).addEventListener('input', изHSL)
  $('a').addEventListener('input', () => { альфа = +$('a').value / 100; подписи(); перерисовать() })
  const окошко = (да) => { $('okoshko').hidden = !да; $('f-open').setAttribute('aria-expanded', String(да)) }
  $('f-open').onclick = () => окошко($('okoshko').hidden)
  $('f-okoshko-done').onclick = () => окошко(false)
  // Enter в строке цвета закрывает окошко, а не «применяет» весь диалог
  $('hex').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); окошко(false) } })

  // Картинку ужимаем здесь до 128×128 (по центру, квадратом): страница читает и webp, а в main уйдёт готовый PNG в десятки КБ.
  async function сжать(байты) {
    const bmp = await createImageBitmap(new Blob([байты]))
    const s = Math.min(bmp.width, bmp.height), cv = document.createElement('canvas')
    cv.width = cv.height = 128
    cv.getContext('2d').drawImage(bmp, (bmp.width - s) / 2, (bmp.height - s) / 2, s, s, 0, 0, 128, 128)
    bmp.close()
    const blob = await new Promise((r) => cv.toBlob(r, 'image/png'))
    return new Uint8Array(await blob.arrayBuffer())
  }
  $('f-img').onclick = async () => {
    const байты = await window.silasStart.выбратьКартинку()
    if (!байты) return
    try { лицо.png = await сжать(байты); лицо.убрать = false; $('err-metka').textContent = ''; перерисовать() }
    catch { $('err-metka').textContent = слово('metka.readFail') }
  }
  $('f-img-del').onclick = () => { лицо.png = null; лицо.убрать = !!лицо.avatar; перерисовать() }

  const закрыть = () => $('mveil').classList.remove('open')
  $('metka-otmena').onclick = закрыть
  $('mveil').addEventListener('mousedown', (e) => { if (e.target === $('mveil')) закрыть() })
  $('metka-gotovo').onclick = () => { const р = { metka: метка(), png: лицо.png, убрать: лицо.убрать }; закрыть(); if (приПрименить) приПрименить(р) }

  return {
    // метка уже в профиле, avatar — имя файла, png — выбранная но ещё не сохранённая картинка (чтобы диалог помнил её)
    // толькоЦвет: диалог как выбор цвета для редактора темы — без картинки, типов заливки и прозрачности (тот же диалог, второй не пишем)
    открыть({ метка: м, avatar, avatarsUrl, png, убрать }, при, толькоЦвет = false) {
      const ч = чистаяМетка(м, { cvet: ПРЕСЕТЫ[0], tip: 'solid' })
      цвет = ч.cvet; тип = ч.tip; альфа = ч.alpha ?? 0.6
      лицо = { avatar, avatarsUrl, png: png || null, убрать: !!убрать }
      приПрименить = при
      $('hex').value = цвет.slice(1); $('hexpole').classList.remove('ploho'); $('a').value = Math.round(альфа * 100)
      вHSL(цвет)
      for (const д of $('tipy').children) д.setAttribute('aria-pressed', String(д.dataset.k === тип))
      $('blok-alfa').hidden = тип !== 'glass'
      $('err-metka').textContent = ''
      окошко(толькоЦвет); перерисовать()
      for (const id of ['f-img', 'f-img-del', 'tipy']) $(id).hidden = толькоЦвет || (id === 'f-img-del' && $(id).hidden)
      if (толькоЦвет) $('blok-alfa').hidden = true
      $('mveil').classList.add('open')
    },
  }
})()