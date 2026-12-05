// The background picture of the macOS disk image (LIGHT on purpose: Finder draws the icon labels in black, they would vanish on a dark picture): build/dmg-background.png (660 x 420).
// electron-builder (dmg.background) puts it behind the two icons (the app on the left, the Applications folder on the right), so the window reads as an
// installer: an arrow between the icons and one line of text. The picture is drawn in real Chromium by this script, in the same palette as the browser.
//
// Run: npx electron scripts/dmg-art.js   (it is a design asset: it is rebuilt only when the look changes)
const { app, BrowserWindow } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

const W = 660, H = 420
const html = `<!doctype html><meta charset="utf-8"><style>
  html, body { margin: 0; width: ${W}px; height: ${H}px; overflow: hidden; }
  body { background: radial-gradient(520px 260px at 62% 12%, rgba(157, 134, 255, 0.22), transparent 70%), linear-gradient(180deg, #f6f7fb, #e6e9f2);
    color: #141a27; font-family: "SF Pro Text", "Segoe UI", system-ui, sans-serif; position: relative; }
  .title { position: absolute; top: 34px; left: 0; right: 0; text-align: center; font-size: 22px; font-weight: 600; letter-spacing: 0.01em; }
  .sub { position: absolute; top: 68px; left: 0; right: 0; text-align: center; font-size: 13px; color: #5a6376; }
  /* the arrow lies between the two icons (centres at x = 180 and x = 480, y = 215) */
  svg { position: absolute; left: 250px; top: 188px; }
  .hint { position: absolute; bottom: 28px; left: 0; right: 0; text-align: center; font-size: 12px; color: #6b7385; }
  .hint b { color: #141a27; font-weight: 600; }
</style>
<div class="title">Drag Silas into Applications</div>
<div class="sub">A private browser with as many profiles as you need</div>
<svg width="160" height="54" viewBox="0 0 160 54" fill="none" stroke="#7a62e8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round">
  <path d="M8 27 H140"/><path d="M120 10 L142 27 L120 44"/>
</svg>
<div class="hint">If macOS blocks it: System Settings, Privacy &amp; Security, scroll down, <b>Open Anyway</b></div>`

app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: W, height: H, show: false, frame: false, webPreferences: { offscreen: true } })
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
  await new Promise((r) => setTimeout(r, 600))
  const image = await win.webContents.capturePage({ x: 0, y: 0, width: W, height: H })
  writeFileSync(join(__dirname, '..', 'build', 'dmg-background.png'), image.toPNG())
  console.log('the dmg background is ready: build/dmg-background.png (' + W + 'x' + H + ')')
  app.quit()
})
