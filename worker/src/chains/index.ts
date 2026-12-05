/**
 * Which scanners to bring up. Built from the coin config, not by hand: the list of enabled networks and the list of scanners must have
 * no chance to diverge. Carried over from chains/index.ts of a previous project (at start only tron and evm).
 */
import { enabledDepositAssets, walletAddress, type DepositAsset, type Env } from '../coins'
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
    // All coins of one network must arrive at one address: two addresses would mean the scanner does not see half the transfers
    const envs = new Set(assets.map((a) => a.addressEnv))
    if (envs.size !== 1) throw new Error(`Network ${network}: the coins refer to different addresses (${[...envs].join(', ')})`)
    const address = walletAddress(assets[0], env)
    if (assets[0].family === 'tron') watchers.push(tronWatcher(assets, address, env, log))
    else if (assets[0].family === 'solana') watchers.push(solanaWatcher(assets, address, env, log))
    else if (assets[0].family === 'btc') watchers.push(btcWatcher(assets, address, env, log))
    else watchers.push(evmWatcher(network, assets, address, env, log))
  }
  return watchers
}
