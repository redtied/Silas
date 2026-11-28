// Геолокация профиля: центр города/региона по IP прокси + разброс в пару километров. Разброс считается из зерна профиля:
// два профиля на одном прокси иначе отдали бы сайту одну и ту же точку до метра — это связывает аккаунты.
// Разрешение сайту мы НЕ выдаём: подмена нужна на случай, когда человек разрешил геолокацию сам.
import type { Профиль } from '../shared/ipc'

export interface ТочкаГео { latitude: number; longitude: number; accuracy: number }

// Две независимые величины из зерна (хеш-перемешивание, без зависимости от ГСЧ в index.ts)
function из(зерно: number, соль: number): number {
  let h = (зерно ^ соль) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

export function геоТочка(п: Профиль): ТочкаГео | undefined {
  const г = п.proxyGeo
  // Только когда прокси есть и проверен: без него мы не знаем, где «эта машина», а выдумывать место нельзя
  if (!п.proxy || п.proxy.tip === 'net' || !г || г.lat === undefined || г.lon === undefined) return undefined
  const км = 0.4 + из(п.seed, 0x51ed270b) * 2.1 // 0.4–2.5 км от центра
  const угол = из(п.seed, 0x2c1b3c6d) * Math.PI * 2
  const dLat = (км * Math.cos(угол)) / 111
  const dLon = (км * Math.sin(угол)) / (111 * Math.max(0.2, Math.cos((г.lat * Math.PI) / 180)))
  const окр = (x: number) => Math.round(x * 1e5) / 1e5
  return { latitude: окр(Math.max(-90, Math.min(90, г.lat + dLat))), longitude: окр(г.lon + dLon), accuracy: 40 + Math.round(из(п.seed, 0x7a3e9d11) * 80) }
}
