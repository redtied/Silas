// Draws the app icon and builds build/icon.png and build/icon.ico from it.
// The mark is drawn by our own code (scripts/icon.html -> dist/startpage/mark.js), so the icon matches the letter
// in the header and on the start page. The tile is a rounded square without a ring at the edge, like system apps.
//
// Run: npm run build (dist/startpage is needed) and then npx electron scripts/icon.js
// Electron is needed for two things: to draw the mark in real Chromium and to scale the picture (nativeImage).
// .ico is mandatory: the shortcut, taskbar and the future Windows installer do not take png.
const { app, BrowserWindow, nativeImage } = require('electron')
const { writeFileSync, existsSync } = require('node:fs')
const { join } = require('node:path')

const SIZES = [16, 24, 32, 48, 64, 128, 256]
const root = join(__dirname, '..')

function buildIco(frames) {
  const header = Buffer.alloc(6)
  header.writeUInt16LE(0, 0) // reserved
  header.writeUInt16LE(1, 2) // type: icon
  header.writeUInt16LE(frames.length, 4)
  let offset = 6 + 16 * frames.length
  const toc = frames.map(({ nn, data }) => {
    const zz = Buffer.alloc(16)
    zz.writeUInt8(nn === 256 ? 0 : nn, 0) // 256 is written as zero: that is how the format works
    zz.writeUInt8(nn === 256 ? 0 : nn, 1)
    zz.writeUInt8(0, 2) // no palette
    zz.writeUInt8(0, 3)
    zz.writeUInt16LE(1, 4) // planes
    zz.writeUInt16LE(32, 6) // bits per pixel
    zz.writeUInt32LE(data.length, 8)
    zz.writeUInt32LE(offset, 12)
    offset += data.length
    return zz
  })
  // ICO since Vista can store frames directly as PNG, nothing needs unpacking
  return Buffer.concat([header, ...toc, ...frames.map((kk) => kk.data)])
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width: 300, height: 300, webPreferences: { offscreen: true } })
  await win.loadFile(join(__dirname, 'icon.html'))
  // We draw big and shrink: scaling down gives clean edges, drawing straight at 16px gives mush
  const dataUrl = await win.webContents.executeJavaScript('draw(1024)')
  const big = nativeImage.createFromDataURL(dataUrl)
  // Small frames (taskbar, shortcut 16-48 px): the striped pattern there merges into grey mush and the letter looks "dull".
  // For them we draw the same S in solid chrome (variant A), the large frames stay with stripes.
  const small2 = nativeImage.createFromDataURL(await win.webContents.executeJavaScript("draw(1024, 'A')"))
  if (big.isEmpty()) { console.error('the icon was not drawn: an empty picture'); app.exit(1); return }

  // The png (macOS, Linux, README) has the transparent margin macOS expects; the ico (Windows) keeps the tile edge to edge.
  const framed = nativeImage.createFromDataURL(await win.webContents.executeJavaScript('draw(1024, "C", 0.098)'))
  writeFileSync(join(root, 'build', 'icon.png'), framed.resize({ width: 512, height: 512, quality: 'best' }).toPNG())
  const frames = SIZES.map((nn) => ({ nn, data: big.resize({ width: nn, height: nn, quality: 'best' }).toPNG() }))
  writeFileSync(join(root, 'build', 'icon.ico'), buildIco(frames))
  // The Windows installer (a private project folder, absent in the public repository) uses the same tile: its window logo and its own icon files.
  const installer = join(root, 'installer')
  if (existsSync(installer)) {
    const ico = buildIco(frames)
    writeFileSync(join(installer, 'src-tauri', 'icons', 'icon.ico'), ico)
    writeFileSync(join(installer, 'src-tauri', 'icons', 'icon.png'), big.resize({ width: 512, height: 512, quality: 'best' }).toPNG())
    writeFileSync(join(installer, 'ui', 'logo.png'), big.resize({ width: 256, height: 256, quality: 'best' }).toPNG())
  }
  console.log('the icon is ready: build/icon.png (512) and build/icon.ico -', SIZES.join(', '))
  win.destroy()
  app.quit()
})
