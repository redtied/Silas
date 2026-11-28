/**
 * Какие сканеры поднимать. Собирается из конфига монет, а не руками: список включённых сетей и список сканеров не должны иметь
 * шанса разойтись. Перенос chains/index.ts из Ember (на старте — только tron и evm).
 */
import { enabledDepositAssets, walletAddress, type DepositAsset, type Env } from '../monety'
import { btcWatcher } from './btc'
import { evmWatcher } from './evm'
import { solanaWatcher } from './solana'
import { tronWatcher } from './tron'
import type { ChainWatcher, Log } from './types'

export type { ChainPoll, ChainTransfer, ChainWatcher, Log } from './types'

export function buildWatchers(env: Env, log: Log): ChainWatcher[] {
  const byNetwork = new Map<string, DepositAsset[]>()
  for (const asset of enabledDepositAssets(env)) { const list = byNetwork.get(asset.network); if (list) list.push(asset); else byNetwork.set(asset.network, [asset]) }

  const watchers: ChainWatcher[] = []
  for (const [network, assets] of byNetwork) {
    // Все монеты одной сети обязаны приходить на один адрес: два адреса означали бы, что половину переводов сканер не видит
    const envs = new Set(assets.map((a) => a.addressEnv))
    if (envs.size !== 1) throw new Error(`Сеть ${network}: монеты ссылаются на разные адреса (${[...envs].join(', ')})`)
    const address = walletAddress(assets[0], env)
    if (assets[0].family === 'tron') watchers.push(tronWatcher(assets, address, env, log))
    else if (assets[0].family === 'solana') watchers.push(solanaWatcher(assets, address, env, log))
    else if (assets[0].family === 'btc') watchers.push(btcWatcher(assets, address, env, log))
    else watchers.push(evmWatcher(network, assets, address, env, log))
  }
  return watchers
}
