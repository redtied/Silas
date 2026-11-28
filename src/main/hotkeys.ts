// Горячие клавиши браузера. Ловим через before-input-event на КАЖДОМ WebContents вкладки (и шапки), а не globalShortcut:
// тот перехватывает клавиши на всю систему, даже когда наше окно неактивно, и отнимал бы у других программ Ctrl+T и Ctrl+W.
// Наши сочетания гасим (preventDefault у вызывающего), чтобы сайт их не видел — иначе страница заберёт себе Ctrl+F или Ctrl+W.
// Всё остальное (Ctrl+C/V/X/A/Z/Y, набор текста) мы НЕ трогаем и оставляем странице и полям ввода.
//
// Разбираем по ФИЗИЧЕСКОМУ коду клавиши (code: KeyT), а не по символу: на русской раскладке Ctrl+Е — это тот же Ctrl+T.
// По той же причине и своё сочетание человека хранится кодом: 'Ctrl+Shift+KeyT', а не 'Ctrl+Shift+Т'.
//
// Таблица вместо цепочки условий (20.11.2026): сочетания стали данными, потому что человек должен уметь их переназначать.
// Фиксированными осталось ровно два места, и это осознанно:
//   • Ctrl+1…9 — номер берётся из самой клавиши, переназначать там нечего;
//   • Esc — он не «горячая клавиша», а зависит от происходящего: закрыть поиск, иначе остановить загрузку, иначе отдать странице.

export interface Ввод { type: string; code: string; key?: string; control: boolean; shift: boolean; alt: boolean; meta: boolean; isAutoRepeat: boolean }

export interface ДействияКлавиш {
  новая(): void // обязательно В ТЕКУЩЕМ ПРОФИЛЕ: вкладка не в том профиле — это вход в аккаунт не с того IP
  закрытьТекущую(): void
  вернутьЗакрытую(): void
  сдвиг(на: number): void // по порядку вкладок профиля, а не по времени использования (как в Chrome)
  поНомеру(n: number | 'последняя'): void
  фокусАдреса(): void
  обновить(мимоКэша: boolean): void
  остановитьЕслиГрузится(): boolean
  назад(): boolean
  масштаб(направление: 1 | -1 | 0): void // Ctrl +/−/0
  загрузки(): void // Ctrl+J: панель загрузок
  найти(): void // Ctrl+F: поиск по странице (find-bar.ts)
  закрытьПоиск(): boolean // Esc при открытой плашке поиска закрывает её (и снимает подсветку), а не останавливает загрузку
  вперёд(): boolean
  панельИИ(): void // панель ИИ справа от страницы (ai-panel.ts)
  панельРасширения(): void // панель расширения: его интерфейс и подтверждения кошелька (ext-panel.ts)
  печать(): boolean // печать текущей страницы системным диалогом
  паника(): void // мгновенно закрыть браузер и не возвращать вкладки при следующем запуске
  закладка(): void // текущую страницу в закладки (или из закладок)
  история(): void // открыть историю профиля
}

export type Группа = 'vkladki' | 'navigaciya' | 'poisk' | 'masshtab' | 'zagruzki' | 'paneli'

export interface Действие {
  ид: string
  группа: Группа
  имя: string // ключ словаря: подпись показывает страница
  заводское: string[] // несколько сочетаний на одно действие — норма (Ctrl+R и F5)
  неПовторять?: boolean // удержание клавиши не должно плодить вкладки
  делать(д: ДействияКлавиш): boolean // true — клавиша наша и должна быть погашена
}

export const ДЕЙСТВИЯ: Действие[] = [
  { ид: 'novaya', группа: 'vkladki', имя: 'hotkey.novaya', заводское: ['Ctrl+KeyT'], неПовторять: true, делать: (д) => { д.новая(); return true } },
  { ид: 'zakryt', группа: 'vkladki', имя: 'hotkey.zakryt', заводское: ['Ctrl+KeyW', 'Ctrl+F4'], неПовторять: true, делать: (д) => { д.закрытьТекущую(); return true } },
  { ид: 'vernut', группа: 'vkladki', имя: 'hotkey.vernut', заводское: ['Ctrl+Shift+KeyT'], неПовторять: true, делать: (д) => { д.вернутьЗакрытую(); return true } },
  { ид: 'sleduyushchaya', группа: 'vkladki', имя: 'hotkey.sleduyushchaya', заводское: ['Ctrl+Tab', 'Ctrl+PageDown'], делать: (д) => { д.сдвиг(1); return true } },
  { ид: 'predydushchaya', группа: 'vkladki', имя: 'hotkey.predydushchaya', заводское: ['Ctrl+Shift+Tab', 'Ctrl+PageUp'], делать: (д) => { д.сдвиг(-1); return true } },

  { ид: 'nazad', группа: 'navigaciya', имя: 'hotkey.nazad', заводское: ['Alt+ArrowLeft'], делать: (д) => д.назад() },
  { ид: 'vpered', группа: 'navigaciya', имя: 'hotkey.vpered', заводское: ['Alt+ArrowRight'], делать: (д) => д.вперёд() },
  { ид: 'obnovit', группа: 'navigaciya', имя: 'hotkey.obnovit', заводское: ['Ctrl+KeyR', 'F5'], делать: (д) => { д.обновить(false); return true } },
  { ид: 'obnovitZhestko', группа: 'navigaciya', имя: 'hotkey.obnovitZhestko', заводское: ['Ctrl+Shift+KeyR', 'Ctrl+F5'], делать: (д) => { д.обновить(true); return true } },
  { ид: 'adres', группа: 'navigaciya', имя: 'hotkey.adres', заводское: ['Ctrl+KeyL', 'Alt+KeyD', 'F6'], делать: (д) => { д.фокусАдреса(); return true } },

  { ид: 'najti', группа: 'poisk', имя: 'hotkey.najti', заводское: ['Ctrl+KeyF'], делать: (д) => { д.найти(); return true } },

  // «+» живёт на клавише «=», и с Shift, и без: обе записи заводские, иначе на части раскладок увеличение не сработает
  { ид: 'masshtabBolshe', группа: 'masshtab', имя: 'hotkey.masshtabBolshe', заводское: ['Ctrl+Equal', 'Ctrl+Shift+Equal', 'Ctrl+NumpadAdd'], делать: (д) => { д.масштаб(1); return true } },
  { ид: 'masshtabMenshe', группа: 'masshtab', имя: 'hotkey.masshtabMenshe', заводское: ['Ctrl+Minus', 'Ctrl+NumpadSubtract'], делать: (д) => { д.масштаб(-1); return true } },
  { ид: 'masshtabSbros', группа: 'masshtab', имя: 'hotkey.masshtabSbros', заводское: ['Ctrl+Digit0', 'Ctrl+Numpad0'], делать: (д) => { д.масштаб(0); return true } },

  { ид: 'zagruzki', группа: 'zagruzki', имя: 'hotkey.zagruzki', заводское: ['Ctrl+KeyJ'], делать: (д) => { д.загрузки(); return true } },

  // Панель ИИ. Ctrl+Shift+A свободна: одиночная Ctrl+A занята правкой текста (и запрещена к назначению), а с Shift — нет.
  { ид: 'panelII', группа: 'paneli', имя: 'hotkey.panelII', заводское: ['Ctrl+Shift+KeyA'], неПовторять: true, делать: (д) => { д.панельИИ(); return true } },
  // Панель расширения (у кошелька — там же и подтверждение перевода). Ctrl+Shift+X свободна и рядом с соседкой по смыслу.
  { ид: 'panelRasshireniya', группа: 'paneli', имя: 'hotkey.panelRasshireniya', заводское: ['Ctrl+Shift+KeyX'], неПовторять: true, делать: (д) => { д.панельРасширения(); return true } },
  // ПАНИКА. Одна клавиша — и на экране ничего нет: окна гаснут, вкладки не вернутся при следующем запуске.
  // Сочетание нарочно неудобное для случайного нажатия (три модификатора), но его видно в списке клавиш и можно сменить.
  { ид: 'panika', группа: 'paneli', имя: 'hotkey.panika', заводское: ['Ctrl+Alt+Shift+KeyQ'], неПовторять: true, делать: (д) => { д.паника(); return true } },
  // Печать — Ctrl+P, как везде. Своего диалога не рисуем: печать ведёт системный, он знает про принтеры
  { ид: 'pechat', группа: 'navigaciya', имя: 'hotkey.pechat', заводское: ['Ctrl+KeyP'], неПовторять: true, делать: (д) => д.печать() },
  // Закладка и история — там же, где в хроме: мышечная память у людей уже есть, и ломать её незачем
  { ид: 'zakladka', группа: 'paneli', имя: 'hotkey.zakladka', заводское: ['Ctrl+KeyD'], неПовторять: true, делать: (д) => { д.закладка(); return true } },
  { ид: 'istoriya', группа: 'paneli', имя: 'hotkey.istoriya', заводское: ['Ctrl+KeyH'], неПовторять: true, делать: (д) => { д.история(); return true } },
]

// Сочетания, которые занимать нельзя. Часть забирает система (человек останется без закрытия окна и решит, что браузер
// сломался), часть — это правка текста, и без неё не работает ни адресная строка, ни поле на сайте.
export const ЗАПРЕЩЕНО = new Set([
  'Alt+F4', 'Ctrl+Alt+Delete', 'Ctrl+Shift+Escape', 'Alt+Tab', 'Alt+Shift+Tab', 'Ctrl+Escape',
  'Ctrl+KeyC', 'Ctrl+KeyV', 'Ctrl+KeyX', 'Ctrl+KeyA', 'Ctrl+KeyZ', 'Ctrl+KeyY', 'Ctrl+Shift+KeyZ',
])

// Клавиши, которым модификатор не нужен: они и так не печатают символ
// Escape здесь НЕТ намеренно: он зарезервирован за выходом из полноэкранного режима и закрытием поиска (см. ниже).
// Назначь его человек на своё действие — и из полноэкрана выйти стало бы нечем.
const САМОДОСТАТОЧНЫЕ = /^(F[1-9]|F1[0-2]|Pause|Insert|Home|End|PageUp|PageDown)$/

/** Своё сочетание → годится ли вообще. '' — «без сочетания», это разрешено. */
export function проверитьСочетание(с: string): boolean {
  if (с === '') return true
  if (ЗАПРЕЩЕНО.has(с)) return false
  const части = с.split('+')
  const код = части[части.length - 1]
  if (!код || !/^[A-Za-z0-9]+$/.test(код)) return false
  const есть = (м: string) => части.includes(м)
  for (const м of части.slice(0, -1)) if (м !== 'Ctrl' && м !== 'Alt' && м !== 'Shift') return false
  // Голая буква или цифра без Ctrl/Alt — нельзя: человек не сможет ничего напечатать
  if (!есть('Ctrl') && !есть('Alt') && !САМОДОСТАТОЧНЫЕ.test(код)) return false
  return true
}

/** Нажатие → строка сочетания в нашем порядке модификаторов. Пустая строка — нажатие, которое нам неинтересно. */
export function сочетаниеИз(i: Ввод): string {
  // code — физическая клавиша; пустым он бывает у событий, посланных программно (тесты, sendInputEvent): тогда выводим из key
  const c = i.code || (i.key && i.key.length === 1 ? (/[0-9]/.test(i.key) ? 'Digit' + i.key : 'Key' + i.key.toUpperCase()) : i.key === '+' || i.key === '=' ? 'Equal' : i.key === '-' || i.key === '_' ? 'Minus' : i.key === 'Left' ? 'ArrowLeft' : i.key === 'Right' ? 'ArrowRight' : i.key === 'Esc' ? 'Escape' : i.key || '')
  if (!c) return ''
  return (i.control ? 'Ctrl+' : '') + (i.alt ? 'Alt+' : '') + (i.shift ? 'Shift+' : '') + c
}

// Свои сочетания человека. Подставляет bridge-hotkeys.ts; пока он не подключён, работают заводские.
let свои: Record<string, string> = {}
export function задатьСвои(н: Record<string, string>): void { свои = н ?? {} }
export function взятьСвои(): Record<string, string> { return свои }

/** Сочетания действия сейчас: своё, если задано (пустое — значит снято), иначе заводские. */
export function сочетанияДействия(д: Действие, н: Record<string, string> = свои): string[] {
  const с = н[д.ид]
  if (с === undefined) return д.заводское
  return с ? [с] : []
}

function карта(н: Record<string, string>): Map<string, Действие> {
  const м = new Map<string, Действие>()
  for (const д of ДЕЙСТВИЯ) for (const с of сочетанияДействия(д, н)) if (!м.has(с)) м.set(с, д)
  return м
}

// true — клавиша наша и должна быть погашена; false — оставляем как есть
export function обработатьКлавишу(i: Ввод, д: ДействияКлавиш): boolean {
  if (i.type !== 'keyDown' || i.meta) return false
  const с = сочетаниеИз(i)
  if (!с) return false

  const действие = карта(свои).get(с)
  if (действие) {
    if (действие.неПовторять && i.isAutoRepeat) return true // удержание не плодит вкладки, но клавишу всё равно гасим
    return действие.делать(д)
  }

  // --- Фиксированное, не переназначается ---
  // Ctrl+1…9: номер в самой клавише. Девятка — последняя вкладка, как в Chrome.
  if (i.control && !i.alt && !i.shift && /^Digit[1-9]$/.test(с.slice(5))) {
    const n = Number(с.slice(-1))
    д.поНомеру(n === 9 ? 'последняя' : n)
    return true
  }
  // Esc зависит от происходящего: открыт поиск — закрыть его; идёт загрузка — остановить; иначе клавиша нужна странице
  // (закрыть её собственный диалог, выйти из полноэкранного режима).
  if (с === 'Escape') return д.закрытьПоиск() || д.остановитьЕслиГрузится()
  return false
}

/**
 * Что СТОИТ в коде намертво и переназначению не подлежит. На экране это показывается наравне с остальным, но без ловли
 * сочетания: человек ищет в списке «а как вернуть масштаб» и не должен выяснять, что часть клавиш в список просто не попала.
 * Пседвокоды Digit1to9 и Wheel страница рисует как «1…9» и «колесо» — настоящих таких клавиш нет.
 */
export const ФИКСИРОВАННЫЕ: Array<{ ид: string; группа: Группа; имя: string; сочетание: string }> = [
  { ид: 'fix-poNomeru', группа: 'vkladki', имя: 'hotkey.poNomeru', сочетание: 'Ctrl+Digit1to9' },
  { ид: 'fix-poslednyaya', группа: 'vkladki', имя: 'hotkey.poslednyaya', сочетание: 'Ctrl+Digit9' },
  { ид: 'fix-esc', группа: 'navigaciya', имя: 'hotkey.esc', сочетание: 'Escape' },
  { ид: 'fix-najtiDalshe', группа: 'poisk', имя: 'hotkey.najtiDalshe', сочетание: 'Enter' },
  { ид: 'fix-najtiNazad', группа: 'poisk', имя: 'hotkey.najtiNazad', сочетание: 'Shift+Enter' },
  { ид: 'fix-masshtabKolesom', группа: 'masshtab', имя: 'hotkey.masshtabKolesom', сочетание: 'Ctrl+Wheel' },
]

/**
 * Для экрана настроек: что показывать и что из этого изменено человеком. Группа отдаётся КЛЮЧОМ СЛОВАРЯ целиком
 * («hotkey.group.vkladki»), а не кодом группы: страница подписывает её через словарь и про наши внутренние коды знать не должна.
 */
export function списокДляЭкрана(н: Record<string, string> = свои): Array<{ ид: string; группа: string; имя: string; сочетание: string; заводское: string; своё: boolean; фикс: boolean }> {
  const свои_ = ДЕЙСТВИЯ.map((д) => ({
    ид: д.ид,
    группа: 'hotkey.group.' + д.группа,
    имя: д.имя,
    сочетание: сочетанияДействия(д, н)[0] ?? '',
    заводское: д.заводское[0],
    своё: н[д.ид] !== undefined,
    фикс: false,
  }))
  const фикс = ФИКСИРОВАННЫЕ.map((ф) => ({ ид: ф.ид, группа: 'hotkey.group.' + ф.группа, имя: ф.имя, сочетание: ф.сочетание, заводское: ф.сочетание, своё: false, фикс: true }))
  // Фиксированные идут В СВОИХ группах, а не отдельным разделом: человек ищет действие, а не причину, по которой оно не меняется
  const порядок = ['vkladki', 'navigaciya', 'poisk', 'masshtab', 'zagruzki', 'paneli'].map((г) => 'hotkey.group.' + г)
  return [...свои_, ...фикс].sort((a, b) => порядок.indexOf(a.группа) - порядок.indexOf(b.группа))
}

/** Кто уже занял это сочетание (кроме самого действия). Пустая строка — свободно. */
export function ктоЗанял(с: string, кроме: string, н: Record<string, string> = свои): string {
  if (!с) return ''
  for (const д of ДЕЙСТВИЯ) {
    if (д.ид === кроме) continue
    if (сочетанияДействия(д, н).includes(с)) return д.ид
  }
  return ''
}
