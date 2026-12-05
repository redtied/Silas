// Every page script in src/startpage is plain JS that no compiler checks: one stray line break in a string and the whole settings panel stays blank
// (it happened: the profile panel did not open). This parses each file and fails the check if any does not parse.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
const dir = join(import.meta.dirname, '..', 'src', 'startpage')
let bad = 0
for (const f of readdirSync(dir).filter((n) => n.endsWith('.js'))) {
  try { execFileSync(process.execPath, ['--check', join(dir, f)], { stdio: 'pipe' }) } catch (e) { bad++; console.error('SYNTAX ERROR in src/startpage/' + f + '\n' + String(e.stderr).split('\n').slice(0, 4).join('\n')) }
}
if (bad) process.exit(1)
console.log('page scripts parse: ok')
