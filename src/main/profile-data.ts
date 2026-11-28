// Данные ПРОФИЛЯ, которые не лежат в партиции Chromium и не раздувают profiles.json: userData/profile-data/<id>/.
// Сюда идёт всё, что принадлежит одному профилю и не должно смешиваться с другими: список загрузок, карантин программ.
// Папка удаляется вместе с профилем (downloads.ts → забытьПрофиль).
import { app } from 'electron'
import { join } from 'node:path'

export const корень = (): string => join(app.getPath('userData'), 'profile-data')
export const папкаДанныхПрофиля = (id: number): string => join(корень(), String(Math.trunc(id)))
