// Применение темы к странице (DOM). Вызывается прелоадами окон: шапка, меню, внутренние страницы — рендерерам переписывать нечего.
// Отдельно от theme.ts: там данные и проверка (без DOM), здесь — всё, что трогает документ.
import { ЭЛЕМЕНТЫ_ПОВЕРХНОСТИ, ПАРАМЕТРЫ_ЗАВОДСКИЕ, переменныеТемы, type ЭлементТочечный, type Тема } from './theme'

let поколение = 0 // номер последнего применения: поздний ответ декодера не должен перебить более новую тему
const размытыеКартинки = new Map<string, string>() // «файл|px» → blob URL: размываем один раз и дальше это обычный background-image

// Где у каждого точечно красимого элемента лежат текст и «коробка» (то, что рисует фон/кромку/свечение). Селекторы наши, не из темы.
const ЭЛЕМЕНТ: Record<ЭлементТочечный, { корень: string; коробка: string }> = {
  shapka: { корень: 'header', коробка: 'header' },
  znak: { корень: '[data-id="znak"], #logo', коробка: '[data-id="znak"], #logo' },
  nav: { корень: '[data-id="nav"]', коробка: '[data-id="nav"]' },
  adres: { корень: '[data-id="adres"]', коробка: '[data-id="adres"] .addr' },
  shield: { корень: '[data-id="shield"]', коробка: '[data-id="shield"] .shield' },
  chip: { корень: '[data-id="chip"]', коробка: '[data-id="chip"] .chip' },
  nadpis: { корень: 'h1', коробка: 'h1' },
  poisk: { корень: '#q', коробка: '#q' },
  karta: { корень: '.card', коробка: '.card' },
  panel: { корень: '.okno', коробка: '.okno' },
  knopka: { корень: '.knopka, .vybor', коробка: '.knopka, .vybor' },
}

function правилаТочечных(т: Тема): string {
  const р: string[] = []
  for (const [э, ц] of Object.entries(т.tochechnye ?? {}) as Array<[ЭлементТочечный, NonNullable<Тема['tochechnye']>[ЭлементТочечный]]>) {
    const с = ЭЛЕМЕНТ[э]
    if (!с || !ц) continue
    if (ц.tekst) {
      if (э === 'nadpis') р.push(`${с.корень} { background: none !important; -webkit-text-fill-color: ${ц.tekst} !important; color: ${ц.tekst} !important; }`)
      else р.push(`${с.корень}, ${с.корень} * { color: ${ц.tekst} !important; }`)
    }
    const к: string[] = []
    if (ц.fon) к.push(`background: ${ц.fon} !important`)
    if (ц.kromka) к.push(`border-color: ${ц.kromka} !important`)
    if (ц.svechenie) к.push(`box-shadow: 0 0 18px -2px ${ц.svechenie} !important`)
    if (к.length) р.push(`${с.коробка} { ${к.join('; ')}; }`)
  }
  return р.join('\n')
}

// <style> по id; head в прелоаде на первом вызове может ещё не быть — тогда корень документа
function стиль(док: Document, id: string, текст: string): void {
  let с = док.getElementById(id) as HTMLStyleElement | null
  if (!текст) { с?.remove(); return }
  if (!с) { с = док.createElement('style'); с.id = id; (док.head ?? док.documentElement).append(с) }
  if (с.textContent !== текст) с.textContent = текст
}

// Картинка поверхности с размытием: один раз рисуем размытую копию на canvas (≤1000 px по длинной стороне) и отдаём как blob.
// Дальше она работает как обычный background-image, на каждую карточку лишних декодов нет.
function размытая(адрес: string, пх: number, готово: (url: string) => void): void {
  const и = new Image()
  и.onload = () => {
    const к = Math.min(1, 1000 / Math.max(и.naturalWidth, и.naturalHeight)), w = Math.max(1, Math.round(и.naturalWidth * к)), h = Math.max(1, Math.round(и.naturalHeight * к))
    const c = document.createElement('canvas'); c.width = w; c.height = h
    const x = c.getContext('2d'); if (!x) return
    const п = пх * к, поля = Math.ceil(п * 2) // рисуем с запасом за края, иначе по краям размытие светлеет полосой
    x.filter = `blur(${п}px)`; x.drawImage(и, -поля, -поля, w + поля * 2, h + поля * 2)
    c.toBlob((b) => { if (b) готово(URL.createObjectURL(b)) }, 'image/jpeg', 0.9)
  }
  и.src = адрес
}

export function применитьТему(т: Тема, корень: HTMLElement, медиаБаза = ''): void {
  const мой = ++поколение
  const док = корень.ownerDocument
  // Смена цветов — сразу, а не по анимации: у окна не в фокусе (скрытая страница) переходы стоят и значения оставались бы старыми.
  // На момент применения гасим transition, потом возвращаем.
  стиль(док, 'silas-tema-baza', 'html.silas-bez-perehoda, html.silas-bez-perehoda * { transition: none !important; }')
  корень.classList.add('silas-bez-perehoda')
  setTimeout(() => корень.classList.remove('silas-bez-perehoda'), 120)

  // снятую поверхность надо убрать явно: setProperty только добавляет, и старый --pv-… остался бы на корне
  for (const э of ЭЛЕМЕНТЫ_ПОВЕРХНОСТИ) { корень.style.removeProperty(`--pv-${э}-bg`); корень.style.removeProperty(`--pv-${э}-blur`) }
  const подмены: Record<string, string> = {}
  for (const [э, п] of Object.entries(т.poverkhnosti ?? {})) {
    if (п.tip !== 'kartinka' || !п.file || !медиаБаза || п.razmytie <= 0) continue
    const ключ = `${п.file}|${п.razmytie}`, есть = размытыеКартинки.get(ключ)
    if (есть) подмены[э] = есть
    else размытая(медиаБаза + п.file, п.razmytie, (url) => {
      размытыеКартинки.set(ключ, url)
      if (мой === поколение) for (const [имя, значение] of Object.entries(переменныеТемы(т, медиаБаза, { [э]: url }))) if (имя.startsWith(`--pv-${э}-`)) корень.style.setProperty(имя, значение)
    })
  }
  for (const [имя, значение] of Object.entries(переменныеТемы(т, медиаБаза, подмены))) корень.style.setProperty(имя, значение)

  const п = { ...ПАРАМЕТРЫ_ЗАВОДСКИЕ, ...(т.parametry ?? {}) }
  // Не всё выражается переменной: размер текста (zoom только на страницах Silas — высота шапки считается в пикселях и ломается от zoom),
  // линия иконок (CSS перебивает атрибут stroke-width у svg, но только правилом) и цвет точек мотива читаются через атрибут корня.
  const наши = typeof location !== 'undefined' && location.pathname.includes('/startpage/')
  корень.style.zoom = наши ? ({ s: '0.92', m: '', l: '1.1' } as const)[п.razmerTeksta] : ''
  корень.dataset.tochki = п.tochkiMotiva
  стиль(док, 'silas-tema-ikony', п.ikony === 'tonkie' ? 'svg, svg * { stroke-width: 1px !important; }' : '')
  стиль(док, 'silas-tema-tochki', правилаТочечных(т))
}
