-- База покупки Pro (Cloudflare D1 = SQLite). Применить: npx wrangler d1 execute silas-pay --remote --file=schema.sql
-- Деньги — только целые центы (INTEGER), суммы монет — строкой с точным числом знаков. REAL здесь нет нигде, кроме ведра лимитера.
-- Время — unix-миллисекунды.

-- Заявка: «аккаунт с таким хэшем ждёт перевод 5.37 USDT в TRON до такого-то времени».
CREATE TABLE IF NOT EXISTS zayavka (
  id TEXT PRIMARY KEY,                 -- случайные 128 бит: заявка опознаётся им, а не номером аккаунта
  akk TEXT NOT NULL,                   -- хэш номера аккаунта (hex). Самого номера в базе нет и не было
  razovo TEXT NOT NULL UNIQUE,         -- метка запроса от браузера: повтор того же запроса возвращает ту же заявку
  ip_key TEXT NOT NULL,                -- обезличенный IP (хэш с солью), только для потолка живых заявок
  tarif TEXT NOT NULL,
  dnej INTEGER NOT NULL,               -- дней по тарифу
  cena_cents INTEGER NOT NULL,         -- цена тарифа на момент заявки
  asset TEXT NOT NULL,
  network TEXT NOT NULL,
  address TEXT NOT NULL,               -- адрес, который показали покупателю (снимок на момент заявки)
  amount TEXT NOT NULL,                -- сумма перевода строкой: "5.37". Строкой, потому что сравнение сумм — ядро опознания
  -- ЧТО ПОКАЗАЛИ при создании. У стейблкоина это итог, у волатильной монеты — ориентир. Хранится отдельно: спор «мне показывали
  -- другую сумму» нечем закрыть, если от показанного не осталось следа.
  quoted_rate_cents INTEGER NOT NULL,
  quoted_amount_cents INTEGER NOT NULL,
  -- ЧТО ЗАЧЛИ на самом деле: курс в момент прихода денег (правило 7) и сколько это в центах.
  rate_cents INTEGER,
  amount_cents INTEGER,
  dnej_itog INTEGER,                   -- сколько дней Pro положено по зачтённой сумме
  -- zhdet | oplachena | vydana | prosrochena | otmenena
  status TEXT NOT NULL DEFAULT 'zhdet',
  -- "USDT:TRX:5.37", пока заявка ждёт оплату; NULL у закрытых. Уникальный индекс по нему и есть гарантия, что две живые заявки
  -- не ждут один перевод. NULL в уникальном индексе SQLite разрешён многократно, поэтому закрытые не мешают.
  claim_key TEXT UNIQUE,
  perevod_id INTEGER,                  -- каким переводом закрыта (второй замок, см. kassa.ts)
  tx_id TEXT,
  paid_at INTEGER,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  kluch TEXT,                          -- подписанный ключ Pro: кладёт скрипт выдачи с машины хозяина
  seria TEXT,
  issued_at INTEGER
);
CREATE INDEX IF NOT EXISTS zayavka_status ON zayavka (status, expires_at);
CREATE INDEX IF NOT EXISTS zayavka_akk ON zayavka (akk, status);
CREATE INDEX IF NOT EXISTS zayavka_ip ON zayavka (ip_key, status);
CREATE INDEX IF NOT EXISTS zayavka_summa ON zayavka (asset, network, amount, status);

-- Каждый входящий перевод, который касса увидела в цепи. Пишем ВСЕ, даже не подошедшие ни к одной заявке: перевод с чужой
-- суммой — деньги живого человека, он должен остаться видимым. status = 'unmatched' и есть очередь на разбор руками.
CREATE TABLE IF NOT EXISTS perevod (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tx_id TEXT NOT NULL,
  vout INTEGER NOT NULL DEFAULT 0,     -- индекс перевода ВНУТРИ транзакции
  asset TEXT NOT NULL,
  network TEXT NOT NULL,
  amount TEXT NOT NULL,                -- приведено к знакам опознания
  raw_amount TEXT NOT NULL,            -- как отдала сеть, в её наименьших единицах: для разбора спора
  to_address TEXT,
  confirmations INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL,                 -- время перевода по данным сети
  status TEXT NOT NULL DEFAULT 'unmatched',  -- unmatched | matched
  zayavka_id TEXT,
  seen_at INTEGER NOT NULL,
  -- ПРАВИЛО 3, первый замок от двойного зачёта. vout обязателен: в одной транзакции на наш адрес может прийти несколько
  -- переводов, и без него второй выглядел бы повтором первого.
  UNIQUE (network, tx_id, vout)
);
CREATE INDEX IF NOT EXISTS perevod_status ON perevod (status, at);

-- Докуда дочитана каждая сеть. Смысл значения знает только сканер этой сети, поэтому строка.
CREATE TABLE IF NOT EXISTS kursor (
  network TEXT PRIMARY KEY,
  value TEXT,
  updated_at INTEGER NOT NULL
);

-- Журнал кассы. Без строки «пришло столько, по такому курсу, такой транзакцией» спорный платёж разбирать нечем.
CREATE TABLE IF NOT EXISTS kassa (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,                  -- oplata | vydacha
  zayavka_id TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  meta TEXT NOT NULL                   -- JSON: tx, vout, монета, сеть, сумма, курс, обещанное
);
CREATE INDEX IF NOT EXISTS kassa_zayavka ON kassa (zayavka_id);

-- Ведро ограничителя частоты (rate-limit.ts).
CREATE TABLE IF NOT EXISTS vedro (
  key TEXT PRIMARY KEY,
  tokens REAL NOT NULL,
  ts INTEGER NOT NULL,
  ok INTEGER NOT NULL DEFAULT 1        -- прошёл ли последний запрос: так отказ возвращается из того же UPSERT, что и списание
);
