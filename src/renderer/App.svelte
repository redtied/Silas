<script lang="ts">
  import type { SilasAPI, СостояниеВкладок, Тост } from '../shared/ipc'
  import { ВЫСОТА_ШАПКИ, ВЫСОТА_ПЛАШКИ, ШИРИНА_КНОПОК_ОКНА } from '../shared/tokens'
  import { цветМетки } from '../shared/color'
  import { слово } from '../shared/i18n'
  import { flip } from 'svelte/animate'
  import { cubicOut } from 'svelte/easing'
  import Ava from './Ava.svelte'
  import Logo from './Logo.svelte'
  import { ВИД_ЗАВОДСКОЙ, копияВида, ЭЛЕМЕНТЫ_ШАПКИ, type Вид, type ЭлементШапки, type РежимШирины } from '../shared/vid'
  import { расчётШапки, свободноеМесто, цепочка, минШирина, type ГеомШапки } from '../shared/shapka-layout'
  const ПОРОГ = 6, СЕТКА = 4

  const silas = (window as unknown as { silas: SilasAPI }).silas
  // Движение вкладок по design/animacii.md: новая — opacity + translateY(-4px) за --t; закрытие — opacity + scale(.96) за --t-tap;
  // соседи съезжаются через FLIP за --t. Длительности берём из токенов (с «уменьшить движение» они становятся 0).
  // Порядок вкладок перетаскиванием (как в Chrome): порог 4 px, чтобы обычный клик не считался перетаскиванием; вкладка встаёт на место по положению
  // курсора, соседи расступаются (FLIP, animate:flip), на её месте — щель. Новый порядок уходит в main (silas.переставитьВкладку): он его хранит,
  // пишет в сессию и по нему же считает Ctrl+1…9. Пока ответа нет, держим порядок локально.
  const ПОРОГ_ПЕРЕТАСКИВАНИЯ = 4
  // Вынос вкладки в своё окно: вкладку надо увести ВНИЗ от полосы дальше, чем на её собственную высоту с запасом. Порог большой
  // нарочно — случайно дрогнувшая рука не должна плодить окна, а кто тянет вкладку на рабочий стол, тянет её далеко.
  const ПОРОГ_ВЫНОСА = 64
  let локальныеВкладки = $state<СостояниеВкладок['tabs'] | null>(null)
  let тянутаяВкладка = $state<number | null>(null)
  let выноситься = $state(false) // вкладку увели из полосы: подсказка «отпусти — откроется в своём окне»
  // Имя профиля ЧУЖОГО окна под курсором. Пока вкладку тянут, спрашиваем main: страница про другие окна не знает
  // ничего, а человек должен видеть заранее, уйдёт вкладка в новое окно или перейдёт в то, что под курсором.
  // Без этого перенос выглядел угадайкой: отпустил — и ищи, куда делась вкладка.
  let переносВ = $state<string | null>(null)
  let подавитьКлик = false
  function нажатиеВкладки(e: PointerEvent, id: number) {
    if (e.button !== 0 || (e.target as Element).closest('.x') || правка) return
    const х0 = e.clientX, у0 = e.clientY; let начато = false; let опрос: ReturnType<typeof setInterval> | undefined
    // Последнюю вкладку профиля выносить некуда: окно осталось бы пустым, а новое — таким же. main это тоже проверяет.
    const можноВынести = () => (локальныеВкладки ?? состояние.tabs).length > 1
    const движение = (м: PointerEvent) => {
      if (!начато) { if (Math.abs(м.clientX - х0) < ПОРОГ_ПЕРЕТАСКИВАНИЯ && м.clientY - у0 < ПОРОГ_ПЕРЕТАСКИВАНИЯ) return; начато = true; подавитьКлик = true; тянутаяВкладка = id; локальныеВкладки = [...состояние.tabs] }
      const былоВыноса = выноситься
      выноситься = можноВынести() && м.clientY - у0 > ПОРОГ_ВЫНОСА
      if (выноситься && !былоВыноса) опрос = setInterval(() => void silas.окноПодКурсором().then((и) => { переносВ = выноситься ? и : null }), 200)
      if (!выноситься && былоВыноса) { clearInterval(опрос); переносВ = null }
      if (выноситься) return // тянем вниз, из полосы: порядок больше не меняем, иначе вкладка прыгала бы под курсором
      const узлы = [...document.querySelectorAll('.tab')] as HTMLElement[]
      const список = локальныеВкладки!, из = список.findIndex((в) => в.id === id)
      // индекс = сколько ДРУГИХ вкладок целиком левее курсора
      let в = 0; узлы.forEach((у, i) => { if (i !== из) { const р = у.getBoundingClientRect(); if (м.clientX > р.left + р.width / 2) в++ } })
      if (в !== из) { const н = [...список]; const [т] = н.splice(из, 1); н.splice(в, 0, т); локальныеВкладки = н }
    }
    const конец = () => {
      removeEventListener('pointermove', движение); removeEventListener('pointerup', конец); removeEventListener('pointercancel', конец)
      if (начато && выноситься) silas.вынестиВкладку(id)
      else if (начато && локальныеВкладки) { const индекс = локальныеВкладки.findIndex((в) => в.id === id); if (индекс !== состояние.tabs.findIndex((в) => в.id === id)) silas.переставитьВкладку(id, индекс); setTimeout(() => { локальныеВкладки = null }, 500) }
      if (выноситься) локальныеВкладки = null
      clearInterval(опрос); переносВ = null
      тянутаяВкладка = null; выноситься = false; setTimeout(() => { подавитьКлик = false }, 0)
    }
    addEventListener('pointermove', движение); addEventListener('pointerup', конец); addEventListener('pointercancel', конец)
  }
  const токен = (имя: string) => parseFloat(getComputedStyle(document.documentElement).getPropertyValue(имя)) || 0
  const вход = () => ({ duration: токен('--t'), easing: cubicOut, css: (t: number) => `opacity:${t};transform:translateY(${(1 - t) * -4}px)` })
  const выход = () => ({ duration: токен('--t-tap'), css: (t: number) => `opacity:${t};transform:scale(${0.96 + 0.04 * t})` })
  // Плашки в шапке (блокировка, вопросы, сообщения): въезд сверху на свою высоту за 240 мс, уход за 160 — по animacii.md.
  // Длительности считаем от токена --t, а не числом: при «уменьшить движение» он равен нулю, и движение честно исчезает.
  const плашкаВход = () => ({ duration: Math.round(токен('--t') * 1.2), easing: cubicOut, css: (t: number) => `opacity:${t};transform:translateY(${(1 - t) * -100}%)` })
  const плашкаВыход = () => ({ duration: Math.round(токен('--t') * 0.8), css: (t: number) => `opacity:${t};transform:translateY(${(1 - t) * -100}%)` })
  const РЕЖИМ = { privatnost: слово('hdr.mode.privatnost'), profili: слово('hdr.mode.profili') } as const

  let состояние = $state<СостояниеВкладок>({ tabs: [], activeId: null, profiles: [], activeProfileId: 0, site: null, avatarsUrl: '' })
  let адрес = $state('')
  let плашка = $state(false)
  // Лента вкладок: прокручиваемая часть полосы. Нужна ссылка, чтобы подкручивать активную вкладку в видимую часть —
  // переключение с клавиатуры (Ctrl+Tab) иначе выбирает вкладку, которой на экране не видно.
  let лента = $state<HTMLDivElement | null>(null)
  $effect(() => {
    const ид = состояние.activeId
    const список = локальныеВкладки ?? состояние.tabs
    if (!лента || ид == null || !список.length) return
    // Заголовки читаем нарочно: от них зависит ширина вкладки. Заголовок приходит ПОЗЖЕ самой вкладки («Новая вкладка»
    // → имя сайта), вкладки сдвигаются, и прокрутка, посчитанная один раз при открытии, оставляла активную за краем.
    for (const t of список) void t.title
    const узел = лента.children[список.findIndex((t) => t.id === ид)]
    if (!(узел instanceof HTMLElement)) return
    // Считаем сами по offsetLeft, а не зовём scrollIntoView: offsetLeft — это место в раскладке, его не сдвигает
    // анимация flip (она двигает transform), поэтому только что вставленная вкладка не уводит прокрутку не туда.
    // offsetLeft у обоих считается от общего родителя (шапка позиционирована), поэтому вычитаем: иначе к месту вкладки
    // приплюсовывался бы отступ полосы слева, и активная вкладка упиралась ровно в этот отступ за краем.
    const край = 8
    const лево = узел.offsetLeft - лента.offsetLeft, право = лево + узел.offsetWidth
    if (лево - край < лента.scrollLeft) лента.scrollLeft = Math.max(0, лево - край)
    else if (право + край > лента.scrollLeft + лента.clientWidth) лента.scrollLeft = право + край - лента.clientWidth
  })
  // Раскладка шапки — свободная расстановка блоков (shared/vid.ts → БлокШапки, расчёт в shared/shapka-layout.ts), хранится в settings.json
  let вид = $state<Вид>(silas.вид())
  silas.наВид((в) => { вид = в })
  let правка = $state(false) // режим «Настроить шапку»: блоки в рамках, тянутся мышью, у выбранного — ширина, слой, скрытие
  let снимок: Вид | null = null // раскладка на входе в правку: «Отмена» возвращает её
  silas.наФокусАдреса(() => { const п = document.getElementById('адрес') as HTMLInputElement | null; п?.focus(); п?.select() })
  silas.наПравкуШапки(() => { снимок = копияВида(вид); правка = true; выбран = null; высота() })
  const ЯРЛЫК: Record<ЭлементШапки, string> = { znak: слово('hdr.el.znak'), nav: слово('hdr.el.nav'), adres: слово('hdr.el.adres'), shield: слово('hdr.el.shield'), chip: слово('hdr.el.chip') }
  const РЕЖИМЫ: Array<[РежимШирины, string]> = [['avto', слово('hdr.w.avto')], ['fix', слово('hdr.w.fix')], ['dolya', слово('hdr.w.dolya')], ['do-soseda', слово('hdr.w.sosed')]]

  let W = $state(0) // ширина ряда шапки; пересчёт раскладки при любом ресайзе окна
  let естественные = $state<Partial<Record<ЭлементШапки, number>>>({}) // измеренная ширина блоков «по содержимому» (имя профиля, счётчик щита)
  let выбран = $state<ЭлементШапки | null>(null)
  let тянут = $state<{ id: ЭлементШапки; left: number } | null>(null)
  let направляющая = $state<number | null>(null)
  const ширинаОкна = $derived(W || window.innerWidth)
  const геом = $derived(расчётШапки(вид.шапка, ширинаОкна, естественные, тянут ?? undefined))
  const скрытые = $derived(ЭЛЕМЕНТЫ_ШАПКИ.filter((э) => вид.шапка[э].skryt))

  // Меряем блоки «по содержимому»: их ширину задаёт содержимое, а не раскладка, и она меняется (имя профиля, щит появился/исчез)
  function замер(узел: HTMLElement, id: ЭлементШапки) {
    const о = new ResizeObserver(() => { if (вид.шапка[id].shirina.rezhim === 'avto') естественные[id] = узел.offsetWidth })
    о.observe(узел)
    return { destroy: () => о.disconnect() }
  }
  const сохранить = (н: Вид) => { вид = н; silas.задатьВид(н) }
  const изменить = (ф: (н: Вид) => void) => { const н = копияВида(вид); ф(н); сохранить(н) }

  // Перетаскивание: сетка 4 px, края и центры окна и соседей, Alt — без прилипания. На отпускании — якорь по ближайшей трети окна.
  let нажатие: { id: ЭлементШапки; x: number; left0: number; двигали: boolean } | null = null
  function нажать(e: PointerEvent, id: ЭлементШапки) {
    if (!правка || e.button !== 0) return
    e.preventDefault(); выбран = id
    const г = геом[id]; if (!г) return
    нажатие = { id, x: e.clientX, left0: г.left, двигали: false }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  function двигать(e: PointerEvent) {
    if (!нажатие) return
    const { id, x, left0 } = нажатие, ширина = геом[id]?.width ?? 0
    if (!нажатие.двигали && Math.abs(e.clientX - x) < 3) return
    нажатие.двигали = true
    let л = left0 + e.clientX - x, лин: number | null = null
    if (!e.altKey) {
      const линии = [0, ширинаОкна / 2, ширинаОкна]
      for (const д of ЭЛЕМЕНТЫ_ШАПКИ) { const г = геом[д]; if (г && д !== id && г.width > 0) линии.push(г.left, г.left + г.width / 2, г.left + г.width) }
      let лучший = ПОРОГ + 1
      for (const см of [0, ширина / 2, ширина]) for (const ли of линии) { const р = ли - (л + см); if (Math.abs(р) < Math.abs(лучший) && Math.abs(р) <= ПОРОГ) { лучший = р; лин = ли } }
      л = лин !== null ? л + лучший : Math.round(л / СЕТКА) * СЕТКА
    }
    направляющая = лин
    тянут = { id, left: л }
  }
  function отпустить() {
    const н = нажатие; нажатие = null; направляющая = null
    if (!н || !тянут || !н.двигали) { тянут = null; return }
    const id = н.id, ширина = геом[id]?.width ?? 0
    const следом = цепочка(вид.шапка, id) // блоки, привязанные к этому, едут вместе с ним — с ними не сравниваем
    const чужие: ГеомШапки = {}
    for (const д of ЭЛЕМЕНТЫ_ШАПКИ) if (д !== id && !следом.has(д) && геом[д]) чужие[д] = геом[д]
    const л = свободноеМесто(чужие, id, Math.min(Math.max(тянут.left, 0), Math.max(0, ширинаОкна - ширина)), ширина, ширинаОкна)
    тянут = null
    if (л === null) return // места нет — блок возвращается, где был
    изменить((в) => {
      const б = в.шапка[id]; delete б.privyazka; б.sloy = б.sloy
      const цент = л + ширина / 2, доля = цент / ширинаОкна
      if (б.shirina.rezhim === 'do-soseda' || доля < 1 / 3) { б.ax = 'l'; б.dx = Math.round(л) }
      else if (доля > 2 / 3) { б.ax = 'r'; б.dx = Math.round(ширинаОкна - (л + ширина)) }
      else { б.ax = 'c'; б.dx = Math.round(цент - ширинаОкна / 2) }
    })
  }
  // Ручка ширины у правого края выбранного блока: тянешь — режим «фикс.» (у «доли окна» остаётся долей)
  function ручкаНажать(e: PointerEvent) {
    if (!выбран) return
    e.preventDefault(); e.stopPropagation()
    const id = выбран, w0 = геом[id]?.width ?? 0, x0 = e.clientX, м = минШирина(id)
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    const дв = (ev: PointerEvent) => {
      const w = Math.min(Math.max(Math.round(w0 + ev.clientX - x0), м), ширинаОкна)
      const н = копияВида(вид), ш = н.шапка[id].shirina
      if (ш.rezhim === 'dolya') ш.dolya = Math.min(100, Math.max(5, Math.round(w / ширинаОкна * 100)))
      else { ш.rezhim = 'fix'; ш.px = w }
      вид = н
    }
    const конец = () => { removeEventListener('pointermove', дв); removeEventListener('pointerup', конец); silas.задатьВид($state.snapshot(вид)) } // прокси состояния через IPC не клонируется — отдаём снимок
    addEventListener('pointermove', дв); addEventListener('pointerup', конец)
  }
  function режимШирины(id: ЭлементШапки, р: РежимШирины) {
    const г = геом[id]; if (!г) return
    изменить((н) => {
      const б = н.шапка[id], ш = б.shirina
      ш.rezhim = р
      if (р === 'fix') ш.px = Math.max(минШирина(id), Math.round(г.width))
      if (р === 'dolya') ш.dolya = Math.min(100, Math.max(5, Math.round(г.width / ширинаОкна * 100)))
      if (р === 'do-soseda' && !б.privyazka) { б.ax = 'l'; б.dx = Math.round(г.left) } // «до соседа» растёт вправо от левого края
    })
  }
  const слой = (id: ЭлементШапки, д: number) => изменить((н) => { н.шапка[id].sloy = Math.max(-20, Math.min(20, н.шапка[id].sloy + д)) })
  const скрыть = (id: ЭлементШапки, да: boolean) => { изменить((н) => { н.шапка[id].skryt = да }); if (да && выбран === id) выбран = null }
  const вернутьНаМесто = (id: ЭлементШапки) => изменить((н) => { н.шапка[id] = копияВида(ВИД_ЗАВОДСКОЙ).шапка[id] })
  function сброситьШапку() { изменить((н) => { н.шапка = копияВида(ВИД_ЗАВОДСКОЙ).шапка }); выбран = null } // сбрасываем только шапку: стартовая — отдельно
  // И «Готово», и «Отмена» возвращают человека в настройки «Внешний вид», откуда он пришёл
  function готово() { правка = false; выбран = null; высота(); silas.шапкаГотово() }
  function отмена() { if (снимок) { вид = снимок; silas.задатьВид(снимок) } готово() }
  // Сообщение с кнопкой (ссылка открыта в другом профиле). Переключение профиля — только по нажатию человека, не само.
  let тост = $state<Тост | null>(null)
  let таймерТоста: ReturnType<typeof setTimeout> | undefined
  silas.наТост((т) => { тост = т; высота(); clearTimeout(таймерТоста); if (т.вопрос === undefined && !т.закреп && !т.пароль) таймерТоста = setTimeout(() => { тост = null; высота() }, 9000) }) // вопрос о разрешении висит, пока не ответили (main сам откажет через минуту)
  const вопросТекст = (j: string): string => { try { const к = JSON.parse(j) as { origin: string; p: string; m: string[] }; const ключ = к.p === 'media' ? (к.m.length === 1 ? (к.m[0] === 'audio' ? 'perm.ask.mic' : 'perm.ask.cam') : 'perm.ask.media') : 'perm.ask.' + к.p; return слово(ключ, { site: к.origin }) } catch { return '' } }
  const закрепТекст = (j: string): { имя: string } => { try { return { имя: (JSON.parse(j) as { name: string }).name } } catch { return { имя: '' } } }
  const ответить = (id: number, ok: boolean) => { silas.разрешениеОтвет(id, ok); закрытьТост() }
  const закрытьТост = () => { тост = null; clearTimeout(таймерТоста); высота() }
  let ошибкаПрокси = $state<string | null>(null) // прокси не работает: плашка с кнопкой «Настройки сети»

  // --- Полёт файла к кнопке загрузок (как в Safari) ---
  // Зачем: загрузка начинается молча, и человек не понимает, случилось ли вообще что-нибудь после нажатия. Маленький
  // «файл», улетающий к кнопке загрузок, отвечает на это без единого слова и без плашки.
  //
  // ПОЧЕМУ ПОЛЁТ НЕ ОТ САМОЙ ССЫЛКИ. Шапка — отдельный view высотой в саму шапку; нарисовать что-то поверх страницы
  // она физически не может, страница лежит в своей вьюхе. Прозрачный слой на всё окно тоже не вариант: вьюха в
  // Electron забирает мышь целиком, и пол секунды окно не принимало бы нажатий. Поэтому файл выходит из нижней кромки
  // шапки РОВНО ПОД КУРСОРОМ (главное — связь с местом, где нажали) и летит к кнопке.
  // Движутся только transform и opacity (design/animacii.md), элемент живёт 560 мс и убирает себя сам.
  let полёты = $state<Array<{ н: number; x: number; y: number; dx: number; dy: number }>>([])
  let счётПолётов = 0
  silas.наПолётЗагрузки((т) => {
    // Кнопка загрузок приходит тем же сообщением о состоянии, что и сама загрузка, но отрисуется чуть позже —
    // поэтому цель ищем не сразу. Не нашли (кнопка скрыта) — целимся в правый край шапки.
    // Таймером, а НЕ requestAnimationFrame: у перекрытого окна кадров нет вовсе, и rAF тогда не случается никогда —
    // полёт молча терялся бы у того, кто качает файл из окна, лежащего под другим (поймано стендом).
    setTimeout(() => {
      const кн = document.querySelector('.dlbtn') as HTMLElement | null
      const р = кн?.getBoundingClientRect()
      const цx = р ? р.left + р.width / 2 : innerWidth - 80
      const цy = р ? р.top + р.height / 2 : ВЫСОТА_ШАПКИ / 2
      const x = Math.max(12, Math.min(innerWidth - 12, т.x))
      const y = ВЫСОТА_ШАПКИ - 4 // нижняя кромка шапки: ниже её вьюха и заканчивается
      const н = ++счётПолётов
      полёты = [...полёты, { н, x, y, dx: цx - x, dy: цy - y }]
      setTimeout(() => { полёты = полёты.filter((п) => п.н !== н) }, 560)
    }, 60)
  })

  const профиль = $derived(состояние.profiles.find((p) => p.id === состояние.activeProfileId))
  const текущийUrl = $derived(состояние.tabs.find((t) => t.id === состояние.activeId)?.url ?? '')
  // Грузится ли АКТИВНАЯ вкладка: полоса под шапкой показывает только её. Полоса от фоновой вкладки врала бы о том,
  // что человек видит прямо сейчас.
  const грузится = $derived(!!состояние.tabs.find((t) => t.id === состояние.activeId)?.loading)
  const https = $derived(текущийUrl.startsWith('https://'))
  const сайт = $derived(состояние.site)

  silas.наСостояние((s) => {
    состояние = s
    const былаОшибка = ошибкаПрокси
    ошибкаПрокси = s.proxyError ?? null
    if (былаОшибка !== ошибкаПрокси) высота()
    // Ушли на страницу без сайта (стартовая) — плашке про блокировку там делать нечего, закрываем и возвращаем высоту.
    if (!s.site && плашка) { плашка = false; высота() }
    // Не затираем то, что юзер сейчас печатает — синхронизируем только если поле не в фокусе.
    if (document.activeElement?.id !== 'адрес') {
      адрес = s.tabs.find((t) => t.id === s.activeId)?.url.replace(/^about:blank$/, '') ?? ''
    }
  })

  // Плашка про блокировку раздвигает шапку РЕАЛЬНОЙ высотой вьюхи (main меняет её и сдвигает вкладки): выпадашка
  // поверх страницы не вышла бы — WebContentsView вкладки рисуется поверх шапки. Высоту не анимируем (на i3 дёргается).
  // Меню профиля тут не живёт вообще: оно отдельный прозрачный view поверх вкладки (main/menu.ts).
  const высота = () => silas.высота(ВЫСОТА_ШАПКИ + (правка ? ВЫСОТА_ПЛАШКИ * 2 : плашка || ошибкаПрокси || тост ? ВЫСОТА_ПЛАШКИ : 0))
  function переключитьПлашку(открыть = !плашка) {
    плашка = открыть
    высота()
  }
  // Исключение по домену, не глобальный выключатель. Домен определяет main по активной вкладке.
  function решить(отключить: boolean) {
    silas.блокировкаДляСайта(отключить)
    переключитьПлашку(false)
  }

  // Подпись под именем профиля: страна и адрес, с которого сайты видят ЭТОТ профиль. Пока прокси не проверен, честно
  // пишем «не проверен» — показать страну из настроек было бы обещанием, которого никто не проверял.
  function подписьЧипа(п: Профиль): string {
    const пр = п.proxy
    if (!пр || пр.tip === 'net') return слово('hdr.chip.direct')
    const г = п.proxyGeo
    if (!г?.ip) return слово('hdr.chip.unchecked')
    return [г.countryCode, г.ip].filter(Boolean).join(' · ')
  }

  function отправить(e: SubmitEvent) {
    e.preventDefault()
    if (адрес.trim()) silas.перейти(адрес.trim())
  }
</script>

<svelte:window onkeydown={(e) => { if (e.key !== 'Escape') return; if (правка) готово(); else if (плашка) переключитьПлашку(false) }} />

<header style="--mark: {профиль ? цветМетки(профиль.metka, профиль.id) : 'var(--steel-hi)'}">
  <div class="tabs" style="padding-right: {ШИРИНА_КНОПОК_ОКНА}px">
    <!-- Лента вкладок прокручивается отдельно от кнопки «+»: тридцатая вкладка раньше уезжала за край окна
         и добраться до неё мышью было нельзя вообще. Активная вкладка подкручивается в видимую часть сама. -->
    <div class="lenta" bind:this={лента}>
    {#each (локальныеВкладки ?? состояние.tabs) as t (t.id)}
      <!-- Крестик отдельной кнопкой рядом: кнопка внутри кнопки — невалидный HTML -->
      <!-- Спящая вкладка: тусклая и с точкой-кружком вместо заполненной. Прятать её нельзя, человек должен видеть, что она на месте -->
      <!-- data-id: по нему вкладку находят наши же проверочные стенды, а в коде он не нужен — читается из each -->
      <div class="tab" data-id={t.id} class:active={t.id === состояние.activeId} class:spit={t.sleeping} class:lifted={тянутаяВкладка === t.id} class:vynos={выноситься && тянутаяВкладка === t.id} onpointerdown={(e) => нажатиеВкладки(e, t.id)} oncontextmenu={(e) => { e.preventDefault(); silas.менюВкладки(t.id, e.clientX, e.clientY) }} in:вход out:выход animate:flip={{ duration: токен('--t'), easing: cubicOut }}>
        {#if t.loading}<span class="dot" aria-label={слово('tab.loading')}></span>{:else if t.sleeping}<span class="dot spit" aria-label={слово('tab.sleeping')}></span>{/if}
        <button class="title" title={t.sleeping ? слово('tab.sleepingHint') : t.title} onclick={() => { if (!подавитьКлик) silas.выбрать(t.id) }}>{t.title}</button>
        <button class="x" aria-label={слово('tab.close')} onclick={() => silas.закрыть(t.id)}>
          <svg viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8" /></svg>
        </button>
      </div>
    {/each}
    </div>
    {#if выноситься}
      <!-- Подсказка на время перетаскивания: куда именно уйдёт вкладка, если отпустить прямо сейчас -->
      <span class="vynos-tip" in:вход>{переносВ === null ? слово('tab.outNew') : слово('tab.outTo', { имя: переносВ || слово('hdr.chip.none') })}</span>
    {/if}
    <button class="plus" aria-label={слово('tab.new')} title={слово('tab.newHint')} onclick={() => silas.новаяВкладка()}>
      <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 3v10M3 8h10" /></svg>
    </button>
  </div>

  {#snippet элемент(id: ЭлементШапки)}
    {#if id === 'znak'}
      <span class="logo"><Logo /></span>
    {:else if id === 'nav'}
      <button type="button" class="ic" aria-label={слово('nav.back')} onclick={() => silas.назад()}>
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3L5 8l5 5" /></svg>
      </button>
      <button type="button" class="ic" aria-label={слово('nav.forward')} onclick={() => silas.вперёд()}>
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3l5 5-5 5" /></svg>
      </button>
      <button type="button" class="ic" aria-label={слово('nav.reload')} onclick={() => silas.обновить()}>
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5V5h-2.5" /></svg>
      </button>
    {:else if id === 'adres'}
      <label class="addr">
        <!-- Метка профиля: единственный цвет в шапке рядом с аватаром и кромкой активной вкладки -->
        <span class="mark" title={слово('hdr.mark', { name: профиль?.name ?? '' })}></span>
        {#if https}
          <svg class="lock" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-label={слово('hdr.secure')}><rect x="3" y="7" width="10" height="7" rx="2" /><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" /></svg>
        {/if}
        <input id="адрес" bind:value={адрес} placeholder={слово('hdr.addr')} spellcheck="false" />
        {#if (состояние.zoom ?? 100) !== 100}
          <!-- Масштаб страницы не 100%: значок с числом, нажатие возвращает 100% -->
          <button type="button" class="zoom" title={слово('hdr.zoom.tip', { z: состояние.zoom ?? 100 })} aria-label={слово('hdr.zoom.aria', { z: состояние.zoom ?? 100 })} onclick={(e) => { e.preventDefault(); silas.масштабСбросить() }}>
            <svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><circle cx="7" cy="7" r="4.2" /><path d="M10.2 10.2L13.5 13.5M5.2 7h3.6" />{#if (состояние.zoom ?? 100) > 100}<path d="M7 5.2v3.6" />{/if}</svg>
            <span>{состояние.zoom}%</span>
          </button>
        {/if}
      </label>
    {:else if id === 'shield'}
      {#if сайт || правка}
        <button type="button" class="shield" class:off={сайт?.exempt} class:open={плашка} aria-label={слово('hdr.shield.aria')} title={сайт?.exempt ? слово('hdr.shield.off') : слово('hdr.shield.count', { n: сайт?.blocked ?? 0 })} onclick={() => переключитьПлашку()}>
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 1.8l5 1.8v4.2c0 3-2.1 5-5 6.4-2.9-1.4-5-3.4-5-6.4V3.6z" />{#if сайт?.exempt}<path d="M3 13L13 3" />{/if}</svg>
          {#if сайт && !сайт.exempt && сайт.blocked > 0}<span class="cnt">{сайт.blocked > 99 ? '99+' : сайт.blocked}</span>{/if}
        </button>
      {/if}
    {:else if id === 'chip' && !профиль}
      <!-- Профиль не выбран: браузер стартует без профиля и ничего не открывает сам. Чип ведёт в меню выбора. -->
      <button type="button" class="chip" aria-haspopup="menu" title={слово('hdr.chip.pick')} onclick={() => silas.менюОткрыть()}>
        <span class="who"><span class="nm">{слово('hdr.chip.none')}</span><span class="md">{слово('hdr.chip.nonet')}</span></span>
        <svg class="chev" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4" /></svg>
      </button>
    {:else if id === 'chip' && профиль}
      <button type="button" class="chip" aria-haspopup="menu" title={слово('hdr.chip.profiles')} onclick={() => silas.менюОткрыть()}>
        <Ava {профиль} avatarsUrl={состояние.avatarsUrl} размер={24} />
        <span class="who">
          <span class="nm">{профиль.name}</span>
          <!-- Вторая строка чипа: вместо режима показываем страну и IP, которые сайты видят СЕЙЧАС. Режим человек
               выбрал сам и помнит, а вот «с какого адреса я сижу» — то, из-за чего склеиваются аккаунты. -->
          <span class="md">{подписьЧипа(профиль)}</span>
        </span>
        {#if профиль.proxy && профиль.proxy.tip !== 'net' && профиль.proxyGeo?.countryCode}
          <span class="flag" title={слово('hdr.chip.ipTip', { ip: профиль.proxyGeo.ip ?? '—' })}>{профиль.proxyGeo.countryCode}</span>
        {:else if !профиль.proxy || профиль.proxy.tip === 'net'}
          <span class="flag net" title={слово('hdr.chip.noProxyTip')}>{слово('hdr.chip.noProxy')}</span>
        {/if}
        <svg class="chev" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4" /></svg>
      </button>
      <!-- Расширения в ШАПКЕ, как в Chrome: закреплённые значки и кнопка-пазл. Раньше они жили только в общих настройках —
           то есть браузер предлагал лезть в настройки, чтобы нажать на кошелёк. Значок — настоящая иконка расширения из
           его манифеста; нет иконки — первая буква имени. Правый клик по значку снимает закрепление. -->
      {#each (состояние.расширения ?? []).filter((р) => р.закреп) as р (р.ид)}
        <!-- Нажатие на значок открывает попап ПОД НИМ, как в Chrome: место кнопки знает только шапка, поэтому
             прямоугольник считаем здесь и отдаём в main. Второе нажатие по тому же значку попап закрывает. -->
        <button type="button" class="extb" title={слово('hdr.ext.open', { имя: р.имя })} aria-label={р.имя}
          onclick={(e) => { const б = (e.currentTarget as HTMLElement).getBoundingClientRect(); silas.расширениеПопап(р.ид, { x: Math.round(б.left), y: Math.round(б.top), w: Math.round(б.width), h: Math.round(б.height) }) }}
          oncontextmenu={(e) => { e.preventDefault(); silas.расширениеЗакрепить(р.ид, false) }}>
          {#if р.значок}<img src={р.значок} alt="" width="16" height="16" />{:else}<span class="bukva">{р.имя.slice(0, 1).toUpperCase()}</span>{/if}
        </button>
      {/each}
      {#if (состояние.расширения ?? []).length > 0}
        <button type="button" class="extb puzzle" title={слово('hdr.ext.all')} aria-label={слово('hdr.ext.all')} onclick={() => silas.расширениеОткрыть('')}>
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M6.4 2.2a1.5 1.5 0 013 0V3h1.9c.4 0 .7.3.7.7v1.9h.8a1.5 1.5 0 010 3h-.8v1.9c0 .4-.3.7-.7.7H9.4v.8a1.5 1.5 0 01-3 0v-.8H4.5a.7.7 0 01-.7-.7V9.4H3a1.5 1.5 0 010-3h.8V4.5c0-.4.3-.7.7-.7h1.9z" /></svg>
        </button>
      {/if}
      <!-- Панели ИИ и кошелёк закреплены в шапке теми же значками, что и расширения: это «приложения» браузера,
           и открываться они должны одним нажатием, а не через меню. вход в них — на самих сайтах, в партиции
           профиля; кошелёк появляется, только если он включён у этого профиля. -->
      <button type="button" class="extb" title={слово('hdr.claude')} aria-label={слово('hdr.claude')} onclick={() => silas.ииОткрыть('claude')}>
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><path d="M8 2.2v11.6M3 4.5l10 7M13 4.5l-10 7" /></svg>
      </button>
      <button type="button" class="extb" title={слово('hdr.gpt')} aria-label={слово('hdr.gpt')} onclick={() => silas.ииОткрыть('gpt')}>
        <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"><path d="M8 2.4 13 5.2v5.6L8 13.6 3 10.8V5.2z" /><path d="M8 5.6 10.6 7v2L8 10.4 5.4 9V7z" /></svg>
      </button>
      {#if состояние.кошелёк}
        <button type="button" class="extb" title={слово('hdr.wallet')} aria-label={слово('hdr.wallet')} onclick={() => silas.кошелёкОткрыть()}>
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"><path d="M2.5 5.2A1.7 1.7 0 0 1 4.2 3.5h7.1c.5 0 .9.4.9.9v.8" /><path d="M2.5 5.2v6.3c0 .6.5 1 1 1h9c.6 0 1-.4 1-1V6.2c0-.6-.4-1-1-1h-9c-.5 0-1-.4-1-1z" /><circle cx="10.9" cy="8.8" r="0.9" fill="currentColor" stroke="none" /></svg>
        </button>
      {/if}
      {#if состояние.чат}
        <!-- Чат справа (Pro). Кнопки нет вовсе, когда Pro нет: кнопка-замок на месте работающей — обман покупателя.
             Кружок — непрочитанные; счёт приходит из main, в самой шапке чата нет. -->
        <button type="button" class="extb chatb" title={слово('hdr.chat')} aria-label={слово('hdr.chat')} onclick={() => silas.чатПереключить()}>
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 7.3c0-2.1 2.5-3.8 5.5-3.8s5.5 1.7 5.5 3.8-2.5 3.8-5.5 3.8c-.7 0-1.4-.1-2-.3L3.5 12.5l.6-1.9c-1-.7-1.6-1.7-1.6-2.8z" /></svg>
          {#if (состояние.чат.непрочитано ?? 0) > 0}<span class="chatn">{состояние.чат.непрочитано > 9 ? '9+' : состояние.чат.непрочитано}</span>{/if}
        </button>
      {/if}
      {#if сайт}
        <!-- Перевод страницы. Текст уходит на сервер, который человек выбрал сам (main/perevod.ts): не выбрал —
             кнопка объясняет это и открывает настройки, а не отправляет страницу молча неизвестно куда. -->
        <button type="button" class="extb" title={слово('hdr.translate')} aria-label={слово('hdr.translate')} onclick={() => silas.переводСтраницы()}>
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M2 4h5.5M4.4 4c0 2.6-.9 4.6-2.4 5.8M3 6.4c.6 1.9 2 3.1 3.6 3.6M8.4 13.5l2.6-7 2.6 7M9.6 11.2h3.4" /></svg>
        </button>
      {/if}
      {#if (состояние.downloads?.всего ?? 0) > 0}
        <!-- Загрузки профиля: кнопка открывает панель (Ctrl+J); точка — есть идущие или ждущие подтверждения -->
        <button type="button" class="dlbtn" class:busy={(состояние.downloads?.идут ?? 0) + (состояние.downloads?.ждут ?? 0) > 0} class:news={состояние.downloads?.новые} title={состояние.downloads?.новые ? слово('dl.button.news') : слово('dl.tip')} aria-label="Загрузки" onclick={() => silas.загрузкиПереключить()}>
          <svg viewBox="0 0 16 16" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 2.5v7M5 6.8L8 9.8l3-3M3 12.5h10" /></svg>
          {#if (состояние.downloads?.ждут ?? 0) > 0}<span class="dlwarn"></span>{/if}
        </button>
      {/if}
      <!-- Живых профилей: упёрлись в потолок — следующий откроемый усыпит самый давний (main/sleep.ts) -->
      <span class="zhivyh" class:warn={(состояние.live ?? 0) >= (состояние.ceiling ?? 99)} title={(состояние.live ?? 0) >= (состояние.ceiling ?? 99) ? слово('hdr.liveFullTip') : слово('hdr.liveTip')}>{(состояние.live ?? 0) >= (состояние.ceiling ?? 99) ? слово('hdr.liveOf', { n: состояние.live ?? 0, max: состояние.ceiling ?? 0 }) : слово('hdr.live', { n: состояние.live ?? 0 })}</span>
    {/if}
  {/snippet}

  <form class="bar" bind:clientWidth={W} onsubmit={отправить} onpointerdown={(e) => { if (правка && e.target === e.currentTarget) выбран = null }}>
    {#each ЭЛЕМЕНТЫ_ШАПКИ as id (id)}
      {@const б = вид.шапка[id]}
      {#if !б.skryt}
        {@const г = геом[id]}
        <div class="el" class:edit={правка} class:selected={правка && выбран === id} class:dragging={тянут?.id === id} data-id={id} title={правка ? ЯРЛЫК[id] : undefined}
          style="left: {г ? г.left : -9999}px; z-index: {2 + б.sloy};{б.shirina.rezhim === 'avto' ? '' : ` width: ${г?.width ?? 0}px;`}"
          use:замер={id}
          onpointerdown={(e) => нажать(e, id)} onpointermove={двигать} onpointerup={отпустить}
          oncontextmenu={(e) => { if (правка) { e.preventDefault(); silas.точечныеЦвета(id) } }} role="presentation">
          {@render элемент(id)}
        </div>
      {/if}
    {/each}
    {#if правка && выбран && геом[выбран]}
      <div class="ruchka" title={слово('edit.handle')} style="left: {геом[выбран].left + геом[выбран].width}px" onpointerdown={ручкаНажать} role="presentation"></div>
    {/if}
    {#if правка && направляющая !== null}<div class="liniya" style="left: {направляющая}px"></div>{/if}
  </form>

  {#if правка}
    <div class="notice">
      <span class="msg">{слово('edit.hint')}</span>
      <button type="button" class="act ghost" onclick={сброситьШапку}>{слово('edit.reset')}</button>
      <button type="button" class="act ghost" onclick={отмена}>{слово('common.cancel')}</button>
      <button type="button" class="act" onclick={готово}>{слово('common.done')}</button>
    </div>
    <div class="notice insp">
      {#if выбран}
        <span class="msg">{ЯРЛЫК[выбран]}</span>
        {#each РЕЖИМЫ as [р, имя] (р)}
          <button type="button" class="act" class:ghost={вид.шапка[выбран].shirina.rezhim !== р} onclick={() => режимШирины(выбран!, р)}>{имя}</button>
        {/each}
        <button type="button" class="act ghost" title={слово('edit.layerDownTip')} onclick={() => слой(выбран!, -1)}>{слово('edit.layerDown')}</button>
        <button type="button" class="act ghost" title={слово('edit.layerUpTip')} onclick={() => слой(выбран!, 1)}>{слово('edit.layerUp')}</button>
        <button type="button" class="act ghost" onclick={() => вернутьНаМесто(выбран!)}>{слово('edit.home')}</button>
        <button type="button" class="act ghost" onclick={() => скрыть(выбран!, true)}>{слово('edit.hide')}</button>
      {:else}
        <span class="msg">{слово('edit.select')}</span>
      {/if}
      {#each скрытые as э (э)}<button type="button" class="act ghost" onclick={() => скрыть(э, false)}>+ {ЯРЛЫК[э]}</button>{/each}
    </div>
  {/if}

  {#if тост}
    <div class="notice" in:плашкаВход out:плашкаВыход>
      <span class="msg">{тост.пароль ? слово(тост.пароль.обновить ? 'pwd.askUpdate' : 'pwd.ask', { site: тост.пароль.host, login: тост.пароль.login || слово('pwd.noLogin') }) : тост.выборПароля ? слово('pwd.pick', { site: тост.выборПароля.host }) : тост.сеанс ? слово('ses.ask', { n: String(тост.сеанс.окон), кто: тост.сеанс.профили.slice(0, 3).join(', ') }) : тост.закреп ? слово('pin.ask', { name: закрепТекст(тост.текст).имя }) : тост.вопрос !== undefined ? вопросТекст(тост.текст) : тост.текст}</span>
      {#if тост.пароль}
        <!-- Согласие на каждое сохранение: пароль попадёт в хранилище только после этой кнопки, и никак иначе -->
        <button class="act" onclick={() => { silas.парольОтвет(тост!.пароль!.id, true); закрытьТост() }}>{слово(тост.пароль.обновить ? 'pwd.update' : 'pwd.save')}</button>
        <button class="act ghost" onclick={() => { silas.парольОтвет(тост!.пароль!.id, false); закрытьТост() }}>{слово('pwd.never')}</button>
        <!-- «Никогда для этого сайта» — решение запоминается по хосту, иначе вопрос всплывал бы на каждом входе -->
        <button class="act ghost" onclick={() => { silas.парольОтвет(тост!.пароль!.id, 'nikogda'); закрытьТост() }}>{слово('pwd.neverSite')}</button>
      {:else if тост.сеанс}
        <!-- Прошлый сеанс восстанавливается ТОЛЬКО этой кнопкой: сам браузер окна не поднимает и в сеть профилями не ходит -->
        <button class="act" onclick={() => { silas.сеансВосстановить(); закрытьТост() }}>{слово('ses.restore')}</button>
        <button class="act ghost" onclick={закрытьТост}>{слово('ses.no')}</button>
      {:else if тост.выборПароля}
        <!-- Логинов на сайте несколько: выбирает человек. Подставить не тот аккаунт хуже, чем не подставить ничего -->
        {#each тост.выборПароля.логины as л (л)}
          <button class="act" onclick={() => { silas.парольВыбран(тост!.выборПароля!.id, л); закрытьТост() }}>{л || слово('pwd.noLogin')}</button>
        {/each}
        <button class="act ghost" onclick={закрытьТост}>{слово('common.cancel')}</button>
      {:else if тост.закреп}
        <button class="act" onclick={() => { silas.закрепОтвет(тост!.закреп!.url, 'tam'); закрытьТост() }}>{слово('pin.there')}</button>
        <button class="act ghost" onclick={() => { silas.закрепОтвет(тост!.закреп!.url, 'zdes'); закрытьТост() }}>{слово('pin.here')}</button>
        <button class="act ghost" onclick={закрытьТост}>{слово('common.cancel')}</button>
      {:else if тост.вопрос !== undefined}
        <button class="act" onclick={() => ответить(тост!.вопрос!, true)}>{слово('perm.allow')}</button>
        <button class="act ghost" onclick={() => ответить(тост!.вопрос!, false)}>{слово('perm.deny')}</button>
      {:else}
      {#if тост.профильId !== undefined}<button class="act" onclick={() => { silas.профильВыбрать(тост!.профильId!); закрытьТост() }}>{слово('toast.go')}</button>{/if}
      <button class="act ghost" onclick={закрытьТост}>{слово('common.close')}</button>
      {/if}
    </div>
  {:else if ошибкаПрокси}
    <div class="notice" in:плашкаВход out:плашкаВыход>
      <span class="msg">{слово('proxy.fail', { err: ошибкаПрокси ?? '' })}</span>
      <button class="act" onclick={() => silas.настройкиСети()}>{слово('proxy.settings')}</button>
    </div>
  {:else if плашка && сайт}
    <div class="notice" in:плашкаВход out:плашкаВыход>
      {#if сайт.exempt}
        <span class="msg">{слово('blk.offFor')} <b>{сайт.host}</b>.</span>
        <button class="act" onclick={() => решить(false)}>{слово('blk.on')}</button>
      {:else}
        <span class="msg">{слово('blk.warn')}</span>
        <button class="act" onclick={() => решить(true)}>{слово('blk.disable', { host: сайт.host })}</button>
      {/if}
      <button class="act ghost" onclick={() => переключитьПлашку(false)}>{слово('common.close')}</button>
    </div>
  {/if}

  <!-- Полоса загрузки страницы (design/animacii.md): под шапкой, на всю ширину, бежит сама. Движется transform, а не width:
       на i3 анимация ширины дёргает раскладку. Высоту шапки она не меняет — лежит на её нижней кромке. -->
  {#if грузится}<div class="zagruzka" aria-hidden="true"><i></i></div>{/if}

  <!-- Файл, улетающий к кнопке загрузок. Чистая декорация: ни нажатий, ни места в раскладке не занимает -->
  {#each полёты as п (п.н)}
    <span class="polet" aria-hidden="true" style="left: {п.x}px; top: {п.y}px; --dx: {п.dx}px; --dy: {п.dy}px">
      <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2h5l3 3v9H4z" /><path d="M9 2v3h3" /></svg>
    </span>
  {/each}
</header>

<style>
  /* Контент шапки не должен давать полосу прокрутки: ряды по сумме ровно ВЫСОТА_ШАПКИ (38 + 46), панели с border-box. */
  :global(html), :global(body) { overflow: hidden; }
  :global(body) { margin: 0; background: var(--bg); color: var(--text); font-family: var(--font); font-size: var(--fs-13); user-select: none; }
  :global(button) { font: inherit; color: inherit; }
  /* position: relative — чтобы полоса загрузки легла по нижней кромке шапки, не влезая в поток и не меняя её высоту */
  header { position: relative; display: flex; flex-direction: column; background: var(--pv-shapka-bg, var(--bg-raised)); box-shadow: inset 0 -1px 0 var(--line); box-sizing: border-box; min-height: 100vh; height: 100vh; overflow: hidden;
    /* Окно без системного заголовка: тащим за пустые места шапки, а всё кликабельное ниже явно no-drag. */
    -webkit-app-region: drag; }
  :is(button, input, select, textarea, label, .tab, .notice, .el, .ruchka, :global(.strip)) { -webkit-app-region: no-drag; }

  /* ---- Вкладки ---- */
  .logo { display: grid; place-items: center; flex: none; width: 28px; height: 28px; margin-right: 4px; opacity: 0.9; }
  /* Полоса вкладок прокручивается, а не сжимает вкладки в ничто. Раньше тридцатая вкладка просто уезжала за край
     и до неё нельзя было добраться мышью вообще. Полоса прокрутки тонкая и появляется только когда нужна;
     кнопка «+» вынесена из прокручиваемой части и всегда на виду. */
  .tabs { display: flex; align-items: stretch; height: 38px; padding: 0 8px 0 12px; box-sizing: border-box; flex: none; min-width: 0; }
  .lenta { display: flex; align-items: flex-end; gap: 4px; padding-bottom: 4px; overflow-x: auto; overflow-y: hidden; scrollbar-width: thin;
    scrollbar-color: var(--line-hi) transparent; min-width: 0; flex: 0 1 auto; }
  .lenta::-webkit-scrollbar { height: 3px; }
  .lenta::-webkit-scrollbar-thumb { background: var(--line-hi); border-radius: 2px; }
  .lenta::-webkit-scrollbar-track { background: transparent; }
  .tabs > .plus { align-self: flex-end; margin-bottom: 4px; flex: none; }
  .tab { position: relative; display: flex; align-items: center; gap: 6px; height: 28px; max-width: 200px; min-width: 72px; padding: 0 8px 0 12px; border-radius: var(--pill);
    background: transparent; color: var(--dim); font-size: var(--fs-12); transition: background var(--t) var(--ease), color var(--t) var(--ease); }
  .tab:hover { background: var(--glass); color: var(--text); }
  .tab.lifted { background: var(--glass-hi); color: var(--text); box-shadow: var(--shadow-thumb); z-index: 2; cursor: grabbing; }
  /* Вкладку увели из полосы: она приподнята и чуть прозрачна — видно, что отпустишь, и она уйдёт в своё окно.
     Двигать её за курсором мы не можем (полоса живёт в шапке, а не поверх экрана), поэтому сигнал — вид самой вкладки. */
  .tab.vynos { opacity: 0.6; transform: translateY(3px) scale(0.97); }
  .vynos-tip { flex: none; align-self: center; margin-left: 8px; padding: 3px 8px; border-radius: var(--pill); white-space: nowrap;
    background: var(--glass-hi); border: 1px solid var(--line-hi); color: var(--dim-2); font-size: var(--fs-10); pointer-events: none; }
  .tab.active { background: var(--glass-hi); color: var(--text); }
  /* Голо-кромка: градиент в рамке 1px через маску — перелив только по краю, текст под ним чистый. */
  .tab.active::before { content: ''; position: absolute; inset: 0; padding: 1px; border-radius: inherit; background: var(--mark); opacity: 0.85; pointer-events: none;
    mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0); mask-composite: exclude; }
  .tab button { background: transparent; border: 0; padding: 0; cursor: pointer; }
  .title { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: left; }
  .x { display: grid; place-items: center; width: 18px; height: 18px; border-radius: 50%; color: var(--dim); opacity: 0;
    transition: opacity var(--t) var(--ease), background var(--t) var(--ease), transform var(--t-tap) var(--ease); }
  .tab:hover .x, .x:focus-visible { opacity: 1; }
  .x:hover { background: var(--glass-hi); color: var(--text); }
  .x:active { transform: scale(0.9); }
  .plus { display: grid; place-items: center; width: 28px; height: 28px; margin-left: 2px; border: 0; border-radius: 50%; background: transparent; color: var(--dim); cursor: pointer;
    transition: background var(--t) var(--ease), color var(--t) var(--ease), transform var(--t-tap) var(--ease); }
  .plus:hover { background: var(--glass); color: var(--text); }
  .plus:active { transform: scale(0.92); }
  /* Полоса загрузки страницы: 2 px по нижней кромке шапки. Внутри бежит голо-отрезок на треть ширины — цикл 1.6 с
     (design/animacii.md). Это единственное место, где мы показываем ожидание: украшать его нельзя, но и не показывать
     тоже нельзя — человек должен видеть, что браузер занят, а не «ничего не происходит». */
  .zagruzka { position: absolute; left: 0; right: 0; bottom: 0; height: 2px; overflow: hidden; pointer-events: none; }
  .zagruzka i { display: block; width: 34%; height: 100%; border-radius: 1px; background: var(--chrome);
    animation: bezhit 1600ms linear infinite; }
  @keyframes bezhit { from { transform: translateX(-110%); } to { transform: translateX(400%); } }
  /* «Уменьшить движение»: бег выключаем, но саму полосу оставляем — это состояние, а не украшение (правило 5) */
  @media (prefers-reduced-motion: reduce) {
    .zagruzka i { width: 100%; animation: none; opacity: .5; }
  }
  /* Загрузка: пульсирующая голо-точка вместо фавиконки. Длительность — токеном, не миллисекундами. */
  .dot { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--chrome); animation: pulse calc(var(--t-panel) * 4) var(--ease) infinite; }
  @keyframes pulse { 0%, 100% { opacity: 0.35; transform: scale(0.8); } 50% { opacity: 1; transform: scale(1.15); } }
  /* Спящая вкладка: тусклее обычной и с пустым кружком вместо точки. Не анимируем — сон это покой, а не процесс,
     и мигающая точка на половине полосы вкладок читалась бы как «что-то грузится». */
  .tab.spit { color: var(--dim-2); }
  .tab.spit:hover { color: var(--text); }
  .dot.spit { background: transparent; border: 1px solid var(--dim-2); animation: none; box-sizing: border-box; }

  /* ---- Бар: блоки позиционируются расчётом (shared/shapka-layout.ts), поэтому всё абсолютное, а ряд — relative ---- */
  .bar { position: relative; display: block; height: 46px; padding: 0; box-sizing: border-box; flex: none; }
  .el { position: absolute; top: 50%; translate: 0 -50%; display: flex; align-items: center; gap: 4px; min-width: 0; width: max-content; }
  .el :global(.addr) { flex: 1; margin: 0; min-width: 0; }
  /* Режим правки: рамка у каждого блока; содержимое не кликается, чтобы не мешать перетаскиванию. */
  .el.edit { outline: 1px solid var(--ring); outline-offset: 2px; border-radius: var(--r-sm); cursor: grab; touch-action: none; }
  .el.edit.selected { outline-color: var(--text); }
  .el.edit > :global(*) { pointer-events: none; }
  .el.dragging { opacity: 0.6; }
  .ruchka { position: absolute; top: 50%; width: 8px; height: 26px; translate: -4px -50%; border-radius: var(--r-xs); background: var(--text); cursor: ew-resize; z-index: 60; -webkit-app-region: no-drag; }
  .liniya { position: absolute; top: 0; bottom: 0; width: 1px; background: var(--p-1); pointer-events: none; z-index: 70; }
  .notice.insp { border-top-style: dashed; }  .ic { display: grid; place-items: center; width: 32px; height: 32px; border: 0; border-radius: var(--r-sm); background: transparent; color: var(--dim); cursor: pointer;
    transition: background var(--t) var(--ease), color var(--t) var(--ease), transform var(--t-tap) var(--ease); }
  .ic:hover { background: var(--glass); color: var(--text); }
  .ic:active { transform: scale(0.92); }
  .addr { flex: 1; display: flex; align-items: center; gap: 8px; height: 32px; margin: 0 6px; padding: 0 14px; border-radius: var(--pill); background: var(--glass); border: 1px solid var(--line); color: var(--dim);
    transition: border-color var(--t) var(--ease), box-shadow var(--t) var(--ease); }
  .addr:focus-within { border-color: var(--ring); box-shadow: 0 0 0 4px var(--ring-soft); color: var(--text); }
  .lock { flex: none; }
  .mark { flex: none; width: 8px; height: 8px; border-radius: 50%; background: var(--mark); }
  .addr input { flex: 1; min-width: 0; height: 100%; padding: 0; border: 0; outline: none; background: transparent; color: var(--text); font: inherit; font-size: var(--fs-13); user-select: text; }
  .addr input::placeholder { color: var(--dim-2); }
  .dlbtn { position: relative; flex: none; display: grid; place-items: center; width: 30px; height: 30px; border: 0; border-radius: 50%; background: transparent; color: var(--dim); cursor: pointer; -webkit-app-region: no-drag; }
  .dlbtn:hover { background: var(--glass); color: var(--text); } .dlbtn.busy { color: var(--steel-hi); }
  /* Подсветка: в панели есть новое, а сама она не открылась (открывается один раз за сессию) */
  .dlbtn.news { color: var(--text); background: var(--glass-hi); box-shadow: inset 0 0 0 1px var(--ring); }
  .dlwarn { position: absolute; top: 3px; right: 3px; width: 7px; height: 7px; border-radius: 50%; background: var(--warn); }
  .zoom { flex: none; display: inline-flex; align-items: center; gap: 4px; height: 22px; padding: 0 8px; border: 1px solid var(--line-hi); border-radius: var(--pill); background: var(--glass); color: var(--text); font-size: var(--fs-11); cursor: pointer; -webkit-app-region: no-drag;
    transition: background var(--t) var(--ease); }
  .zoom:hover { background: var(--glass-hi); }

  /* ---- Щит блокировки: счётчик в адресной строке, клик раскрывает плашку ---- */
  .shield { position: relative; flex: none; display: grid; place-items: center; width: 32px; height: 32px; border: 0; border-radius: 50%; background: transparent; color: var(--dim); cursor: pointer;
    transition: background var(--t) var(--ease), color var(--t) var(--ease), transform var(--t-tap) var(--ease); }
  .shield:hover, .shield.open { background: var(--glass-hi); color: var(--text); }
  .shield:active { transform: scale(0.92); }
  .shield.off { color: var(--dim-2); }
  .cnt { position: absolute; top: -3px; right: -5px; min-width: 15px; height: 15px; padding: 0 3px; box-sizing: border-box; border-radius: var(--pill); background: var(--glass-hi); border: 1px solid var(--line-hi); color: var(--text); font-size: var(--fs-10); line-height: 13px; text-align: center; }

  /* ---- Плашка (не модальный диалог: dialog в Electron вешает процесс) ---- */
  /* Въезд и уход плашки — транзишенами Svelte (см. плашкаВход/плашкаВыход): по animacii.md она выезжает ИЗ-ПОД шапки
     на свою высоту, а не подрастает на шесть пикселей, и уходит в полтора раза быстрее. */
  .notice { display: flex; align-items: center; gap: 10px; height: 44px; padding: 0 12px; box-sizing: border-box; flex: none; border-top: 1px solid var(--line); background: var(--glass); }
  .msg { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); font-size: var(--fs-12); }
  .act { height: 28px; padding: 0 14px; border: 1px solid var(--ring); border-radius: var(--pill); background: var(--ring-soft); color: var(--text); font-size: var(--fs-12); cursor: pointer; flex: none;
    transition: background var(--t) var(--ease), transform var(--t-tap) var(--ease); }
  .act:hover { background: var(--glass-hi); }
  .act:active { transform: scale(0.97); }
  .act.ghost { border-color: var(--line); background: transparent; color: var(--dim); }

  /* Кнопка чата: тот же значок-квадрат, что у расширений, плюс кружок непрочитанных поверх правого верхнего угла */
  .chatb { position: relative; }
  .chatn { position: absolute; top: -2px; right: -2px; min-width: 14px; height: 14px; padding: 0 3px; box-sizing: border-box;
    border-radius: var(--pill); background: var(--p-1); color: #04070d; font-size: var(--fs-10); font-weight: 600;
    display: grid; place-items: center; border: 1.5px solid var(--pv-shapka-bg, var(--bg-raised)); }

  /* Файл, улетающий к кнопке загрузок (как в Safari). Только transform и opacity, 520 мс, ease из токенов.
     pointer-events: none обязательно — иначе декорация ловила бы нажатия на кнопки шапки под ней. */
  .polet { position: absolute; z-index: 9; pointer-events: none; color: var(--steel-hi); line-height: 0;
    animation: polet 520ms var(--ease) forwards; }
  @keyframes polet {
    from { transform: translate(-50%, -50%) scale(1); opacity: 0; }
    15% { opacity: 1; }
    to { transform: translate(calc(-50% + var(--dx)), calc(-50% + var(--dy))) scale(0.4); opacity: 0; }
  }

  /* ---- Чип профиля ---- */
  .chip { display: flex; align-items: center; gap: 8px; height: 34px; padding: 0 10px 0 5px; border: 1px solid var(--line); border-radius: var(--pill); background: var(--glass); color: var(--text); cursor: pointer;
    transition: background var(--t) var(--ease), border-color var(--t) var(--ease), transform var(--t-tap) var(--ease); }
  .zhivyh { flex: none; padding: 0 4px; color: var(--dim-2); font-size: var(--fs-11); white-space: nowrap; }
  .zhivyh.warn { color: var(--warn); }
  .chip:hover, .chip.open { background: var(--glass-hi); border-color: var(--line-hi); }
  .chip:active { transform: scale(0.97); }
  /* Код страны у чипа: короткая метка, по которой видно, с какого адреса сидит профиль. «Без прокси» — предупреждением,
     потому что это и есть главная склейка аккаунтов: одинаковый адрес у разных профилей. */
  .flag { font-size: var(--fs-10); font-weight: 600; letter-spacing: .06em; padding: 2px 5px; border-radius: var(--r-xs);
    background: color-mix(in srgb, var(--ok) 16%, transparent); color: var(--ok); white-space: nowrap; }
  .flag.net { background: color-mix(in srgb, var(--warn) 16%, transparent); color: var(--warn); }
  /* Обе строки чипа держим в ОДНУ строку каждая. Вторая («домашний IP», «прокси не проверен») переносилась на два
     ряда и вылезала за пилюлю высотой 34px — чип выглядел сломанным. Длинное имя и длинная подпись теперь обрезаются
     многоточием, а не ломают шапку. min-width:0 обязателен: без него flex-ребёнок не даёт себя сжать. */
  .who { display: flex; flex-direction: column; align-items: flex-start; justify-content: center; line-height: 1.15; max-width: 130px; min-width: 0; overflow: hidden; }
  .nm, .md { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .nm { font-size: var(--fs-12); font-weight: 500; }
  .md { font-size: var(--fs-10); color: var(--dim-2); }
  /* Значки расширений и пазл: размер и поведение как у кнопки загрузок рядом — это один ряд, он не должен скакать */
  .extb { display: flex; align-items: center; justify-content: center; flex: none; width: 26px; height: 26px; padding: 0; border: 0; border-radius: var(--r-xs);
    background: transparent; color: var(--dim); cursor: pointer; transition: background var(--t) var(--ease), color var(--t) var(--ease), transform var(--t-tap) var(--ease); }
  .extb:hover { background: var(--glass-hi); color: var(--text); }
  .extb:active { transform: scale(0.92); }
  .extb img { display: block; border-radius: 3px; }
  .extb .bukva { font-size: var(--fs-11); font-weight: 600; color: var(--text); }
  .chev { color: var(--dim); transition: transform var(--t) var(--ease); }
  .chip.open .chev { transform: rotate(180deg); }
</style>
