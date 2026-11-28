// Место на диске, которое занимает профиль: его партиция в userData/Partitions/profile-<id> (куки, localStorage, IndexedDB,
// кэш — всё внутри). Считаем ПО ТРЕБОВАНИЮ и кэшируем: обход папок сотни профилей на каждый кадр — это лаги.
// Кэш HTTP лежит внутри той же папки, поэтому отдельно session.getCacheSize() не прибавляем: сумма посчитала бы его дважды.
import { app } from 'electron'
import { join } from 'node:path'
import { readdir, stat } from 'node:fs/promises'

async function размерПапки(путь: string): Promise<number> {
  let сумма = 0
  let записи
  try { записи = await readdir(путь, { withFileTypes: true }) } catch { return 0 }
  for (const з of записи) {
    const п = join(путь, з.name)
    try { сумма += з.isDirectory() ? await размерПапки(п) : (await stat(п)).size } catch { /* файл исчез во время подсчёта */ }
  }
  return сумма
}

const ЖИЗНЬ_МС = 5 * 60_000 // посчитанное считается свежим 5 минут

export class Место {
  private кэш = new Map<number, { байт: number; в: number }>()
  private корень = join(app.getPath('userData'), 'Partitions')

  async профиль(id: number, свежее = false): Promise<number> {
    const к = this.кэш.get(id)
    if (к && !свежее && Date.now() - к.в < ЖИЗНЬ_МС) return к.байт
    const байт = await размерПапки(join(this.корень, `profile-${id}`))
    this.кэш.set(id, { байт, в: Date.now() })
    return байт
  }
  // Размер КЭША профиля — по тем же папкам партиции, что и общий размер (не по session.getCacheSize: он не видит Code Cache и GPU-кэш)
  async кэшПрофиля(id: number): Promise<number> {
    const корень = join(this.корень, `profile-${id}`)
    let с = 0
    for (const имя of ['Cache', 'Code Cache', 'GPUCache', 'DawnGraphiteCache', 'DawnWebGPUCache', 'GrShaderCache', 'ShaderCache', 'Shared Dictionary', 'Service Worker/CacheStorage', 'Service Worker/ScriptCache']) с += await размерПапки(join(корень, ...имя.split('/')))
    return с
  }
  забыть(id: number): void { this.кэш.delete(id) }
  // Для сортировки по месту: что уже посчитано (без обхода диска)
  известно(id: number): number | undefined { return this.кэш.get(id)?.байт }
}
