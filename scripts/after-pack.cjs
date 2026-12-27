// electron-builder afterSign hook: fuses must be written before final ad-hoc signing.
// The source helpers are pinned by vendor-wireproxy --verify-only before packing.
const { execFileSync } = require('node:child_process')
const { readFileSync } = require('node:fs')
const { join } = require('node:path')
const { assertVendorLayout, platformHelpers, license } = require('./vendor-layout.cjs')
const { getCurrentFuseWire, FuseV1Options } = require('@electron/fuses')

exports.default = async function afterSign(context) {
  if (context.electronPlatformName !== 'darwin') return
  const appPath = join(context.appOutDir, context.packager.appInfo.productFilename + '.app')
  const helperDir = join(appPath, 'Contents', 'Resources', 'vendor')
  const helpers = platformHelpers.darwin
  const sourceDir = join(context.packager.projectDir, 'vendor')
  assertVendorLayout(sourceDir, helpers)
  assertVendorLayout(helperDir, helpers)
  for (const helper of [...helpers, license]) {
    const packaged = join(helperDir, helper), source = join(context.packager.projectDir, 'vendor', helper)
    if (!readFileSync(packaged).equals(readFileSync(source))) throw Error('Packaged VPN helper differs before signing: ' + helper)
  }
  if ((await getCurrentFuseWire(appPath))[FuseV1Options.EnableCookieEncryption] !== 49) {
    throw Error('Native cookie encryption fuse disabled before macOS signing')
  }
  for (const helper of helpers) execFileSync('codesign', ['--force', '--sign', '-', join(helperDir, helper)], { stdio: 'inherit' })
  // An ad-hoc signature is not a Developer ID signature or notarization.
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' })
  execFileSync('codesign', ['--verify', '--deep', '--strict', appPath], { stdio: 'inherit' })
  for (const helper of helpers) execFileSync('codesign', ['--verify', '--strict', join(helperDir, helper)], { stdio: 'inherit' })
}
