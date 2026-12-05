-- The Pro purchase database (Cloudflare D1 = SQLite). Apply: npx wrangler d1 execute silas-pay --remote --file=schema.sql
-- Money is whole cents only (INTEGER), coin amounts are strings with the exact digit count. There is no REAL anywhere except the limiter bucket.
-- Time is unix milliseconds.

-- Order: "the account with this hash awaits a transfer of 5.37 USDT on TRON until such-and-such time".
CREATE TABLE IF NOT EXISTS zayavka (
  id TEXT PRIMARY KEY,                 -- random 128 bits: the order is identified by it, not by the account number
  akk TEXT NOT NULL,                   -- account number hash (hex). The number itself is not in the database and never was
  razovo TEXT NOT NULL UNIQUE,         -- the browser request mark: a repeat of the same request returns the same order
  ip_key TEXT NOT NULL,                -- anonymized IP (a salted hash), only for the ceiling of live orders
  tarif TEXT NOT NULL,
  dnej INTEGER NOT NULL,               -- days per plan
  cena_cents INTEGER NOT NULL,         -- the plan price at the time of the order
  asset TEXT NOT NULL,
  network TEXT NOT NULL,
  address TEXT NOT NULL,               -- the address shown to the buyer (a snapshot at the time of the order)
  amount TEXT NOT NULL,                -- the transfer amount as a string: "5.37". A string, because comparing amounts is the core of identification
  -- WHAT WAS SHOWN at creation. For a stablecoin it is the result, for a volatile coin a guide. Stored separately: a dispute "I was shown
  -- another amount" cannot be closed if no trace of what was shown is left.
  quoted_rate_cents INTEGER NOT NULL,
  quoted_amount_cents INTEGER NOT NULL,
  -- WHAT WAS CREDITED in fact: the rate at the moment the money arrived (rule 7) and how many cents that is.
  rate_cents INTEGER,
  amount_cents INTEGER,
  dnej_itog INTEGER,                   -- how many days of Pro are due for the credited amount
  -- zhdet | oplachena | vydana | prosrochena | otmenena
  status TEXT NOT NULL DEFAULT 'zhdet',
  -- "USDT:TRX:5.37", while the order awaits payment; NULL for closed ones. The unique index on it is the guarantee that two live orders
  -- do not wait for one transfer. NULL is allowed repeatedly in a SQLite unique index, so closed ones do not interfere.
  claim_key TEXT UNIQUE,
  perevod_id INTEGER,                  -- the transfer that closed it (the second lock, see cashier.ts)
  tx_id TEXT,
  paid_at INTEGER,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  kluch TEXT,                          -- the signed Pro key: put by the issue script from the owner's machine
  seria TEXT,
  issued_at INTEGER
);
CREATE INDEX IF NOT EXISTS zayavka_status ON zayavka (status, expires_at);
CREATE INDEX IF NOT EXISTS zayavka_akk ON zayavka (akk, status);
CREATE INDEX IF NOT EXISTS zayavka_ip ON zayavka (ip_key, status);
CREATE INDEX IF NOT EXISTS zayavka_summa ON zayavka (asset, network, amount, status);

-- Every incoming transfer the cashier saw in the chain. We write ALL, even those that fit no order: a transfer with a foreign
-- amount is a living person's money, it must stay visible. status = 'unmatched' is the queue for sorting by hand.
CREATE TABLE IF NOT EXISTS perevod (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tx_id TEXT NOT NULL,
  vout INTEGER NOT NULL DEFAULT 0,     -- the transfer index INSIDE the transaction
  asset TEXT NOT NULL,
  network TEXT NOT NULL,
  amount TEXT NOT NULL,                -- reduced to the identification digits
  raw_amount TEXT NOT NULL,            -- as the network gave it, in its smallest units: for resolving a dispute
  to_address TEXT,
  confirmations INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,                 -- the transfer time according to the network
  status TEXT NOT NULL DEFAULT 'unmatched',  -- unmatched | matched
  zayavka_id TEXT,
  seen_at INTEGER NOT NULL,
  -- RULE 3, the first lock against double crediting. vout is mandatory: one transaction to our address can bring several
  -- transfers, and without it the second would look like a repeat of the first.
  UNIQUE (network, tx_id, vout)
);
CREATE INDEX IF NOT EXISTS perevod_status ON perevod (status, at);

-- How far each network was read. Only the scanner of that network knows the value's meaning, hence a string.
CREATE TABLE IF NOT EXISTS kursor (
  network TEXT PRIMARY KEY,
  value TEXT,
  updated_at INTEGER NOT NULL
);

-- The cashier journal. Without a row "this much came, at this rate, by this transaction" a disputed payment cannot be resolved.
CREATE TABLE IF NOT EXISTS kassa (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,                  -- oplata | vydacha
  zayavka_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  meta TEXT NOT NULL                   -- JSON: tx, vout, coin, network, amount, rate, promised
);
CREATE INDEX IF NOT EXISTS kassa_zayavka ON kassa (zayavka_id);

-- The rate limiter bucket (rate-limit.ts).
CREATE TABLE IF NOT EXISTS vedro (
  key TEXT PRIMARY KEY,
  tokens REAL NOT NULL,
  ts INTEGER NOT NULL,
  ok INTEGER NOT NULL DEFAULT 1        -- whether the last request passed: so the refusal comes back from the same UPSERT as the spend
);
