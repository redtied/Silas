// Checking interface dictionaries against the en.json reference: extra/missing keys, the set of {placeholders}, empty strings.
// An empty file ({}) means the language is not yet translated, not an error. Run: node scripts/check-languages.mjs  (exit code 1 if some language has problems)
import { readdirSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const folder = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'shared', 'locales')

const placeholders = (ss) => [...String(ss).matchAll(/\{([\p{L}\p{N}_]+)\}/gu)].map((m) => m[1]).sort().join(',')

const reference = JSON.parse(readFileSync(join(folder, 'en.json'), 'utf8').replace(/^﻿/, ''))
let bad = false
for (const ff of readdirSync(folder).filter((x) => x.endsWith('.json')).sort()) {
  const code = ff.slice(0, -5)
  if (code === 'en') continue
  const sl = JSON.parse(readFileSync(join(folder, ff), 'utf8').replace(/^﻿/, ''))
  if (Object.keys(sl).length === 0) { console.log(`${code}: still empty (taken from en)`); continue }
  const pp = []
  for (const kk of Object.keys(reference)) if (!(kk in sl)) pp.push(`missing key: ${kk}`)
  for (const kk of Object.keys(sl)) {
    if (!(kk in reference)) { pp.push(`extra key: ${kk}`); continue }
    if (typeof sl[kk] !== 'string' || sl[kk].trim() === '') { pp.push(`empty string: ${kk}`); continue }
    if (placeholders(sl[kk]) !== placeholders(reference[kk])) pp.push(`placeholders differ: ${kk} (en: {${placeholders(reference[kk])}}, here: {${placeholders(sl[kk])}})`)
  }
  if (pp.length) { bad = true; console.log(`${code}: ${pp.length} problems`); for (const x of pp.slice(0, 15)) console.log('  ' + x); if (pp.length > 15) console.log(`  ... and ${pp.length - 15}`) }
  else console.log(`${code}: ok`)
}
process.exit(bad ? 1 : 0)
