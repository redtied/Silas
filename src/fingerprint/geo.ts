// Profile geolocation: city/region center by proxy IP plus a spread of a couple of kilometers. The spread comes from the profile seed:
// two profiles on one proxy would otherwise give a site the same point to the meter, which links accounts.
// We do NOT grant the site permission: the spoof is for the case when the person allowed geolocation themselves.
import type { Profile } from '../shared/ipc'

export interface GeoPoint { latitude: number; longitude: number; accuracy: number }

// Two independent values from the seed (hash mixing, no dependency on the RNG in index.ts)
function from(seed: number, salt: number): number {
  let h = (seed ^ salt) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export function geoPoint(pp: Profile): GeoPoint | undefined {
  const gg = pp.proxyGeo
  // Only when a proxy exists and is checked: without it we don't know where "this machine" is, and inventing a place is not allowed
  if (!pp.proxy || pp.proxy.type === 'net' || !gg || gg.lat === undefined || gg.lon === undefined) return undefined
  const km = 0.4 + from(pp.seed, 0x51ed270b) * 2.1 // 0.4-2.5 km from the center
  const angle = from(pp.seed, 0x2c1b3c6d) * Math.PI * 2
  const dLat = (km * Math.cos(angle)) / 111
  const dLon = (km * Math.sin(angle)) / (111 * Math.max(0.2, Math.cos((gg.lat * Math.PI) / 180)))
  const round2 = (x: number) => Math.round(x * 1e5) / 1e5
  return { latitude: round2(Math.max(-90, Math.min(90, gg.lat + dLat))), longitude: round2(gg.lon + dLon), accuracy: 40 + Math.round(from(pp.seed, 0x7a3e9d11) * 80) }
}
