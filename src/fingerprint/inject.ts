// Spoofing code that preload runs in the PAGE WORLD (webFrame.executeJavaScript) before site scripts.
// The function is turned into a string via toString(), so it must be self-contained:
// no references to outside variables/imports, everything only through the fp argument.
// Honest limit: a JS spoof is visible to anyone who knows how to look for one (prototypes, timings);
// iframes are covered via nodeIntegrationInSubFrames, workers and the audio fingerprint are NOT covered.
import type { Fingerprint } from '../shared/fingerprint'

export function spoof(fp: Fingerprint): void {
  // Spoofed functions must look native: a site checks fn.toString() for "[native code]".
  // WHY ALL THE FUSS WITH NAMES AND THE CONSTRUCTOR. A "was this function tampered with" check (in anti-bot services, including Google at account
  // sign-in) looks not only at toString(): a native getter is named "get platform", has no prototype property, can't be called
  // with new, and toString is named "toString". Our functions were ordinary function expressions: empty name (or toStr), prototype present,
  // new works, all visible in one line. So we make functions shorthand methods (they have no prototype and aren't constructors),
  // and set name and length as in the native ones.
  // The map of "what to say for toString" is SHARED with child frames: fingerprint tests (CreepJS) ask the toString of a fresh iframe about functions of the main
  // window, and an iframe with its own empty map answers with our real source text: "failed toString" on every API, found by reading CreepJS's own lie records.
  // The parent hands the map over through a one-shot property that the child removes at once, in the same synchronous run.
  const SHARED = '__silasHidden'
  const handed = (window as unknown as Record<string, unknown>)[SHARED] as WeakMap<object, string> | undefined
  try { delete (window as unknown as Record<string, unknown>)[SHARED] } catch { /* not there */ }
  const hidden = handed && Object.prototype.toString.call(handed) === '[object WeakMap]' ? handed : new WeakMap<object, string>() // (instanceof fails across realms)
  const asMethod = (f: (...a: unknown[]) => unknown, nameText: string, length: number): ((...a: unknown[]) => unknown) => {
    const mm = ({ [nameText](this: unknown, ...a: unknown[]) { return f.apply(this, a) } })[nameText]
    Object.defineProperty(mm, 'length', { value: length, configurable: true })
    return mm
  }
  const native = Function.prototype.toString
  const toStr = ({ toString(this: unknown) {
    const s = hidden.get(this as object)
    return s !== undefined ? s : native.call(this)
  } }).toString
  hidden.set(toStr, 'function toString() { [native code] }')
  Object.defineProperty(Function.prototype, 'toString', { value: toStr, writable: true, configurable: true })
  const mask = <T extends object>(f: T, nameText: string): T => {
    const mm = typeof f === 'function' ? (asMethod(f as unknown as (...a: unknown[]) => unknown, nameText, (f as unknown as { length: number }).length) as unknown as T) : f
    hidden.set(mm, `function ${nameText}() { [native code] }`)
    return mm
  }

  const getter = (object: object, nameText: string, value: unknown) => {
    if (!(nameText in object)) return
    Object.defineProperty(object, nameText, {
      // A native getter called on the wrong object (get.call({})) throws "Illegal invocation"; ours just returned the value
      get: mask(function (this: unknown) {
        if (this === null || typeof this !== 'object' || !Object.prototype.isPrototypeOf.call(object, this)) throw new TypeError('Illegal invocation')
        return value
      }, `get ${nameText}`),
      configurable: true, enumerable: true,
    })
  }

  // --- iframe that the page script created and read right away ---
  // The intoli test "HEADCHR_IFRAME": creates an iframe and immediately looks at iframe.contentWindow.chrome. Our preload in the child frame runs
  // a bit later (executeJavaScript is async), and at that moment the window is still clean: no window.chrome, native navigator. The same trick
  // is in Google's sign-in anti-bot scripts. So on the first contentWindow read we apply the spoof to the child window ourselves.
  // Failed (other origin, sandbox): silently return the window as is.
  // The same operation for any same-origin child window: we apply the spoof to it once (recognized by the shared toString map).
  const patchFrame = (w: (Window & { eval(s: string): unknown }) | null | undefined): void => {
    try {
      if (w && w !== window && !hidden.has((w as unknown as { Function: FunctionConstructor }).Function.prototype.toString)) {
        const { permissionsBridge: _m, ...without } = fp
        Object.defineProperty(w, SHARED, { value: hidden, configurable: true, writable: true, enumerable: false })
        w.eval('(' + Function.prototype.toString.call(spoof) + ')(' + JSON.stringify(without) + ')')
      }
    } catch { /* foreign origin or sandbox */ }
  }
  try {
    const D = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'contentWindow')
    if (D?.get) {
      const begin = D.get
      Object.defineProperty(HTMLIFrameElement.prototype, 'contentWindow', {
        get: mask(function (this: HTMLIFrameElement) {
          const w = begin.call(this) as (Window & { eval(s: string): unknown }) | null
          patchFrame(w)
          return w
        }, 'get contentWindow'),
        configurable: true, enumerable: D.enumerable,
      })
    }
  } catch { /* failed: iframes stay with the previous behavior */ }
  // A window taken NOT through contentWindow but by index (window[0], window.frames[n]): this is how CreepJS gets its "phantom" iframe, and an unpatched
  // one there means "failed toString" on every API (its toString does not know our functions). Right after a DOM insertion we check for new child frames
  // and apply the spoof to them in the same synchronous step, before the page can read them. Cheap: nothing happens while the frame count is unchanged.
  try {
    let known = window.length
    const sweep = () => {
      if (window.length === known) return
      known = window.length
      for (let i = 0; i < window.length; i++) { try { patchFrame(window[i] as unknown as Window & { eval(s: string): unknown }) } catch { /* foreign */ } }
    }
    for (const [proto, nameText] of [[Node.prototype, 'appendChild'], [Node.prototype, 'insertBefore'], [Element.prototype, 'insertAdjacentHTML'], [Element.prototype, 'append'], [Element.prototype, 'prepend'], [Element.prototype, 'replaceChildren']] as Array<[object, string]>) {
      const orig = (proto as Record<string, unknown>)[nameText] as (...a: unknown[]) => unknown
      if (typeof orig !== 'function') continue
      Object.defineProperty(proto, nameText, { value: mask(function (this: unknown, ...a: unknown[]) { const r = orig.apply(this, a); sweep(); return r } as typeof orig, nameText), writable: true, configurable: true, enumerable: false })
    }
    const ih = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML')
    if (ih?.set) {
      const origSet = ih.set
      Object.defineProperty(Element.prototype, 'innerHTML', { ...ih, set: mask(function (this: Element, v: string) { origSet.call(this, v); sweep() }, 'set innerHTML') })
    }
  } catch { /* the hooks are best effort */ }

  // --- navigator ---
  const N = Navigator.prototype
  // The session supplies the user agent. Preserve the native getters when they
  // already agree so page, iframe and Worker use the same Chromium behavior.
  if (!fp.nativeWorkerValues || navigator.userAgent !== fp.userAgent) getter(N, 'userAgent', fp.userAgent)
  const version = fp.userAgent.replace('Mozilla/', '')
  if (!fp.nativeWorkerValues || navigator.appVersion !== version) getter(N, 'appVersion', version)
  if (!fp.nativePlatform && (!fp.nativeWorkerValues || navigator.platform !== fp.ch.navigatorPlatform)) getter(N, 'platform', fp.ch.navigatorPlatform)
  if (!fp.nativeWorkerValues) {
    if (navigator.hardwareConcurrency !== fp.hardwareConcurrency) getter(N, 'hardwareConcurrency', fp.hardwareConcurrency)
    getter(N, 'deviceMemory', fp.deviceMemory)
  }
  if (!fp.nativeLanguage) {
    getter(N, 'languages', Object.freeze([...fp.languages]))
    getter(N, 'language', fp.languages[0])
  }

  // The same values that go to the Sec-CH-UA-* headers (fingerprint/clienthints.ts): one source, fp.ch
  const c = fp.ch
  const brands = c.brands.map((b) => ({ ...b }))
  const uad = {
    brands: brands, mobile: c.mobile, platform: c.platform,
    // As in Chrome: three low-entropy fields always, the rest only when requested. Before, the whole set was returned ("extra is
    // harmless"), but that is the tell: Chrome returns exactly three fields for getHighEntropyValues([]), not nine.
    // Chrome has wow64 and formFactors; without them a request for those hints returned an object without keys, which Chrome never does.
    getHighEntropyValues: (request: unknown) => {
      if (!Array.isArray(request)) return Promise.reject(new TypeError("Failed to execute 'getHighEntropyValues' on 'NavigatorUAData': The provided value cannot be converted to a sequence."))
      const high: Record<string, unknown> = {
        platformVersion: c.platformVersion, architecture: c.architecture, bitness: c.bitness, model: c.model, uaFullVersion: c.uaFullVersion,
        fullVersionList: c.fullVersionList.map((b) => ({ ...b })), wow64: false, formFactors: [c.mobile ? 'Mobile' : 'Desktop'],
      }
      const reply: Record<string, unknown> = { brands: brands.map((b) => ({ ...b })), mobile: c.mobile, platform: c.platform }
      for (const nameText of request) if (typeof nameText === 'string' && Object.hasOwn(high, nameText)) reply[nameText] = high[nameText]
      return Promise.resolve(reply)
    },
    toJSON: () => ({ brands: brands, mobile: c.mobile, platform: c.platform }),
  }
  if (fp.ios) {
    // Safari: these properties don't exist at all, so we delete them rather than return undefined: the check `'userAgentData' in navigator` is still "yes" for a getter returning undefined
    for (const nameText of ['userAgentData', 'deviceMemory']) { try { delete (N as unknown as Record<string, unknown>)[nameText] } catch { /* does not allow */ } }
    getter(N, 'vendor', 'Apple Computer, Inc.')
  } else if (!fp.nativePlatform) getter(N, 'userAgentData', uad)


  // Keep the native Worker constructor and script URL semantics.

  if (!fp.nativeRendering) {
    // --- canvas: deterministic micro-noise by profile seed ---
    // We change the lowest bit of rare pixels: invisible to the eye, but the profile's canvas hash is its own and stable.
    // Two things CreepJS (and similar tests) use to catch noise and which we deliberately do not touch: tiny canvases (their probes are 8x8) and fully
    // transparent pixels (a cleared canvas must read back as zeros). Real fingerprint pictures are bigger and have drawn pixels.
    const noise = (d: Uint8ClampedArray) => {
      if (d.length <= 1600) return
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] === 0) continue
        const h = Math.imul((i >>> 2) ^ fp.seed, 2654435761) >>> 0
        if (h % 61 === 0) d[i + (h % 3)] ^= 1
      }
    }
    const C2D = CanvasRenderingContext2D.prototype
    const origGet = C2D.getImageData
    C2D.getImageData = mask(function (this: CanvasRenderingContext2D, ...a: [number, number, number, number]) {
      const r = origGet.apply(this, a)
      noise(r.data)
      return r
    } as typeof origGet, 'getImageData')

    // toDataURL/toBlob: draw a copy, add noise to the copy, leave the original alone (the site won't see damage to its canvas).
    const noised = (c: HTMLCanvasElement): HTMLCanvasElement => {
      if (!c.width || !c.height) return c
      try {
        const backup = document.createElement('canvas')
        backup.width = c.width; backup.height = c.height
        const x = backup.getContext('2d')!
        x.drawImage(c, 0, 0)
        const img = origGet.call(x, 0, 0, c.width, c.height)
        noise(img.data)
        x.putImageData(img, 0, 0)
        return backup
      } catch { return c } // A WebGL canvas without preserveDrawingBuffer may not draw, return as is
    }
    const H = HTMLCanvasElement.prototype
    const origURL = H.toDataURL, origBlob = H.toBlob
    H.toDataURL = mask(function (this: HTMLCanvasElement, ...a: []) { return origURL.apply(noised(this), a) } as typeof origURL, 'toDataURL')
    H.toBlob = mask(function (this: HTMLCanvasElement, ...a: [BlobCallback]) { return origBlob.apply(noised(this), a) } as typeof origBlob, 'toBlob')
  }

  // A deterministic "own number" of the profile from seed and salt: the geolocation spread is computed the same way.
  // Used below for text width and battery level.
  const ownThing = (salt: number): number => {
    let h = (fp.seed ^ salt) >>> 0
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0
    h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296
  }

  if (!fp.nativeRendering) {
    // --- text measurement: string width gives away both the font set and rendering settings ---
    // We multiply by a profile-constant factor within three tenths of a percent. No more: sites lay out
    // on these numbers, and a noticeable shift would break page layout.
    {
      const kk = 1 + (ownThing(0x7e2b11) - 0.5) * 0.006
      const C = CanvasRenderingContext2D.prototype
      const oldOne = C.measureText
      const fields = ['width', 'actualBoundingBoxLeft', 'actualBoundingBoxRight', 'actualBoundingBoxAscent', 'actualBoundingBoxDescent']
      C.measureText = mask(function (this: CanvasRenderingContext2D, tt: string) {
        const mm = oldOne.call(this, tt)
        // We define the properties ON the object itself: it stays a real TextMetrics (instanceof works), and the values are ours
        for (const nameText of fields) {
          const zz = (mm as unknown as Record<string, number>)[nameText]
          if (typeof zz === 'number' && zz !== 0) Object.defineProperty(mm, nameText, { value: zz * kk, configurable: true, enumerable: true })
        }
        return mm
      } as typeof oldOne, 'measureText')
    }

    // --- fonts: what document.fonts.check answers ---
    // HONEST LIMIT. The font set can't be fully restricted in JS: a site measures string width in the needed font and
    // compares with a fallback, and that is the engine. What's closed here is the modern path: the direct question "is there such a font".
    // We answer "yes" only for what a normal Windows has, and for generic families.
    {
      const USUAL_WIN = ['arial', 'arial black', 'bahnschrift', 'calibri', 'cambria', 'cambria math', 'candara', 'comic sans ms', 'consolas', 'constantia', 'corbel', 'courier new', 'ebrima', 'franklin gothic medium', 'gabriola', 'gadugi', 'georgia', 'impact', 'ink free', 'javanese text', 'leelawadee ui', 'lucida console', 'lucida sans unicode', 'malgun gothic', 'marlett', 'microsoft himalaya', 'microsoft jhenghei', 'microsoft new tai lue', 'microsoft phagspa', 'microsoft sans serif', 'microsoft tai le', 'microsoft yahei', 'mingliu', 'mongolian baiti', 'ms gothic', 'mv boli', 'myanmar text', 'nirmala ui', 'palatino linotype', 'segoe mdl2 assets', 'segoe print', 'segoe script', 'segoe ui', 'segoe ui emoji', 'segoe ui historic', 'segoe ui symbol', 'simsun', 'sitka', 'sylfaen', 'symbol', 'tahoma', 'times new roman', 'trebuchet ms', 'verdana', 'webdings', 'wingdings', 'yu gothic',
        'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace', 'ui-rounded', 'math', 'emoji']
      // The device preset (MacBook) has its own font set captured from a real Mac; generic families are always answered
      const COMMON = ['serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace', 'ui-rounded', 'math', 'emoji']
      const USUAL = fp.fonts ? [...fp.fonts.map((sh) => sh.toLowerCase()), ...COMMON] : USUAL_WIN
      if (typeof FontFaceSet !== 'undefined' && FontFaceSet.prototype.check) {
        const oldOne = FontFaceSet.prototype.check
        FontFaceSet.prototype.check = mask(function (this: FontFaceSet, font: string, text?: string) {
          try {
            // In a font string the family comes last: 'bold 12px "Segoe UI", sans-serif'
            const families = String(font).split(',').map((ss) => ss.trim().replace(/^.*?\s(?=["']|[A-Za-z_])/, '').replace(/^["']|["']$/g, '').toLowerCase())
            const ownFonts = families.some((ss) => ss.startsWith('unbounded')) // our pages ask for their own font
            if (ownFonts) return oldOne.call(this, font, text)
            return families.some((ss) => USUAL.includes(ss))
          } catch { return oldOne.call(this, font, text) }
        } as typeof oldOne, 'check')
      }
    }
  }

  // --- devices: how many cameras and microphones a machine has is also a fingerprint ---
  // Chrome WITHOUT a granted permission returns entries with empty label and deviceId, but of the right shape and count.
  // We return exactly such a set: one microphone, one speaker, one camera, the most ordinary machine.
  if (typeof navigator.mediaDevices !== 'undefined' && navigator.mediaDevices.enumerateDevices) {
    const oldOne = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices)
    const set2 = [
      { deviceId: '', kind: 'audioinput', label: '', groupId: '' },
      { deviceId: '', kind: 'videoinput', label: '', groupId: '' },
      { deviceId: '', kind: 'audiooutput', label: '', groupId: '' },
    ]
    const spoof = mask(function () {
      return oldOne().then((real: MediaDeviceInfo[]) => {
        // Permission is already granted (label is non-empty): lying is too late and pointless, the site sees real names anyway
        if (real.some((uu) => uu.label)) return real
        return set2.map((uu) => ({ ...uu, toJSON: () => ({ ...uu }) })) as unknown as MediaDeviceInfo[]
      })
    }, 'enumerateDevices')
    Object.defineProperty(navigator.mediaDevices, 'enumerateDevices', { value: spoof, writable: true, configurable: true })
  }

  // --- battery: Chrome on Windows has getBattery, and its values also tell machines apart ---
  if ('getBattery' in navigator) {
    const level = Math.round((0.72 + ownThing(0x0ba77e) * 0.28) * 100) / 100 // 0.72-1.00, but constant per profile
    const charging = ownThing(0x0ba77f) > 0.35
    const state = {
      charging: charging, chargingTime: charging ? 0 : Infinity, dischargingTime: charging ? Infinity : 3600 * (2 + Math.round(ownThing(0x0ba780) * 4)), level: charging ? 1 : level,
      onchargingchange: null, onchargingtimechange: null, ondischargingtimechange: null, onlevelchange: null,
      addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
    }
    Object.defineProperty(Navigator.prototype, 'getBattery', {
      value: mask(function () { return Promise.resolve(state) }, 'getBattery'), writable: true, configurable: true,
    })
  }

  // --- plugins and mimeTypes: in Chrome they aren't empty but strictly defined (five "plugins" around the PDF viewer) ---
  // An empty list is itself a non-Chrome sign, so we return exactly the set real Chrome has.
  {
    const NAMES = ['PDF Viewer', 'Chrome PDF Viewer', 'Chromium PDF Viewer', 'Microsoft Edge PDF Viewer', 'WebKit built-in PDF']
    const types = [{ type: 'application/pdf', suffixes: 'pdf', description: 'Portable Document Format' }, { type: 'text/pdf', suffixes: 'pdf', description: 'Portable Document Format' }]
    // WHY. Anti-bot checks (including the one at Google sign-in) ask not only "how many plugins" but also
    // `navigator.plugins instanceof PluginArray`, `Object.keys(navigator.plugins)` and Object.prototype.toString. Ordinary objects
    // answered all that not the Chrome way (intoli test: "Plugins is of type PluginArray - failed", 2026-12-04). So the prototype
    // chains are real, and the service fields (length, item, names) are non-enumerable, like on native objects.
    const hide = (oo: object, kk: string, zz: unknown) => Object.defineProperty(oo, kk, { value: zz, enumerable: false, writable: true, configurable: true })
    const proto = (oo: object, nameText: 'Plugin' | 'PluginArray' | 'MimeType' | 'MimeTypeArray') => {
      const KK = (window as unknown as Record<string, { prototype: object } | undefined>)[nameText]
      try { if (KK) Object.setPrototypeOf(oo, KK.prototype) } catch { /* the prototype does not allow it: we stay with an ordinary object */ }
    }
    const makePlugin = (nameText: string) => {
      const pp: Record<string, unknown> = {}
      proto(pp, 'Plugin')
      hide(pp, 'name', nameText); hide(pp, 'description', 'Portable Document Format'); hide(pp, 'filename', 'internal-pdf-viewer'); hide(pp, 'length', types.length)
      types.forEach((tt, i) => { const mm = { ...tt, enabledPlugin: pp }; proto(mm, 'MimeType'); pp[i] = mm; hide(pp, tt.type, mm) })
      hide(pp, 'item', mask((i: number) => pp[i] ?? null, 'item'))
      hide(pp, 'namedItem', mask((nn: string) => pp[nn] ?? null, 'namedItem'))
      return pp
    }
    const plugins: Record<string, unknown> = {}
    proto(plugins, 'PluginArray')
    hide(plugins, 'length', NAMES.length)
    NAMES.forEach((nameText, i) => { const pp = makePlugin(nameText); plugins[i] = pp; hide(plugins, nameText, pp) })
    hide(plugins, 'item', mask((i: number) => plugins[i] ?? null, 'item'))
    hide(plugins, 'namedItem', mask((nn: string) => plugins[nn] ?? null, 'namedItem'))
    hide(plugins, 'refresh', mask(() => undefined, 'refresh'))
    const mimes: Record<string, unknown> = {}
    proto(mimes, 'MimeTypeArray')
    hide(mimes, 'length', types.length)
    types.forEach((tt, i) => { const mm = { ...tt, enabledPlugin: plugins[0] }; proto(mm, 'MimeType'); mimes[i] = mm; hide(mimes, tt.type, mm) })
    hide(mimes, 'item', mask((i: number) => mimes[i] ?? null, 'item'))
    hide(mimes, 'namedItem', mask((nn: string) => mimes[nn] ?? null, 'namedItem'))
    getter(N, 'plugins', plugins)
    getter(N, 'mimeTypes', mimes)
    getter(N, 'pdfViewerEnabled', true)
  }

  // --- window.chrome: in real Chrome it holds loadTimes, csi and app (in that order), in Electron the object is empty ---
  // An empty window.chrome is one of the first signs Google and anti-bot services use to tell an embedded browser from
  // Chrome (Google sign-in broke with "this browser or app may not be secure", 2026-12-03). Values come from
  // this page's performance.timing, as Chrome itself does, made-up numbers would be more noticeable than emptiness.
  if (fp.ios) { try { delete (window as unknown as { chrome?: unknown }).chrome } catch { /* does not allow deleting */ } } else try {
    const chrome = (window as unknown as { chrome?: Record<string, unknown> }).chrome ?? {}
    if (!(window as unknown as { chrome?: unknown }).chrome) Object.defineProperty(window, 'chrome', { value: chrome, writable: true, configurable: true, enumerable: true })
    if (!('loadTimes' in chrome)) {
      const time = () => performance.timing
      const seconds = (ms: number) => (ms ? ms / 1000 : 0)
      chrome.loadTimes = mask(function loadTimes() {
        const tt = time()
        return {
          requestTime: seconds(tt.navigationStart), startLoadTime: seconds(tt.navigationStart), commitLoadTime: seconds(tt.responseStart),
          finishDocumentLoadTime: seconds(tt.domContentLoadedEventEnd), finishLoadTime: seconds(tt.loadEventEnd), firstPaintTime: seconds(tt.domContentLoadedEventStart),
          firstPaintAfterLoadTime: 0, navigationType: 'Other', wasFetchedViaSpdy: true, wasNpnNegotiated: true, npnNegotiatedProtocol: 'h2',
          wasAlternateProtocolAvailable: false, connectionInfo: 'h2',
        }
      }, 'loadTimes')
      chrome.csi = mask(function csi() {
        const tt = time()
        return { onloadT: tt.loadEventEnd, startE: tt.navigationStart, pageT: Date.now() - tt.navigationStart, tran: 15 }
      }, 'csi')
      chrome.app = {
        isInstalled: false,
        InstallState: { DISABLED: 'disabled', INSTALLED: 'installed', NOT_INSTALLED: 'not_installed' },
        RunningState: { CANNOT_RUN: 'cannot_run', READY_TO_RUN: 'ready_to_run', RUNNING: 'running' },
        getDetails: mask(function getDetails() { return null }, 'getDetails'),
        getIsInstalled: mask(function getIsInstalled() { return false }, 'getIsInstalled'),
        installState: mask(function installState(cb?: (ss: string) => void) { if (typeof cb === 'function') cb('not_installed') }, 'installState'),
        runningState: mask(function runningState() { return 'cannot_run' }, 'runningState'),
      }
    }
  } catch { /* the page closed window.chrome: we do not touch it */ }

  if (!fp.nativeRendering) {
    // --- WebGL: GPU vendor/model (UNMASKED_VENDOR 37445 / UNMASKED_RENDERER 37446) ---
    for (const K of [WebGLRenderingContext, typeof WebGL2RenderingContext !== 'undefined' ? WebGL2RenderingContext : null]) {
      if (!K) continue
      const orig = K.prototype.getParameter
      K.prototype.getParameter = mask(function (this: WebGLRenderingContext, p: number) {
        if (p === 37445) return fp.webglVendor
        if (p === 37446) return fp.webglRenderer
        return orig.call(this, p)
      }, 'getParameter')
    }


    // --- WebGL pixels: readPixels returns what the GPU drew, and the hash of that picture is a fingerprint on its own ---
    // The same trick as for canvas: the lowest bit of rare bytes, by the profile's seed (a different salt, so the two do not correlate).
    for (const K of [WebGLRenderingContext, typeof WebGL2RenderingContext !== 'undefined' ? WebGL2RenderingContext : null]) {
      if (!K) continue
      const origRead = K.prototype.readPixels as (...a: unknown[]) => void
      K.prototype.readPixels = mask(function (this: WebGLRenderingContext, ...a: unknown[]) {
        origRead.apply(this, a)
        const out = a[6] as ArrayBufferView | undefined
        if (out && out.byteLength > 0 && out instanceof Uint8Array) {
          for (let i = 0; i < out.length; i++) {
            const h = Math.imul(i ^ (fp.seed + 0x9e3779b9), 2654435761) >>> 0
            if (h % 67 === 0) out[i] ^= 1
          }
        }
      } as typeof K.prototype.readPixels, 'readPixels')
    }

    // --- element rectangles: the exact float sizes of text boxes are measured by fingerprinters (the "ClientRects" fingerprint) ---
    // We scale width and height by a profile-constant factor of one part in a hundred thousand: below any layout effect (a hundredth of
    // a pixel on a thousand), but the hash of the numbers is the profile's own.
    {
      const rk = 1 + (ownThing(0x51c3a7) - 0.5) * 0.00002
      const scaled = (r: DOMRect): DOMRect => new DOMRect(r.x, r.y, r.width * rk, r.height * rk)
      // Only for Range (text boxes: the emoji/text rectangle fingerprints). Element rectangles are left alone: a scaled getClientRects fails the rotated-element math test ("failed math calculation").
      for (const P of [Range.prototype] as Array<{ getBoundingClientRect: () => DOMRect; getClientRects: () => DOMRectList }>) {
        const oldBox = P.getBoundingClientRect, oldRects = P.getClientRects
        P.getBoundingClientRect = mask(function (this: Element) { return scaled(oldBox.call(this)) } as typeof oldBox, 'getBoundingClientRect')
        P.getClientRects = mask(function (this: Element) {
          const real = oldRects.call(this)
          const list = Object.create(DOMRectList.prototype) as Record<string | number, unknown>
          for (let i = 0; i < real.length; i++) list[i] = scaled(real[i])
          Object.defineProperty(list, 'length', { value: real.length, enumerable: false })
          Object.defineProperty(list, 'item', { value: mask(function (n: number) { return list[n] ?? null }, 'item'), enumerable: false })
          return list as unknown as DOMRectList
        } as typeof oldRects, 'getClientRects')
      }
    }
  }

  // --- permissions.query and Notification.permission: answer like real Chrome, and CONSISTENTLY with what is actually allowed in the profile ---
  // Electron's check (setPermissionCheckHandler) knows only true/false, so undecided is "denied" there and "prompt" in Chrome: a site sees
  // a non-Chrome in one line. The state comes from main via preload (sync IPC per question: the decision may change while the page is open).
  // (MIDI, USB, HID, serial, Bluetooth...) answers as in Chrome without permission: prompt, not denied.
  // Link with preload is via cancelable events on window with RANDOM names (only this spoof knows them): no property on window, no functions
  // the page could find; the answer is defaultPrevented. We "pin" the call in a closure before site scripts.
  const bridgeId = fp.permissionsBridge
  const ask = (suf: string, rights: string): boolean => { const e = new CustomEvent((bridgeId as string) + suf, { cancelable: true, detail: rights }); window.dispatchEvent(e); return e.defaultPrevented }
  if (bridgeId && typeof Permissions !== 'undefined' && typeof PermissionStatus !== 'undefined') {
    const state = (nameText: string): string | undefined => {
      if (!window.isSecureContext) return undefined
      // A profile decision does not override the document's Permissions-Policy.
      // Keep Chromium's actual PermissionStatus for a policy-denied feature.
      if (['camera', 'microphone', 'geolocation', 'clipboard-read'].includes(nameText)) {
        const policy = Reflect.get(document, 'permissionsPolicy') ?? Reflect.get(document, 'featurePolicy')
        if (policy?.allowsFeature?.(nameText) === false) return undefined
      }
      const rr = (key: string): string => (ask('g', key) ? 'granted' : ask('d', key) ? 'denied' : 'prompt')
      if (nameText === 'notifications') return rr('notifications')
      if (nameText === 'geolocation') return rr('geolocation')
      if (nameText === 'camera' || nameText === 'microphone') return rr(nameText)
      if (nameText === 'clipboard-read') return rr('clipboard-read')
      return undefined
    }
    const names = new WeakMap<object, string>()
    const origQuery = Permissions.prototype.query
    Permissions.prototype.query = mask(function (this: Permissions, d: PermissionDescriptor) {
      return origQuery.call(this, d).then((s) => { try { names.set(s, String(d.name)) } catch { /* not an object */ } return s })
    } as typeof origQuery, 'query')
    const gs = Object.getOwnPropertyDescriptor(PermissionStatus.prototype, 'state')
    if (gs?.get) {
      const origGet = gs.get
      Object.defineProperty(PermissionStatus.prototype, 'state', {
        get: mask(function (this: PermissionStatus) { const ii = names.get(this); return (ii ? state(ii) : undefined) ?? origGet.call(this) }, 'get state'),
        configurable: true, enumerable: gs.enumerable,
      })
    }
    if (typeof Notification !== 'undefined') {
      const gp = Object.getOwnPropertyDescriptor(Notification, 'permission')
      Object.defineProperty(Notification, 'permission', {
        get: mask(function () { const ss = state('notifications'); return ss === undefined ? gp?.get?.call(Notification) ?? 'denied' : ss === 'prompt' ? 'default' : ss }, 'get permission'),
        configurable: true, enumerable: gp?.enumerable ?? true,
      })
    }
  }
}
