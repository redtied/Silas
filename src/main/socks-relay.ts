// Локальный ретранслятор для SOCKS5 С АВТОРИЗАЦИЕЙ. Беда: Chromium не умеет SOCKS5 с логином и паролем — proxyRules примет
// адрес, но авторизация не пройдёт, а событие app 'login' для SOCKS не приходит. Поэтому браузер ходит на 127.0.0.1 без авторизации,
// а мы авторизуемся у провайдера сами (RFC 1929) и склеиваем сокеты как есть.
//  • слушаем ТОЛЬКО 127.0.0.1 (не 0.0.0.0 и не ::) — иначе вся локальная сеть получила бы проход к оплаченному прокси;
//  • каждое входящее соединение проверяем: не петля — рвём без ответа;
//  • адреса и домены не разбираем: CONNECT клиента и ответ провайдера идут насквозь, DNS резолвит провайдер, не мы;
//  • только TCP CONNECT; UDP ASSOCIATE Chromium по SOCKS не использует;
//  • пароль живёт только в памяти этого объекта, в логи и тексты ошибок не попадает ни он, ни его длина.
import { createServer, connect, type Server, type Socket } from 'node:net'
import { слово } from '../shared/i18n'

export type ВидОшибки = 'avtorizaciya' | 'net-otveta' | 'ne-socks'
export class ОшибкаПрокси extends Error {
  constructor(public вид: ВидОшибки) { super(ТЕКСТ[вид]) }
}
export const ТЕКСТ: Record<ВидОшибки, string> = {
  avtorizaciya: слово('m.socks-relay.proksiNePrinyalLogin'),
  'net-otveta': слово('m.socks-relay.proksiNeOtvechaet'),
  'ne-socks': слово('m.socks-relay.etoNeSocks5Proksi'),
}

interface Провайдер { host: string; port: number; login: string; parol: string }
const ПЕТЛЯ = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1'])
const ТАЙМАУТ_МС = 10_000

// Читает ровно n байт из сокета (остаток оставляет в буфере для следующего чтения)
function читатель(s: Socket) {
  let буф = Buffer.alloc(0)
  let ждём: { n: number; ok: (b: Buffer) => void; fail: (e: Error) => void } | null = null
  const пробуем = () => { if (ждём && буф.length >= ждём.n) { const w = ждём; ждём = null; const р = буф.subarray(0, w.n); буф = буф.subarray(w.n); w.ok(р) } }
  s.on('data', (д) => { буф = Buffer.concat([буф, д]); пробуем() })
  const сбой = (e: Error) => { if (ждём) { const w = ждём; ждём = null; w.fail(e) } }
  s.on('error', сбой); s.on('close', () => сбой(new Error('закрыто')))
  return {
    взять: (n: number) => new Promise<Buffer>((ok, fail) => { ждём = { n, ok, fail }; пробуем() }),
    остаток: () => { const о = буф; буф = Buffer.alloc(0); return о },
  }
}

// Подключение к провайдеру и авторизация. Успех — готовый сокет, уже прошедший RFC 1929, или ошибка с понятным видом.
async function авторизоваться(п: Провайдер): Promise<Socket> {
  const s = await new Promise<Socket>((ok, fail) => {
    const c = connect({ host: п.host, port: п.port, allowHalfOpen: true }) // половина, закрытая одной стороной, не должна рвать ответ другой
    const т = setTimeout(() => { c.destroy(); fail(new ОшибкаПрокси('net-otveta')) }, ТАЙМАУТ_МС)
    c.once('connect', () => { clearTimeout(т); ok(c) })
    c.once('error', () => { clearTimeout(т); fail(new ОшибкаПрокси('net-otveta')) })
  })
  const ч = читатель(s)
  const стоп = setTimeout(() => s.destroy(), ТАЙМАУТ_МС) // молчащий провайдер не должен вешать подъём
  try {
    s.write(Buffer.from([0x05, 0x01, 0x02])) // приветствие: один метод — логин/пароль
    const о = await ч.взять(2).catch(() => { throw new ОшибкаПрокси('net-otveta') })
    if (о[0] !== 0x05) throw new ОшибкаПрокси('ne-socks')
    if (о[1] === 0xff) throw new ОшибкаПрокси('avtorizaciya')
    if (о[1] === 0x02) {
      const л = Buffer.from(п.login, 'utf8'), пр = Buffer.from(п.parol, 'utf8')
      if (л.length > 255 || пр.length > 255) throw new ОшибкаПрокси('avtorizaciya')
      s.write(Buffer.concat([Buffer.from([0x01, л.length]), л, Buffer.from([пр.length]), пр]))
      const а = await ч.взять(2).catch(() => { throw new ОшибкаПрокси('net-otveta') })
      if (а[0] !== 0x01) throw new ОшибкаПрокси('ne-socks')
      if (а[1] !== 0x00) throw new ОшибкаПрокси('avtorizaciya')
    } else if (о[1] !== 0x00) throw new ОшибкаПрокси('ne-socks') // 0x00 — провайдер пускает без авторизации, тоже годится
    return s
  } catch (e) {
    s.destroy()
    throw e
  } finally {
    clearTimeout(стоп)
    s.removeAllListeners('data') // читатель больше не нужен; дальше сокет склеивается pipe
    s.pause() // пока не подключён pipe, байты не должны уходить в никуда
  }
}

export class Ретранслятор {
  private server: Server | null = null
  port = 0
  // Вызывается, когда ПОСЛЕ запуска провайдер перестал принимать (например, сменили пароль у провайдера)
  приОшибке: ((вид: ВидОшибки) => void) | null = null

  // Поднимается только после успешной пробной авторизации: не принял пароль — не поднимаемся вовсе (вкладку не грузим)
  static async запустить(п: Провайдер): Promise<Ретранслятор> {
    const п0 = await авторизоваться(п) // пробная авторизация
    п0.destroy()
    const р = new Ретранслятор()
    await р.слушать(п)
    return р
  }

  private слушать(п: Провайдер): Promise<void> {
    return new Promise((ok, fail) => {
      // allowHalfOpen: клиент закрыл СВОЮ половину (дописал запрос и больше не шлёт) — тоннель обязан жить, пока идёт ответ.
      // Без этого Node закрывал сокет целиком по первому FIN, и ответ сервера не доезжал. Поймано стендом ретранслятора.
      const srv = createServer({ allowHalfOpen: true }, (клиент) => void this.соединение(клиент, п))
      srv.once('error', fail)
      // Только петля: 127.0.0.1, порт 0 — свободный даёт система
      srv.listen(0, '127.0.0.1', () => {
        this.server = srv
        this.port = (srv.address() as { port: number }).port
        ok()
      })
    })
  }

  private async соединение(клиент: Socket, п: Провайдер): Promise<void> {
    if (!клиент.remoteAddress || !ПЕТЛЯ.has(клиент.remoteAddress)) { клиент.destroy(); return } // не с петли — без ответа
    клиент.on('error', () => клиент.destroy())
    const ч = читатель(клиент)
    try {
      const г = await ч.взять(2)
      if (г[0] !== 0x05) throw new Error(слово('m.socks-relay.neSocks5'))
      await ч.взять(г[1]) // методы клиента нам неважны: отвечаем «без авторизации»
      клиент.write(Buffer.from([0x05, 0x00]))
      const вверх = await авторизоваться(п)
      клиент.removeAllListeners('data')
      вверх.on('error', () => клиент.destroy()); клиент.on('error', () => вверх.destroy())
      клиент.on('close', () => вверх.destroy()); вверх.on('close', () => клиент.destroy())
      const лишнее = ч.остаток()
      if (лишнее.length) вверх.write(лишнее)
      клиент.pipe(вверх); вверх.pipe(клиент)
    } catch (e) {
      if (e instanceof ОшибкаПрокси) this.приОшибке?.(e.вид)
      клиент.destroy()
    }
  }

  закрыть(): void { this.server?.close(); this.server = null }
}

// Для проверки прокси: пробная авторизация и всё; ретранслятор для запроса поднимается отдельно
export const проверитьАвторизацию = async (п: Провайдер): Promise<void> => { (await авторизоваться(п)).destroy() }
