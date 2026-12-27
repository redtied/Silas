// Dry-run and export for a public snapshot. Never switches branches, touches the index, commits or pushes.
import { cpSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { execFileSync } from 'node:child_process'
import { listWorkingPublicFiles, git } from './public-files.mjs'

const files = listWorkingPublicFiles()
execFileSync(process.execPath, ['scripts/leak-check.mjs'], { stdio: 'inherit' })
console.log('Reviewable files: ' + files.length)
if (process.argv[2] !== '--export') {
  console.log('Dry-run only. No Git state changed. To create a separate snapshot, pass --export <new-directory>. Review a patch against public main before publishing.')
  process.exit(0)
}
const selected = process.argv[3]
if (!selected) throw new Error('--export requires a new path')
const root = resolve(git('rev-parse', '--show-toplevel').trim())
const target = resolve(selected)
const rel = relative(root, target)
if (rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep))) throw new Error('Export must be outside the working repository')
if (existsSync(target)) throw new Error('Refusing to overwrite an existing export')
mkdirSync(target, { recursive: false })
for (const name of files) {
  const destination = join(target, name)
  mkdirSync(dirname(destination), { recursive: true })
  cpSync(join(root, name), destination, { force: false, errorOnExist: true })
}
console.log('Export complete: ' + files.length + ' files. No local or remote branches modified.')
