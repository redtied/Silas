import type { Profile } from '../shared/ipc'

type Lookup = (id: number) => Pick<Profile, 'id' | 'proxy'> | undefined
export interface PaymentRoute { source: number; via: number; proxy: string }

/** Only an explicitly neutral window or an existing unprotected profile may
 * select the separate DIRECT purchase session. Unknown profile is not neutral. */
export function capturePaymentRoute(source: number, find: Lookup): PaymentRoute | null {
  if (!Number.isInteger(source) || source < 0) return null
  if (source === 0) return { source, via: 0, proxy: 'null' }
  const p = find(source)
  if (!p || p.id !== source) return null
  return { source, via: p.proxy && p.proxy.type !== 'net' ? p.id : 0, proxy: JSON.stringify(p.proxy ?? null) }
}

export function paymentRouteCurrent(route: PaymentRoute, find: Lookup): boolean {
  const now = capturePaymentRoute(route.source, find)
  return !!now && now.via === route.via && now.proxy === route.proxy
}

/** An existing protected order may use its current protected profile, but
 * deleting the profile or selecting direct must never downgrade the order. */
export function captureSavedPaymentRoute(via: number, find: Lookup): PaymentRoute | null {
  const route = capturePaymentRoute(via, find)
  return route?.via === via ? route : null
}
