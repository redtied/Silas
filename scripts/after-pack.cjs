// electron-builder hook: runs after the app folder is packed, before the dmg is made.
//
// WHY. On Apple Silicon macOS refuses to run a binary with NO valid signature and reports "the app is damaged and can't be opened", which looks like a
// broken download (the only buttons are "Move to Trash" and "Cancel"). An ad-hoc signature (a signature without a developer certificate, free) fixes exactly that:
// the app is then treated as "from an unidentified developer", and the user can allow it in System Settings, Privacy & Security, "Open Anyway".
// A real Developer ID certificate and notarization ($99 a year) are the proper fix and are planned; this is the honest free step in between.
const { execFileSync } = require('node:child_process')
const { join } = require('node:path')

exports.default = async function afterPack(context) {
  if (context.electronPlatformName !== 'darwin') return
  const appPath = join(context.appOutDir, context.packager.appInfo.productFilename + '.app')
  console.log('  • ad-hoc signing ' + appPath)
  execFileSync('codesign', ['--force', '--deep', '--sign', '-', appPath], { stdio: 'inherit' })
}
