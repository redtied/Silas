// Картинки для установщика NSIS: build/installerSidebar.bmp, build/uninstallerSidebar.bmp, build/installerHeader.bmp.
//
// ПОЧЕМУ BMP И ПОЧЕМУ СВОЙ ПИСАТЕЛЬ. NSIS читает только BMP — ни png, ни svg он не берёт, а ставить пакет ради одного
// заголовка файла незачем: формат простой, 24 бита BGR снизу вверх с выравниванием строки на 4 байта.
// Пиксели берём у Electron (nativeImage.toBitmap() отдаёт BGRA), рисуем НАШИМ знаком и НАШИМ шрифтом в настоящем
// Chromium — установщик обязан выглядеть частью браузера, а не чужой программой.
//
// Размеры заданы NSIS и менять их нельзя: боковая 164×314, шапка 150×57. Рисуем вдвое крупнее и уменьшаем — так края
// чистые, а при рисовании сразу в 164 пикселя получается каша.
//
// Запуск: npm run build (нужен dist/startpage), затем npx electron scripts/installer-art.js
const { app, BrowserWindow, nativeImage } = require('electron')
const { writeFileSync } = require('node:fs')
const { join } = require('node:path')

const корень = join(__dirname, '..')
const БОКОВАЯ = { ш: 164, в: 314 }
const ШАПКА = { ш: 150, в: 57 }

/** BGRA (как отдаёт Electron) → BMP 24 бита. Строки в BMP идут снизу вверх и выравниваются на 4 байта. */
function вBmp(bgra, ш, в) {
  const рядБез = ш * 3
  const добивка = (4 - (рядБез % 4)) % 4
  const ряд = рядБез + добивка
  const данные = Buffer.alloc(ряд * в)
  for (let y = 0; y < в; y++) {
    const источник = (в - 1 - y) * ш * 4 // снизу вверх
    const цель = y * ряд
    for (let x = 0; x < ш; x++) {
      данные[цель + x * 3] = bgra[источник + x * 4]       // B
      данные[цель + x * 3 + 1] = bgra[источник + x * 4 + 1] // G
      данные[цель + x * 3 + 2] = bgra[источник + x * 4 + 2] // R
    }
  }
  const шапкаФайла = Buffer.alloc(14)
  шапкаФайла.write('BM', 0)
  шапкаФайла.writeUInt32LE(14 + 40 + данные.length, 2)
  шапкаФайла.writeUInt32LE(14 + 40, 10) // где начинаются пиксели
  const инфо = Buffer.alloc(40)
  инфо.writeUInt32LE(40, 0)
  инфо.writeInt32LE(ш, 4)
  инфо.writeInt32LE(в, 8)
  инфо.writeUInt16LE(1, 12) // плоскостей
  инфо.writeUInt16LE(24, 14) // бит на точку
  инфо.writeUInt32LE(данные.length, 20)
  инфо.writeInt32LE(2835, 24) // 72 dpi
  инфо.writeInt32LE(2835, 28)
  return Buffer.concat([шапкаФайла, инфо, данные])
}

app.whenReady().then(async () => {
  const окно = new BrowserWindow({ show: false, width: 700, height: 700, webPreferences: { offscreen: true } })
  await окно.loadFile(join(__dirname, 'installer-art.html'))

  const сделать = async (вызов, { ш, в }, имена) => {
    const url = await окно.webContents.executeJavaScript(`${вызов}(${ш * 2}, ${в * 2})`)
    const большая = nativeImage.createFromDataURL(url)
    if (большая.isEmpty()) throw new Error('картинка не нарисовалась: ' + вызов)
    const малая = большая.resize({ width: ш, height: в, quality: 'best' })
    const bmp = вBmp(малая.toBitmap(), ш, в)
    for (const имя of имена) writeFileSync(join(корень, 'build', имя), bmp)
    return bmp.length
  }

  try {
    // Боковая одна и та же для установки и удаления: разные картинки здесь — повод спутать одно с другим
    const б = await сделать('боковая', БОКОВАЯ, ['installerSidebar.bmp', 'uninstallerSidebar.bmp'])
    const ш = await сделать('шапка', ШАПКА, ['installerHeader.bmp'])
    console.log(`картинки установщика готовы: боковая ${БОКОВАЯ.ш}×${БОКОВАЯ.в} (${б} Б, две копии), шапка ${ШАПКА.ш}×${ШАПКА.в} (${ш} Б)`)
    окно.destroy()
    app.quit()
  } catch (e) {
    console.error('не вышло:', e instanceof Error ? e.message : e)
    app.exit(1)
  }
})
