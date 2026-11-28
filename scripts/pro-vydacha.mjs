// Выдача ключей Pro. Запускается руками на машине хозяина: node scripts/pro-vydacha.mjs
//
// Что делает: забирает у Worker'а оплаченные заявки → подписывает ключи ЗДЕСЬ, офлайн-ключом из .env → кладёт готовые ключи
// на выдачу. Приватный ключ никуда не уезжает: на Worker уходит только результат подписи. Это и есть правило 1 из переноса —
// ключ выдаёт только подписант, а не сайт по нажатию кнопки.
//
// ПОВТОРНЫЙ ЗАПУСК БЕЗОПАСЕН. Каждый подписанный ключ сначала пишется в журнал vydacha-zhurnal.jsonl и только потом уходит на
// Worker. Упал между шагами, пропала связь, запустил дважды — заявка из журнала получает ТОТ ЖЕ ключ, а не второй. Worker со
// своей стороны кладёт ключ только в оплаченную заявку без ключа, так что и выдать дважды нельзя.
//
// Нужно в .env: SILAS_PRO_PRIVKEY, SILAS_PRO_PUBKEYS, SILAS_VYDACHA_TOKEN и адрес (SILAS_VYDACHA_URL или первый из SILAS_PAY_URLS).
// В консоль и в журнал приватный ключ и пропуск не пишутся. Журнал в репозиторий не попадает (.gitignore): в нём готовые ключи.
import { existsSync, readFileSync, appendFileSync } from 'node:fs'
import { подписать, приватныйКлюч } from './pro-podpisat.mjs'
import { проверитьКлюч, разобратьПубличные } from '../src/main/pro-key.ts'

const ЖУРНАЛ = 'vydacha-zhurnal.jsonl'
const изEnv = (имя) => process.env[имя] ?? (existsSync('.env') ? readFileSync('.env', 'utf8').match(new RegExp(`^\\s*${имя}\\s*=\\s*(.*)$`, 'm'))?.[1]?.trim().replace(/^["']|["']$/g, '') : undefined) ?? ''

try {
  const адрес = (изEnv('SILAS_VYDACHA_URL') || изEnv('SILAS_PAY_URLS').split(',')[0] || '').trim().replace(/\/+$/, '')
  const пропуск = изEnv('SILAS_VYDACHA_TOKEN')
  if (!адрес || !пропуск) throw new Error('В .env нужны SILAS_VYDACHA_TOKEN и адрес Worker (SILAS_VYDACHA_URL или SILAS_PAY_URLS)')
  const приватный = приватныйКлюч()
  const публичные = разобратьПубличные(изEnv('SILAS_PRO_PUBKEYS'))
  if (!публичные.length) throw new Error('В .env нет SILAS_PRO_PUBKEYS: нечем проверить, что подписанный ключ примет браузер')

  const спросить = async (путь, тело) => {
    const r = await fetch(адрес + путь, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + пропуск }, body: JSON.stringify(тело), signal: AbortSignal.timeout(20000) })
    if (!r.ok) throw new Error(`Worker ответил ${r.status} на ${путь}` + (r.status === 404 ? ' — пропуск не совпадает с VYDACHA_TOKEN на Worker или он там не задан' : ''))
    return r.json()
  }

  const журнал = new Map()
  if (existsSync(ЖУРНАЛ)) for (const с of readFileSync(ЖУРНАЛ, 'utf8').split('\n')) { if (с.trim()) { try { const j = JSON.parse(с); журнал.set(j.id, j) } catch { /* оборванная строка от прошлого падения */ } } }

  const сп = await спросить('/v1/vydacha/spisok', {})
  // Пустой список сетей = на Worker'е не заданы адреса кошельков: покупать не через что
  console.log(`Сети: ${сп.сети.length ? сп.сети.join(', ') : 'НИ ОДНОЙ — на Worker не заданы адреса кошельков'}`)
  if (сп.нераспознанных) console.log(`Нераспознанных переводов: ${сп.нераспознанных} — деньги пришли, заявки под них нет, разбери руками (таблица perevod, status = 'unmatched')`)
  console.log(`Оплаченных заявок без ключа: ${сп.оплачены.length}`)

  let выдано = 0
  for (const з of сп.оплачены) {
    let запись = журнал.get(з.id)
    if (!запись) {
      // Срок считаем от момента выдачи, а не оплаты: человек не должен терять дни, пока ключ ждал подписи
      const до = Date.now() + з.dnej * 86400_000
      const { ключ, серия } = подписать(приватный, з.akk, до)
      // Пара ключей в .env не сходится — узнаём здесь, а не от покупателя, которому пришёл ключ «подпись не сходится»
      const проверка = проверитьКлюч(ключ, Buffer.from(з.akk, 'hex'), публичные, Date.now())
      if (!('ok' in проверка)) throw new Error('Подписанный ключ не проходит проверку публичным ключом из .env: SILAS_PRO_PRIVKEY и SILAS_PRO_PUBKEYS из разных пар')
      запись = { id: з.id, akk: з.akk, серия, ключ, до, дней: з.dnej, оплата: `${з.amount} ${з.asset} ${з.network}`, подписан: Date.now() }
      appendFileSync(ЖУРНАЛ, JSON.stringify(запись) + '\n') // СНАЧАЛА журнал, потом сеть
    }
    const р = await спросить('/v1/vydacha/polozhit', { id: з.id, ключ: запись.ключ, серия: запись.серия })
    console.log(`${р.ok ? 'выдан' : 'уже был выдан'}: ${запись.оплата}, ${запись.дней} дн., до ${new Date(запись.до).toISOString().slice(0, 10)}, серия ${запись.серия}`)
    if (р.ok) выдано++
  }
  console.log(`Готово. Выдано сейчас: ${выдано}`)
} catch (e) { console.error('Выдача остановлена:', e.message); process.exit(1) }
