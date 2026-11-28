// Рисует иконку приложения и собирает из неё build/icon.png и build/icon.ico.
// Знак рисуется нашим же кодом (scripts/ikonka.html → dist/startpage/znak.js), поэтому иконка совпадает с буквой
// в шапке и на стартовой. Плитка — скруглённый квадрат без кольца по краю, как у приложений в системе.
//
// Запуск: npm run build (нужен dist/startpage) и потом npx electron scripts/ikonka.js
// Electron нужен ради двух вещей: отрисовать знак в настоящем Chromium и смасштабировать картинку (nativeImage).
// .ico обязателен: ярлык, панель задач и будущий установщик под Windows png не берут.
const { app, BrowserWindow, nativeImage } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

const РАЗМЕРЫ = [16, 24, 32, 48, 64, 128, 256]
const корень = join(__dirname, '..')

function собратьIco(кадры) {
  const шапка = Buffer.alloc(6)
  шапка.writeUInt16LE(0, 0) // зарезервировано
  шапка.writeUInt16LE(1, 2) // тип: иконка
  шапка.writeUInt16LE(кадры.length, 4)
  let смещение = 6 + 16 * кадры.length
  const оглавление = кадры.map(({ н, данные }) => {
    const з = Buffer.alloc(16)
    з.writeUInt8(н === 256 ? 0 : н, 0) // 256 записывается нулём — так устроен формат
    з.writeUInt8(н === 256 ? 0 : н, 1)
    з.writeUInt8(0, 2) // палитры нет
    з.writeUInt8(0, 3)
    з.writeUInt16LE(1, 4) // плоскостей
    з.writeUInt16LE(32, 6) // бит на точку
    з.writeUInt32LE(данные.length, 8)
    з.writeUInt32LE(смещение, 12)
    смещение += данные.length
    return з
  })
  // ICO с Vista умеет хранить кадры прямо PNG-ом, распаковывать ничего не надо
  return Buffer.concat([шапка, ...оглавление, ...кадры.map((к) => к.данные)])
}

app.whenReady().then(async () => {
  const окно = new BrowserWindow({ show: false, width: 300, height: 300, webPreferences: { offscreen: true } })
  await окно.loadFile(join(__dirname, 'ikonka.html'))
  // Рисуем крупно и уменьшаем: масштабирование вниз даёт чистые края, рисование сразу в 16px — кашу
  const данныеURL = await окно.webContents.executeJavaScript('нарисовать(1024)')
  const большая = nativeImage.createFromDataURL(данныеURL)
  if (большая.isEmpty()) { console.error('иконка не нарисовалась: пустая картинка'); app.exit(1); return }

  writeFileSync(join(корень, 'build', 'icon.png'), большая.resize({ width: 256, height: 256, quality: 'best' }).toPNG())
  const кадры = РАЗМЕРЫ.map((н) => ({ н, данные: большая.resize({ width: н, height: н, quality: 'best' }).toPNG() }))
  writeFileSync(join(корень, 'build', 'icon.ico'), собратьIco(кадры))
  console.log('иконка готова: build/icon.png (256) и build/icon.ico —', РАЗМЕРЫ.join(', '))
  окно.destroy()
  app.quit()
})
