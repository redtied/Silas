// Pro contracts: the license, purchase and the talk with our Worker. Separate from ipc.ts: the Worker reads this same file (pass 2),
// and dragging forty kilobytes of browser types into it is pointless.

// ---------- license (checked ONLY in main, the page gets a ready conclusion)
export interface LicenseState {
  status: 'free' | 'pro' | 'expired' // expired: the key is real and ours, but the term ended: Pro went dark, the data is in place
  until: number | null // ms: until when it is valid (pro) or was valid (expired)
  hasCheck: boolean // false: the build has no public key: we show "Free" and do not pretend to verify
  strangeDate: boolean // the computer clock went back relative to the last seen date. Only say so, do not touch access
}
// Key entry error codes; the texts are in the dictionary (pro.err.*). 'source' means a call not from our page, 'nostore' means no system encryption
export type KeyInputError = 'unchecked' | 'format' | 'caption' | 'version' | 'number' | 'term' | 'source' | 'nostore'
export type KeyInputResult = { ok: true; until: number } | { error: KeyInputError; until?: number }

// ---------- purchase
// The prices and the coin list are sent by the Worker: you can change a price or enable a network without a new browser build.
export interface ProPlan { id: string; days: number; cents: number } // USD cents
export interface PaymentMethod { asset: string; network: string; signature: string; networkId: string } // the label "USDT", the network "TRON (TRC-20)"
export interface PurchaseMenu { plans: ProPlan[]; methods: PaymentMethod[] }

export type OrderStatus =
  | 'zhdet' // waiting for the transfer
  | 'oplachena' // the money arrived and was identified; the key will be signed by the owner at their end (rule 1: only the signer issues a key)
  | 'vydana' // the key lies on issue
  | 'prosrochena' // a day passed, the amount is freed
  | 'cancelled'

// What the screen shows. The order id is NOT here: it is a bearer pass to the key and is not shared with the page.
export interface ProOrder {
  asset: string; network: string; signature: string; networkId: string
  address: string
  sum: string // The EXACT amount as a string, as the Worker sent it: we never turn it into a number (in a double 10.23 is not equal to 10.23)
  days: number
  until: number // ms: the order's lifetime
  status: OrderStatus
  qr: string[] // the address QR matrix as rows of 0 and 1: drawn by the page, computed by main locally, nothing goes out
  throughProxy: boolean // this order's requests go through the profile proxy
  keyError?: KeyInputError // the key was received but did not fit (for example the number was changed in time)
}
// Purchase errors. connection means no Worker address was reachable; this is NOT a browser breakage and does not touch an already issued key.
export type PurchaseError = 'unconfigured' | 'connection' | 'tooOften' | 'taken' | 'refusal' | 'profil' | 'source'
export interface PurchaseState { configuredOk: boolean; purchaseOrder: ProOrder | null; error?: PurchaseError }

// ---------- Worker: request and response bodies (all requests are POST, everything in the body; the address holds only a path)
export const ROUTE = { menu: '/v1/menu', create: '/v1/zayavka', state: '/v1/state', cancel: '/v1/cancel' } as const
export interface CreateRequest { asset: string; network: string; plan: string; acc: string } // acc is the number hash (hex, 32 characters), NOT the number
export interface OrderReply {
  id: string // random 128+ bits: the order is identified by it, not by the number
  asset: string; network: string; signature: string; networkId: string
  address: string; sum: string; days: number; until: number
  status: OrderStatus
  key?: string // only with the status issued
}
export interface ReplyError { error: 'tooOften' | 'taken' | 'refusal' | 'none' }
