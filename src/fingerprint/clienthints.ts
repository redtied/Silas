// Client Hints отпечатка. Беда, ради которой файл: navigator.userAgentData подменялся в JS, а заголовки Sec-CH-UA
// уходили настоящие от Chromium — расхождение ловится одним запросом. Теперь и JS (inject.ts), и заголовки
// (заголовкиCH → tabs.ts) берут значения из одного объекта ПодсказкиКлиента.
import type { ПодсказкиКлиента, Отпечаток } from '../shared/fingerprint'

export function подсказки(chromeMajor: string, chromeFull: string): ПодсказкиКлиента {
  // GREASE-бренд и порядок фиксируем: у настоящего Chrome порядок зависит от версии, но важно одно — чтобы
  // JS и заголовок были идентичны, а эта комбинация правдоподобна для любой версии.
  const грейс = { brand: 'Not.A/Brand', version: '99' }
  return {
    brands: [{ brand: 'Chromium', version: chromeMajor }, { brand: 'Google Chrome', version: chromeMajor }, грейс],
    fullVersionList: [{ brand: 'Chromium', version: chromeFull }, { brand: 'Google Chrome', version: chromeFull }, { brand: грейс.brand, version: '99.0.0.0' }],
    mobile: false, platform: 'Windows', platformVersion: '10.0.0', architecture: 'x86', bitness: '64', model: '',
    uaFullVersion: chromeFull, navigatorPlatform: 'Win32',
  }
}

const список = (б: { brand: string; version: string }[]) => б.map((x) => `"${x.brand}";v="${x.version}"`).join(', ')

// Заголовки запроса. Отдаём только те, про которые вызывающий сказал «этот должен быть в запросе» (есть). Решает tabs.ts:
// три базовых — каждому https-запросу, высокоэнтропийные — если сайт попросил через Accept-CH (ПамятьПодсказок ниже).
//
// Что было не так (поймано живыми запросами в заходе по утечкам):
//  1. Три низкоэнтропийных подсказки добавлялись ВСЕГДА, в том числе на http://. Настоящий Chrome по незащищённому соединению
//     Client Hints не шлёт вообще — сайт без https видел у нас заголовки, которых у Chrome не бывает.
//  2. Высокоэнтропийные «подменялись, если Chromium их добавил», а Electron их не добавляет никогда: в нём нет той части Chrome,
//     что помнит Accept-CH сайта. Сайт просил Sec-CH-UA-Full-Version-List и не получал ничего — при User-Agent от Chrome это
//     расхождение видно одним запросом, без всякого JS.
export function заголовкиCH(о: Отпечаток, есть: (имя: string) => boolean = () => true): Record<string, string> {
  const c = о.ch
  const все: Record<string, string> = {
    'Sec-CH-UA': список(c.brands),
    'Sec-CH-UA-Mobile': c.mobile ? '?1' : '?0',
    'Sec-CH-UA-Platform': `"${c.platform}"`,
    'Sec-CH-UA-Platform-Version': `"${c.platformVersion}"`,
    'Sec-CH-UA-Full-Version-List': список(c.fullVersionList),
    'Sec-CH-UA-Arch': `"${c.architecture}"`,
    'Sec-CH-UA-Bitness': `"${c.bitness}"`,
    'Sec-CH-UA-Model': `"${c.model}"`,
    'Sec-CH-UA-Full-Version': `"${c.uaFullVersion}"`,
    'Sec-CH-UA-WoW64': '?0',
    'Sec-CH-UA-Form-Factors': '"Desktop"',
  }
  return Object.fromEntries(Object.entries(все).filter(([k]) => есть(k)))
}

// Какие высокоэнтропийные подсказки сайт попросил. Правила — как у Chrome: Accept-CH учитывается только из ответа на навигацию
// верхнего уровня и только по https; действует на следующие запросы к ТОМУ ЖЕ origin; пустой Accept-CH отменяет прежний.
// Чужим origin (картинки, скрипты с других доменов) высокоэнтропийные не уходят — у Chrome для этого нужна Permissions-Policy.
// Память живёт до закрытия браузера (Chrome хранит её на диске): после перезапуска первый запрос к сайту уйдёт без подсказок,
// как у Chrome с очищенными данными сайта.
const ВЫСОКИЕ = new Set(['sec-ch-ua-platform-version', 'sec-ch-ua-full-version-list', 'sec-ch-ua-arch', 'sec-ch-ua-bitness', 'sec-ch-ua-model', 'sec-ch-ua-full-version', 'sec-ch-ua-wow64', 'sec-ch-ua-form-factors'])
export class ПамятьПодсказок {
  private по = new Map<string, Set<string>>()
  private origin(url: string): string | null { try { const u = new URL(url); return u.protocol === 'https:' ? u.origin : null } catch { return null } }
  запомнить(url: string, acceptCH: string | undefined): void {
    const o = this.origin(url)
    if (!o || acceptCH === undefined) return
    const набор = new Set(acceptCH.split(',').map((с) => с.trim().toLowerCase()).filter((с) => ВЫСОКИЕ.has(с)))
    if (набор.size) this.по.set(o, набор); else this.по.delete(o)
    if (this.по.size > 2000) this.по.delete(this.по.keys().next().value as string) // сотни вкладок за день не должны растить память без предела
  }
  просил(url: string, имя: string): boolean { const o = this.origin(url); return !!o && !!this.по.get(o)?.has(имя.toLowerCase()) }
}
