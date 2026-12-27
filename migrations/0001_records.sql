-- Everything the booking code stores: bookings, date holds, payments seen and page counts (worker/store.mjs).
CREATE TABLE records (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1
) WITHOUT ROWID;
