// Подписать ОДИН ключ Pro руками (подарок, тест, разбор спорного платежа). Массовая выдача оплаченных заявок — отдельный скрипт,
// он зовёт ту же подписать() отсюда: правило «ключ выдаёт только подписант» живёт в одном месте.
//
//   node scripts/pro-podpisat.mjs --hash <32 hex> --dnej 30
//   node scripts/pro-podpisat.mjs --hash <32 hex> --do 2027-01-31
//   node scripts/pro-podpisat.mjs --nomer <16 цифр> --dnej 30     (только для своих проверок: номер останется в истории консоли)
//
// Приватный ключ читается из .env (SILAS_PRO_PRIVKEY) или из переменной окружения, не печатается и никуда не пишется.
// Формат ключа — src/main/pro-key.ts, он же проверяет ключи в браузере: здесь он импортируется, а не переписан.
import { createPrivateKey, sign, randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { собратьТело, записатьКлюч, хэшНомера } from '../src/main/pro-key.ts'

export function приватныйКлюч() {
  let с = process.env.SILAS_PRO_PRIVKEY
  if (!с && existsSync('.env')) с = readFileSync('.env', 'utf8').match(/^\s*SILAS_PRO_PRIVKEY\s*=\s*(.*)$/m)?.[1]?.trim().replace(/^["']|["']$/g, '')
  if (!с) throw new Error('В .env нет SILAS_PRO_PRIVKEY (его печатает scripts/pro-keygen.mjs)')
  try { return createPrivateKey({ key: Buffer.from(с, 'base64'), format: 'der', type: 'pkcs8' }) } catch { throw new Error('SILAS_PRO_PRIVKEY не читается как ключ Ed25519') } // сам ключ в текст ошибки не попадает
}

// хэш — 16 байт хэша номера (hex из заявки), до — ms. Серия случайная: по ней ключ можно найти в журнале выдачи, а угадать соседний нельзя
export function подписать(приватный, хэшHex, доМс, серия = randomBytes(8)) {
  if (!/^[0-9a-f]{32}$/.test(хэшHex)) throw new Error('хэш номера: нужно 32 hex-знака')
  const тело = собратьТело(Buffer.from(хэшHex, 'hex'), Math.floor(доМс / 1000), серия)
  return { ключ: записатьКлюч(тело, sign(null, тело, приватный)), серия: серия.toString('hex') }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const арг = (имя) => { const i = process.argv.indexOf('--' + имя); return i > 0 ? process.argv[i + 1] : undefined }
  try {
    const номер = арг('nomer')?.replace(/\D/g, '')
    const хэш = арг('hash')?.toLowerCase() ?? (номер && /^\d{16}$/.test(номер) ? (await хэшНомера(номер)).toString('hex') : undefined)
    const до = арг('do') ? Date.parse(арг('do') + 'T23:59:59Z') : арг('dnej') ? Date.now() + Number(арг('dnej')) * 86400_000 : NaN
    if (!хэш || !Number.isFinite(до)) throw new Error('Нужно: --hash <32 hex> (или --nomer <16 цифр>) и --dnej <N> (или --do ГГГГ-ММ-ДД)')
    const р = подписать(приватныйКлюч(), хэш, до)
    console.log(`до ${new Date(до).toISOString().slice(0, 10)}, серия ${р.серия}\n${р.ключ}`)
  } catch (e) { console.error(e.message); process.exit(1) }
}
