import { contextBridge } from 'electron'

/** A browser-generated navigation or an offline Service Worker response can
 * skip the response-header policy. Restrict additional UA data in that page
 * without fabricating a platform or claiming that the API is native. */
export function restrictPageUaMetadata(): void {
  try {
    contextBridge.executeInMainWorld({
      func: () => {
        const policy = Reflect.get(document, 'permissionsPolicy') ?? Reflect.get(document, 'featurePolicy')
        if (typeof policy?.features === 'function' && typeof policy.allowsFeature === 'function' && policy.features().includes('ch-ua-high-entropy-values') && policy.allowsFeature('ch-ua-high-entropy-values') === false) return
        const data = Reflect.get(navigator, 'userAgentData')
        if (!data) return
        const proto = Object.getPrototypeOf(data)
        const desc = Object.getOwnPropertyDescriptor(proto, 'getHighEntropyValues')
        if (!desc?.configurable || typeof desc.value !== 'function') return
        const original = desc.value
        Object.defineProperty(proto, 'getHighEntropyValues', {
          ...desc,
          value: function getHighEntropyValues(_keys: string[]) { return Reflect.apply(original, this, [[]]) },
        })
      },
    })
  } catch { /* Native policy, if applicable, continues to protect the document. */ }
}
