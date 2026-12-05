/**
 * Reading incoming transfers from a blockchain. Carried over from chains/types.ts of a previous project.
 *
 * ONE SCANNER PER NETWORK FAMILY, not per coin. WHY A CURSOR: asking the chain "what came in three days" is impossible, reading
 * has to be in chunks, remembering where we stopped.
 *
 * RULE 2: the cashier saves transfers, and ONLY THEN moves the cursor. If it dies between the steps the next pass re-reads the stretch,
 * and that is safe: the unique index (network, tx_id, vout) will not let a transfer be recorded twice. The reverse order would lose money.
 */
export type ChainTransfer = {
  txId: string
  /** The transfer index INSIDE a transaction: without it the second transfer of the same transaction would look like a repeat of the first. */
  vout: number
  asset: string
  network: string
  /** The amount in the network's smallest units. */
  raw: bigint
  at: Date
  confirmations: number
  toAddress: string | null
}

export type ChainPoll = {
  transfers: ChainTransfer[]
  /** The new cursor value; only the scanner knows the meaning of the string. null means do not move. */
  cursor: string | null
}

export type ChainWatcher = {
  network: string
  /**
   * TWO OBLIGATIONS OF A SCANNER:
   *  1. Give only transfers that gathered the needed number of confirmations.
   *  2. Do NOT move the cursor past transfers it did not give: everything it decided not to give yet must stay before the cursor,
   *     otherwise the transfer will never be read.
   * Re-reading what was read is normal (the database protects against repeats). Skipping a transfer is not allowed.
   */
  poll(cursor: string | null): Promise<ChainPoll>
}

export type Log = (...parts: unknown[]) => void
