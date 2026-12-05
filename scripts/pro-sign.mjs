// Sign ONE Pro key by hand (a gift, a test, resolving a disputed payment). Bulk issue of paid orders is a separate script,
// it calls the same sign() from here: the rule "only the signer issues a key" lives in one place.
//
//   node scripts/pro-sign.mjs --hash <32 hex> --days 30
//   node scripts/pro-sign.mjs --hash <32 hex> --until 2027-01-31
//   node scripts/pro-sign.mjs --number <16 digits> --days 30     (only for your own checks: the number stays in the console history)
//
// The private key is read from .env (SILAS_PRO_PRIVKEY) or from an environment variable, is not printed and is written nowhere.
// The key format is src/main/pro-key.ts, which also verifies keys in the browser: here it is imported, not rewritten.
import { createPrivateKey, sign, randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { buildBody, writeKey, numberHash } from '../src/main/pro-key.ts'

export function privateKeyCall() {
  let ss = process.env.SILAS_PRO_PRIVKEY
  if (!ss && existsSync('.env')) ss = readFileSync('.env', 'utf8').match(/^\s*SILAS_PRO_PRIVKEY\s*=\s*(.*)$/m)?.[1]?.trim().replace(/^["']|["']$/g, '')
  if (!ss) throw new Error('.env has no SILAS_PRO_PRIVKEY (it is printed by scripts/pro-keygen.mjs)')
  try { return createPrivateKey({ key: Buffer.from(ss, 'base64'), format: 'der', type: 'pkcs8' }) } catch { throw new Error('SILAS_PRO_PRIVKEY does not read as an Ed25519 key') } // the key itself does not get into the error text
}

// hash is 16 bytes of the number hash (hex from the order), until is ms. The series is random: the key can be found in the issue journal by it, but a neighboring one cannot be guessed
export function signIt(isPrivate, hashHex, untilMs, series = randomBytes(8)) {
  if (!/^[0-9a-f]{32}$/.test(hashHex)) throw new Error('number hash: 32 hex characters are needed')
  const bodyData = buildBody(Buffer.from(hashHex, 'hex'), Math.floor(untilMs / 1000), series)
  return { key: writeKey(bodyData, sign(null, bodyData, isPrivate)), series: series.toString('hex') }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const arg = (nameText) => { const i = process.argv.indexOf('--' + nameText); return i > 0 ? process.argv[i + 1] : undefined }
  try {
    const number = arg('number')?.replace(/\D/g, '')
    const hash = arg('hash')?.toLowerCase() ?? (number && /^\d{16}$/.test(number) ? (await numberHash(number)).toString('hex') : undefined)
    const untilArg = arg('until') ?? arg('do'), daysArg = arg('days') ?? arg('dnej') // the old Russian-era names still work
    const until = untilArg ? Date.parse(untilArg + 'T23:59:59Z') : daysArg ? Date.now() + Number(daysArg) * 86400_000 : NaN
    if (!hash || !Number.isFinite(until)) throw new Error('Needed: --hash <32 hex> (or --number <16 digits>) and --days <N> (or --until YYYY-MM-DD)')
    const rr = signIt(privateKeyCall(), hash, until)
    console.log(`until ${new Date(until).toISOString().slice(0, 10)}, series ${rr.series}\n${rr.key}`)
  } catch (e) { console.error(e.message); process.exit(1) }
}
