import { contextBridge } from 'electron'
import type { ServiceWorkerProfile } from '../shared/fingerprint'

declare const __SILAS_WORKER_SETTINGS__: ServiceWorkerProfile

try {
  contextBridge.executeInMainWorld({
    func: ({ denyHighEntropyUa }: ServiceWorkerProfile) => {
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
    },
    args: [__SILAS_WORKER_SETTINGS__],
  })
} catch {
  // An isolated preload failure must not stop installation of a site's worker.
}
