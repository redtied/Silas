// Библиотека прокси: userData/proxies.json. Пароли — через safeStorage, каждый зашифрован отдельно и лежит в этом же
// файле строкой base64 (в UI и в логи не уходит; наружу отдаётся только факт «пароль есть»).
// Импорт списком разбирает формат, в котором прокси продают: host:port:login:password построчно.
import { app } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { сейфДоступен, зашифровать, расшифровать, очередьЗаписи } from './seif'
import type { ТипПрокси, Гео, ПроксиБиб } from '../shared/ipc'
import { слово } from '../shared/i18n'

interface Запись {
  id: number
  name: string
  tip: ТипПрокси
  host: string
  port: number
  login?: string
  parolEnc?: string // base64 шифртекста safeStorage (seif.ts)
  geo?: Гео
  ok?: boolean | null
}

export interface РазборСтроки { host: string; port: number; login?: string; parol?: string; tip: ТипПрокси }

// Одна строка списка. Форматы: host:port | host:port:login:password (пароль может содержать «:») | с приставкой socks5:// или http://.
// Возвращает разбор или текст ошибки — отдельной чистой функцией, чтобы проверять без Electron.
export function разобратьСтроку(сырая: string): РазборСтроки | string {
  let s = сырая.trim()
  let tip: ТипПрокси = 'http'
  const схема = /^(socks5|http|https):\/\//i.exec(s)
  if (схема) { tip = схема[1].toLowerCase() === 'socks5' ? 'socks5' : 'http'; s = s.slice(схема[0].length) }
  const ч = s.split(':')
  if (ч.length !== 2 && ч.length < 4) return слово('m.proxies.ozhidaetsyaHostPortIli')
  const [host, портТекст] = ч
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(host)) return слово('m.proxies.nevernyyHost')
  const port = Number(портТекст)
  if (!Number.isInteger(port) || port < 1 || port > 65535) return слово('m.proxies.portDolzhenByt1')
  if (ч.length === 2) return { host, port, tip }
  return { host, port, tip, login: ч[2], parol: ч.slice(3).join(':') }
}

export class Библиотека {
  private файл = join(app.getPath('userData'), 'proxies.json')
  private список: Запись[] = []
  private следующийId = 1

  constructor() {
    try {
      if (existsSync(this.файл)) this.список = JSON.parse(readFileSync(this.файл, 'utf8'))
    } catch {
      this.список = []
    }
    this.следующийId = this.список.reduce((m, p) => Math.max(m, p.id), 0) + 1
  }

  // Наружу — без пароля. использование: сколько профилей ссылаются на запись.
  все(использование: (id: number) => number): ПроксиБиб[] {
    return this.список.map((p) => ({ id: p.id, name: p.name, tip: p.tip, host: p.host, port: p.port, login: p.login, parol: !!p.parolEnc, geo: p.geo, ok: p.ok, profiles: использование(p.id) }))
  }
  найти(id: number): Запись | undefined { return this.список.find((p) => p.id === id) }

  // Пароли в открытом виде — только в памяти процесса. Расшифровка асинхронная (seif.ts), а пароль нужен синхронно, когда вкладка
  // поднимает прокси (ждать там нельзя — первый запрос ушёл бы раньше правила). Поэтому расшифровываем все один раз при старте.
  private открытые = new Map<number, string>()
  private вОчередь = очередьЗаписи('proxies.json')

  async загрузить(): Promise<void> {
    if (!сейфДоступен()) return
    for (const з of this.список) {
      if (!з.parolEnc) continue
      try {
        const р = await расшифровать(Buffer.from(з.parolEnc, 'base64'))
        this.открытые.set(з.id, р.текст)
        if (р.перешифровать) this.зашифроватьИСохранить(з.id, р.текст)
      } catch { /* не расшифровался (другая учётка Windows) — пароля у записи нет, сама запись остаётся */ }
    }
  }

  пароль(id: number): string | null { return this.открытые.get(id) ?? null }

  // В памяти пароль уже есть; шифртекст в файле появляется следом, по очереди. Запись могли удалить, пока шифровали — тогда ничего не пишем.
  private зашифроватьИСохранить(id: number, пароль: string): void {
    void this.вОчередь(async () => {
      const шифр = (await зашифровать(пароль)).toString('base64')
      const з = this.найти(id)
      if (з && this.открытые.get(id) === пароль) { з.parolEnc = шифр; this.сохранить() }
    })
  }

  // Для шифрованной копии: пароли записей открытыми и обратно (на другой машине прежний шифртекст safeStorage не откроется)
  пароли(): Record<number, string> { const р: Record<number, string> = {}; for (const з of this.список) { const п = this.пароль(з.id); if (п) р[з.id] = п } return р }
  залитьПароли(м: Record<string, string>): void {
    if (!сейфДоступен()) return
    for (const з of this.список) { const п = м[String(з.id)]; if (typeof п === 'string' && п) { this.открытые.set(з.id, п); this.зашифроватьИСохранить(з.id, п) } }
  }

  // Импорт списком. Строки с ошибкой не роняют остальные — возвращаем номера и причины (без самих паролей).
  импорт(текст: string): { добавлено: number; ошибки: string[] } {
    const ошибки: string[] = []
    let добавлено = 0
    const строки = текст.split(/\r?\n/)
    for (let i = 0; i < строки.length; i++) {
      const с = строки[i].trim()
      if (!с || с.startsWith('#')) continue
      const р = разобратьСтроку(с)
      if (typeof р === 'string') { ошибки.push(слово('m.proxies.stroka', { p1: String(i + 1), р: String(р) })); continue }
      if (this.список.some((x) => x.host === р.host && x.port === р.port && (x.login ?? '') === (р.login ?? ''))) { ошибки.push(слово('m.proxies.strokaUzheEst', { p1: String(i + 1), host: String(р.host), port: String(р.port) })); continue }
      if (р.parol && !сейфДоступен()) { ошибки.push(слово('m.proxies.strokaShifrovanieSistemyNedost', { p1: String(i + 1) })); continue }
      const id = this.следующийId++
      this.список.push({ id, name: `${р.host}:${р.port}`, tip: р.tip, host: р.host, port: р.port, login: р.login, ok: null })
      if (р.parol) { this.открытые.set(id, р.parol); this.зашифроватьИСохранить(id, р.parol) }
      добавлено++
    }
    if (добавлено) this.сохранить()
    return { добавлено, ошибки }
  }

  записатьПроверку(id: number, ok: boolean, geo?: Гео): void {
    const p = this.найти(id)
    if (!p) return
    p.ok = ok
    if (geo) p.geo = geo
    this.сохранить()
  }

  удалить(id: number): void { this.список = this.список.filter((p) => p.id !== id); this.открытые.delete(id); this.сохранить() }
  private сохранить(): void { writeFileSync(this.файл, JSON.stringify(this.список, null, 2)) }
}