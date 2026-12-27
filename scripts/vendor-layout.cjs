// A release vendor directory is flat and contains only the requested helper(s)
// and their upstream license. Never follow symlinks or package other local files.
const { lstatSync, readdirSync } = require('node:fs')
const { join } = require('node:path')
const license = 'wireproxy-LICENSE.txt'
const platformHelpers = Object.freeze({ win32: ['wireproxy.exe'], linux: ['wireproxy'], darwin: ['wireproxy-x64', 'wireproxy-arm64'] })
function assertVendorLayout(dir, helpers, { allowMissing = false } = {}) {
  const expected = new Set([license, ...helpers])
  if (!lstatSync(dir).isDirectory()) throw Error('Vendor directory must be a real directory')
  const actual = readdirSync(dir)
  for (const name of actual) {
    if (!expected.has(name)) throw Error('Unexpected vendor entry: ' + name)
    if (!lstatSync(join(dir, name)).isFile()) throw Error('Vendor entry must be a regular file: ' + name)
  }
  if (!allowMissing) for (const name of expected) if (!actual.includes(name)) throw Error('Missing vendor entry: ' + name)
}
module.exports = { assertVendorLayout, platformHelpers, license }
