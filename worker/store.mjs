// Keeps bookings, date holds and page counts in Cloudflare's D1 database, as JSON under a key.
// Every write gives the row a new version. A conditional write changes nothing if someone else wrote
// first, which is how studio.mjs keeps two people from booking the same date (see update() there).
export function d1Store(database) {
  const read = (key) => database.prepare("SELECT value, version FROM records WHERE key = ?").bind(key).first();
  return {
    async get(key) {
      const row = await read(key);
      return row ? JSON.parse(row.value) : null;
    },
    async getWithMetadata(key) {
      const row = await read(key);
      return row ? { data: JSON.parse(row.value), etag: row.version } : null;
    },
    async setJSON(key, data, { onlyIfNew, onlyIfMatch } = {}) {
      const value = JSON.stringify(data);
      let statement;
      if (onlyIfNew) statement = database.prepare("INSERT INTO records (key, value) VALUES (?, ?) ON CONFLICT (key) DO NOTHING").bind(key, value);
      else if (onlyIfMatch !== undefined) statement = database.prepare("UPDATE records SET value = ?, version = version + 1 WHERE key = ? AND version = ?").bind(value, key, onlyIfMatch);
      else statement = database.prepare("INSERT INTO records (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, version = version + 1").bind(key, value);
      const { meta } = await statement.run();
      return { modified: meta.changes > 0 };
    },
  };
}

// What the booking code needs from outside (worker/studio.mjs). origin is this site's own address, for links in emails.
export const dependencies = (env, origin) => ({ env, origin, store: d1Store(env.DB), fetch: (url, options) => fetch(url, options), now: Date.now() });
