// Локальный API (Pro): управление браузером из своих скриптов — открыть профиль, вкладку, усыпить, запустить сценарий.
//
// ЗАЧЕМ. Человеку с сорока профилями нужно дёргать браузер из своего кода (хоть из bat-файла, хоть из Python), не
// переписывая сам браузер. Это и есть «локальный API» из плана.
//
// ПОЧЕМУ НЕ CDP И НЕ PUPPETEER НАПРЯМУЮ. Puppeteer подключается к отладочному порту Chromium, а он включается только
// флагом при запуске и даёт ПОЛНЫЙ доступ ко всем страницам, включая наши собственные и чужие профили, без токена.
// Включать такое по умолчанию — это отдать браузер любому процессу на машине. Поэтому: свой маленький API с токеном,
// а кому нужен именно Puppeteer — тот запускает Silas с отладочным флагом сам и знает, на что идёт. Так и написано
// на экране: это НЕ CDP.
//
// ЧЕМ ЗАКРЫТО:
//   • слушаем только 127.0.0.1 — из сети не достать;
//   • токен обязателен в заголовке Authorization (или в X-Silas-Token). Токен рождается при включении и виден только
//     в настройках;
//   • запросы с заголовком Origin отклоняем: это значит, что стучится СТРАНИЦА в браузере, а не скрипт. Токен она
//     сама не узнает, но чужой сайт мог бы подобрать его из открытого окна — проще отказать всем страницам сразу;
//   • выключено по умолчанию, включается человеком в настройках;
//   • тела запросов читаем до 64 КБ — больше нам тут нечего присылать.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { randomBytes } from 'node:crypto'
import type { Настройки } from './settings'
import { слово } from '../shared/i18n'

export interface КрючкиAPI {
  профили(): Array<{ id: number; name: string; mode: string; живой: boolean }>
  выбрать(id: number): boolean
  вкладка(id: number, url: string): boolean
  усыпить(id: number): Promise<boolean>
  сценарии(): string[]
  запустить(профиль: number, имя: string): Promise<{ ok: true; ответ: string } | { ошибка: string }>
  состояние(): { версия: string; профилей: number; активный: number }
}

const ПОРТ_ПО_УМОЛЧАНИЮ = 18422

export class ЛокальныйAPI {
  private сервер: Server | null = null
  private порт = 0
  private крючки: КрючкиAPI | null = null
  constructor(private настройки: Настройки) {}

  подключить(к: КрючкиAPI): void { this.крючки = к }

  состояние(): { включён: boolean; порт: number; токен: string } {
    const н = this.настройки.получить().api
    return { включён: !!this.сервер, порт: this.порт || (н?.порт ?? ПОРТ_ПО_УМОЛЧАНИЮ), токен: н?.токен ?? '' }
  }

  /** Включить. Токен создаём при первом включении и больше не меняем сами: его уже могли вписать в чужой скрипт. */
  async включить(порт?: number): Promise<{ ok: true; порт: number; токен: string } | { ошибка: string }> {
    if (this.сервер) return { ok: true, порт: this.порт, токен: this.состояние().токен }
    const н = this.настройки.получить().api
    const токен = н?.токен || randomBytes(24).toString('base64url')
    const п = Number.isInteger(порт) && порт! > 1024 && порт! < 65536 ? порт! : (н?.порт ?? ПОРТ_ПО_УМОЛЧАНИЮ)
    try {
      await new Promise<void>((ок, нет) => {
        const s = createServer((q, o) => void this.запрос(q, o, токен))
        s.on('error', нет)
        s.listen(п, '127.0.0.1', () => { this.сервер = s; this.порт = п; ок() })
      })
    } catch (e) {
      return { ошибка: (e instanceof Error ? e.message : слово('m.api.portZanyat')).slice(0, 160) }
    }
    this.настройки.задать({ api: { вкл: true, порт: п, токен } })
    console.log('[api] включён на 127.0.0.1:' + п)
    return { ok: true, порт: п, токен }
  }

  выключить(): void {
    this.сервер?.close()
    this.сервер = null
    const н = this.настройки.получить().api
    this.настройки.задать({ api: { вкл: false, порт: н?.порт ?? ПОРТ_ПО_УМОЛЧАНИЮ, токен: н?.токен ?? '' } })
  }

  /** Новый токен: если старый куда-то утёк, человек меняет его сам. Сервер при этом перезапускается. */
  async сменитьТокен(): Promise<{ токен: string }> {
    const был = !!this.сервер
    const н = this.настройки.получить().api
    const токен = randomBytes(24).toString('base64url')
    this.настройки.задать({ api: { вкл: был, порт: н?.порт ?? ПОРТ_ПО_УМОЛЧАНИЮ, токен } })
    if (был) { this.выключить(); await this.включить(н?.порт) }
    return { токен }
  }

  /** При старте приложения: если человек оставил API включённым, поднимаем снова. */
  async приСтарте(): Promise<void> {
    const н = this.настройки.получить().api
    if (н?.вкл) await this.включить(н.порт)
  }

  private async запрос(q: IncomingMessage, o: ServerResponse, токен: string): Promise<void> {
    const ответ = (код: number, тело: unknown) => {
      const т = JSON.stringify(тело)
      o.writeHead(код, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      o.end(т)
    }
    try {
      // Страницам тут не место: у скрипта Origin не бывает, у страницы — всегда
      if (q.headers.origin) { ответ(403, { ошибка: слово('m.api.zaprosyIzStranitsNe') }); return }
      const дан = (q.headers.authorization ?? '').replace(/^Bearer\s+/i, '') || String(q.headers['x-silas-token'] ?? '')
      if (!токен || дан !== токен) { ответ(401, { ошибка: слово('m.api.nuzhenToken') }); return }
      const к = this.крючки
      if (!к) { ответ(503, { ошибка: слово('m.api.brauzerEscheNeGotov') }); return }
      const u = new URL(q.url ?? '/', 'http://127.0.0.1')
      const путь = u.pathname.replace(/\/+$/, '') || '/'
      const тело = q.method === 'POST' ? await this.тело(q) : {}

      if (путь === '/' || путь === '/sostoyanie') { ответ(200, к.состояние()); return }
      if (путь === '/profili') { ответ(200, { профили: к.профили() }); return }
      if (путь === '/skripty') { ответ(200, { сценарии: к.сценарии() }); return }

      const м = /^\/profil\/(\d+)\/(vkladka|vybrat|usnut|skript)$/.exec(путь)
      if (м && q.method === 'POST') {
        const id = Number(м[1])
        if (м[2] === 'vybrat') { ответ(200, { ok: к.выбрать(id) }); return }
        if (м[2] === 'usnut') { ответ(200, { ok: await к.усыпить(id) }); return }
        if (м[2] === 'vkladka') {
          const url = String((тело as { url?: unknown }).url ?? '')
          if (!/^https?:\/\//i.test(url)) { ответ(400, { ошибка: слово('m.api.nuzhenAdresHttpS') }); return }
          ответ(200, { ok: к.вкладка(id, url) })
          return
        }
        const имя = String((тело as { имя?: unknown }).имя ?? '')
        ответ(200, await к.запустить(id, имя))
        return
      }
      ответ(404, { ошибка: слово('m.api.netTakogoPuti') })
    } catch (e) {
      ответ(500, { ошибка: (e instanceof Error ? e.message : 'ошибка').slice(0, 200) })
    }
  }

  private тело(q: IncomingMessage): Promise<unknown> {
    return new Promise((ок) => {
      let с = ''
      q.on('data', (ч) => { с += ч; if (с.length > 65536) { с = ''; q.destroy() } })
      q.on('end', () => { try { ок(с ? JSON.parse(с) : {}) } catch { ок({}) } })
      q.on('error', () => ок({}))
    })
  }
}
