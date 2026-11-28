// Проверка прокси: внешний IP, страна, город, задержка и часовой пояс этой страны — одним запросом к ip-api.com ЧЕРЕЗ сам прокси.
// Запрос уходит только по явному «Проверить»; пароль берём из хранилища в момент проверки и в логи не пишем.
// SOCKS5 с логином Chromium не умеет, поэтому на время проверки поднимается временный ретранслятор (socks-relay.ts), после — закрывается.
import { net, session } from 'electron'
import { randomInt } from 'node:crypto'
import type { Прокси, РезультатПроверки } from '../shared/ipc'
import { Ретранслятор, ОшибкаПрокси, ТЕКСТ } from './socks-relay'
import { слово } from '../shared/i18n'

const URL_ПРОВЕРКИ = 'http://ip-api.com/json/?fields=status,message,country,countryCode,city,query,timezone,lat,lon'

/**
 * @param готовое — уже готовое правило прокси. Нужно ВПН: его туннель поднимает main (vpn.ts) и отдаёт своим
 * портом на петле, собрать такое правило из host/port профиля нельзя — их у ВПН попросту нет.
 */
export async function проверитьПрокси(п: Прокси | undefined, пароль: string | null, готовое?: string): Promise<РезультатПроверки> {
  // Временная сессия в памяти: куки и кэш проверки не смешиваются с профилями
  const ses = session.fromPartition('proxycheck-' + randomInt(1, 2 ** 31))
  let ретр: Ретранслятор | null = null
  try {
    let правило = готовое ?? (п && п.tip !== 'net' ? `${п.tip === 'socks5' ? 'socks5' : 'http'}://${п.host}:${п.port}` : null)
    if (!готовое && п && п.tip === 'socks5' && п.login) {
      // Пробная авторизация внутри запуска даёт понятную причину: не принял пароль / не отвечает / не SOCKS5
      ретр = await Ретранслятор.запустить({ host: п.host, port: п.port, login: п.login, parol: пароль ?? '' })
      правило = `socks5://127.0.0.1:${ретр.port}`
    }
    await ses.setProxy(правило ? { proxyRules: правило } : { mode: 'direct' })
    const t0 = Date.now()
    const тело = await new Promise<string>((resolve, reject) => {
      const req = net.request({ url: URL_ПРОВЕРКИ, session: ses, useSessionCookies: false })
      req.on('login', (_i, cb) => (п?.login ? cb(п.login, пароль ?? '') : cb()))
      const таймер = setTimeout(() => { req.abort(); reject(new Error(слово('m.proxycheck.proksiNeOtvetilZa'))) }, 12000)
      req.on('response', (r) => {
        if (r.statusCode === 407) { clearTimeout(таймер); reject(new Error(ТЕКСТ.avtorizaciya)); return }
        let буфер = ''
        r.on('data', (ч) => (буфер += ч.toString()))
        r.on('end', () => { clearTimeout(таймер); resolve(буфер) })
      })
      req.on('error', (e) => {
        clearTimeout(таймер)
        // Коды Chromium человеку ни к чему: переводим в понятный текст (пароль в сообщениях не появляется — его там нет)
        const м = e.message
        reject(new Error(/PROXY_CONNECTION_FAILED|CONNECTION_REFUSED|CONNECTION_TIMED_OUT|NAME_NOT_RESOLVED/.test(м) ? ТЕКСТ['net-otveta'] : /TUNNEL_CONNECTION_FAILED|PROXY_AUTH/.test(м) ? ТЕКСТ.avtorizaciya : м.replace(/net::/, '')))
      })
      req.end()
    })
    const j = JSON.parse(тело)
    if (j.status !== 'success') return { ok: false, error: String(j.message ?? слово('m.proxycheck.servisGeolokatsiiOtkazal')) }
    return { ok: true, geo: { ip: String(j.query), country: String(j.country), countryCode: String(j.countryCode), city: String(j.city ?? ''), tz: String(j.timezone), ...(Number.isFinite(j.lat) && Number.isFinite(j.lon) ? { lat: j.lat, lon: j.lon } : {}), ms: Date.now() - t0, at: Date.now() } }
  } catch (e) {
    return { ok: false, error: e instanceof ОшибкаПрокси || e instanceof Error ? e.message : слово('m.proxycheck.neUdalosProverit') }
  } finally {
    ретр?.закрыть()
    // Каждая проверка создаёт свою партицию, и без явной зачистки они копились бы до конца работы приложения:
    // держат соединения и кэш. Зачистка не должна ронять результат проверки, поэтому глотаем её ошибки.
    try { await ses.clearStorageData() } catch { /* сессия уже умерла — убирать нечего */ }
    try { ses.closeAllConnections() } catch { /* то же */ }
  }
}