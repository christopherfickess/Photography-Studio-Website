// Tests of the admin API's rules (worker/admin/) against a real local D1 database.
// The page itself is tested in a browser by admin.mjs.
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { getPlatformProxy } from "wrangler";
import { newRecoveryCodes } from "../../worker/account/recovery.js";
import { PROTECTED_PATHS } from "../../worker/admin/index.js";
import { catalog } from "../../worker/catalog.mjs";
import worker from "../../worker/index.mjs";
import { d1Store } from "../../worker/store.mjs";

catalog.packages = { "Half day": { amount: 600, deposit: 150 } };
Object.assign(catalog.booking, { minLeadDays: 7, closedWeekdays: [], blockedDates: [], refundFullDays: 14, slots: ["Morning"] });

const SITE = "https://studio.example";
const folder = mkdtempSync(join(tmpdir(), "admin-"));
const realFetch = globalThis.fetch;
let platform, env, ownerEmails, clientEmails, refunds, refuseRefunds, background;

before(async () => {
  platform = await getPlatformProxy({ persist: { path: folder }, remoteBindings: false });
  for (const file of readdirSync("migrations").sort()) {
    const statements = readFileSync(join("migrations", file), "utf8").replace(/^--.*$/gm, "").split(";").map((text) => text.trim()).filter(Boolean);
    await platform.env.DB.batch(statements.map((text) => platform.env.DB.prepare(text)));
  }
});
after(async () => {
  globalThis.fetch = realFetch;
  await platform.dispose();
  rmSync(folder, { recursive: true });
});

const cookies = {};
const run = (sql, ...values) => env.DB.prepare(sql).bind(...values).run();
const ctx = { waitUntil: (work) => background.push(work) };
const as = (who) => ({ cookie: cookies[who] ?? "", origin: SITE });
const get = (path, who) => worker.fetch(new Request(`${SITE}/api/account${path}`, { headers: as(who) }), env, ctx);
const post = (path, body, who) => worker.fetch(new Request(`${SITE}/api/account${path}`, { method: "POST", headers: as(who), body: JSON.stringify(body) }), env, ctx);
const form = (path, body, who) => worker.fetch(new Request(`${SITE}/api/${path}`, { method: "POST", headers: { ...as(who), "content-type": "application/json" }, body: JSON.stringify(body) }), env, ctx);
const ask = (fields, who) => form("request", { name: "Pat Lee", email: "Pat@example.com", session: "Half day", date: "", message: "A walk\nby the lake", ...fields }, who);
const answer = async (response, status = 200) => {
  const body = await response.json();
  assert.equal(response.status, status, JSON.stringify(body));
  return body;
};
const admin = async (path, body, status) => answer(await post(`/admin${path}`, body, "owner"), status);
const overview = async () => answer(await get("/admin", "owner"));
const makeAdmin = () => run("INSERT INTO admins (user_id, since) VALUES ('owner', 1)");
const inDays = (count) => new Date(Date.now() + count * 864e5).toISOString().slice(0, 10);
const session = (more) => ({ name: "Pat Lee", email: "pat@example.com", package: "Half day", date: inDays(30), slot: "Morning", location: "The lake", notes: "Two dogs", ...more });
const unavailable = async () => (await (await worker.fetch(new Request(`${SITE}/api/availability`), env)).json()).unavailable;
const paid = (date, more) => d1Store(env.DB).setJSON("bookings", { [date]: { name: "Pat", email: "pat@example.com", package: "Half day", paidAt: 1, reminded: false, pi: "pi_1", notified: true, ...more } }).then(() => d1Store(env.DB).setJSON("booked", [date]));

// Three accounts without a password, which counts as a passkey-only account: the owner, a client whose address is confirmed, and a stranger.
beforeEach(async () => {
  [ownerEmails, clientEmails, refunds, background, refuseRefunds] = [[], [], [], [], false];
  globalThis.fetch = async (url, options) => {
    if (String(url).endsWith("/refunds")) return refuseRefunds ? Response.json({ error: { code: "other" } }, { status: 400 }) : (refunds.push(new URLSearchParams(options.body).get("payment_intent")), Response.json({}));
    if (String(url).startsWith(env.RESEND_URL)) return clientEmails.push(JSON.parse(options.body)), Response.json({ id: "1" });
    throw new Error(`Unexpected call to ${url}`);
  };
  const limit = { limit: async () => ({ success: true }) };
  env = {
    DB: platform.env.DB, ACCOUNT_RATE_LIMIT: limit, FORM_RATE_LIMIT: limit, LOOKUP_RATE_LIMIT: limit,
    CONTACT_EMAIL: { send: async (email) => ownerEmails.push(email) }, CONTACT_TO: "inbox@example.com", CONTACT_FROM: "studio@example.com",
    RESEND_API_KEY: "test", RESEND_URL: "https://resend.example/", ACCOUNT_FROM: "account@example.com", BOOKINGS_FROM: "bookings@example.com",
    STRIPE_URL: "https://stripe.example", STRIPE_SECRET_KEY: "sk_test_x", MANAGE_SECRET: "m".repeat(64),
  };
  for (const table of ["users", "records", "inquiries", "email_sends", "admin_activity", "client_notes", "saved_replies", "reminders"]) await run(`DELETE FROM ${table}`);
  for (const name of ["owner", "pat", "eve"]) {
    await run("INSERT INTO users (id, name, created_at) VALUES (?1, ?1, 1)", name);
    await run("INSERT INTO profiles (user_id, email, confirmed_at) VALUES (?, ?, ?)", name, `${name}@example.com`, name === "eve" ? null : 1);
    const { codes, inserts } = await newRecoveryCodes(env, name);
    await env.DB.batch(inserts);
    cookies[name] = (await post("/recover", { code: codes[0] })).headers.get("set-cookie").split(";")[0];
  }
  await Promise.all(background);
  clientEmails = [];
});

test("to anyone but an admin, every admin action doesn't exist", async () => {
  await makeAdmin();
  assert.ok(PROTECTED_PATHS.length >= 19);
  for (const who of ["nobody", "eve"]) {
    const missing = await answer(await get("/nothing-here", who), 404);
    for (const name of ["GET /api/account/admin", ...PROTECTED_PATHS]) {
      const [method, path] = name.replace("/api/account", "").split(" ");
      assert.deepEqual(await answer(await (method === "GET" ? get(path, who) : post(path, {}, who)), 404), missing, `${name} as ${who}`);
    }
  }
  assert.ok(!("admin" in (await answer(await get("", "eve")))));
  assert.equal((await answer(await get("", "owner"))).admin, true);
});

test("the page and the content editor go to admins only, and stay shut when the database is down", async (context) => {
  await makeAdmin();
  env.ASSETS = { fetch: async (request) => { const { pathname } = new URL(request.url); return pathname.startsWith("/admin") ? new Response(pathname) : new Response("missing", { status: 404 }); } };
  const page = (who, path = "/admin/") => worker.fetch(new Request(`${SITE}${path}`, { headers: as(who) }), env);
  for (const path of ["/admin", "/admin/", "/admin/index.html", "/admin/editor/", "/admin/editor/config.yml"]) {
    for (const who of ["nobody", "eve"]) assert.equal((await page(who, path)).status, 404);
    assert.equal(await (await page("owner", path)).text(), path);
  }
  assert.equal((await page("owner")).headers.get("cache-control"), "private, no-store");
  await run("DELETE FROM admins");
  assert.equal((await page("owner")).status, 404, "a removed admin is out at once");
  context.mock.method(console, "error", () => {});
  env.DB = { prepare: () => { throw new Error("D1_ERROR"); } };
  assert.equal((await page("owner")).status, 404);
});

test("an admin with a password needs the authenticator app too", async () => {
  await makeAdmin();
  await run("INSERT INTO passwords (user_id, hash, changed_at) VALUES ('owner', 'x', 1)");
  assert.deepEqual(await overview(), { state: "needs-two-steps" });
  await admin("/sessions/add", session(), 403);
  await run("INSERT INTO authenticators (user_id, secret, confirmed_at) VALUES ('owner', 'x', 1)");
  assert.equal((await overview()).state, "ok");
});

test("requests are kept in full for the owner, can be marked and deleted, and go after a year", async (context) => {
  await makeAdmin();
  await answer(await ask({ slot: "Morning" }));
  await answer(await ask({ session: "Full day" }, "pat"));
  await answer(await ask({ "bot-field": "x" }));
  let { requests } = await overview();
  assert.deepEqual(requests.map(({ session: wanted, slot, account, email, message, status }) => [wanted, slot, account, email, message, status]), [["Full day", "", "pat", "pat@example.com", "A walk\nby the lake", "new"], ["Half day", "Morning", null, "pat@example.com", "A walk\nby the lake", "new"]]);
  await admin("/requests/mark", { id: requests[0].id, status: "closed" });
  await admin("/requests/mark", { id: requests[0].id, status: "other" }, 400);
  await admin("/requests/delete", { id: requests[1].id });
  await ask({ session: "Old" });
  await run("UPDATE inquiries SET created_at = created_at - 366 * 24 * 3600 WHERE session = 'Old'");
  ({ requests } = await overview());
  assert.deepEqual(requests.map(({ session: wanted, status }) => [wanted, status]), [["Full day", "closed"]]);

  // The email matters more than the copy.
  context.mock.method(console, "error", () => {});
  const { DB } = env;
  env.DB = { prepare: (text) => { if (/inquiries/.test(text)) throw new Error("D1_ERROR"); return DB.prepare(text); }, batch: (list) => DB.batch(list) };
  ownerEmails = [];
  assert.equal((await ask({})).status, 200);
  assert.equal(ownerEmails.length, 1);
});

test("a session added from a request takes the day, tells the client, and has the full price to pay", async () => {
  await makeAdmin();
  await ask({ date: inDays(30) });
  const [{ id }] = (await overview()).requests;
  clientEmails = [];
  assert.deepEqual(await admin("/sessions/add", session({ request: id, tell: true })), { date: inDays(30), told: "sent" });
  const { requests, sessions } = await overview();
  assert.equal(requests[0].status, "booked");
  assert.deepEqual([sessions[0].balance, sessions[0].depositPaid, sessions[0].stage, sessions[0].notes], [600, false, "booked", "Two dogs"]);
  assert.ok((await unavailable()).includes(inDays(30)));
  assert.equal(clientEmails.length, 1);
  assert.equal(clientEmails[0].attachments[0].filename, "session.ics");
  assert.ok(!clientEmails[0].text.includes("Two dogs"), "notes stay with the admins");
  // The client's own link works for it, and never shows the notes.
  const { search } = new URL(clientEmails[0].text.match(/https:\S+/)[0]);
  const view = await answer(await worker.fetch(new Request(`${SITE}/api/manage${search}`), env));
  assert.deepEqual([view.balance, view.paidOnline, JSON.stringify(view).includes("dogs")], [600, false, false]);

  for (const wrong of [{ date: inDays(30) }, { date: inDays(-3) }, { date: "2027-02-31" }, { date: "" }, { name: "" }, { email: "pat" }, { package: "Other" }, { package: "toString" }]) {
    const { field } = await admin("/sessions/add", session({ date: inDays(31), ...wrong }), 400);
    assert.equal(field, Object.keys(wrong)[0], JSON.stringify(wrong));
  }
  await d1Store(env.DB).setJSON("holds", { [inDays(40)]: { expires: Date.now() + 1e6, email: "x@example.com" } });
  assert.match((await admin("/sessions/add", session({ date: inDays(40) }), 400)).error, /paying/);
  assert.equal((await overview()).sessions.length, 1);
});

test("an admin's own day isn't held back by the rules for visitors, and two at once can't share it", async () => {
  await makeAdmin();
  await admin("/days-off/add", { from: inDays(2) });
  const answers = await Promise.all([1, 2].map((number) => post("/admin/sessions/add", session({ date: inDays(2), name: `Client ${number}` }), "owner")));
  assert.deepEqual(answers.map(({ status }) => status).sort(), [200, 400]);
  assert.match((await admin("/sessions/add", session({ date: inDays(2) }), 400)).error, /already/);
});

test("progress, notes and payments can be changed, but not money from Stripe or an old copy of the notes", async () => {
  await makeAdmin();
  const date = inDays(20);
  await admin("/sessions/add", session({ date }));
  await admin("/sessions/update", { date, stage: "editing", notes: "Three dogs", before: "Two dogs", depositPaid: true });
  let [now] = (await overview()).sessions;
  assert.deepEqual([now.stage, now.notes, now.depositPaid, now.balance, now.balancePaid], ["editing", "Three dogs", true, 450, false]);
  assert.equal((await admin("/sessions/update", { date, stage: "delivered", notes: "x", before: "Two dogs" }, 409)).code, "changed");
  await admin("/sessions/update", { date, stage: "gone", notes: "", before: "Three dogs" }, 400);
  await admin("/sessions/update", { date: inDays(21), stage: "booked", notes: "", before: "" }, 404);
  await paid(date);
  await admin("/sessions/update", { date, stage: "delivered", notes: "", before: "", depositPaid: false, balancePaid: true });
  [now] = (await overview()).sessions;
  assert.deepEqual([now.stage, now.online, now.depositPaid, now.balancePaid], ["delivered", true, true, true]);
});

test("moving a session frees the old day, and leaves the client their own one move", async () => {
  await makeAdmin();
  const [from, to] = [inDays(20), inDays(25)];
  await paid(from);
  await admin("/sessions/move", { date: from, to: from }, 400);
  assert.deepEqual(await admin("/sessions/move", { date: from, to, tell: true }), { date: to, told: "sent" });
  assert.deepEqual(await unavailable(), [to]);
  await admin("/sessions/move", { date: from, to: inDays(26) }, 404);
  const { search } = new URL(clientEmails[0].text.match(/https:\S+/)[0]);
  assert.equal((await answer(await worker.fetch(new Request(`${SITE}/api/manage${search}`), env))).rescheduled, false);
  await admin("/sessions/add", session({ date: from }));
  assert.equal((await admin("/sessions/move", { date: from, to }, 400)).field, "to");
  assert.deepEqual(await unavailable(), [from, to]);
});

test("cancelling frees the day, and only refunds when that was asked for and worked", async () => {
  await makeAdmin();
  const date = inDays(20);
  await paid(date, { balancePi: "pi_2", balancePaidAt: 2 });
  refuseRefunds = true;
  await admin("/sessions/cancel", { date, refund: true, tell: true }, 502);
  assert.deepEqual([(await overview()).sessions.length, clientEmails.length], [1, 0]);
  refuseRefunds = false;
  assert.deepEqual(await admin("/sessions/cancel", { date, refund: true, tell: true }), { date, refunded: true, told: "sent" });
  assert.deepEqual(refunds, ["pi_1", "pi_2"]);
  assert.match(clientEmails[0].text, /refunded/);
  assert.deepEqual(await unavailable(), []);
  await paid(date);
  delete env.RESEND_API_KEY;
  assert.deepEqual(await admin("/sessions/cancel", { date, tell: true }), { date, refunded: false, told: "off" });
  assert.equal(refunds.length, 2);
  await admin("/sessions/cancel", { date }, 404);
});

test("days off and the pause switch work at once", async () => {
  await makeAdmin();
  await admin("/days-off/add", { from: inDays(10), until: inDays(12), reason: "Away" });
  assert.deepEqual(await unavailable(), [10, 11, 12].map(inDays));
  const checkout = { kind: "session", name: "Pat", email: "pat@example.com", package: "Half day", date: inDays(11) };
  assert.equal((await answer(await form("checkout", checkout), 409)).error, "blocked");
  for (const [wrong, field] of [[{ from: "" }, "from"], [{ from: inDays(5), until: inDays(4) }, "until"], [{ from: inDays(-9), until: inDays(-8) }, "from"], [{ from: inDays(1), until: inDays(400) }, "until"]]) assert.equal((await admin("/days-off/add", wrong, 400)).field, field);
  await admin("/days-off/remove", { from: inDays(10), until: inDays(12) });
  assert.deepEqual(await unavailable(), []);

  await admin("/pause", { paused: true, message: "Back in spring." });
  const shown = await answer(await worker.fetch(new Request(`${SITE}/api/availability`), env));
  assert.deepEqual([shown.paused, shown.pausedMessage], [true, "Back in spring."]);
  assert.equal((await answer(await ask({}), 409)).error, "paused");
  assert.equal((await answer(await form("checkout", { ...checkout, date: inDays(30) }), 409)).error, "paused");
  const plain = await worker.fetch(new Request(`${SITE}/api/request`, { method: "POST", headers: { origin: SITE }, body: new URLSearchParams({ name: "Pat", email: "pat@example.com", message: "Hi" }) }), env, ctx);
  assert.match(await plain.text(), /aren't taking new bookings/);
  assert.equal(ownerEmails.length, 0);
  await admin("/pause", { paused: false, message: "Back in spring." });
  assert.equal((await ask({})).status, 200);
});

test("a session added by hand gets the reminder with the right amount", async () => {
  await makeAdmin();
  await admin("/sessions/add", session({ date: inDays(2) }));
  await worker.scheduled({}, env);
  assert.match(clientEmails[0].text, /balance of \$600/);
});

test("the activity list says who did what, and keeps no names", async () => {
  await makeAdmin();
  await ask({});
  const [{ id }] = (await overview()).requests;
  await admin("/requests/mark", { id, status: "answered" });
  await admin("/sessions/add", session({ date: inDays(20) }));
  await admin("/sessions/move", { date: inDays(20), to: inDays(21) });
  await admin("/pause", { paused: true });
  const { activity } = await answer(await get("/admin/activity", "owner"));
  assert.deepEqual(activity.map(({ who, action, title }) => [who, action, title]), [["owner", "bookings-paused", null], ["owner", "session-moved", "Pat Lee"], ["owner", "session-added", null], ["owner", "request-answered", "Pat Lee"]]);
  const { results } = await env.DB.prepare("SELECT * FROM admin_activity").all();
  assert.ok(!/Pat|lake/i.test(JSON.stringify(results)));
});

test("notes on a client are private, and go with the client", async () => {
  await makeAdmin();
  await admin("/clients/notes", { email: "pat@example.com", text: "x", version: 0 }, 409);
  await admin("/sessions/add", session({ email: "Pat@Example.com", date: inDays(20) }));
  await admin("/clients/notes", { email: "PAT@example.com", text: "Likes fog", version: 0 });
  const read = async () => (await answer(await get("/admin/client?email=pat%40example.com", "owner"))).notes;
  assert.deepEqual(await read(), { text: "Likes fog", version: 1 });
  await admin("/clients/notes", { email: "pat@example.com", text: "Old copy", version: 0 }, 409);
  assert.ok(!JSON.stringify(await answer(await get("/data", "pat"))).includes("fog"));
  await overview();
  assert.equal((await read()).version, 1, "kept while there is a session");
  await admin("/sessions/cancel", { date: inDays(20) });
  await overview();
  assert.equal((await read()).version, 0);
});

test("a client's download has the requests we hold, and deleting the account deletes them", async () => {
  await makeAdmin();
  await ask({}, "pat");
  await ask({ session: "Someone else's" });
  const { requestsWeReceived } = await answer(await get("/data", "pat"));
  assert.deepEqual(requestsWeReceived.map(({ session: wanted, message }) => [wanted, message]), [["Half day", "A walk\nby the lake"]]);
  await admin("/clients/notes", { email: "pat@example.com", text: "Likes fog", version: 0 });
  await answer(await post("/delete", {}, "pat"));
  const { results } = await env.DB.prepare("SELECT session FROM inquiries").all();
  assert.deepEqual(results.map((row) => row.session), ["Someone else's"]);
  assert.equal((await env.DB.prepare("SELECT COUNT(*) AS count FROM client_notes").first()).count, 0);
});

test("replies and reminders can be added, changed and deleted", async () => {
  await makeAdmin();
  await admin("/replies/save", { name: "Hello", text: "Hi {name}" });
  await admin("/replies/save", { name: "", text: "x" }, 400);
  await admin("/replies/save", { name: "x", text: " " }, 400);
  const [{ id }] = (await overview()).replies;
  await admin("/replies/save", { id, name: "Hello", text: "Dear {name}" });
  assert.equal((await overview()).replies[0].text, "Dear {name}");
  await admin("/replies/delete", { id });
  await admin("/replies/save", { id, name: "Hello", text: "x" }, 404);
  await admin("/reminders/add", { text: "Order prints", day: inDays(3) });
  await admin("/reminders/add", { text: "", day: "" }, 400);
  await admin("/reminders/add", { text: "x", day: "2027-13-01" }, 400);
  const [reminder] = (await overview()).reminders;
  await admin("/reminders/tick", { id: reminder.id, done: true });
  assert.equal((await overview()).reminders[0].done, true);
  await run("UPDATE reminders SET done_at = done_at - 31 * 24 * 3600");
  assert.deepEqual((await overview()).reminders, []);
});

test("visitor counts have every day, and the busiest pages first", async () => {
  await makeAdmin();
  const visit = (path, ref, headers) => worker.fetch(new Request(`${SITE}/api/collect`, { method: "POST", headers: { "user-agent": "Mozilla/5.0", ...headers }, body: JSON.stringify({ path, ref }) }), env, ctx);
  for (const path of ["/", "/privacy/", "/"]) await visit(path, "https://search.example/x");
  await visit("/", "", { dnt: "1" });
  const { days, pages, sources } = await answer(await get("/admin/visitors?days=7", "owner"));
  assert.deepEqual([days.length, days.at(-1), days[0].views], [7, { date: inDays(0), views: 3 }, 0]);
  assert.deepEqual([pages, sources], [[["/", 2], ["/privacy/", 1]], [["search.example", 3]]]);
  assert.equal((await answer(await get("/admin/visitors?days=100000", "owner"))).days.length, 90);
  assert.equal((await overview()).viewsThisWeek, 3);
});
