// Свои сочетания клавиш: хранение и мост. Сама таблица и разбор нажатий — в hotkeys.ts, он чистый и не знает ни про файлы,
// ни про IPC (поэтому его легко проверять). Здесь только три вещи: прочитать файл, проверить то, что прислала страница,
// и записать.
//
// Отдельный файл userData/hotkeys.json, а не поле в settings.json: настройки читают и пишут из десятка мест, а клавиши —
// редкая правка, которой нечего делать в общем файле.
//
// Проверяем ОБА раза — и на странице (чтобы человек видел отказ сразу), и здесь. Страница может быть подменена, а
// сочетание вроде Ctrl+C или Alt+F4, записанное в файл, оставит человека без правки текста или без закрытия окна.
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import { app } from 'electron'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { КАНАЛ } from '../shared/ipc'
import { ДЕЙСТВИЯ, задатьСвои, взятьСвои, ктоЗанял, проверитьСочетание, списокДляЭкрана } from './hotkeys'

const файл = () => join(app.getPath('userData'), 'hotkeys.json')

function прочитать(): Record<string, string> {
  try {
    if (!existsSync(файл())) return {}
    const j = JSON.parse(readFileSync(файл(), 'utf8')) as Record<string, unknown>
    const свои: Record<string, string> = {}
    // Берём только известные действия и только годные сочетания: файл мог остаться от старой версии или быть поправлен руками
    for (const д of ДЕЙСТВИЯ) {
      const з = j?.[д.ид]
      if (typeof з === 'string' && проверитьСочетание(з)) свои[д.ид] = з
    }
    return свои
  } catch {
    return {} // битый файл не должен лишать человека клавиш — откатываемся к заводским
  }
}

function записать(свои: Record<string, string>): void {
  try { writeFileSync(файл(), JSON.stringify(свои, null, 2)) } catch { console.error('[клавиши] не записались') }
}

export function загрузитьКлавиши(): void { задатьСвои(прочитать()) }

export function подключитьКлавиши(наша: (e: IpcMainInvokeEvent) => boolean): void {
  ipcMain.handle(КАНАЛ.нКлавиши, (e) => (наша(e) ? списокДляЭкрана() : []))

  ipcMain.handle(КАНАЛ.нКлавишуЗадать, (e, ид: unknown, сочетание: unknown) => {
    if (!наша(e) || typeof ид !== 'string' || !ДЕЙСТВИЯ.some((д) => д.ид === ид)) return { ошибка: 'nelzya' as const }
    const свои = { ...взятьСвои() }
    if (сочетание === null) { delete свои[ид]; задатьСвои(свои); записать(свои); return { ok: true as const } } // вернуть заводское
    if (typeof сочетание !== 'string' || !проверитьСочетание(сочетание)) return { ошибка: 'nelzya' as const }
    const занял = ктоЗанял(сочетание, ид, свои)
    if (занял) return { ошибка: 'zanyato' as const, кем: занял }
    свои[ид] = сочетание // пустая строка — «без сочетания», это разрешено
    задатьСвои(свои); записать(свои)
    return { ok: true as const }
  })

  ipcMain.handle(КАНАЛ.нКлавишиСброс, (e) => { if (наша(e)) { задатьСвои({}); записать({}) } })
}
