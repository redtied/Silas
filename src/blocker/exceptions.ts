// Исключения блокировки для сломанных сайтов: по домену, а не глобальным выключателем.
// Хранятся СВОИМ JSON в userData, а не в движке: движок кэшируется в adblock-engine.bin и при следующем
// старте поднимается из кэша — правила, досыпанные через updateFromDiff, там не сохраняются и пропали бы.
// Поэтому список накатывается на движок после каждой его загрузки (см. blocker/index.ts).
import { app } from 'electron'
import { join } from 'node:path'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

// Имя хоста в правило вставляем только после жёсткой проверки: символы вроде ^ $ | * превратили бы
// «домен» в произвольное фильтр-правило.
export function нормДомен(host: string): string | null {
  const h = host.toLowerCase().replace(/^www\./, '')
  return /^(?=.{3,253}$)([a-z0-9-]+\.)+[a-z0-9-]{2,}$/.test(h) ? h : null
}

// Allow-правила движка: $document гасит блокировку запросов на странице, $elemhide — косметику.
export const правилаДомена = (d: string): string[] => [`@@||${d}^$document`, `@@||${d}^$elemhide`]

export class Исключения {
  private файл = join(app.getPath('userData'), 'blocker-exceptions.json')
  private домены = new Set<string>()

  constructor() {
    try {
      if (existsSync(this.файл)) for (const d of JSON.parse(readFileSync(this.файл, 'utf8'))) if (typeof d === 'string' && нормДомен(d) === d) this.домены.add(d)
    } catch {
      // Битый файл не роняет запуск — просто пустой список.
    }
  }

  есть(домен: string): boolean { return this.домены.has(домен) }
  все(): string[] { return [...this.домены] }
  добавить(домен: string): void { this.домены.add(домен); this.сохранить() }
  убрать(домен: string): void { this.домены.delete(домен); this.сохранить() }
  private сохранить(): void { writeFileSync(this.файл, JSON.stringify([...this.домены], null, 2)) }
}