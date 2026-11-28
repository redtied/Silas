/**
 * Опознание крипто-перевода по сумме. Перенос src/lib/deposit.ts из Ember, арифметика без изменений.
 *
 * ЗАДАЧА. Адрес один на всех. В переводе нет ни имени, ни метки — из цепи видно только монету, сеть, сумму, хэш и время. Узнать
 * отправителя можно единственным способом: заранее назначить ему СУММУ, которой в этот момент не ждёт никто другой.
 *
 * КАК. К цене добавляется «хвост» в последних знаках: тариф $5 — платят 5.37. Пара (монета, сеть, сумма) записывается в заявку
 * под уникальным индексом, поэтому вторую живую заявку на ту же сумму база просто не даст создать.
 *
 * ПРАВИЛО 5: ВСЁ В ЦЕЛЫХ. Сравнение сумм здесь — не отображение, а решение «чьи это деньги». В double 10.23 не равно 10.23,
 * поэтому суммы монет живут как bigint в наименьших единицах, а наружу уходят строкой.
 *
 * ПРАВИЛО 6: ОКРУГЛЕНИЯ НАПРАВЛЕНЫ ОСОЗНАННО. Просим — вверх, засчитываем — вниз, лишние знаки из цепи отбрасываем, а не
 * округляем: округление вверх при разборе могло бы превратить чужой перевод в совпадение с заявкой.
 */
import type { DepositAsset } from './monety'

const scale = (decimals: number): bigint => 10n ** BigInt(decimals)

/** Разбирает сумму монеты в наименьшие единицы. Лишние знаки ОТБРАСЫВАЮТСЯ. null — если это не похоже на сумму. */
export function parseAmount(raw: string, decimals: number): bigint | null {
  const value = raw.trim()
  if (!/^\d+(\.\d+)?$/.test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  const cut = fraction.slice(0, decimals).padEnd(decimals, '0')
  try { return BigInt(whole) * scale(decimals) + BigInt(cut || '0') } catch { return null }
}

/** Обратно в строку ровно с decimals знаками: 1023n, 2 -> "10.23". */
export function formatAmount(units: bigint, decimals: number): string {
  const s = scale(decimals)
  const whole = units / s
  const fraction = (units % s).toString().padStart(decimals, '0')
  return decimals === 0 ? String(whole) : `${whole}.${fraction}`
}

/**
 * Из наименьших единиц сети в наши единицы опознания: сеть отдаёт USDT в микродолларах (6 знаков), опознаём по двум:
 * 10023700 → 1002. Лишние знаки ОТБРАСЫВАЮТСЯ (суммы неотрицательны, деление bigint режет вниз).
 */
export function rawToUnits(raw: bigint, chainDecimals: number, decimals: number): bigint {
  if (chainDecimals === decimals) return raw
  if (chainDecimals > decimals) return raw / scale(chainDecimals - decimals)
  return raw * scale(decimals - chainDecimals)
}

/** Сколько единиц монеты стоит сумма в центах. ВВЕРХ: лучше попросить на одну наименьшую единицу больше, чем недополучить. */
export function unitsForCents(cents: number, rateCents: number, decimals: number): bigint {
  const numerator = BigInt(cents) * scale(decimals)
  const denominator = BigInt(rateCents)
  return (numerator + denominator - 1n) / denominator
}

/** Сколько центов стоят эти единицы монеты. ВНИЗ: дробь меньше цента засчитать всё равно нельзя. */
export function centsForUnits(units: bigint, rateCents: number, decimals: number): number {
  return Number((units * BigInt(rateCents)) / scale(decimals))
}

/**
 * Сумма перевода: база плюс случайный хвост. Случайный, а не по счётчику: по счётчику сумма соседней заявки угадывается, и
 * чужой перевод можно было бы перехватить, создав заявку на ту же сумму. Случайность — из crypto, а не Math.random: хвост
 * здесь единственное, что отличает одного плательщика от другого.
 * Вызывается в цикле: занята сумма — база отвергнет вставку по claim_key, берём следующий хвост.
 */
export function withDust(base: bigint, asset: DepositAsset): bigint {
  const буфер = new Uint32Array(1)
  crypto.getRandomValues(буфер)
  return base + BigInt(1 + (буфер[0] % asset.dustSlots))
}

/** Ключ занятости суммы: пока заявка ждёт оплату, он лежит в уникальном индексе. */
export const claimKeyFor = (asset: string, network: string, amount: string): string => `${asset}:${network}:${amount}`
