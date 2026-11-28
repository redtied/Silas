// Механика оверлея, общая для настроек приложения и панели профиля: появление, анимация выхода, клик по подложке,
// Esc (приходит из main, потому что фокус в view), плашка несохранённых изменений ВНУТРИ панели.
// Модальный диалог Electron не используем: в Electron он вешает процесс.
// Страница передаёт: запуск(состояние), грязный(), сохранить() → true/false, отбросить(), закрытьВерхний() → true, если закрыл диалог.
function оверлей(о) {
  const body = document.body
  const плашка = document.getElementById('plashka')
  let закрывается = false

  function закрытьСПлавно(после) {
    if (закрывается) return
    закрывается = true
    if (плашка) плашка.hidden = true
    body.classList.add('uhod'); body.classList.remove('on')
    // view в main убирается ПОСЛЕ выхода: убранный сразу не успел бы показать анимацию
    const мс = parseFloat(getComputedStyle($('okno')).transitionDuration) * 1000 || 0
    setTimeout(() => { (после || мост.закрытьНастройки)(); закрывается = false }, мс + 30)
  }
  // Esc из main и клик по подложке: сначала закрываем верхний диалог, потом смотрим на черновик
  function запросЗакрыть() {
    if (закрывается || о.нельзяЗакрыть) return // экран первого запуска закрывается только своей кнопкой
    if (typeof открытый !== 'undefined' && открытый) { закрытьСписок(); return } // открытая выпадашка закрывается первой
    if (плашка && !плашка.hidden) { плашка.hidden = true; return }
    if (о.закрытьВерхний?.()) return
    if (о.грязный?.() && плашка) { плашка.hidden = false; $('pl-sohr').focus(); return }
    закрытьСПлавно()
  }
  $('stranica').addEventListener('mousedown', (e) => { if (e.target === $('stranica')) запросЗакрыть() })
  if (плашка) {
    $('pl-nazad').onclick = () => { плашка.hidden = true }
    $('pl-otmena').onclick = () => { о.отбросить?.(); закрытьСПлавно() }
    $('pl-sohr').onclick = async () => { if (await о.сохранить()) закрытьСПлавно(); else плашка.hidden = true }
  }

  // Каждый показ оверлея приходит состоянием из main (settings-window.ts)
  async function показ(с) {
    if (плашка) плашка.hidden = true
    // О ГОТОВНОСТИ ДОКЛАДЫВАЕМ ДО СБОРКИ РАЗДЕЛА, И ЭТО ВАЖНО.
    // Сторож в main (sloy.ts) снимает слой, если страница молчит дольше трёх секунд. Раньше доклад шёл ПОСЛЕ
    // запуск(), то есть после всего, что раздел успел дождаться. Стоило одному разделу спросить что-то по сети
    // (список устройств аккаунта — релеи), и окно настроек переставало открываться ВООБЩЕ: «Не открылось:
    // настройки». Сторож должен проверять, что страница ЖИВА, а не что данные приехали.
    // Падение запуска по-прежнему разбирается ниже: о нём говорим main явно, и слой снимается.
    мост.слойГотов()
    // Доклад сняли со сторожа — значит, свой нужен: запуск может не упасть, а зависнуть (мост не ответил никогда).
    // Тогда на окне висел бы пустой слой, который ест мышь и клавиатуру, — это хуже любой ошибки.
    const зависание = setTimeout(() => мост.слойСбой('раздел не собрался за 12 с'), 12000)
    // Запуск может упасть (ошибка в разделе, мост не ответил). Раньше исключение молча терялось, класс появления не ставился, и
    // прозрачный слой на всё окно оставался есть мышь и клавиатуру — «браузер повис». Теперь о сбое говорим main, он снимает слой
    // и показывает сообщение в шапке.
    try { await о.запуск(с) } catch (e) { clearTimeout(зависание); console.error('[оверлей] показ упал', e); мост.слойСбой(String(e && e.message || e)); return }
    clearTimeout(зависание)
    // Появление: сначала сбрасываем состояние выхода и даём кадр на старт из прозрачного
    закрывается = false
    body.classList.remove('uhod', 'on')
    requestAnimationFrame(() => requestAnimationFrame(() => body.classList.add('on')))
    о.приПоказе?.()
  }
  if (!мост) body.textContent = 'Окно работает только внутри Silas'
  else { мост.наСостояниеНастроек(показ); мост.наЗапросЗакрыть(запросЗакрыть) }
  двигать(о)
  return { закрытьСПлавно, запросЗакрыть }
}

// Панель — не окно ОС, а блок на прозрачном слое, поэтому двигаем её сами: тянется за шапку, не вылезает за край окна, позиция запоминается
// (по странице: у настроек, панели профиля и менеджера свои), двойной клик по шапке возвращает в центр. Сдвиг — css-свойство translate, а не
// transform: на transform уже сидит анимация появления и выхода. Экран входа (нельзяЗакрыть) не двигается: он блокирует работу.
function двигать(о) {
  const ручка = document.querySelector('.shapka, .p-shapka, .m-shapka'), окно = $('okno')
  if (о.нельзяЗакрыть || !ручка || !окно) return
  const ключ = 'silas-okno-' + (location.pathname.split('/').pop() || 'okno')
  let x = 0, y = 0
  try { const s = JSON.parse(localStorage.getItem(ключ) || 'null'); if (s) { x = +s.x || 0; y = +s.y || 0 } } catch { /* без хранилища — по центру */ }
  let ax = 0, ay = 0 // что реально применено к окну сейчас: база считается от него, а не от новых x, y
  const нарисовать = () => { ax = x; ay = y; окно.style.translate = x || y ? `${x}px ${y}px` : '' }
  const зажать = () => {
    const р = окно.getBoundingClientRect(), бx = р.left - ax, бy = р.top - ay // где окно стояло бы без сдвига (вычитаем применённый сдвиг)
    const огр = (v, база, размер, всего) => { const мин = -база, макс = всего - размер - база; return мин > макс ? (мин + макс) / 2 : Math.min(макс, Math.max(мин, v)) }
    x = огр(x, бx, р.width, innerWidth); y = огр(y, бy, р.height, innerHeight)
  }
  const сохранить = () => { try { localStorage.setItem(ключ, JSON.stringify({ x, y })) } catch { /* не критично */ } }
  const живое = (t) => t instanceof Element && t.closest('button, input, textarea, select, a, [role=tab], .pole, .sld, .dd, .tumbler')
  ручка.style.cursor = 'grab'; ручка.style.touchAction = 'none'
  let старт = null
  ручка.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || живое(e.target)) return
    зажать(); старт = { px: e.clientX, py: e.clientY, x, y }; ручка.setPointerCapture(e.pointerId); ручка.style.cursor = 'grabbing'; окно.style.transition = 'none'
  })
  ручка.addEventListener('pointermove', (e) => { if (!старт) return; x = старт.x + e.clientX - старт.px; y = старт.y + e.clientY - старт.py; зажать(); нарисовать() })
  const отпустить = () => { if (!старт) return; старт = null; ручка.style.cursor = 'grab'; окно.style.transition = ''; сохранить() }
  ручка.addEventListener('pointerup', отпустить); ручка.addEventListener('pointercancel', отпустить)
  ручка.addEventListener('dblclick', (e) => {
    if (живое(e.target)) return
    x = 0; y = 0; окно.style.transition = 'translate var(--t) var(--ease)'; нарисовать(); сохранить()
    setTimeout(() => { окно.style.transition = '' }, 260)
  })
  addEventListener('resize', () => { зажать(); нарисовать() })
  // страница живёт между показами: возвращаем запомненное место и проверяем, что оно ещё внутри окна
  о.приПоказе = () => { зажать(); нарисовать() }
  нарисовать()
}