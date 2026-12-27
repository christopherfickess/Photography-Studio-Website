// Every address of the server code (worker/index.mjs) against a real local D1 database, with Stripe, Resend and the
// map services answered here: methods, origins, rate limits, tokens, signatures and status codes.
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { getPlatformProxy } from "wrangler";
import { catalog } from "../../worker/catalog.mjs";
import worker from "../../worker/index.mjs";
import { d1Store } from "../../worker/store.mjs";
import { update } from "../../worker/studio.mjs";

catalog.packages = { "Half day": { amount: 600, deposit: 150 } };
Object.assign(catalog.booking, { minLeadDays: 7, closedWeekdays: [], blockedDates: [], refundFullDays: 14, slots: [] });

const SITE = "https://studio.example";
const folder = mkdtempSync(join(tmpdir(), "worker-"));
const realFetch = globalThis.fetch;
let platform;
let env;
let ownerMails;
let clientMails;

before(async () => {
  platform = await getPlatformProxy({ persist: { path: folder }, remoteBindings: false });
  await platform.env.DB.exec(readFileSync("migrations/0001_records.sql", "utf8").replace(/^--.*$/gm, "").replace(/\s+/g, " ").trim());
});
after(async () => {
  globalThis.fetch = realFetch;
  await platform.dispose();
  rmSync(folder, { recursive: true });
});
beforeEach(async () => {
  await platform.env.DB.exec("DELETE FROM records");
  ownerMails = [];
  clientMails = [];
  env = {
    DB: platform.env.DB,
    FORM_RATE_LIMIT: { limit: async () => ({ success: true }) },
    LOOKUP_RATE_LIMIT: { limit: async () => ({ success: true }) },
    CONTACT_EMAIL: { send: async (mail) => void ownerMails.push(mail) },
    CONTACT_TO: "owner@example.com", CONTACT_FROM: "site@example.com", BOOKINGS_FROM: "bookings@example.com",
    STRIPE_URL: "https://stripe.test", RESEND_URL: "https://resend.test",
    STRIPE_SECRET_KEY: "sk_test_" + "k".repeat(16), STRIPE_WEBHOOK_SECRET: "signing", RESEND_API_KEY: "resend-key",
    MANAGE_SECRET: "m".repeat(64), STATS_TOKEN: "t".repeat(24), OAUTH_GITHUB_CLIENT_ID: "client-id", OAUTH_GITHUB_CLIENT_SECRET: "client-secret",
  };
  globalThis.fetch = async (url, options) => {
    if (String(url).startsWith(env.RESEND_URL)) { clientMails.push(JSON.parse(options.body)); return Response.json({}); }
    if (String(url).startsWith(env.STRIPE_URL)) return Response.json({ id: "cs_1", url: "https://pay.test/1" });
    if (String(url).includes("nominatim")) return Response.json([{ lat: "36.15", lon: "-95.99", display_name: "Tulsa, OK" }]);
    if (String(url).includes("osrm")) return Response.json({ routes: [{ distance: 105 * 1609.344, duration: 6120 }] });
    throw new Error(`Unexpected call to ${url}`);
  };
});

const call = (path, options) => worker.fetch(new Request(SITE + path, options), env);
const post = (path, body, headers = {}) => call(path, { method: "POST", headers: { origin: SITE, "content-type": "application/json", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
const inThirtyDays = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);

test("unknown addresses, wrong methods and other sites are refused", async () => {
  assert.equal((await call("/api/nothing")).status, 404);
  assert.equal((await call("/api/constructor")).status, 404);
  for (const path of ["/api/request", "/api/checkout", "/api/client-error", "/api/collect", "/api/stripe-webhook"]) assert.equal((await call(path)).status, 405, path);
  assert.equal((await post("/api/availability", {})).status, 405);
  for (const path of ["/api/request", "/api/checkout", "/api/client-error", "/api/collect", "/api/manage"]) assert.equal((await post(path, {}, { origin: "https://evil.example" })).status, 403, path);
});

test("a visitor over the rate limit is refused", async () => {
  const seen = [];
  env.FORM_RATE_LIMIT = env.LOOKUP_RATE_LIMIT = { limit: async ({ key }) => (seen.push(key), { success: false }) };
  const visitor = { "cf-connecting-ip": "203.0.113.9" };
  for (const path of ["/api/request", "/api/checkout", "/api/manage"]) assert.equal((await post(path, {}, visitor)).status, 429, path);
  assert.equal((await call("/api/travel-quote?to=Tulsa", { headers: visitor })).status, 429);
  assert.equal((await post("/api/client-error", { message: "x" }, visitor)).status, 204);
  assert.deepEqual([...new Set(seen)], ["203.0.113.9"]);
  assert.equal(ownerMails.length, 0);
});

test("a request reaches the owner and the client", async () => {
  assert.equal((await post("/api/request", { name: "Pat", email: "pat@x.co", message: "Hello" })).status, 200);
  assert.equal(ownerMails[0].to, "owner@example.com");
  assert.equal(ownerMails[0].replyTo, "pat@x.co");
  assert.deepEqual(clientMails[0].to, ["pat@x.co"]);
  assert.equal((await post("/api/request", "nope")).status, 400);
  assert.equal((await post("/api/request", { name: "", email: "" })).status, 400);
});

test("the form works without the page's script", async () => {
  const form = (fields) => post("/api/request", new URLSearchParams(fields).toString(), { "content-type": "application/x-www-form-urlencoded" });
  const sent = await form({ name: "Pat", email: "pat@x.co", message: "Hello", session: "Half day" });
  assert.equal(sent.status, 303);
  assert.equal(sent.headers.get("location"), "/thanks/");
  assert.match(ownerMails[0].text, /Session: Half day/);
  const refused = await form({ name: "Pat" });
  assert.equal(refused.status, 400);
  assert.match(await refused.text(), /Go back/);
});

test("a deposit is paid once, and the client can manage the booking", async () => {
  const booking = { kind: "session", name: "Pat", email: "pat@x.co", package: "Half day", date: inThirtyDays, message: "" };
  assert.equal((await post("/api/checkout", booking)).status, 200);
  assert.equal((await post("/api/checkout", { ...booking, email: "sam@x.co" })).status, 409, "the date is held while Pat pays");
  assert.ok((await (await call("/api/availability")).json()).unavailable.includes(inThirtyDays));

  const notify = (id, secret = env.STRIPE_WEBHOOK_SECRET, seconds = Math.floor(Date.now() / 1000), sentBody) => {
    const body = JSON.stringify({ id, type: "checkout.session.completed", data: { object: { payment_intent: "pi_1", customer_details: { email: "pat@x.co" }, metadata: booking } } });
    const signature = createHmac("sha256", secret).update(`${seconds}.${body}`).digest("hex");
    return call("/api/stripe-webhook", { method: "POST", headers: { "stripe-signature": `t=${seconds},v1=${signature}` }, body: sentBody ?? body });
  };
  assert.equal((await notify("evt_1", "wrong")).status, 400);
  assert.equal((await notify("evt_1", undefined, Math.floor(Date.now() / 1000) - 3600)).status, 400, "an old notice can't be replayed");
  assert.equal((await notify("evt_1", undefined, undefined, "{}")).status, 400, "a changed notice is refused");
  assert.equal((await notify("evt_1")).status, 200);
  assert.equal((await notify("evt_1")).status, 200);
  assert.equal(ownerMails.length, 1);
  assert.equal(clientMails.length, 1);

  const link = new URL(clientMails[0].text.match(/https:\S+/)[0]);
  assert.equal(link.origin + link.pathname, `${SITE}/manage/`);
  assert.equal((await (await call(`/api/manage${link.search}`)).json()).balance, 450);
  assert.equal((await call(`/api/manage?d=${inThirtyDays}&t=wrong`)).status, 404);
  assert.equal((await post("/api/manage", { date: inThirtyDays, t: link.searchParams.get("t"), action: "cancel" })).status, 200);
  assert.ok(!(await (await call("/api/availability")).json()).unavailable.includes(inThirtyDays));
});

test("a payment notice that can't be processed answers 500, so Stripe tries again, and alerts the owner", async () => {
  const body = JSON.stringify({ id: "evt_2", type: "checkout.session.completed", data: null });
  const seconds = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", env.STRIPE_WEBHOOK_SECRET).update(`${seconds}.${body}`).digest("hex");
  assert.equal((await call("/api/stripe-webhook", { method: "POST", headers: { "stripe-signature": `t=${seconds},v1=${signature}` }, body })).status, 500);
  assert.match(ownerMails[0].subject, /could not be processed/);
});

test("the daily run reminds a client two days ahead, once, with a link to this site", async () => {
  const date = new Date(Date.now() + 2 * 864e5).toISOString().slice(0, 10);
  await d1Store(env.DB).setJSON("bookings", { [date]: { name: "Pat", email: "pat@x.co", package: "Half day" } });
  await worker.scheduled({}, env);
  await worker.scheduled({}, env);
  assert.equal(clientMails.length, 1);
  assert.ok(clientMails[0].text.includes(`${catalog.origin}/manage/?d=${date}`));
});

test("counts and bookings need the token", async () => {
  await post("/api/collect", { path: "/" }, { "user-agent": "Mozilla/5.0" });
  await post("/api/collect", { path: "/" }, { "user-agent": "Mozilla/5.0", dnt: "1" });
  for (const path of ["/api/stats", "/api/export"]) {
    assert.equal((await call(path)).status, 401);
    assert.equal((await call(path, { headers: { authorization: `Bearer ${"t".repeat(23)}x` } })).status, 401);
  }
  const stats = await (await call("/api/stats?days=100000", { headers: { authorization: `Bearer ${env.STATS_TOKEN}` } })).json();
  assert.equal(stats.totalViews, 1);
  assert.equal(stats.days.length, 90);
  env.STATS_TOKEN = "";
  assert.equal((await call("/api/export", { headers: { authorization: "Bearer " } })).status, 401);
});

test("the setup report never shows a value", async () => {
  assert.equal((await (await call("/api/availability")).json()).setup, undefined);
  const text = await (await call("/api/availability?setup=1")).text();
  assert.equal(JSON.parse(text).setup.stripeMode, "test");
  for (const name of ["STRIPE_SECRET_KEY", "RESEND_API_KEY", "MANAGE_SECRET", "STATS_TOKEN", "CONTACT_TO"]) assert.ok(!text.includes(env[name]), name);
});

test("browser errors are checked and reported to the owner", async () => {
  const browser = { "user-agent": "Mozilla/5.0" };
  assert.equal((await post("/api/client-error", "x".repeat(4001), browser)).status, 413);
  assert.equal((await post("/api/client-error", "{bad", browser)).status, 400);
  assert.equal((await post("/api/client-error", { message: "boom", source: "/a.js" }, browser)).status, 204);
  assert.match(ownerMails[0].subject, /Browser error/);
});

test("travel quotes are worked out here, and can be switched off", async () => {
  assert.equal((await call("/api/travel-quote?to=ab")).status, 422);
  assert.equal((await call("/api/travel-quote?to=Tulsa")).status, 200);
  const { travel } = catalog.booking;
  catalog.booking.travel = { ...travel, enabled: false };
  assert.equal((await call("/api/travel-quote?to=Tulsa")).status, 404);
  catalog.booking.travel = travel;
});

test("the editor's sign-in starts at GitHub, and a forged answer gets no token", async () => {
  const start = await call("/api/oauth/auth?provider=github", { redirect: "manual" });
  assert.equal(start.status, 302);
  assert.equal(new URL(start.headers.get("location")).searchParams.get("redirect_uri"), `${SITE}/api/oauth/callback`);
  const page = await (await call("/api/oauth/callback?code=abc&state=forged")).text();
  assert.match(page, /authorization:github:error/);
});

test("the store loses no change when many arrive at once", async () => {
  const store = d1Store(env.DB);
  await Promise.all(Array.from({ length: 6 }, (_, index) => update(store, "counts", (counts) => ({ ...counts, [index]: true }))));
  assert.equal(Object.keys(await store.get("counts")).length, 6);
  const { etag } = await store.getWithMetadata("counts");
  assert.equal((await store.setJSON("counts", {}, { onlyIfNew: true })).modified, false);
  assert.equal((await store.setJSON("counts", {}, { onlyIfMatch: etag - 1 })).modified, false);
  assert.equal((await store.setJSON("counts", {}, { onlyIfMatch: etag })).modified, true);
  assert.equal(await store.get("nothing"), null);
});
