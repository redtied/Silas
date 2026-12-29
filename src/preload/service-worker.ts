import { contextBridge } from 'electron'
import type { ServiceWorkerProfile } from '../shared/fingerprint'

declare const __SILAS_WORKER_SETTINGS__: ServiceWorkerProfile

try {
  contextBridge.executeInMainWorld({
    func: ({ hardwareConcurrency, deviceMemory, languages, userAgent, platform, clientHints, ios, denyHighEntropyUa }: ServiceWorkerProfile) => {
      const prototype = Object.getPrototypeOf(navigator)
      const install = (key: string, value: unknown) => {
        const descriptor = Object.getOwnPropertyDescriptor(prototype, key)
        if (descriptor?.configurable) {
          Object.defineProperty(prototype, key, { configurable: true, enumerable: descriptor.enumerable, get: () => value })
        }
      }
      if (hardwareConcurrency !== undefined && navigator.hardwareConcurrency !== hardwareConcurrency) {
        install('hardwareConcurrency', hardwareConcurrency)
      }
      if (userAgent && navigator.userAgent !== userAgent) install('userAgent', userAgent)
      if (userAgent) {
        const appVersion = userAgent.replace('Mozilla/', '')
        if (navigator.appVersion !== appVersion) install('appVersion', appVersion)
      }
      if (platform && navigator.platform !== platform) install('platform', platform)
      if (ios) {
        Reflect.deleteProperty(prototype, 'deviceMemory')
        Reflect.deleteProperty(prototype, 'userAgentData')
      } else {
        if (deviceMemory !== undefined && Reflect.get(navigator, 'deviceMemory') !== deviceMemory) {
          install('deviceMemory', deviceMemory)
        }
        if (clientHints) {
          const hints = clientHints
          const basic = () => ({ brands: hints.brands.map(brand => ({ ...brand })), mobile: hints.mobile, platform: hints.platform })
          install('userAgentData', {
            ...basic(),
            toJSON: basic,
            async getHighEntropyValues(keys: string[]) {
              if (!Array.isArray(keys)) throw new TypeError('Expected an array of Client Hint names')
              const details: Record<string, unknown> = {
                platformVersion: hints.platformVersion, architecture: hints.architecture, bitness: hints.bitness,
                model: hints.model, uaFullVersion: hints.uaFullVersion,
                fullVersionList: hints.fullVersionList.map(brand => ({ ...brand })),
                wow64: false, formFactors: [hints.mobile ? 'Mobile' : 'Desktop'],
              }
              return { ...basic(), ...Object.fromEntries(keys.filter(key => Object.hasOwn(details, key)).map(key => [key, details[key]])) }
            },
          })
        }
      }
      // Restrict access rather than inventing browser or device attributes.
      // The service-worker context does not inherit the document's policy.
      if (denyHighEntropyUa) {
        const data = Reflect.get(navigator, 'userAgentData')
        const uaPrototype = data && Object.getPrototypeOf(data)
        const descriptor = uaPrototype && Object.getOwnPropertyDescriptor(uaPrototype, 'getHighEntropyValues')
        if (descriptor?.configurable && typeof descriptor.value === 'function') {
          const original = descriptor.value
          Object.defineProperty(uaPrototype, 'getHighEntropyValues', {
            ...descriptor,
            value: function getHighEntropyValues(_keys: string[]) { return Reflect.apply(original, this, [[]]) },
          })
        }
      }
      if (languages?.length && languages.join(',') !== navigator.languages.join(',')) {
        install('languages', Object.freeze([...languages]))
        install('language', languages[0])
      }
    },
    args: [__SILAS_WORKER_SETTINGS__],
  })
} catch {
  // An isolated preload failure must not stop installation of a site's worker.
}
