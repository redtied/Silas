// Правило «какой сайт в каком профиле»: таблица домен → профиль (userData/site-rules.json). Защита от самой дорогой ошибки многоаккаунтной
// работы — зайти в рабочий аккаунт из профиля, который уже засвечен другим. Правило действует и на поддомены (mail.example.com под example.com).
// Нарушение не «чинится» молча: Silas НЕ переключает профиль за человека, а задаёт вопрос плашкой (открыть там / открыть здесь всё равно / отмена).
import { app } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const домен = (с: unknown): string => String(с ?? '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/^\*?\./, '').replace(/:\d+$/, '')
export const хостИз = (url: string): string => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.hostname.toLowerCase() : '' } catch { return '' } }

export class ПравилаСайтов {
  private файл = join(app.getPath('userData'), 'site-rules.json')
  private м: Record<string, number> = {}
  constructor() {
    try { if (existsSync(this.файл)) { const j = JSON.parse(readFileSync(this.файл, 'utf8')); for (const [д, id] of Object.entries(j ?? {})) if (/^[a-z0-9.-]{1,253}$/.test(д) && Number.isInteger(id)) this.м[д] = id as number } } catch { this.м = {} }
  }
  список(): Array<{ домен: string; профильId: number }> { return Object.entries(this.м).map(([домен, профильId]) => ({ домен, профильId })).sort((a, b) => a.домен.localeCompare(b.домен)) }
  задать(д: unknown, профильId: number): boolean { const х = домен(д); if (!/^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(х) || !х.includes('.') && х !== 'localhost') return false; this.м[х] = профильId; this.записать(); return true }
  убрать(д: string): void { delete this.м[домен(д)]; this.записать() }
  убратьПрофиль(id: number): void { for (const д of Object.keys(this.м)) if (this.м[д] === id) delete this.м[д]; this.записать() }
  // Профиль, за которым закреплён хост (самое длинное совпадение: sub.example.com важнее example.com)
  профильДля(хост: string): { домен: string; профильId: number } | undefined {
    const ч = хост.toLowerCase().split('.')
    for (let i = 0; i < ч.length; i++) { const д = ч.slice(i).join('.'); if (д in this.м) return { домен: д, профильId: this.м[д] } }
    return undefined
  }
  private записать(): void { try { writeFileSync(this.файл, JSON.stringify(this.м, null, 2)) } catch { console.error('[правила] не записаны') } }
}
