// Мост окна настроек: обработчики IPC для страниц settings.html / index.html. Вынесено из index.ts, чтобы тот не пух.
// Все обработчики проверяют, что вызов пришёл из НАШЕЙ внутренней страницы (каталог startpage), а не откуда угодно.
// Секреты (пароль аккаунта, 2FA, пароль прокси) в ответах не отдаются никогда, кроме явного запроса «показать/копировать»
// по одному значению; ни значения, ни их длина в логи и тексты ошибок не попадают.
import { app, ipcMain, dialog, session, type IpcMainInvokeEvent } from 'electron'
import { разобратьКуки, МАКС_КУК } from '../shared/cookies-parse'
import { randomInt } from 'node:crypto'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { КАНАЛ } from '../shared/ipc'
import type { ПрофильВвод, Профиль, Прокси, РезультатПроверки } from '../shared/ipc'
import { значенияОтпечатка } from '../fingerprint'
import { списокИсключений, снятьИсключение } from '../blocker'
import { проверитьПрокси } from './proxycheck'
import type { Пин } from './pin'
import type { Обновление } from './obnovlenie'
import { портативныйВключён, портативныйОтказ, путьМетки } from './portativ'
import type { Профили } from './profiles'
import type { Окна } from './okna'
import type { Секреты, ИмяСекрета } from './secrets'
import type { Библиотека } from './proxies'
import type { Место } from './disk'
import type { Сон } from './sleep'
import { слово } from '../shared/i18n'

const ПАПКА_СТРАНИЦ = pathToFileURL(join(__dirname, '../startpage')).href + '/'
const наша = (e: IpcMainInvokeEvent) => !!e.senderFrame && e.senderFrame.url.startsWith(ПАПКА_СТРАНИЦ)
const ИМЕНА: ИмяСекрета[] = ['proxyParol']

export function подключитьМост(d: { профили: Профили; вкладки: Окна; секреты: Секреты; библиотека: Библиотека; место: Место; сон: () => Сон; пин: Пин; обновление: Обновление }): void {
  const { профили, вкладки, секреты, библиотека, место, пин, обновление } = d
  // ВПН профиля берём у окон: он создаётся в index.ts раньше моста и живёт один на приложение (main/vpn.ts)
  const впн = вкладки.общее.впн
  // Пока номер Silas не введён, из моста нельзя ни сохранить профиль (это перезапускает его вкладки), ни проверить прокси (это сеть), ни прочитать пароль прокси
  const вошёл = () => вкладки.общее.аккаунт.вошёл()

  // Запись секретов из формы: undefined — не трогать, '' — удалить, строка — записать зашифрованной
  const применитьСекреты = (в: ПрофильВвод) => (id: number) => {
    // В профиле остался один секрет — пароль его собственного прокси. Пароль и 2FA аккаунта живут в библиотеке аккаунтов.
    if (typeof в.proxyParol === 'string') секреты.задать(id, 'proxyParol', в.proxyParol || null)
    // Переключились на другой прокси / сняли прокси — пароль «своего» прокси больше никому не нужен
    if (!в.proxy || в.proxy.tip === 'net' || в.proxy.bibId !== undefined) if (typeof в.proxyParol !== 'string') секреты.задать(id, 'proxyParol', null)
  }
  ipcMain.handle(КАНАЛ.стартСохранить, (e, в: ПрофильВвод) => {
    if (!наша(e) || !вошёл()) return слово('m.bridge-kopii.nedopustimyyIstochnik')
    return вкладки.сохранитьПрофиль(в, в.id !== undefined ? применитьСекреты(в) : undefined)
  })

  ipcMain.handle(КАНАЛ.нПрофиль, (e, id: number) => {
    if (!наша(e)) return { ошибка: 'istochnik' }
    const p = профили.найти(id)
    if (!p) { console.warn('[настройки] профиль не найден, id =', id); return { ошибка: 'net-profilya', id } }
    const proxyParol = p.proxy?.bibId !== undefined ? библиотека.пароль(p.proxy.bibId) !== null : секреты.есть(id, 'proxyParol')
    return { profile: p, proxyParol, skachDefault: вкладки.общее.загрузки.папкаПрофиля(id), avatarsUrl: профили.avatarsUrl(), profiles: профили.все().map((x) => ({ id: x.id, name: x.name })) }
  })

  // Папка загрузок профиля: диалог выбора папки открывает main; странице уходит только путь (и только по явному выбору человека)
  ipcMain.handle(КАНАЛ.нПапка, async (e) => {
    if (!наша(e)) return null
    const р = await dialog.showOpenDialog(вкладки.фокусное().окно, { properties: ['openDirectory', 'createDirectory'] })
    return р.canceled || !р.filePaths[0] ? null : р.filePaths[0]
  })
  // Открытое значение секрета — только по явному «показать/копировать», по одному. И только если ПИН снят:
  // пока он стоит и не введён в этом запуске, быстрый путь «открыть настройки и посмотреть пароль» закрыт (pin.ts)
  ipcMain.handle(КАНАЛ.нСекрет, (e, id: number, имя: ИмяСекрета) => {
    if (!наша(e) || !вошёл() || !ИМЕНА.includes(имя) || !пин.открыто()) return null
    const p = профили.найти(id)
    if (имя === 'proxyParol' && p?.proxy?.bibId !== undefined) return библиотека.пароль(p.proxy.bibId)
    return секреты.дать(id, имя)
  })

  // Превью отпечатка по черновику — тот самый «результат до сохранения»: поля меняются сразу после смены зерна
  ipcMain.handle(КАНАЛ.нПревью, (e, п: { id: number; mode: Профиль['mode']; seed: number; fp?: Профиль['fp']; proxy?: Прокси; proxyGeo?: Профиль['proxyGeo']; sinhroPoyas: boolean; skrytWebrtc?: boolean }) => {
    if (!наша(e)) return null
    const base = профили.найти(п.id)
    if (!base) return null
    const черновик: Профиль = { ...base, mode: п.mode === 'privatnost' ? 'privatnost' : 'profili', seed: Number.isInteger(п.seed) ? п.seed : base.seed, fp: п.fp, proxy: п.proxy, proxyGeo: п.proxyGeo, sinhroPoyas: п.sinhroPoyas !== false, skrytWebrtc: п.skrytWebrtc !== false }
    return значенияОтпечатка(черновик)
  })
  ipcMain.handle(КАНАЛ.нЗерно, (e) => (наша(e) ? randomInt(1, 2 ** 31) : 0))

  // Обновления: только проверка и ссылка. Скачивание и установка — руками человека (main/obnovlenie.ts: почему)
  ipcMain.handle(КАНАЛ.нОбновление, async (e, принудительно: unknown) => {
    if (!наша(e)) return null
    const н = await обновление.проверить(принудительно === true)
    return { включено: обновление.включено(), версия: app.getVersion(), есть: н }
  })

  // Прошлый сеанс: что было открыто при выходе и восстановление по кнопке. Сам браузер окна не поднимает никогда
  ipcMain.handle(КАНАЛ.нСеансДать, (e) => (наша(e) ? вкладки.прошлыйСеанс() : { окон: 0, профили: [] }))
  ipcMain.handle(КАНАЛ.нСеансВосстановить, (e) => {
    if (!наша(e) || !вошёл()) return 0
    return вкладки.восстановитьСеанс()
  })

  // Портативный режим: включается файлом-меткой рядом с программой (portativ.ts), поэтому страница его не меняет —
  // только показывает состояние и путь, куда метку положить
  ipcMain.handle(КАНАЛ.нПортативный, (e) => (наша(e) ? { включён: портативныйВключён(), метка: путьМетки(), отказ: портативныйОтказ() } : { включён: false, метка: '', отказ: '' }))

  // --- ПИН на секреты (main/pin.ts) ---
  ipcMain.handle(КАНАЛ.нПинСост, (e) => (наша(e) ? пин.состояние() : { есть: false, снят: false }))
  ipcMain.handle(КАНАЛ.нПинСнять, (e, п: unknown) => (наша(e) ? пин.снять(п) : false))
  ipcMain.handle(КАНАЛ.нПинЗадать, (e, стар: unknown, нов: unknown) => (наша(e) && вошёл() ? пин.задать(стар, нов) : { ошибка: 'istochnik' }))
  ipcMain.handle(КАНАЛ.нПинУбрать, (e, стар: unknown) => (наша(e) && вошёл() ? пин.убрать(стар) : { ошибка: 'istochnik' }))

  // Новый профиль: создаём сразу (имя и метка по умолчанию), переключаемся и открываем его настройки
  ipcMain.handle(КАНАЛ.нНовыйПрофиль, (e) => {
    if (!наша(e) || !вошёл()) return
    const id = вкладки.создатьПрофиль('')
    вкладки.открытьПанельПрофиля(id, true)
  })

  // --- библиотека прокси ---
  ipcMain.handle(КАНАЛ.нПроксиСписок, (e) => (наша(e) ? библиотека.все((id) => профили.использующиеПрокси(id).length) : []))
  ipcMain.handle(КАНАЛ.нПроксиИмпорт, (e, текст: unknown) => (наша(e) && typeof текст === 'string' ? библиотека.импорт(текст.slice(0, 500_000)) : { добавлено: 0, ошибки: [слово('m.bridge.nedopustimyyZapros')] }))
  ipcMain.handle(КАНАЛ.нПроксиУдалить, (e, id: number, force?: boolean) => {
    if (!наша(e)) return { ok: false, используют: [] }
    const кто = профили.использующиеПрокси(id)
    if (кто.length && !force) return { ok: false, используют: кто.map((p) => p.name) }
    // Профили копируют host/port/login, а пароль жил в библиотеке — переносим его им в secrets.bin, чтобы они не сломались
    const пароль = библиотека.пароль(id)
    for (const p of кто) if (пароль) try { секреты.задать(p.id, 'proxyParol', пароль) } catch { console.error('[прокси] пароль не перенесён профилю') }
    профили.отвязатьПрокси(id)
    библиотека.удалить(id)
    return { ok: true, используют: кто.map((p) => p.name) }
  })
  ipcMain.handle(КАНАЛ.нПроксиПроверить, async (e, п: { bibId?: number; all?: boolean; profileId?: number; proxy?: Прокси; pass?: string }) => {
    if (!наша(e) || !вошёл()) return { ok: false, error: слово('m.bridge-kopii.nedopustimyyIstochnik') }
    const записьВПрокси = (id: number): Прокси | undefined => { const z = библиотека.найти(id); return z && { tip: z.tip, host: z.host, port: z.port, login: z.login } }
    if (п.all) {
      const результаты: Record<number, РезультатПроверки> = {}
      // По очереди: десятки одновременных проверок — это десятки сессий и запросов к стороннему сервису разом
      for (const z of библиотека.все(() => 0)) {
        const р = await проверитьПрокси(записьВПрокси(z.id), библиотека.пароль(z.id))
        библиотека.записатьПроверку(z.id, р.ok, р.geo)
        результаты[z.id] = р
      }
      return { результаты }
    }
    if (п.bibId !== undefined) {
      const р = await проверитьПрокси(записьВПрокси(п.bibId), библиотека.пароль(п.bibId))
      библиотека.записатьПроверку(п.bibId, р.ok, р.geo)
      return р
    }
    const px = п.proxy
    // ВПН: правило собрать неоткуда (у туннеля нет постоянного порта), поэтому поднимаем его и спрашиваем порт.
    // Так «Проверить» показывает НАСТОЯЩИЙ выход туннеля, а не домашний IP и не ошибку про 127.0.0.1:0.
    if (px?.tip === 'vpn') {
      if (!впн) return { ok: false, error: слово('m.vpn.netPomoschnika') }
      const профиль = Number.isInteger(п.profileId) ? (п.profileId as number) : 0
      if (профиль <= 0) return { ok: false, error: слово('m.vpn.snachalaSohraniProfil') }
      try {
        const порт = await впн.портПрофиля(px.vpn ?? '', профиль)
        return await проверитьПрокси(px, null, `socks5://127.0.0.1:${порт}`)
      } catch (e) {
        return { ok: false, error: e instanceof Error ? e.message.slice(0, 200) : слово('m.vpn.tunnelNePodnyalsya') }
      }
    }
    const пароль = typeof п.pass === 'string' && п.pass ? п.pass : px?.bibId !== undefined ? библиотека.пароль(px.bibId) : п.profileId !== undefined ? секреты.дать(п.profileId, 'proxyParol') : null
    return проверитьПрокси(px, пароль)
  })

  ipcMain.handle(КАНАЛ.нКлон, (e, id: unknown) => {
    if (!наша(e) || !вошёл() || !Number.isInteger(id)) return null
    const к = профили.клонировать(id as number); if (!к) return null
    вкладки.открытьПанельПрофиля(к.id, true)
    return к.id
  })
  // --- разрешения сайтов профиля (permissions.ts) ---
  ipcMain.handle(КАНАЛ.нРазрешенияСписок, (e, id: unknown) => (наша(e) && вошёл() && Number.isInteger(id) ? вкладки.общее.разрешения.список(id as number) : []))
  ipcMain.handle(КАНАЛ.нРазрешениеОтозвать, (e, id: unknown, origin: unknown, р: unknown) => { if (наша(e) && вошёл() && Number.isInteger(id) && typeof origin === 'string' && typeof р === 'string') вкладки.общее.разрешения.отозвать(id as number, origin, р) })
  // --- диск профиля: размер партиции и КЭША отдельно (по папкам партиции), очистка кэша ---
  ipcMain.handle(КАНАЛ.нДиск, async (e, id: unknown) => (наша(e) && Number.isInteger(id) ? { партиция: await место.профиль(id as number, true), кэш: await место.кэшПрофиля(id as number) } : null))
  ipcMain.handle(КАНАЛ.нКэшОчистить, async (e, id: unknown) => { if (!наша(e) || !Number.isInteger(id)) return null; await d.сон().очиститьКэш(id as number); return { партиция: await место.профиль(id as number, true), кэш: await место.кэшПрофиля(id as number) } })

  // --- импорт куки в профиль (основной путь для купленных аккаунтов) ---
  // Страница уже разобрала файл (shared/cookies-parse.ts) и показала человеку предпросмотр, но верить ей нельзя:
  // в main мы прогоняем записи через ТОТ ЖЕ разбор заново. Он и проверяет домены, имена и сроки.
  // Значения куки нигде не печатаются: это доступ к чужим аккаунтам целиком.
  ipcMain.handle(КАНАЛ.нКукиИмпорт, async (e, id: unknown, записи: unknown) => {
    const пусто = { залито: 0, пропущено: 0, ошибки: [слово('m.bridge.nedopustimyyZapros2')] }
    if (!наша(e) || !вошёл() || !Number.isInteger(id) || !профили.найти(id as number) || !Array.isArray(записи)) return пусто
    const р = разобратьКуки(JSON.stringify(записи.slice(0, МАКС_КУК)))
    if (!р.записи.length) return { залито: 0, пропущено: 0, ошибки: р.ошибки.length ? р.ошибки.slice(0, 5) : [слово('m.bridge.niOdnoyPodhodyascheyZapisi')] }
    const ses = session.fromPartition(`persist:profile-${id as number}`)
    let залито = 0, пропущено = 0
    const ошибки: string[] = []
    for (const к of р.записи) {
      // Адрес строим из самой куки: secure — только https, иначе Chromium её не примет. Домен с ведущей точкой остаётся
      // доменным (действует на поддомены), hostOnly уходит без поля domain — именно на этом обычно ломается импорт.
      const хост = к.domain.replace(/^\./, '')
      const url = `${к.secure ? 'https' : 'http'}://${хост}${к.path || '/'}`
      try {
        await ses.cookies.set({
          url, name: к.name, value: к.value, path: к.path || '/', secure: к.secure, httpOnly: к.httpOnly, sameSite: к.sameSite,
          ...(к.hostOnly ? {} : { domain: к.domain }),
          // Сессионной куке срок не ставим вообще: поставишь — она перестанет быть сессионной и переживёт перезапуск
          ...(к.expirationDate ? { expirationDate: к.expirationDate } : {}),
        })
        залито++
      } catch (ош) {
        пропущено++
        // В текст ошибки идёт только имя и домен, никогда значение
        if (ошибки.length < 5) ошибки.push(`${к.name} @ ${хост}: ${ош instanceof Error ? ош.message : слово('m.bridge.neZapisana')}`)
      }
    }
    return { залито, пропущено, ошибки: [...р.ошибки.slice(0, 3), ...ошибки] }
  })

  // --- расширения Chrome (кошельки) ---
  // Это ЧУЖОЙ код, который получает доступ ко всему, что происходит в профиле, поэтому: добавляет только человек через
  // диалог выбора папки (путь со страницы не принимаем вовсе), и только после входа по номеру.
  ipcMain.handle(КАНАЛ.нРасширения, (e) => {
    if (!наша(e)) return []
    // Галочка «в этом профиле» показывается для АКТИВНОГО профиля того окна, из которого спросили: настройки у нас
    // открываются поверх окна, и «этот профиль» для человека — тот, что в этом окне и выбран
    const профиль = вкладки.поSender(e.sender)?.вкладки.профильДляПанели() ?? 0
    const выкл = профиль ? вкладки.общее.расширения.выключенныеВПрофиле(профиль) : []
    return вкладки.общее.расширения.список().map((з) => ({ ...з, выклВПрофиле: выкл.some((п) => п.toLowerCase() === з.путь.toLowerCase()) }))
  })
  ipcMain.handle(КАНАЛ.нРасширениеДобавить, async (e) => {
    if (!наша(e) || !вошёл()) return { ошибка: 'istochnik' }
    const р = await вкладки.общее.расширения.добавить(вкладки.поSender(e.sender)?.окно)
    return 'ошибка' in р ? р : { имя: р.имя }
  })
  ipcMain.handle(КАНАЛ.нРасширениеУбрать, (e, путь: unknown) => {
    if (!наша(e) || !вошёл() || typeof путь !== 'string') return
    вкладки.общее.расширения.убрать(путь)
  })
  ipcMain.handle(КАНАЛ.нРасширениеВПрофиле, async (e, путь: unknown, включить: unknown) => {
    const о = вкладки.поSender(e.sender)
    if (!наша(e) || !вошёл() || !о || typeof путь !== 'string') return
    await вкладки.общее.расширения.вПрофиле(о.вкладки.профильДляПанели(), путь, включить === true)
  })
  // «Что ты отдаёшь наружу»: открывается вкладкой в том окне, из которого нажали. После входа по номеру — как и всё,
  // что поднимает партицию профиля и выходит в сеть
  ipcMain.on(КАНАЛ.нПроверкаОткрыть, (e) => {
    const о = вкладки.поSender(e.sender)
    if (!о || !вошёл()) return
    о.вкладки.открытьПроверку()
    о.настройкиОверлей.закрыть() // иначе новая вкладка окажется под оверлеем настроек, и человек решит, что ничего не произошло
    о.панельПрофиля.закрыть()
  })
  // «Открыть панель» из раздела «Расширения»: панель поднимается в ТОМ окне, из настроек которого нажали
  ipcMain.on(КАНАЛ.нРасшПанельОткрыть, (e, ид: unknown) => {
    const о = вкладки.поSender(e.sender)
    if (!о || !вошёл() || typeof ид !== 'string') return
    void о.вкладки.панельРасширенияПереключить?.(ид)
  })

  // --- исключения блокировки ---
  ipcMain.handle(КАНАЛ.нИсключения, (e) => (наша(e) ? списокИсключений() : []))
  ipcMain.handle(КАНАЛ.нИсключениеСнять, async (e, домен: unknown) => { if (наша(e) && typeof домен === 'string') await снятьИсключение(домен) })
}