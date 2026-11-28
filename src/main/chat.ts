// P2P-чат (Pro) на Nostr: переписка без нашего сервера, со списком собеседников.
//
// ПОЧЕМУ NOSTR, А НЕ СВОЙ СЕРВЕР. Свой сервер переписки — это деньги каждый месяц, журналы с чужими сообщениями и
// обязанность их кому-то выдавать. У Nostr нет центра: сообщение подписывается ключом человека и кладётся на
// публичные релеи, а они бесплатны и взаимозаменяемы (plan.md, раздел Pro: «настоящий P2P, сервера не нужны»).
//
// ЧТО ТАКОЕ «P2P» ЗДЕСЬ, ЧЕСТНО. Прямого соединения между двумя людьми нет: сообщение проходит через релей. Релей не
// может его прочитать (шифрование на общем секрете двух ключей), но ВИДИТ, кто с кем переписывается и когда: в событии
// открыто лежат оба публичных ключа и время. Это свойство Nostr, а не наша недоработка, и на экране так и написано.
// Кому нужно скрыть и сам факт переписки — тому нужен не чат в браузере, а другой инструмент.
//
// ПОЧЕМУ NIP-04, А НЕ NIP-17. Старый NIP-04 (AES-256-CBC на общем секрете) поддерживают ВСЕ клиенты, новый — далеко
// не все. Для переписки с собой и с теми, кто уже в Nostr, важнее совместимость; метаданные всё равно видны релею в
// обоих случаях. Когда NIP-17 станет повсеместным, переписать можно только nostr.ts.
//
// ИМЕНА СОБЕСЕДНИКОВ — НАШИ И ТОЛЬКО НАШИ. В Nostr есть профили с именами (kind 0), но мы их не читаем: имя из сети —
// это имя, которое человеку назначил кто-то другой, и подменить его может любой. Поэтому имя собеседника вписывает
// хозяин браузера, лежит оно локально под сейфом и наружу не уходит. Пришло сообщение от незнакомого ключа — в списке
// появляется собеседник без имени (страница покажет начало npub), и человек подписывает его сам.
//
// КЛЮЧ. Приватный ключ лежит под safeStorage (DPAPI), как пароли, и наружу не уходит НИКОГДА: страница видит только
// публичный (npub) и сообщения. Экспорт ключа сделан отдельной кнопкой и отдаёт его в буфер обмена через main.
import { app } from 'electron'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { зашифровать, расшифровать, очередьЗаписи, сейфДоступен } from './seif'
import {
  bech32, изHex, вHex, публичный, новыйКлюч, изBech32, pubИзВвода, типРелея,
  подписать, зашифроватьNip04, расшифроватьNip04, type Событие,
} from './nostr'
import { слово } from '../shared/i18n'

export interface Сообщение { ид: string; откого: string; кому: string; текст: string; когда: number; моё: boolean }
export interface КонтактЧата { npub: string; имя: string; непрочитано: number; последнее: string; когда: number }
export interface СостояниеЧата {
  есть: boolean // создан ли ключ
  npub: string
  релеи: Array<{ адрес: string; подключён: boolean }>
  собеседник: string // npub активного — им же пользуется старый раздел чата в настройках
  контакты: КонтактЧата[]
  сообщения: Сообщение[] // переписка ТОЛЬКО с активным собеседником
}

const РЕЛЕИ_ПО_УМОЛЧАНИЮ = ['wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.nostr.band']
const МАКС_СООБЩЕНИЙ = 2000
const МАКС_ТЕКСТА = 4000
const МАКС_КОНТАКТОВ = 100
// Через сколько пробовать релей снова после обрыва. Растущая лестница, а не раз в секунду: релей бесплатный и чужой,
// долбить его переподключением — верный способ попасть у него в бан по адресу.
const ПАУЗЫ_ВОЗВРАТА = [2_000, 5_000, 10_000, 20_000, 30_000, 60_000]

interface Запись { pub: string; имя: string; непрочитано: number }

export class Чат {
  private файл = join(app.getPath('userData'), 'chat.bin')
  private приватный: Uint8Array | null = null
  private pub = '' // hex, 32 байта (x-only)
  private релеи: string[] = [...РЕЛЕИ_ПО_УМОЛЧАНИЮ]
  private контакты: Запись[] = []
  private активный = '' // hex
  private сообщения: Сообщение[] = []
  private соединения = new Map<string, WebSocket>()
  private возвраты = new Map<string, NodeJS.Timeout>() // отложенные переподключения по релеям
  private срывы = new Map<string, number>() // сколько раз подряд этот релей обрывался: от этого зависит пауза
  private хочуСвязь = false // человек открыл чат: держим связь и возвращаемся после обрывов
  private вОчередь = очередьЗаписи('chat.bin')
  приИзменении: (() => void) | null = null

  доступно(): boolean { return сейфДоступен() }

  async загрузить(): Promise<void> {
    try {
      if (!existsSync(this.файл) || !this.доступно()) return
      const р = await расшифровать(await readFile(this.файл))
      const j = JSON.parse(р.текст) as {
        priv?: string; релеи?: string[]; собеседник?: string; активный?: string
        контакты?: Array<{ pub?: string; имя?: string; непрочитано?: number }>; сообщения?: Сообщение[]
      }
      if (typeof j.priv === 'string' && /^[0-9a-f]{64}$/.test(j.priv)) this.взятьКлюч(изHex(j.priv))
      if (Array.isArray(j.релеи)) this.релеи = j.релеи.filter((а) => типРелея(а)).slice(0, 8)
      if (Array.isArray(j.контакты)) {
        this.контакты = j.контакты
          .filter((к): к is { pub: string } => typeof к?.pub === 'string' && /^[0-9a-f]{64}$/.test(к.pub))
          .map((к) => ({ pub: к.pub, имя: String((к as { имя?: string }).имя ?? '').slice(0, 40), непрочитано: Math.max(0, Math.trunc(Number((к as { непрочитано?: number }).непрочитано) || 0)) }))
          .slice(0, МАКС_КОНТАКТОВ)
      }
      if (Array.isArray(j.сообщения)) this.сообщения = j.сообщения.filter((с) => с && typeof с.текст === 'string').slice(-МАКС_СООБЩЕНИЙ)
      // Старый файл знал одного собеседника и не знал контактов: переносим его в список, иначе переписка осталась бы
      // видна, а человек в ней — нет.
      const прежний = typeof j.активный === 'string' && j.активный ? j.активный : typeof j.собеседник === 'string' ? j.собеседник : ''
      if (/^[0-9a-f]{64}$/.test(прежний)) { this.завести(прежний); this.активный = прежний }
      for (const с of this.сообщения) {
        const чужой = с.моё ? с.кому : с.откого
        if (/^[0-9a-f]{64}$/.test(чужой)) this.завести(чужой)
      }
    } catch { console.error('[чат] chat.bin не прочитан') }
  }

  private взятьКлюч(п: Uint8Array): void {
    this.приватный = п
    this.pub = публичный(п)
  }

  private писать(): void {
    if (!this.доступно()) return
    const снимок = JSON.stringify({
      priv: this.приватный ? вHex(this.приватный) : '',
      релеи: this.релеи, активный: this.активный,
      контакты: this.контакты, сообщения: this.сообщения.slice(-МАКС_СООБЩЕНИЙ),
    })
    void this.вОчередь(async () => { await writeFile(this.файл, await зашифровать(снимок)) })
  }

  /** Контакт в списке: нет — появится без имени. Возвращает запись. */
  private завести(pub: string): Запись {
    const есть = this.контакты.find((к) => к.pub === pub)
    if (есть) return есть
    const н: Запись = { pub, имя: '', непрочитано: 0 }
    this.контакты.push(н)
    if (this.контакты.length > МАКС_КОНТАКТОВ) this.контакты.splice(0, this.контакты.length - МАКС_КОНТАКТОВ)
    return н
  }

  private переписка(pub: string): Сообщение[] {
    return this.сообщения.filter((с) => (с.моё ? с.кому : с.откого) === pub)
  }

  состояние(): СостояниеЧата {
    const контакты = this.контакты.map((к) => {
      const свои = this.переписка(к.pub)
      const п = свои[свои.length - 1]
      return { npub: bech32('npub', изHex(к.pub)), имя: к.имя, непрочитано: к.непрочитано, последнее: п ? п.текст.slice(0, 80) : '', когда: п ? п.когда : 0 }
    })
    // Сверху тот, с кем говорили последними: список на 100 человек иначе превращается в поиск глазами
    контакты.sort((a, b) => b.когда - a.когда)
    return {
      есть: !!this.приватный,
      npub: this.приватный ? bech32('npub', изHex(this.pub)) : '',
      релеи: this.релеи.map((а) => ({ адрес: а, подключён: this.соединения.get(а)?.readyState === 1 })),
      собеседник: this.активный ? bech32('npub', изHex(this.активный)) : '',
      контакты,
      сообщения: this.активный ? this.переписка(this.активный).slice(-300) : [],
    }
  }

  /** Сколько непрочитанных всего: кружок на кнопке чата в шапке и на закладке панели. */
  непрочитаноВсего(): number { return this.контакты.reduce((с, к) => с + к.непрочитано, 0) }

  /** Создать ключ. Второй раз не перезаписываем молча: прежний ключ — это прежняя переписка. */
  создатьКлюч(): { ok: true } | { ошибка: string } {
    if (!this.доступно()) return { ошибка: слово('m.chat.shifrovanieSistemyNedostupnoPr') }
    if (this.приватный) return { ошибка: слово('m.chat.klyuchUzheEst') }
    this.взятьКлюч(новыйКлюч())
    this.писать()
    return { ok: true }
  }

  /** Свой ключ от другого клиента (nsec). Заменяет текущий: об этом спрашивает страница, а не мы. */
  ввестиКлюч(nsec: unknown): { ok: true } | { ошибка: string } {
    if (!this.доступно()) return { ошибка: слово('m.chat.shifrovanieSistemyNedostupno') }
    const с = String(nsec ?? '').trim()
    const р = изBech32(с)
    const сырой = р?.хрп === 'nsec' ? р.данные : /^[0-9a-f]{64}$/i.test(с) ? изHex(с.toLowerCase()) : null
    if (!сырой || сырой.length !== 32) return { ошибка: слово('m.chat.etoNePrivatnyyKlyuch') }
    try { this.взятьКлюч(сырой) } catch { return { ошибка: слово('m.chat.klyuchNePodoshel') } }
    this.сообщения = [] // прежняя переписка шифровалась ПРЕЖНИМ ключом: расшифровать её новым нельзя, и показывать нечего
    for (const к of this.контакты) к.непрочитано = 0
    this.писать()
    void this.переподключить()
    return { ok: true }
  }

  /** Свой приватный ключ наружу — только по явной просьбе и только в main (bridge кладёт в буфер). */
  приватныйNsec(): string | null { return this.приватный ? bech32('nsec', this.приватный) : null }

  задатьРелеи(список: unknown): void {
    const с = Array.isArray(список) ? список.map((а) => String(а ?? '').trim()).filter(типРелея).slice(0, 8) : []
    this.релеи = с.length ? с : [...РЕЛЕИ_ПО_УМОЛЧАНИЮ]
    this.писать()
    void this.переподключить()
  }

  /** Добавить собеседника и сразу сделать его активным: это один жест человека, а не два. */
  добавитьКонтакта(npub: unknown, имя: unknown): { ok: true } | { ошибка: string } {
    const hex = pubИзВвода(npub)
    if (!hex) return { ошибка: слово('m.chat.etoNePublichnyyKlyuch') }
    if (hex === this.pub) return { ошибка: слово('m.chat.etoTvoySobstvennyyKlyuch') }
    const к = this.завести(hex)
    const и = String(имя ?? '').trim().slice(0, 40)
    if (и) к.имя = и
    this.активный = hex
    к.непрочитано = 0
    this.писать()
    void this.подключить()
    this.приИзменении?.()
    return { ok: true }
  }

  переименовать(npub: unknown, имя: unknown): void {
    const hex = pubИзВвода(npub)
    const к = this.контакты.find((x) => x.pub === hex)
    if (!к) return
    к.имя = String(имя ?? '').trim().slice(0, 40)
    this.писать()
    this.приИзменении?.()
  }

  /** Убрать собеседника вместе с его перепиской на этой машине. На релеях сообщения остаются — удалить их мы не можем. */
  удалитьКонтакта(npub: unknown): void {
    const hex = pubИзВвода(npub)
    if (!hex) return
    this.контакты = this.контакты.filter((к) => к.pub !== hex)
    this.сообщения = this.сообщения.filter((с) => (с.моё ? с.кому : с.откого) !== hex)
    if (this.активный === hex) this.активный = this.контакты[0]?.pub ?? ''
    this.писать()
    this.приИзменении?.()
  }

  /** Открыть переписку: заодно гасим счётчик непрочитанных — человек их увидел. */
  выбрать(npub: unknown): void {
    const hex = pubИзВвода(npub)
    if (!hex) { this.активный = ''; this.приИзменении?.(); return }
    const к = this.контакты.find((x) => x.pub === hex)
    if (!к) return
    this.активный = hex
    к.непрочитано = 0
    this.писать()
    this.приИзменении?.()
  }

  /** Старый вызов раздела настроек: «задать собеседника» = добавить и выбрать. Пустая строка снимает выбор. */
  задатьСобеседника(npub: unknown): { ok: true } | { ошибка: string } {
    if (!String(npub ?? '').trim()) { this.активный = ''; this.писать(); return { ok: true } }
    return this.добавитьКонтакта(npub, '')
  }

  async отправить(текст: unknown, кому?: unknown): Promise<{ ok: true } | { ошибка: string }> {
    const т = String(текст ?? '').slice(0, МАКС_ТЕКСТА)
    const цель = кому !== undefined && String(кому ?? '') ? pubИзВвода(кому) : this.активный
    if (!this.приватный) return { ошибка: слово('m.chat.snachalaSozdayKlyuch') }
    if (!цель) return { ошибка: слово('m.chat.neVybranSobesednik') }
    if (!т.trim()) return { ошибка: слово('m.chat.pustoeSoobschenie') }
    const е = подписать(this.приватный, {
      pubkey: this.pub, created_at: Math.floor(Date.now() / 1000), kind: 4,
      tags: [['p', цель]], content: зашифроватьNip04(this.приватный, цель, т),
    })
    let ушло = false
    for (const ws of this.соединения.values()) if (ws.readyState === 1) { ws.send(JSON.stringify(['EVENT', е])); ушло = true }
    if (!ушло) return { ошибка: слово('m.chat.netSvyaziNiS') }
    this.добавить({ ид: е.id, откого: this.pub, кому: цель, текст: т, когда: е.created_at * 1000, моё: true })
    return { ok: true }
  }

  private добавить(с: Сообщение): void {
    if (this.сообщения.some((x) => x.ид === с.ид)) return
    this.сообщения.push(с)
    if (this.сообщения.length > МАКС_СООБЩЕНИЙ) this.сообщения.splice(0, this.сообщения.length - МАКС_СООБЩЕНИЙ)
    this.сообщения.sort((a, b) => a.когда - b.когда)
    const чужой = с.моё ? с.кому : с.откого
    const к = this.завести(чужой)
    // Непрочитанное считаем только чужим и только НЕ в открытой переписке: иначе кружок висел бы на том, что человек
    // прямо сейчас читает. Своё сообщение, пришедшее с другого устройства, тоже не «непрочитанное».
    if (!с.моё && чужой !== this.активный) к.непрочитано = Math.min(99, к.непрочитано + 1)
    this.писать()
    this.приИзменении?.()
  }

  /** Подключиться к релеям и подписаться на свою переписку. Зовётся при входе в чат, а не при старте. */
  async подключить(): Promise<void> {
    if (!this.приватный) return
    this.хочуСвязь = true
    for (const адрес of this.релеи) this.поднять(адрес)
  }

  private поднять(адрес: string): void {
    if (!this.приватный || !this.хочуСвязь || this.соединения.has(адрес)) return
    try {
      const ws = new WebSocket(адрес)
      this.соединения.set(адрес, ws)
      ws.onopen = () => {
        this.срывы.delete(адрес) // связь встала: следующий обрыв снова начинает с короткой паузы
        // Свои и адресованные нам сообщения: kind 4, по тегу p — нам, и свои отправленные (чтобы видеть их с другого устройства)
        ws.send(JSON.stringify(['REQ', 'silas', { kinds: [4], '#p': [this.pub], limit: 300 }]))
        ws.send(JSON.stringify(['REQ', 'silas-my', { kinds: [4], authors: [this.pub], limit: 300 }]))
        this.приИзменении?.()
      }
      ws.onmessage = (м) => this.приСообщении(String(м.data))
      ws.onclose = () => { this.соединения.delete(адрес); this.приИзменении?.(); this.вернуться(адрес) }
      ws.onerror = () => { try { ws.close() } catch { /* уже */ } }
    } catch { this.соединения.delete(адрес); this.вернуться(адрес) }
  }

  /**
   * Вернуться к релею после обрыва. Публичные релеи рвут соединение сами — по таймауту, при перезагрузке, при лимите
   * на адрес. Раньше чат после такого обрыва молча умирал до перезахода в раздел: соединение удалялось и никто его не
   * поднимал. Теперь возвращаемся сами, с растущей паузой, и только пока чат открыт.
   */
  private вернуться(адрес: string): void {
    if (!this.хочуСвязь || this.возвраты.has(адрес)) return
    const n = this.срывы.get(адрес) ?? 0
    this.срывы.set(адрес, n + 1)
    const т = setTimeout(() => { this.возвраты.delete(адрес); this.поднять(адрес) }, ПАУЗЫ_ВОЗВРАТА[Math.min(n, ПАУЗЫ_ВОЗВРАТА.length - 1)])
    т.unref?.() // ждущий таймер не должен держать процесс при выходе
    this.возвраты.set(адрес, т)
  }

  отключить(): void {
    this.хочуСвязь = false
    for (const т of this.возвраты.values()) clearTimeout(т)
    this.возвраты.clear()
    this.срывы.clear()
    for (const ws of this.соединения.values()) { try { ws.close() } catch { /* уже */ } }
    this.соединения.clear()
  }

  private async переподключить(): Promise<void> {
    const хотел = this.хочуСвязь
    this.отключить()
    if (хотел) await this.подключить()
  }

  private приСообщении(данные: string): void {
    if (!this.приватный) return
    let м: unknown
    try { м = JSON.parse(данные) } catch { return }
    if (!Array.isArray(м) || м[0] !== 'EVENT') return
    const е = м[2] as Событие | undefined
    if (!е || е.kind !== 4 || typeof е.content !== 'string' || typeof е.pubkey !== 'string') return
    const кому = (е.tags ?? []).find((т) => т[0] === 'p')?.[1] ?? ''
    const моё = е.pubkey === this.pub
    const чужой = моё ? кому : е.pubkey
    if (!/^[0-9a-f]{64}$/.test(чужой)) return
    // Подпись события проверяет релей, но мы всё равно читаем только то, что расшифровалось НАШИМ секретом:
    // подделать содержимое, не зная секрета, нельзя, а подделать автора — значит не суметь его расшифровать.
    let текст = ''
    try { текст = расшифроватьNip04(this.приватный, чужой, е.content) } catch { return }
    if (!текст) return
    this.добавить({ ид: String(е.id), откого: е.pubkey, кому, текст: текст.slice(0, МАКС_ТЕКСТА), когда: (Number(е.created_at) || 0) * 1000, моё })
  }

  /** Очистить переписку на этой машине. На релеях сообщения остаются: удалить их оттуда мы не можем, и это честно сказано. */
  очистить(): void {
    this.сообщения = []
    for (const к of this.контакты) к.непрочитано = 0
    this.писать()
    this.приИзменении?.()
  }
}
