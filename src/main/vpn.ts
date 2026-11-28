// VPN в Pro — СВОЙ КОНФИГ (BYO WireGuard), работающий ВНУТРИ ПРОФИЛЯ, как прокси.
//
// ПОЧЕМУ ИМЕННО ТАК, А НЕ СВОЙ VPN. Свои серверы — это деньги каждый месяц и юридическая ответственность за чужой
// трафик; на бюджете проекта это невозможно (plan.md, раздел Pro). Поэтому трафик идёт не через нас, и это честно
// написано на экране.
//
// ПОЧЕМУ НЕ СИСТЕМНЫЙ ТУННЕЛЬ, КАК БЫЛО РАНЬШЕ. Сначала мы звали установленный wireguard.exe, и он поднимал туннель
// НА ВСЮ МАШИНУ. хозяин сказал прямо: такой ВПН тут не нужен — он нужен как ЗАМЕНА ПРОКСИ, внутри профиля, потому что
// прокси есть не у всех, а ВПН есть у многих. И он прав: туннель на всю машину в антидетект-браузере бессмыслен —
// все профили немедленно получают один и тот же IP, то есть ровно то, от чего профили и разводят.
//
// КАК СДЕЛАНО ТЕПЕРЬ. Туннель поднимается В ПОЛЬЗОВАТЕЛЬСКОМ ПРОСТРАНСТВЕ, своим процессом на профиль, и отдаётся
// как SOCKS5 на 127.0.0.1 — а дальше это обычный прокси профиля, со всей уже написанной обвязкой (fail-closed,
// проверка IP, подмена пояса по стране). Прав администратора не нужно, системная сеть не трогается, у каждого
// профиля свой туннель и свой выход.
//
// ЧЕМ ПОДНИМАЕТСЯ. Отдельным маленьким помощником vendor/wireproxy.exe (проект wireproxy, Go, MIT). Своей реализации
// WireGuard у нас быть не может: это шифрование, рукопожатие Noise и собственный стек TCP/IP — месяцы работы и
// ровно тот случай, когда своя криптография недопустима (правило проекта). Помощник запускается только по явному
// выбору профиля, слушает исключительно петлю и умирает вместе с последней вкладкой профиля.
//
// ПРИВАТНЫЙ КЛЮЧ. Конфиг целиком лежит зашифрованным (safeStorage, DPAPI) в vpn.bin — как пароли. На страницу он не
// уходит никогда: она видит только имя, адрес узла и то, что ключ есть. Помощник читает конфиг файлом, поэтому файл
// кладётся в userData, а СРАЗУ после старта удаляется — на диске он живёт секунды, а не всё время работы.
import { app } from 'electron'
import { spawn, type ChildProcess } from 'node:child_process'
import { createServer, createConnection } from 'node:net'
import { join } from 'node:path'
import { existsSync, mkdirSync } from 'node:fs'
import { readFile, writeFile, unlink } from 'node:fs/promises'
import { сейфДоступен, зашифровать, расшифровать, очередьЗаписи } from './seif'
import { слово } from '../shared/i18n'

export interface ЗаписьВПН {
  имя: string // как человек назвал (и как будет называться служба туннеля)
  узел: string // Endpoint из конфига — его не скрываем: это адрес сервера, а не секрет
  адрес: string // Address интерфейса
  dns: string
  добавлен: number
}
interface Полная extends ЗаписьВПН { конфиг: string }

const МАКС = 20
const ИМЯ_ОК = /^[A-Za-zА-Яа-я0-9 _-]{1,32}$/ // имя службы туннеля: без путей и кавычек

/** Разбор конфига. Возвращает поля для показа или текст ошибки — угадывать за человека не станем. */
export function разобратьКонфиг(текст: string): { узел: string; адрес: string; dns: string } | string {
  const т = String(текст ?? '')
  if (т.length > 20000) return слово('m.vpn.konfigBolshe20Kb')
  const есть = (к: string) => new RegExp(`^\\s*${к}\\s*=`, 'im').test(т)
  if (!/\[Interface\]/i.test(т) || !/\[Peer\]/i.test(т)) return слово('m.vpn.netRazdelovInterfaceI')
  if (!есть('PrivateKey')) return слово('m.vpn.vInterfaceNetPrivatekey')
  if (!есть('PublicKey')) return слово('m.vpn.vPeerNetPublickey')
  const поле = (к: string): string => (new RegExp(`^\\s*${к}\\s*=\\s*(.+)$`, 'im').exec(т)?.[1] ?? '').trim()
  const узел = поле('Endpoint')
  if (!узел) return слово('m.vpn.vPeerNetEndpoint')
  return { узел: узел.slice(0, 120), адрес: поле('Address').slice(0, 120), dns: поле('DNS').slice(0, 120) }
}

export class ВПН {
  private файл = join(app.getPath('userData'), 'vpn.bin')
  private папка = join(app.getPath('userData'), 'vpn')
  private данные: Полная[] | null = null
  private нечитаем = false
  private вОчередь = очередьЗаписи('vpn.bin')

  доступно(): boolean { return сейфДоступен() }

  async загрузить(): Promise<void> {
    this.данные = []
    try {
      if (!existsSync(this.файл) || !this.доступно()) return
      const р = await расшифровать(await readFile(this.файл))
      const j: unknown = JSON.parse(р.текст)
      this.данные = Array.isArray(j) ? j.filter((з): з is Полная => !!з && typeof з.имя === 'string' && typeof з.конфиг === 'string').slice(0, МАКС) : []
      if (р.перешифровать) this.писать()
    } catch {
      this.данные = []
      this.нечитаем = true // файл есть, но не прочитался: пустым его не перезаписываем, иначе потеряем чужие конфиги
      console.error('[впн] vpn.bin не прочитан')
    }
  }

  private всё(): Полная[] { return (this.данные ??= []) }

  private писать(): void {
    if (this.нечитаем || !this.доступно()) return
    const снимок = JSON.stringify(this.всё())
    void this.вОчередь(async () => { await writeFile(this.файл, await зашифровать(снимок)) })
  }

  /** Список БЕЗ конфигов: приватный ключ на страницу не уходит никогда. */
  список(): ЗаписьВПН[] {
    return this.всё().map(({ имя, узел, адрес, dns, добавлен }) => ({ имя, узел, адрес, dns, добавлен }))
  }

  добавить(имя: unknown, конфиг: unknown): { ok: true } | { ошибка: string } {
    if (!this.доступно()) return { ошибка: слово('m.vpn.shifrovanieSistemyNedostupnoKo') }
    const и = String(имя ?? '').trim()
    if (!ИМЯ_ОК.test(и)) return { ошибка: слово('m.vpn.imyaDo32Bukv') }
    if (this.всё().some((з) => з.имя.toLowerCase() === и.toLowerCase())) return { ошибка: слово('m.vpn.takoeImyaUzheEst') }
    if (this.всё().length >= МАКС) return { ошибка: слово('m.vpn.bolsheKonfigovNeHranim', { МАКС: String(МАКС) }) }
    const р = разобратьКонфиг(String(конфиг ?? ''))
    if (typeof р === 'string') return { ошибка: р }
    this.всё().push({ имя: и, ...р, добавлен: Date.now(), конфиг: String(конфиг) })
    this.писать()
    return { ok: true }
  }

  убрать(имя: unknown): void {
    const и = String(имя ?? '')
    const было = this.всё().length
    this.данные = this.всё().filter((з) => з.имя !== и)
    if (this.всё().length !== было) this.писать()
  }

  /** Есть ли чем поднимать туннель. Нет файла — честно говорим это, а не делаем вид, что ВПН работает. */
  естьПомощник(): boolean { return !!этотПомощник() }

  /** Какие профили прямо сейчас сидят через туннель: страница показывает это рядом с конфигом. */
  живые(): Array<{ профиль: number; имя: string; порт: number }> {
    return [...this.туннели.entries()].map(([профиль, т]) => ({ профиль, имя: т.имя, порт: т.порт }))
  }

  private туннели = new Map<number, { имя: string; порт: number; процесс: ChildProcess }>()
  /** Туннель упал сам (помощник умер, конфиг не принят): окно скажет это человеку плашкой. Подставляет index.ts. */
  приСбое: ((профиль: number, текст: string) => void) | null = null

  /**
   * Порт SOCKS5 для профиля: поднимает туннель, если он ещё не поднят, и возвращает порт на 127.0.0.1.
   * Бросает — значит, ходить через этот профиль нельзя; вкладки останутся с закрытой дверью (fail-closed), а не
   * пойдут напрямую. Это то же правило, что у прокси: лучше пустая страница, чем засвеченный домашний адрес.
   */
  async портПрофиля(имя: unknown, профиль: number): Promise<number> {
    const и = String(имя ?? '')
    const готов = this.туннели.get(профиль)
    if (готов && готов.имя === и && !готов.процесс.killed) return готов.порт
    if (готов) this.остановить(профиль) // сменили конфиг у профиля — старый туннель не нужен
    const з = this.всё().find((x) => x.имя === и)
    if (!з) throw new Error(слово('m.vpn.konfigNeNayden'))
    const exe = этотПомощник()
    if (!exe) throw new Error(слово('m.vpn.netPomoschnika'))

    const порт = await свободныйПорт()
    try { mkdirSync(this.папка, { recursive: true }) } catch { /* уже есть */ }
    // Имя файла случайное и короткоживущее: внутри приватный ключ, и лежать ему на диске незачем
    const путь = join(this.папка, `run-${профиль}-${Date.now().toString(36)}.conf`)
    // Конфиг человека дополняем только разделом [Socks5] — его собственные строки не трогаем вовсе
    await writeFile(путь, `${з.конфиг.trimEnd()}\n\n[Socks5]\nBindAddress = 127.0.0.1:${порт}\n`, 'utf8')

    const процесс = spawn(exe, ['-c', путь], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
    const ошибки: string[] = []
    процесс.stderr?.on('data', (д) => { ошибки.push(String(д)); if (ошибки.length > 40) ошибки.shift() })
    процесс.stdout?.on('data', (д) => { ошибки.push(String(д)); if (ошибки.length > 40) ошибки.shift() })
    процесс.on('exit', () => {
      const т = this.туннели.get(профиль)
      if (т && т.процесс === процесс) {
        this.туннели.delete(профиль)
        this.приСбое?.(профиль, слово('m.vpn.tunnelUpal'))
      }
    })
    this.туннели.set(профиль, { имя: и, порт, процесс })

    try {
      await ждатьПорт(порт, 8000)
    } catch {
      this.остановить(профиль)
      const хвост = ошибки.join('').split('\n').filter(Boolean).slice(-3).join('; ').slice(0, 200)
      throw new Error(хвост || слово('m.vpn.tunnelNePodnyalsya'))
    } finally {
      // Файл с приватным ключом убираем сразу: помощник уже прочитал его при старте
      try { await unlink(путь) } catch { /* уже нет */ }
    }
    console.log('[впн] туннель профиля', профиль, '→ 127.0.0.1:' + порт, '(' + и + ')')
    return порт
  }

  /** Погасить туннель профиля: последняя вкладка закрылась, профиль удалён или сменили конфиг. */
  остановить(профиль: number): void {
    const т = this.туннели.get(профиль)
    if (!т) return
    this.туннели.delete(профиль)
    try { т.процесс.kill() } catch { /* уже умер */ }
  }

  /** Выход из приложения: ни один помощник не должен пережить браузер. */
  остановитьВсе(): void { for (const п of [...this.туннели.keys()]) this.остановить(п) }
}

/**
 * Где лежит помощник. В разработке — vendor/ рядом с проектом, в собранной версии — в ресурсах рядом с app.asar
 * (electron-builder кладёт его через extraResources: внутрь asar исполняемый файл класть нельзя, оттуда его не
 * запустить).
 */
function этотПомощник(): string | null {
  const пути = [
    join(process.resourcesPath ?? '', 'vendor', 'wireproxy.exe'),
    join(app.getAppPath(), 'vendor', 'wireproxy.exe'),
    join(app.getAppPath(), '..', 'vendor', 'wireproxy.exe'),
  ]
  for (const п of пути) { try { if (existsSync(п)) return п } catch { /* дальше */ } }
  return null
}

/** Свободный порт на петле: просим систему выдать любой и тут же отпускаем — помощник займёт его следующим. */
function свободныйПорт(): Promise<number> {
  return new Promise((ок, нет) => {
    const с = createServer()
    с.on('error', нет)
    с.listen(0, '127.0.0.1', () => {
      const а = с.address()
      const п = typeof а === 'object' && а ? а.port : 0
      с.close(() => (п ? ок(п) : нет(new Error('нет свободного порта'))))
    })
  })
}

/** Дождаться, когда помощник начнёт принимать соединения. Пока порт молчит, туннеля нет. */
function ждатьПорт(порт: number, мс: number): Promise<void> {
  const до = Date.now() + мс
  return new Promise((ок, нет) => {
    const проба = (): void => {
      const с = createConnection({ port: порт, host: '127.0.0.1' })
      с.setTimeout(1000)
      const сдаться = (): void => нет(new Error('порт не открылся'))
      const мимо = (): void => {
        с.destroy()
        if (Date.now() > до) сдаться()
        else setTimeout(проба, 200)
      }
      с.on('connect', () => { с.destroy(); ок() })
      с.on('timeout', мимо)
      с.on('error', мимо)
    }
    проба()
  })
}
