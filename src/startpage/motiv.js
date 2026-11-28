// Мотивы фона: отдельные модули с ОДНИМ контрактом, чтобы вторая тема не требовала переписывать первую.
//   МОТИВЫ.<имя>.sozdat(canvas, nastrojki, { zamedlit: () => bool, миниатюра?: bool }) → { stop(), resize() }
// Общие правила (для всех мотивов): спрайты рисуются заранее (OffscreenCanvas), размытие запекается в спрайт, а не включается
// в кадре; пауза при скрытом окне; prefers-reduced-motion — один статичный кадр; «замедлить фон» — ~24 fps и в 4 раза
// медленнее; кадр тяжёлый (в среднем дольше порога) — число точек снижается само, вверх не растёт.
const МОТИВЫ = {}

// Общий цикл: пауза при скрытом окне, замедление, замер кадра. Возвращает { stop(), тихо }.
function запуститьЦикл(холст, кадр, { медленно, приПросадке, порогМс = 20, окно = 60 }) {
  const тихо = matchMedia('(prefers-reduced-motion: reduce)').matches
  let идёт = true, raf = 0, прошлый = 0, сумма = 0, n = 0
  const шаг = (t) => {
    if (!идёт) return
    if (!холст.isConnected) { stop(); return } // холст убрали из страницы (карточка темы закрылась) — сами останавливаемся
    raf = requestAnimationFrame(шаг)
    const медл = медленно()
    if (медл && t - прошлый < 41) return // в медленном режиме режем и частоту кадров (~24 fps)
    const мс = прошлый ? t - прошлый : 16
    прошлый = t
    кадр(t, Math.min(0.1, мс / 1000))
    if (медл) { сумма = n = 0; return } // в медленном режиме не меряем: там просадка не про нагрузку
    сумма += мс
    if (++n === окно) { if (сумма / окно > порогМс && приПросадке) приПросадке(); сумма = n = 0 }
  }
  const пауза = () => { cancelAnimationFrame(raf); raf = 0; прошлый = 0 }
  const видимость = () => { if (document.hidden) пауза(); else if (идёт && !тихо && !raf) raf = requestAnimationFrame(шаг) }
  function stop() { идёт = false; пауза(); document.removeEventListener('visibilitychange', видимость) }
  document.addEventListener('visibilitychange', видимость)
  if (!тихо) raf = requestAnimationFrame(шаг)
  return { stop, тихо }
}

// Цвет CSS-переменной (палитра темы p1..p6 приходит сюда через :root)
// «Точки по акценту»: основной цвет мотива берётся из акцента темы (--steel-hi) вместо текста/стали
const цветТемы = (имя, запас) => {
  const к = document.documentElement
  if (к.dataset.tochki === 'akcent' && (имя === '--text' || имя === '--steel')) имя = '--steel-hi'
  return getComputedStyle(к).getPropertyValue(имя).trim() || запас
}

// Загрузчик для страницы: один активный мотив на канвасе, переключение при смене темы, «замедлить» от пользователя и батареи.
const МОТИВ = (() => {
  let холст = null, текущий = null, тема = null, замедл = false, наБатарее = false
  const медленно = () => замедл || наБатарее
  const метка = () => document.documentElement.classList.toggle('slow', медленно()) // линза в медленном режиме выключается
  if (navigator.getBattery) navigator.getBattery().then((b) => {
    const обновить = () => { наБатарее = !b.charging; метка() }
    b.addEventListener('chargingchange', обновить); обновить()
  }).catch(() => {})

  function запустить(т) {
    текущий?.stop(); текущий = null
    тема = т
    if (!холст) return
    // Есть файл фона — он и есть фон: мотив гасим вместе с холстом (превью-миниатюры в настройках идут мимо этой ветки)
    if (typeof ФОН !== 'undefined' && ФОН.применить(т)) { холст.style.display = 'none'; return }
    холст.style.display = ''
    холст.dataset.motiv = т.motiv // CSS-маска затемнения под содержимым зависит от мотива
    холст.getContext('2d').clearRect(0, 0, холст.width, холст.height)
    const м = МОТИВЫ[т.motiv] || МОТИВЫ.net
    текущий = м.sozdat(холст, т.nastrojkiMotiva || {}, { zamedlit: медленно })
  }
  return {
    старт(канвас) {
      холст = канвас
      const т = window.silasTheme?.текущая?.()
      if (!т) return
      запустить(т)
      window.silasTheme.наИзменение((н) => запустить(н))
    },
    замедлить(v) { замедл = !!v; метка() },
    // Волна по полю знаков при смене профиля: есть только у мотива «znaki», у остальных вызов просто ничего не делает
    волна() { текущий?.волна?.() },
    экземпляр: () => текущий, // для проверки (число точек и т.п.)
    // Для превью карточек тем: независимый экземпляр на своём холсте (не трогает основной)
    миниатюра(канвас, т) { return (МОТИВЫ[т.motiv] || МОТИВЫ.net).sozdat(канвас, т.nastrojkiMotiva || {}, { zamedlit: () => замедл, миниатюра: true, палитра: [1, 2, 3, 4, 5, 6].map((i) => т.tokeny['p' + i]), текст: т.tokeny.tekst, steel: т.tokeny.steel }) },
  }
})()
