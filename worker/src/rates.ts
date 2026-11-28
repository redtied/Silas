/**
 * Курс монеты в центах. Перенос src/lib/rates.ts из Ember без изменений по смыслу.
 *
 * НУЖЕН ТОЛЬКО ВОЛАТИЛЬНЫМ МОНЕТАМ. У стейблкоина курс равен доллару по определению, и ходить за ним значит добавить точку
 * отказа на пустом месте: упавший источник цены остановил бы приём USDT без всякой причины.
 *
 * ИСТОЧНИК ОДИН — публичный тикер Kraken, без ключа и аккаунта. Одного хватает, потому что отказ источника не теряет деньги:
 * перевод остаётся нераспознанным и зачтётся следующим проходом.
 *
 * За курсом ходит ТОЛЬКО Worker. Браузер покупателя на Kraken не ходит никогда: это светило бы наружу сам факт покупки.
 *
 * Кэш — на время жизни изолята Worker'а, 15 секунд: меньше времени подтверждения в любой сети из списка.
 */
const CACHE_TTL_MS = 15_000
/** Защита от сломанного ответа: ноль, минус и мусор. По такому курсу зачёт ушёл бы в тысячи долларов или в ноль. */
const MAX_SANE_CENTS = 100_000_000

const cache = new Map<string, { cents: number; at: number }>()

export async function fetchRateCents(pair: string): Promise<number> {
  const hit = cache.get(pair)
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return hit.cents

  const res = await fetch(`https://api.kraken.com/0/public/Ticker?pair=${pair}`)
  if (!res.ok) throw new Error(`Kraken ${pair}: HTTP ${res.status}`)
  const body = (await res.json()) as { error?: string[]; result?: Record<string, { c?: string[] }> }
  // Kraken кладёт отказ в поле error при успешном HTTP-коде
  if (body.error?.length) throw new Error(`Kraken ${pair}: ${body.error.join('; ')}`)
  // Имя пары в ответе нормализовано и не совпадает с запрошенным (XBTUSD → XXBTZUSD): берём единственную запись
  const entry = Object.values(body.result ?? {})[0]
  const cents = Math.round(Number(entry?.c?.[0]) * 100) // c — последняя сделка: [цена, объём]
  if (!Number.isFinite(cents) || cents <= 0 || cents > MAX_SANE_CENTS) throw new Error(`Kraken ${pair}: странная цена ${entry?.c?.[0]}`)
  cache.set(pair, { cents, at: Date.now() })
  return cents
}

/** Сто центов у стейблкоина, запрос у остальных. Отдельной функцией, чтобы «спросить цену у стейблкоина» надо было сделать осознанно. */
export async function rateCentsFor(asset: { stable: boolean; ratePair: string | null; label: string }): Promise<number> {
  if (asset.stable) return 100
  if (!asset.ratePair) throw new Error(`${asset.label}: монета волатильная, но пара для курса не задана`)
  return fetchRateCents(asset.ratePair)
}
