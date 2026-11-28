// Пара ключей подписи Pro. Запускается ОДИН раз, на машине хозяина: node scripts/pro-keygen.mjs
// Печатает две строки для .env. Публичная уезжает в сборку браузера, приватная остаётся в .env этой машины и больше нигде:
// ни в репозитории, ни на Worker'е, ни в переписке. Потерял приватный — новые ключи Pro подписывать нечем (выданные продолжат
// работать). Утёк приватный — любой может выписать себе Pro, и лечится это только новой парой и новой сборкой.
// Скрипт ничего не пишет на диск сам: секрет не должен оказаться в файле, о котором хозяин не знает.
import { generateKeyPairSync } from 'node:crypto'

const { publicKey, privateKey } = generateKeyPairSync('ed25519')
const pub = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64')
const priv = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64')
console.log('Вставь обе строки в .env и закрой это окно: приватный ключ больше нигде не сохранён.\n')
console.log('SILAS_PRO_PUBKEYS=' + pub)
console.log('SILAS_PRO_PRIVKEY=' + priv)
