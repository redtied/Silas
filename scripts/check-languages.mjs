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
// Also check literal references in source and markup; matching two dictionaries alone
// cannot catch a typo in a call site. Computed keys are intentionally not guessed.
const roots = join(folder, '..', '..')
const files = function* (dir) {
  for (const f of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, f.name)
    if (f.isDirectory()) yield* files(path)
    else if (/\.(ts|js|svelte|html)$/.test(f.name)) yield path
  }
}
let uses = 0
for (const path of files(roots)) {
  const source = readFileSync(path, 'utf8')
  for (const m of source.matchAll(/\b(?:tr|word)\(\s*(['"`])([A-Za-z][\w-]*(?:\.[\w-]+)+)\1\s*(?=[,)])|\bdata-t(?:-html|-ph|-title|-aria)?\s*=\s*(['"])([A-Za-z][\w-]*(?:\.[\w-]+)+)\3/g)) {
    const key = m[2] || m[4]; uses++
    if (!Object.hasOwn(reference, key)) { bad = true; console.error(`${path}:${source.slice(0, m.index).split('\n').length} missing dictionary key: ${key}`) }
  }
  // Literal control bytes in source are usually damaged escapes, e.g. regex word boundaries.
  const control = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffd]/.exec(source)
  if (control) { bad = true; console.error(`${path}:${source.slice(0, control.index).split('\n').length} unexpected control/replacement character`) }
}
for (const [key, value] of Object.entries(reference)) if (typeof value !== 'string' || !value.trim() || /\ufffd/.test(value)) { bad = true; console.error(`invalid en reference: ${key}`) }
console.log(`interface dictionary: ${Object.keys(reference).length} keys, ${uses} literal references checked`)
process.exit(bad ? 1 : 0)
