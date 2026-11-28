// Свой ползунок прокрутки — один на всё приложение (стартовая, настройки, панель профиля, менеджер, выпадашки, диалоги).
// Нативная полоса скрыта везде (scrollbar-width:none + ::-webkit-scrollbar), вместо неё дорожка ПОВЕРХ содержимого у правого
// края: ширину не занимает, поэтому колонка не прыгает при появлении. Колесо мыши, клавиши и тачпад НЕ перехватываются и не
// «улучшаются» инерцией — прокрутка остаётся родной. Появление/угасание — только opacity (animacii.md: вход мягко тормозит).
// Подключение: класс `js-polosa` на прокручиваемом контейнере (подхватывается и у добавленных позже) или Полоса.навесить(el).
// Высота содержимого берётся из scrollHeight контейнера: у виртуализированного списка (менеджер профилей) в нём лежит
// распорка полной высоты, поэтому ползунок соответствует ВСЕЙ длине списка, а не отрисованным строкам.
const ПОКОЙ_МС = 900
const МИН_ВЫСОТА = 36

const переменная = (имя: string, запас: string): string => getComputedStyle(document.documentElement).getPropertyValue(имя).trim() || запас

function стиль(): void {
  if (document.getElementById('polosa-stil')) return
  const s = document.createElement('style'); s.id = 'polosa-stil'
  s.textContent = `
    * { scrollbar-width: none !important; }
    *::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
    .polosa { position: fixed; z-index: 2147483000; width: var(--sb-w, 6px); padding: 0; border-radius: 999px; opacity: 0; pointer-events: none;
      transition: opacity var(--t, 200ms) var(--ease, cubic-bezier(.22,1,.36,1)); }
    .polosa.vidna { opacity: 1; pointer-events: auto; }
    .polosa .polzunok { position: absolute; left: 0; right: 0; border-radius: 999px; background: var(--steel, #8e8e96); opacity: .7;
      transition: background var(--t-tap, 120ms) var(--ease, ease), opacity var(--t-tap, 120ms) var(--ease, ease); }
    .polosa.nad .polzunok, .polosa.tyanut .polzunok { background: var(--chrome, linear-gradient(#c9c9d2, #8e8e96)); opacity: 1; }
  `
  document.head.append(s)
}

// theme-apply.ts ставит style.zoom на корень (размер текста 0.92 / 1.1). getBoundingClientRect и clientY отдают экранные пиксели,
// а left/top/height у дорожки внутри этого корня умножаются на zoom ещё раз — поэтому она уезжала от края (на 0.92 — на ~8%).
// Геометрию считаем в экранных пикселях, а в стили пишем делённой на zoom.
const масштаб = (): number => parseFloat(getComputedStyle(document.documentElement).zoom) || 1

class Дорожка {
  private трек = document.createElement('div')
  private бегунок = document.createElement('div')
  private таймер: ReturnType<typeof setTimeout> | undefined
  private тащат = false
  private смещение = 0
  private над = false
  // Наблюдатели раньше создавались и не отключались никогда: убранный из документа контейнер оставался жить в памяти вместе с ними.
  private ро: ResizeObserver
  private поОкну = () => this.разложить()
  private снято = false

  constructor(private el: HTMLElement) {
    this.трек.className = 'polosa'; this.бегунок.className = 'polzunok'; this.трек.append(this.бегунок)
    document.body.append(this.трек)
    el.addEventListener('scroll', () => this.показать(), { passive: true })
    // Наведение на правый край контейнера показывает ползунок (дорожка сама pointer-events:none, пока скрыта)
    el.addEventListener('pointermove', (e) => { const р = el.getBoundingClientRect(); if (e.clientX > р.right - 16) this.показать(); })
    this.трек.addEventListener('pointerenter', () => { this.над = true; this.трек.classList.add('nad'); clearTimeout(this.таймер) })
    this.трек.addEventListener('pointerleave', () => { this.над = false; if (!this.тащат) { this.трек.classList.remove('nad'); this.отложитьСкрытие() } })
    this.бегунок.addEventListener('pointerdown', (e) => {
      e.preventDefault(); e.stopPropagation()
      this.тащат = true; this.трек.classList.add('tyanut')
      this.смещение = e.clientY - this.бегунок.getBoundingClientRect().top
      this.бегунок.setPointerCapture(e.pointerId)
    })
    this.бегунок.addEventListener('pointermove', (e) => { if (this.тащат) this.перенести(e.clientY - this.смещение) })
    const конец = () => { if (!this.тащат) return; this.тащат = false; this.трек.classList.remove('tyanut'); if (!this.над) this.трек.classList.remove('nad'); this.отложитьСкрытие() }
    this.бегунок.addEventListener('pointerup', конец); this.бегунок.addEventListener('pointercancel', конец)
    // Клик по дорожке переносит на страницу: центр ползунка — под курсор
    this.трек.addEventListener('pointerdown', (e) => { if (e.target === this.трек) this.перенести(e.clientY - (this.бегунок.offsetHeight * масштаб()) / 2) })
    this.ро = new ResizeObserver(() => this.разложить()); this.ро.observe(el)
    addEventListener('resize', this.поОкну)
    this.разложить()
  }

  // Вертикаль ползунка по прокрутке: размер пропорционален видимой доле, минимум 36 px
  private размеры() {
    const р = this.el.getBoundingClientRect(), полная = this.el.scrollHeight, видно = this.el.clientHeight
    const высотаТрека = р.height - 8
    const высотаБ = Math.max(МИН_ВЫСОТА, Math.min(высотаТрека, высотаТрека * (видно / Math.max(1, полная))))
    return { р, полная, видно, высотаТрека, высотаБ, ход: Math.max(1, высотаТрека - высотаБ), прокрутка: Math.max(1, полная - видно) }
  }
  private перенести(верхБегунка: number): void {
    const { р, ход, прокрутка } = this.размеры()
    const доля = Math.min(1, Math.max(0, (верхБегунка - (р.top + 4)) / ход))
    this.el.scrollTop = доля * прокрутка
  }
  разложить(): void {
    if (!this.el.isConnected) { this.снять(); return }
    const { р, полная, видно, высотаТрека, высотаБ, ход, прокрутка } = this.размеры()
    const нужна = полная > видно + 1 && р.width > 0 && р.height > 0 && getComputedStyle(this.el).display !== 'none'
    this.трек.style.display = нужна ? '' : 'none'
    if (!нужна) return
    const з = масштаб()
    this.трек.style.left = (р.right / з - this.трек.offsetWidth - 3) + 'px'
    this.трек.style.top = (р.top + 4) / з + 'px'; this.трек.style.height = высотаТрека / з + 'px'
    this.бегунок.style.height = высотаБ / з + 'px'
    this.бегунок.style.top = ((this.el.scrollTop / прокрутка) * ход) / з + 'px'
  }
  // Отключает всё, что навесили: наблюдателя, слушатель окна, таймер и саму дорожку; безопасно звать повторно
  снять(): void {
    if (this.снято) return
    this.снято = true
    this.ро.disconnect(); removeEventListener('resize', this.поОкну); clearTimeout(this.таймер); this.трек.remove()
    навешены.delete(this.el); живые.delete(this)
  }
  подвешена(): boolean { return this.el.isConnected }
  показать(): void {
    this.разложить()
    this.трек.classList.add('vidna')
    clearTimeout(this.таймер)
    if (!this.тащат && !this.над) this.отложитьСкрытие()
  }
  private отложитьСкрытие(): void {
    clearTimeout(this.таймер)
    // «Всегда видимый» — настройка (--sb-always: 1): тогда не гасим
    if (переменная('--sb-always', '0') === '1') return
    this.таймер = setTimeout(() => { if (!this.тащат && !this.над) this.трек.classList.remove('vidna') }, ПОКОЙ_МС)
  }
}

const навешены = new WeakMap<HTMLElement, Дорожка>()
// WeakMap не перебрать, а убранные контейнеры надо найти и снять — поэтому рядом живой набор
const живые = new Set<Дорожка>()
export const Полоса = {
  // Возвращает функцию отключения: звать, когда контейнер уходит из документа
  навесить(el: HTMLElement): () => void {
    стиль()
    if (!навешены.has(el)) { const д = new Дорожка(el); навешены.set(el, д); живые.add(д) }
    return () => навешены.get(el)?.снять()
  },
  обновить(el?: HTMLElement): void { if (el) навешены.get(el)?.разложить() },
}

// Автоподхват: класс js-polosa у существующих и у добавленных позже (оверлеи перерисовываются, выпадашки создаются на лету)
function подхватить(корень: ParentNode): void { for (const el of корень.querySelectorAll<HTMLElement>('.js-polosa')) Полоса.навесить(el) }
function старт(): void {
  стиль(); подхватить(document)
  // Убранные контейнеры снимаем тут же: иначе дорожка остаётся висеть в body, пока кто-то случайно не вызовет разложить()
  new MutationObserver((ms) => {
    for (const м of ms) {
      for (const n of m_добавлено(м)) { if (n.classList.contains('js-polosa')) Полоса.навесить(n); подхватить(n) }
      if (м.removedNodes.length) for (const д of [...живые]) if (!д.подвешена()) д.снять()
    }
  }).observe(document.documentElement, { childList: true, subtree: true })
}
const m_добавлено = (м: MutationRecord): HTMLElement[] => [...м.addedNodes].filter((n): n is HTMLElement => n instanceof HTMLElement)
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', старт); else старт()
;(window as unknown as { Полоса: typeof Полоса }).Полоса = Полоса
