// Адблок: готовый @ghostery/adblocker, свой движок не пишем. Блокировка ПОЛНАЯ (сеть + косметика) в обоих
// режимах отпечатка — «грузить скрипты, но прятать рекламу» забраковано: трекеры при этом работают.
// Движок один на всё приложение, а в сессию (профиль) включается отдельно: сборка фильтров из списков
// тяжёлая по RAM/CPU, повторять её на каждый профиль на 8 ГБ глупо.
// Ограничение: раз движок один, исключение для сайта действует во всех профилях сразу.
import { app, ipcMain, type Session } from 'electron'
import { ElectronBlocker } from '@ghostery/adblocker-electron'
import { fullLists } from '@ghostery/adblocker'
import { parse } from 'tldts-experimental'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { Исключения, нормДомен, правилаДомена } from './exceptions'

let движок: Promise<ElectronBlocker> | null = null
const включённые = new WeakSet<Session>()
const счёт = new Map<number, number>() // webContents.id → сколько запросов заблокировано на текущей странице
const подписчики = new Set<() => void>()
// Одно окно упало на своём обработчике — остальные всё равно должны получить своё: счётчик щита не повод терять шапку.
const сообщитьПодписчикам = (): void => { for (const cb of [...подписчики]) { try { cb() } catch { /* окно уже не в себе */ } } }
let исключения: Исключения | null = null
const спИсключений = () => (исключения ??= new Исключения())

function собратьДвижок(): Promise<ElectronBlocker> {
  // Кэш движка на диске: без него каждый старт заново качает и разбирает списки (секунды и трафик).
  // Полные списки: EasyList + EasyPrivacy + uBlock Origin (filters 2020–2024, quick-fixes, badware, resource-abuse, privacy) + unbreak + annoyances
  // (куки-плашки и прочий мусор) + uBO resources.json — скриптлеты, на которых держатся правила против YouTube. Раньше стоял «ads and tracking»:
  // без quick-fixes и скриптлетов реклама на YouTube не резалась. Кэш другого движка нельзя подсовывать этому, поэтому другое имя файла;
  // старый кэш удаляем. Списки живые, а не вечные: кэш старше трёх суток не читаем — собираем заново из свежих (списки обновляются).
  // РУССКИЕ СПИСКИ. Готовый набор библиотеки — это EasyList и uBO, то есть западные сети. На русских сайтах
  // (а это ровно то, чем хозяин пользуется) реклама идёт от своих сетей, и в плеере фильма крутилось казино при
  // «включённой» блокировке — 28.11.2026. RU AdList закрывает именно их; cntblock — русские счётчики.
  const РУССКИЕ = [
    'https://easylist-downloads.adblockplus.org/advblock.txt',
    'https://easylist-downloads.adblockplus.org/cntblock.txt',
  ]
  // Имя кэша меняем вместе с набором списков: старый кэш собран без русских, и движок поднялся бы прежним
  const кэш = join(app.getPath('userData'), 'adblock-engine-ru.bin')
  for (const старый of ['adblock-engine.bin', 'adblock-engine-full.bin']) void fs.rm(join(app.getPath('userData'), старый), { force: true })
  const СУТКИ = 24 * 3600_000
  const читать = async (путь: string) => { const с = await fs.stat(путь); if (Date.now() - с.mtimeMs > 3 * СУТКИ) throw new Error('кэш движка устарел'); return fs.readFile(путь) }
  let изКэша = false
  const читатьСПометкой = async (путь: string) => { const б = await читать(путь); изКэша = true; return б }
  // fromLists вместо fromPrebuiltFull: тот же полный набор плюс русские списки. Настройки движка те же, что у
  // «полного» (косметика и скриптлеты обязаны остаться — без них не режется реклама на YouTube).
  return ElectronBlocker.fromLists(fetch, [...fullLists, ...РУССКИЕ], {
    enableCompression: true,
    loadCosmeticFilters: true,
    loadGenericCosmeticsFilters: true,
    loadNetworkFilters: true,
  }, { path: кэш, read: читатьСПометкой, write: fs.writeFile }).then((б) => {
    // Одна строка при старте: без неё «реклама не режется» неотличимо от «списки не собрались». Косметика (скрывающие
    // правила) и сетевая блокировка включаются в движке по отдельности, и видеть их состояние надо сразу.
    console.log(`[блокировщик] движок ${изКэша ? 'из кэша' : 'скачан'}: косметика ${б.config.loadCosmeticFilters ? 'есть' : 'НЕТ'}, генерическая ${б.config.loadGenericCosmeticsFilters ? 'есть' : 'НЕТ'}`)
    б.on('request-blocked', (r) => { счёт.set(r.tabId, (счёт.get(r.tabId) ?? 0) + 1); сообщитьПодписчикам() })
    // Исключения накатываем после КАЖДОЙ загрузки движка: из кэша он поднимается без них.
    try {
      const added = спИсключений().все().flatMap(правилаДомена)
      if (added.length) б.updateFromDiff({ added })
    } catch (e) {
      console.error('[блокировщик] исключения не накатились:', e)
    }
    return б
  })
}

// Включения в сессии идут строго по очереди. Библиотека держит контекст на сессию, но IPC-хендлеры
// косметики вешает ГЛОБАЛЬНО — вторая регистрация (второй профиль) падает с Error. Перед каждым включением
// снимаем хендлеры, а очередь не даёт двум включениям переплестись между снятием и регистрацией.
let очередь: Promise<void> = Promise.resolve()

export function включитьБлокировку(ses: Session): void {
  if (включённые.has(ses)) return
  включённые.add(ses)
  // Не ждём: вкладка открывается сразу, блокировка встаёт как только движок готов.
  // Если списки не скачались (нет сети) — браузер работает без блокировки, а не падает.
  движок ??= собратьДвижок()
  const готов = движок
  очередь = очередь.then(async () => {
    let б: ElectronBlocker
    try {
      б = await готов
    } catch (e) {
      // Упала СБОРКА фильтров: сбрасываем движок, следующий профиль попробует заново.
      включённые.delete(ses)
      if (движок === готов) движок = null
      console.error('[блокировщик] фильтры не собрались:', e)
      return
    }
    try {
      ipcMain.removeHandler('@ghostery/adblocker/inject-cosmetic-filters')
      ipcMain.removeHandler('@ghostery/adblocker/is-mutation-observer-enabled')
      await б.enableBlockingInSession(ses)
      вставкуКосметикиСебе(б)
    } catch (e) {
      // Упало ВКЛЮЧЕНИЕ в сессию: движок цел, его не трогаем — иначе каждый профиль пересобирал бы списки.
      включённые.delete(ses)
      console.error('[блокировщик] не включился в сессию:', e)
    }
  })
}

// Вставку косметики (скрывающие правила и скриптлеты) забираем у библиотеки себе. Причина не в красоте: она зовёт
// executeJavaScript БЕЗ .catch (dist/commonjs/index.js:176), и каждый непрошедший скриптлет улетал необработанным отказом —
// в логе десятки «Script failed to execute», и в этом шуме не видно, работает косметика вообще или нет.
// Логика та же, что у библиотеки (тот же getCosmeticsFilters, те же insertCSS и executeJavaScript), добавлены три вещи:
//  • ошибки ловятся и считаются, а не теряются;
//  • раз в минуту в лог уходит короткая сводка: сколько страниц обслужено, сколько стилей вставлено, сколько скриптлетов упало;
//  • первая настоящая ошибка скриптлета печатается целиком — без неё непонятно, почему реклама на ютубе остаётся.
let статистика = { страниц: 0, сУстилями: 0, скриптлетов: 0, упало: 0, перваяОшибка: '' }
let отчёт = 0
function вставкуКосметикиСебе(б: ElectronBlocker): void {
  ipcMain.removeHandler('@ghostery/adblocker/inject-cosmetic-filters')
  ipcMain.handle('@ghostery/adblocker/inject-cosmetic-filters', async (событие, url: string, сообщение?: { classes?: string[]; hrefs?: string[]; ids?: string[]; lifecycle?: string }) => {
    try {
      const р = parse(url)
      const первый = сообщение === undefined // первый вызов со страницы; дальше приходят обновления с данными о DOM
      const { active, styles, scripts } = б.getCosmeticsFilters({
        domain: р.domain || '',
        hostname: р.hostname || '',
        url,
        classes: сообщение?.classes,
        hrefs: сообщение?.hrefs,
        ids: сообщение?.ids,
        getBaseRules: первый,
        getInjectionRules: первый,
        getExtendedRules: false,
        getRulesFromHostname: первый,
        getRulesFromDOM: !первый,
        callerContext: { frameId: событие.frameId, processId: событие.processId, lifecycle: сообщение?.lifecycle },
      })
      if (active === false) return
      статистика.страниц++
      if (styles.length > 0) {
        статистика.сУстилями++
        // cssOrigin: 'user' — пользовательские стили сильнее стилей сайта, иначе правило со своим !important победило бы наше
        событие.sender.insertCSS(styles, { cssOrigin: 'user' })
      }
      for (const скрипт of scripts) {
        статистика.скриптлетов++
        // true — исполнять как «жест пользователя»: часть скриптлетов без этого не работает. Отказ ловим: мёртвый фрейм это норма.
        событие.sender.executeJavaScript(скрипт, true).catch((e: unknown) => {
          статистика.упало++
          const т = e instanceof Error ? e.message : String(e)
          if (!статистика.перваяОшибка) статистика.перваяОшибка = т
        })
      }
    } catch (e) {
      console.error('[блокировщик] косметика не собралась:', e instanceof Error ? e.message : e)
    }
    const сейчас = Date.now()
    if (сейчас - отчёт > 60_000) {
      отчёт = сейчас
      const с = статистика
      console.log(`[блокировщик] косметика: страниц ${с.страниц}, со стилями ${с.сУстилями}, скриптлетов ${с.скриптлетов}, упало ${с.упало}${с.перваяОшибка ? ' — первая ошибка: ' + с.перваяОшибка : ''}`)
      статистика = { страниц: 0, сУстилями: 0, скриптлетов: 0, упало: 0, перваяОшибка: '' }
    }
  })
}

// --- Счётчик заблокированного (для щита в шапке) ---
// ОДИН подписчик на всё приложение был ошибкой, и дорогой. Подписывается каждое окно, а присваивание затирало
// предыдущего: в первом окне щит переставал считать, как только открывалось второе. Хуже другое — подписка
// ЗАКРЫТОГО окна оставалась жить, и первый же заблокированный запрос стрелял в уничтоженные вьюхи:
// «Cannot read properties of undefined (reading 'isDestroyed')» и падение всего приложения со всеми вкладками.
// Ловилось у хозяина постоянно после восстановления сеанса (два окна). Поэтому набор подписчиков и отписка при закрытии.
export const подписатьсяНаБлокировки = (cb: () => void): (() => void) => { подписчики.add(cb); return () => { подписчики.delete(cb) } }
export const блокировок = (wcId: number): number => счёт.get(wcId) ?? 0
export const сбросСчёта = (wcId: number): void => { счёт.delete(wcId) }

// --- Исключения по домену ---
export const домен = (url: string): string | null => {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:' ? нормДомен(u.hostname) : null
  } catch { return null }
}
export const сайтОтключён = (д: string): boolean => спИсключений().есть(д)

export async function переключитьДляСайта(д: string, отключить: boolean): Promise<void> {
  const сп = спИсключений()
  if (отключить) сп.добавить(д); else сп.убрать(д)
  // На работающем движке правило применяем сразу; если он ещё не готов или упал — подхватит при сборке.
  try {
    const б = движок ? await движок : null
    const rules = правилаДомена(д)
    if (б) б.updateFromDiff(отключить ? { added: rules } : { removed: rules })
  } catch (e) {
    console.error('[блокировщик] правило не применилось:', e)
  }
}
export const списокИсключений = (): string[] => спИсключений().все()
export const снятьИсключение = (д: string): Promise<void> => переключитьДляСайта(д, false)
