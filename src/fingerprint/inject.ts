// Код подмены, который preload выполняет в МИРЕ СТРАНИЦЫ (webFrame.executeJavaScript) до скриптов сайта.
// Функция превращается в строку через toString(), поэтому она обязана быть самодостаточной:
// никаких обращений к внешним переменным/импортам, всё только через аргумент fp.
// Честная граница: подмена на JS видна тому, кто умеет искать подмену (прототипы, тайминги);
// iframe покрываем через nodeIntegrationInSubFrames, воркеры и аудио-отпечаток — НЕ покрыты.
import type { Отпечаток } from '../shared/fingerprint'

export function подмена(fp: Отпечаток): void {
  // Подменённые функции должны выглядеть нативными: сайт проверяет fn.toString() на «[native code]».
  const родной = Function.prototype.toString
  const скрыто = new WeakMap<object, string>()
  const toStr = function (this: unknown) {
    const s = скрыто.get(this as object)
    return s !== undefined ? s : родной.call(this)
  }
  скрыто.set(toStr, 'function toString() { [native code] }')
  Object.defineProperty(Function.prototype, 'toString', { value: toStr, writable: true, configurable: true })
  const маска = <T extends object>(f: T, имя: string): T => { скрыто.set(f, `function ${имя}() { [native code] }`); return f }

  const геттер = (объект: object, имя: string, значение: unknown) => {
    if (!(имя in объект)) return
    Object.defineProperty(объект, имя, {
      get: маска(function () { return значение }, `get ${имя}`),
      configurable: true, enumerable: true,
    })
  }

  // --- navigator ---
  const N = Navigator.prototype
  const версия = fp.userAgent.replace('Mozilla/', '')
  геттер(N, 'userAgent', fp.userAgent)
  геттер(N, 'appVersion', версия)
  геттер(N, 'platform', fp.ch.navigatorPlatform)
  геттер(N, 'hardwareConcurrency', fp.hardwareConcurrency)
  геттер(N, 'deviceMemory', fp.deviceMemory)
  геттер(N, 'languages', Object.freeze([...fp.languages]))
  геттер(N, 'language', fp.languages[0])

  // Значения те же, что уходят в заголовки Sec-CH-UA-* (fingerprint/clienthints.ts): один источник — fp.ch
  const c = fp.ch
  const бренды = c.brands.map((b) => ({ ...b }))
  const uad = {
    brands: бренды, mobile: c.mobile, platform: c.platform,
    // Как у Chrome: три низкоэнтропийных поля всегда, остальные — только запрошенные. Раньше отдавался весь набор «лишнее
    // безвредно» — но это и есть признак: Chrome на getHighEntropyValues([]) возвращает ровно три поля, а не девять.
    // wow64 и formFactors у Chrome есть; без них запрос этих подсказок возвращал объект без ключей, чего у Chrome не бывает.
    getHighEntropyValues: (запрос: unknown) => {
      if (!Array.isArray(запрос)) return Promise.reject(new TypeError("Failed to execute 'getHighEntropyValues' on 'NavigatorUAData': The provided value cannot be converted to a sequence."))
      const высокие: Record<string, unknown> = {
        platformVersion: c.platformVersion, architecture: c.architecture, bitness: c.bitness, model: c.model, uaFullVersion: c.uaFullVersion,
        fullVersionList: c.fullVersionList.map((b) => ({ ...b })), wow64: false, formFactors: ['Desktop'],
      }
      const ответ: Record<string, unknown> = { brands: бренды.map((b) => ({ ...b })), mobile: c.mobile, platform: c.platform }
      for (const имя of запрос) if (typeof имя === 'string' && имя in высокие) ответ[имя] = высокие[имя]
      return Promise.resolve(ответ)
    },
    toJSON: () => ({ brands: бренды, mobile: c.mobile, platform: c.platform }),
  }
  геттер(N, 'userAgentData', uad)

  // --- screen ---
  const S = Screen.prototype
  геттер(S, 'width', fp.screen.width)
  геттер(S, 'height', fp.screen.height)
  геттер(S, 'availWidth', fp.screen.width)
  геттер(S, 'availHeight', fp.screen.availHeight)
  геттер(S, 'colorDepth', fp.screen.colorDepth)
  геттер(S, 'pixelDepth', fp.screen.colorDepth)

  // --- canvas: детерминированный микрошум по зерну профиля ---
  // Меняем младший бит у редких пикселей: глазом незаметно, а хеш canvas у профиля свой и стабильный.
  const шум = (d: Uint8ClampedArray) => {
    for (let i = 0; i < d.length; i += 4) {
      const h = Math.imul((i >>> 2) ^ fp.seed, 2654435761) >>> 0
      if (h % 61 === 0) d[i + (h % 3)] ^= 1
    }
  }
  const C2D = CanvasRenderingContext2D.prototype
  const origGet = C2D.getImageData
  C2D.getImageData = маска(function (this: CanvasRenderingContext2D, ...a: [number, number, number, number]) {
    const r = origGet.apply(this, a)
    шум(r.data)
    return r
  } as typeof origGet, 'getImageData')

  // toDataURL/toBlob: рисуем копию, шумим копию, оригинал не трогаем (сайт не увидит порчу своего canvas).
  const зашумлённая = (c: HTMLCanvasElement): HTMLCanvasElement => {
    if (!c.width || !c.height) return c
    try {
      const копия = document.createElement('canvas')
      копия.width = c.width; копия.height = c.height
      const x = копия.getContext('2d')!
      x.drawImage(c, 0, 0)
      const img = origGet.call(x, 0, 0, c.width, c.height)
      шум(img.data)
      x.putImageData(img, 0, 0)
      return копия
    } catch { return c } // WebGL-canvas без preserveDrawingBuffer может не нарисоваться — отдаём как есть
  }
  const H = HTMLCanvasElement.prototype
  const origURL = H.toDataURL, origBlob = H.toBlob
  H.toDataURL = маска(function (this: HTMLCanvasElement, ...a: []) { return origURL.apply(зашумлённая(this), a) } as typeof origURL, 'toDataURL')
  H.toBlob = маска(function (this: HTMLCanvasElement, ...a: [BlobCallback]) { return origBlob.apply(зашумлённая(this), a) } as typeof origBlob, 'toBlob')

  // Детерминированное «своё число» профиля из зерна и соли: тем же приёмом считается разброс геолокации.
  // Нужно всюду ниже, где у каждой машины своя мелочь: громкость шума в звуке, ширина текста, уровень батареи.
  const своё = (соль: number): number => {
    let h = (fp.seed ^ соль) >>> 0
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
  }

  // --- звук: AudioContext у каждой машины считает чуть по-своему, и на этом строят «аудио-отпечаток» ---
  // Трогаем ТОЛЬКО пути анализа и офлайн-рендера, которыми снимают отпечаток. Живое воспроизведение (getChannelData
  // у буфера, который сайт сам наполняет) не трогаем вовсе: подменить его — значит испортить людям звук на сайтах.
  // Сдвиг крошечный (меньше миллионной доли) и постоянный для профиля: ухо его не слышит, а хеш становится своим.
  {
    const сдвиг = (своё(0x51a0d1) - 0.5) * 2e-7
    if (typeof AnalyserNode !== 'undefined') {
      const A = AnalyserNode.prototype
      const ф = A.getFloatFrequencyData, в = A.getFloatTimeDomainData
      // Тип массива берём как есть (у Float32Array в новых типах параметризован буфер — SharedArrayBuffer тоже законен)
      A.getFloatFrequencyData = маска(function (this: AnalyserNode, m: Float32Array<ArrayBufferLike>) { ф.call(this, m as never); for (let i = 0; i < m.length; i++) m[i] += сдвиг * (1 + (i % 7)) } as typeof ф, 'getFloatFrequencyData')
      if (в) A.getFloatTimeDomainData = маска(function (this: AnalyserNode, m: Float32Array<ArrayBufferLike>) { в.call(this, m as never); for (let i = 0; i < m.length; i++) m[i] += сдвиг * (1 + (i % 5)) } as typeof в, 'getFloatTimeDomainData')
    }
    // Офлайн-рендер — главный способ снять аудио-отпечаток: сайт считает сумму образцов готового буфера
    if (typeof OfflineAudioContext !== 'undefined') {
      const O = OfflineAudioContext.prototype
      const стар = O.startRendering
      O.startRendering = маска(function (this: OfflineAudioContext) {
        return стар.call(this).then((буфер: AudioBuffer) => {
          try {
            for (let к = 0; к < буфер.numberOfChannels; к++) {
              const д = буфер.getChannelData(к)
              for (let i = 0; i < д.length; i += 79) д[i] += сдвиг * (1 + (i % 11))
            }
          } catch { /* буфер только для чтения — отдаём как есть */ }
          return буфер
        })
      } as typeof стар, 'startRendering')
    }
  }

  // --- измерение текста: ширина строки выдаёт и набор шрифтов, и настройки отрисовки ---
  // Умножаем на постоянный для профиля множитель в пределах трёх десятых процента. Больше нельзя: на этих числах
  // сайты верстают, и заметный сдвиг поедет в раскладке страницы.
  {
    const к = 1 + (своё(0x7e2b11) - 0.5) * 0.006
    const C = CanvasRenderingContext2D.prototype
    const стар = C.measureText
    const поля = ['width', 'actualBoundingBoxLeft', 'actualBoundingBoxRight', 'actualBoundingBoxAscent', 'actualBoundingBoxDescent']
    C.measureText = маска(function (this: CanvasRenderingContext2D, т: string) {
      const м = стар.call(this, т)
      // Свойства определяем НА САМОМ объекте: он остаётся настоящим TextMetrics (instanceof работает), а значения наши
      for (const имя of поля) {
        const з = (м as unknown as Record<string, number>)[имя]
        if (typeof з === 'number' && з !== 0) Object.defineProperty(м, имя, { value: з * к, configurable: true, enumerable: true })
      }
      return м
    } as typeof стар, 'measureText')
  }

  // --- шрифты: что отвечает document.fonts.check ---
  // ЧЕСТНАЯ ГРАНИЦА. Полностью ограничить набор шрифтов на JS нельзя: сайт меряет ширину строки в нужном шрифте и
  // сравнивает с запасным, а это уже движок. Здесь закрыт современный путь — прямой вопрос «есть ли такой шрифт».
  // Отвечаем «да» только на то, что стоит в обычной Windows, и на общие семейства.
  {
    const ОБЫЧНЫЕ = ['arial', 'arial black', 'bahnschrift', 'calibri', 'cambria', 'cambria math', 'candara', 'comic sans ms', 'consolas', 'constantia', 'corbel', 'courier new', 'ebrima', 'franklin gothic medium', 'gabriola', 'gadugi', 'georgia', 'impact', 'ink free', 'javanese text', 'leelawadee ui', 'lucida console', 'lucida sans unicode', 'malgun gothic', 'marlett', 'microsoft himalaya', 'microsoft jhenghei', 'microsoft new tai lue', 'microsoft phagspa', 'microsoft sans serif', 'microsoft tai le', 'microsoft yahei', 'mingliu', 'mongolian baiti', 'ms gothic', 'mv boli', 'myanmar text', 'nirmala ui', 'palatino linotype', 'segoe mdl2 assets', 'segoe print', 'segoe script', 'segoe ui', 'segoe ui emoji', 'segoe ui historic', 'segoe ui symbol', 'simsun', 'sitka', 'sylfaen', 'symbol', 'tahoma', 'times new roman', 'trebuchet ms', 'verdana', 'webdings', 'wingdings', 'yu gothic',
      'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace', 'ui-rounded', 'math', 'emoji']
    if (typeof FontFaceSet !== 'undefined' && FontFaceSet.prototype.check) {
      const стар = FontFaceSet.prototype.check
      FontFaceSet.prototype.check = маска(function (this: FontFaceSet, шрифт: string, текст?: string) {
        try {
          // В строке шрифта семейство идёт последним: «bold 12px "Segoe UI", sans-serif»
          const семейства = String(шрифт).split(',').map((с) => с.trim().replace(/^.*?\s(?=["']|[A-Za-z_])/, '').replace(/^["']|["']$/g, '').toLowerCase())
          const своиЖеШрифты = семейства.some((с) => с.startsWith('unbounded')) // наши страницы спрашивают свой шрифт
          if (своиЖеШрифты) return стар.call(this, шрифт, текст)
          return семейства.some((с) => ОБЫЧНЫЕ.includes(с))
        } catch { return стар.call(this, шрифт, текст) }
      } as typeof стар, 'check')
    }
  }

  // --- устройства: сколько у машины камер и микрофонов — это тоже отпечаток ---
  // Chrome БЕЗ выданного разрешения отдаёт записи с пустыми label и deviceId, но правильного вида и количества.
  // Отдаём ровно такой набор: один микрофон, один динамик, одна камера — самая обычная машина.
  if (typeof navigator.mediaDevices !== 'undefined' && navigator.mediaDevices.enumerateDevices) {
    const стар = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices)
    const набор = [
      { deviceId: '', kind: 'audioinput', label: '', groupId: '' },
      { deviceId: '', kind: 'videoinput', label: '', groupId: '' },
      { deviceId: '', kind: 'audiooutput', label: '', groupId: '' },
    ]
    const подмена = маска(function () {
      return стар().then((реальные: MediaDeviceInfo[]) => {
        // Разрешение уже выдано (label не пустой) — врать поздно и незачем: сайт и так видит настоящие названия
        if (реальные.some((у) => у.label)) return реальные
        return набор.map((у) => ({ ...у, toJSON: () => ({ ...у }) })) as unknown as MediaDeviceInfo[]
      })
    }, 'enumerateDevices')
    Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', { value: подмена, writable: true, configurable: true })
  }

  // --- батарея: у Chrome на Windows getBattery есть, и её значения тоже различают машины ---
  if ('getBattery' in navigator) {
    const уровень = Math.round((0.72 + своё(0x0ba77e) * 0.28) * 100) / 100 // 0.72–1.00, но постоянный у профиля
    const заряжается = своё(0x0ba77f) > 0.35
    const состояние = {
      charging: заряжается, chargingTime: заряжается ? 0 : Infinity, dischargingTime: заряжается ? Infinity : 3600 * (2 + Math.round(своё(0x0ba780) * 4)), level: заряжается ? 1 : уровень,
      onchargingchange: null, onchargingtimechange: null, ondischargingtimechange: null, onlevelchange: null,
      addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
    }
    Object.defineProperty(Navigator.prototype, 'getBattery', {
      value: маска(function () { return Promise.resolve(состояние) }, 'getBattery'), writable: true, configurable: true,
    })
  }

  // --- plugins и mimeTypes: у Chrome они не пустые, а строго определённые (пять «плагинов» вокруг просмотра PDF) ---
  // Пустой список — сам по себе признак не-Chrome, поэтому отдаём ровно тот набор, который есть у настоящего Chrome.
  {
    const ИМЕНА = ['PDF Viewer', 'Chrome PDF Viewer', 'Chromium PDF Viewer', 'Microsoft Edge PDF Viewer', 'WebKit built-in PDF']
    const типы = [{ type: 'application/pdf', suffixes: 'pdf', description: 'Portable Document Format' }, { type: 'text/pdf', suffixes: 'pdf', description: 'Portable Document Format' }]
    const сделатьПлагин = (имя: string) => {
      const п: Record<string, unknown> = { name: имя, description: 'Portable Document Format', filename: 'internal-pdf-viewer', length: типы.length }
      типы.forEach((т, i) => { п[i] = { ...т, enabledPlugin: п }; п[т.type] = п[i] })
      п.item = маска((i: number) => п[i] ?? null, 'item')
      п.namedItem = маска((н: string) => п[н] ?? null, 'namedItem')
      return п
    }
    const плагины: Record<string, unknown> = { length: ИМЕНА.length }
    ИМЕНА.forEach((имя, i) => { const п = сделатьПлагин(имя); плагины[i] = п; плагины[имя] = п })
    плагины.item = маска((i: number) => плагины[i] ?? null, 'item')
    плагины.namedItem = маска((н: string) => плагины[н] ?? null, 'namedItem')
    плагины.refresh = маска(() => undefined, 'refresh')
    const мимы: Record<string, unknown> = { length: типы.length }
    типы.forEach((т, i) => { const м = { ...т, enabledPlugin: плагины[0] }; мимы[i] = м; мимы[т.type] = м })
    мимы.item = маска((i: number) => мимы[i] ?? null, 'item')
    мимы.namedItem = маска((н: string) => мимы[н] ?? null, 'namedItem')
    геттер(N, 'plugins', плагины)
    геттер(N, 'mimeTypes', мимы)
    геттер(N, 'pdfViewerEnabled', true)
  }

  // --- WebGL: производитель/модель видеокарты (UNMASKED_VENDOR 37445 / UNMASKED_RENDERER 37446) ---
  for (const K of [WebGLRenderingContext, typeof WebGL2RenderingContext !== 'undefined' ? WebGL2RenderingContext : null]) {
    if (!K) continue
    const orig = K.prototype.getParameter
    K.prototype.getParameter = маска(function (this: WebGLRenderingContext, p: number) {
      if (p === 37445) return fp.webglVendor
      if (p === 37446) return fp.webglRenderer
      return orig.call(this, p)
    }, 'getParameter')
  }

  // --- permissions.query и Notification.permission: отвечаем, как настоящий Chrome, и СОГЛАСОВАННО с тем, что реально разрешено в профиле ---
  // Electron по проверке (setPermissionCheckHandler) умеет только true/false, поэтому нерешённое у него «denied», а у Chrome — «prompt»: сайт одной
  // строкой видит не-Chrome. Состояние берём у main через preload (sync IPC на каждый вопрос: решение может поменяться, пока страница открыта).
  // (MIDI, USB, HID, serial, Bluetooth…) отвечает как в Chrome без разрешения — prompt, а не denied.
  // Связь с preload — через отменяемые события на window со СЛУЧАЙНЫМИ именами (их знает только эта подмена): ни свойства в window, ни функции,
  // которые страница могла бы найти; ответ — defaultPrevented. «Закрепляем» вызов в замыкании до скриптов сайта.
  const имяМоста = fp.мостРазрешений
  const спросить = (суф: string, права: string): boolean => { const e = new CustomEvent((имяМоста as string) + суф, { cancelable: true, detail: права }); window.dispatchEvent(e); return e.defaultPrevented }
  if (имяМоста && typeof Permissions !== 'undefined' && typeof PermissionStatus !== 'undefined') {
    const ГРАНТ_ПО_УМОЛЧАНИЮ = ['accelerometer', 'gyroscope', 'magnetometer', 'background-sync', 'payment-handler', 'clipboard-write']
    const состояние = (имя: string): string => {
      const р = (ключ: string): string => (спросить('g', ключ) ? 'granted' : спросить('d', ключ) ? 'denied' : 'prompt')
      if (имя === 'notifications') return р('notifications')
      if (имя === 'geolocation') return р('geolocation')
      if (имя === 'camera' || имя === 'microphone') return р('media')
      if (имя === 'clipboard-read') return р('clipboard-read')
      return ГРАНТ_ПО_УМОЛЧАНИЮ.includes(имя) ? 'granted' : 'prompt'
    }
    const имена = new WeakMap<object, string>()
    const origQuery = Permissions.prototype.query
    Permissions.prototype.query = маска(function (this: Permissions, d: PermissionDescriptor) {
      return origQuery.call(this, d).then((s) => { try { имена.set(s, String(d.name)) } catch { /* не объект */ } return s })
    } as typeof origQuery, 'query')
    const гс = Object.getOwnPropertyDescriptor(PermissionStatus.prototype, 'state')
    if (гс?.get) {
      const origGet = гс.get
      Object.defineProperty(PermissionStatus.prototype, 'state', {
        get: маска(function (this: PermissionStatus) { const и = имена.get(this); return и ? состояние(и) : origGet.call(this) }, 'get state'),
        configurable: true, enumerable: гс.enumerable,
      })
    }
    if (typeof Notification !== 'undefined') {
      const гп = Object.getOwnPropertyDescriptor(Notification, 'permission')
      Object.defineProperty(Notification, 'permission', {
        get: маска(function () { const с = состояние('notifications'); return с === 'prompt' ? 'default' : с }, 'get permission'),
        configurable: true, enumerable: гп?.enumerable ?? true,
      })
    }
  }
}
