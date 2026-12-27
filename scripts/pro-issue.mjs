// Issuing Pro keys. Run by hand on the owner's machine: node scripts/pro-issue.mjs
//
// What it does: takes paid orders from the Worker -> signs the keys HERE, with the offline key from .env -> puts the ready keys
// on issue. The private key goes nowhere: only the signature result goes to the Worker. This is rule 1 from the transfer:
// the key is issued only by the signer, not by a site on a button press.
//
// A REPEATED RUN IS SAFE. Each signed key is first written to the journal issue-log.jsonl and only then goes to the
// Worker. If it fell between steps, the connection was lost, you ran twice: an order from the journal gets THE SAME key, not a second one. The Worker on
// its side puts a key only into a paid order without a key, so it also cannot issue twice.
//
// Needed in .env: SILAS_PRO_PRIVKEY, SILAS_PRO_PUBKEYS, SILAS_ISSUE_TOKEN and an address (SILAS_ISSUE_URL or the first of SILAS_PAY_URLS).
// The private key and the pass are not written to the console or the journal. The journal does not get into the repository (.gitignore): it holds ready keys.
import { existsSync, readFileSync, appendFileSync } from 'node:fs'
import { signIt, privateKeyCall } from './pro-sign.mjs'
import { verifyKey, parsePublic } from '../src/main/pro-key.ts'

const JOURNAL = 'issue-log.jsonl'
const fromEnv = (nameText) => process.env[nameText] ?? (existsSync('.env') ? readFileSync('.env', 'utf8').match(new RegExp(`^\\s*${nameText}\\s*=\\s*(.*)$`, 'm'))?.[1]?.trim().replace(/^["']|["']$/g, '') : undefined) ?? ''

try {
  const address = (fromEnv('SILAS_ISSUE_URL') || fromEnv('SILAS_PAY_URLS').split(',')[0] || '').trim().replace(/\/+$/, '')
  const skip = fromEnv('SILAS_ISSUE_TOKEN')
  if (!address || !skip) throw new Error('.env needs SILAS_ISSUE_TOKEN and the Worker address (SILAS_ISSUE_URL or SILAS_PAY_URLS)')
  let endpoint
  try { endpoint = new URL(address) } catch { throw new Error('The issuance Worker address must be a valid HTTPS URL') }
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || /[?#]/.test(address)) throw new Error('The issuance Worker address must be HTTPS without credentials, query or fragment')
  const isPrivate = privateKeyCall()
  const publicOnes = parsePublic(fromEnv('SILAS_PRO_PUBKEYS'))
  if (!publicOnes.length) throw new Error('.env has no SILAS_PRO_PUBKEYS: nothing to check that the browser will accept the signed key')

  const ask = async (pathName, bodyData) => {
    const r = await fetch(endpoint.href.replace(/\/+$/, '') + pathName, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + skip }, body: JSON.stringify(bodyData), signal: AbortSignal.timeout(20000), redirect: 'error' })
    if (!r.ok) throw new Error(`The Worker answered ${r.status} to ${pathName}` + (r.status === 404 ? ' - the pass does not match ISSUE_TOKEN on the Worker or it is not set there' : ''))
    return r.json()
  }

  const journal = new Map()
  if (existsSync(JOURNAL)) for (const ss of readFileSync(JOURNAL, 'utf8').split('\n')) { if (ss.trim()) { try { const j = JSON.parse(ss); journal.set(j.id, j) } catch { /* a truncated line from the previous crash */ } } }

  const sp = await ask('/v1/issue/spisok', {})
  // An empty network list = the Worker has no wallet addresses set: there is nothing to buy through
  console.log(`Networks: ${sp.networks3.length ? sp.networks3.join(', ') : 'NONE: no wallet addresses are set on the Worker'}`)
  if (sp.unrecognized) console.log(`Unmatched transfers: ${sp.unrecognized} - the money arrived, there is no order for it, sort it out by hand (the transfer table, status = 'unmatched')`)
  console.log(`Paid orders without a key: ${sp.paid.length}`)

  let issued = 0
  for (const zz of sp.paid) {
    let record = journal.get(zz.id)
    if (!record) {
      // We count the term from the moment of issue, not payment: the user must not lose days while the key waited for signing
      const until = Date.now() + zz.dnej * 86400_000
      const { key, series } = signIt(isPrivate, zz.akk, until)
      // The key pair in .env does not match: we find out here, not from a buyer who received a key "signature does not match"
      const checkRow = verifyKey(key, Buffer.from(zz.akk, 'hex'), publicOnes, Date.now())
      if (!('ok' in checkRow)) throw new Error('The signed key does not pass the check with the public key from .env: SILAS_PRO_PRIVKEY and SILAS_PRO_PUBKEYS are from different pairs')
      record = { id: zz.id, akk: zz.akk, series, key, until, days: zz.dnej, payment: `${zz.amount} ${zz.asset} ${zz.network}`, subscribed: Date.now() }
      appendFileSync(JOURNAL, JSON.stringify(record) + '\n') // FIRST the journal, then the network
    }
    const rr = await ask('/v1/issue/polozhit', { id: zz.id, key: record.key, series: record.series })
    console.log(`${rr.ok ? 'issued' : 'was already issued'}: ${record.payment}, ${record.days} d., until ${new Date(record.until).toISOString().slice(0, 10)}, series ${record.series}`)
    if (rr.ok) issued++
  }
  console.log(`Done. Issued now: ${issued}`)
} catch (e) { console.error('Issuing stopped:', e.message); process.exit(1) }
