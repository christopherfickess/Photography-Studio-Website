// Tests for tools/setup-cloudflare.mjs against a fake Cloudflare. Run: npm test
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { setUpCloudflare, setUpStripe } from "../setup-cloudflare.mjs";

const DOMAIN = "site.example";

let account;
let messages;
let warnings;
beforeEach(() => {
  account = { zones: [{ id: "zone1", account: { id: "account1" } }], databases: [], senders: [], widgets: [], secrets: null, inboxes: [], created: [] };
  messages = [];
  warnings = [];
});

// Answers like Cloudflare does, and remembers what was created.
async function call(path, body) {
  const url = new URL(path, "https://fake");
  if (body) account.created.push(url.pathname);
  if (url.pathname === "/zones") return account.zones;
  if (url.pathname.endsWith("/d1/database")) {
    if (!body) return account.databases;
    account.databases.push(body);
    return body;
  }
  if (url.pathname.endsWith("/email/sending/subdomains")) {
    if (!body) return account.senders;
    const sender = { ...body, enabled: true };
    account.senders.push(sender);
    return sender;
  }
  if (url.pathname.endsWith("/email/routing/addresses")) {
    if (!body) return account.inboxes;
    const inbox = { ...body, verified: null };
    account.inboxes.push(inbox);
    return inbox;
  }
  if (url.pathname.includes("/challenges/widgets")) {
    if (body) {
      account.widgets.push({ ...body, sitekey: "site-key" });
      return { sitekey: "site-key", secret: "bot-secret" };
    }
    return url.pathname.endsWith("/site-key") ? { sitekey: "site-key", secret: "bot-secret" } : account.widgets;
  }
  if (url.pathname.endsWith("/workers/scripts/site/secrets")) {
    if (account.secrets) return account.secrets;
    throw Object.assign(new Error("not found"), { status: 404 });
  }
  throw new Error(`Unexpected call: ${path}`);
}
const run = (options) =>
  setUpCloudflare({ call, domain: DOMAIN, host: `studio.${DOMAIN}`, worker: "site", database: "site-db", inbox: "owner@inbox.example", log: (text) => messages.push(text), warn: (text) => warnings.push(text), ...options });

const botCheck = { sitekey: "site-key", secret: "bot-secret" };

test("setup: a new account gets everything, and a second run changes nothing", async () => {
  assert.deepEqual(await run(), { accountId: "account1", siteSecrets: [], botCheck });
  assert.deepEqual(account.widgets[0].domains, [`studio.${DOMAIN}`]);
  assert.deepEqual(account.databases, [{ name: "site-db" }]);
  assert.equal(account.senders[0].name, DOMAIN);
  assert.equal(account.inboxes.length, 1);
  assert.match(warnings.join(), /One click left/);

  account.created = [];
  warnings = [];
  account.inboxes[0].verified = "2026-12-24";
  account.secrets = [{ name: "MANAGE_SECRET" }];
  assert.deepEqual(await run(), { accountId: "account1", siteSecrets: ["MANAGE_SECRET"], botCheck });
  assert.deepEqual(account.created, []);
  assert.deepEqual(warnings, []);
});

test("setup: missing secrets and email problems warn but don't stop the deploy", async () => {
  const failingEmail = (path, body) => (path.includes("/email/") ? Promise.reject(new Error("no permission")) : call(path, body));
  assert.equal((await run({ call: failingEmail })).accountId, "account1");
  assert.equal(warnings.length, 2);

  warnings = [];
  assert.equal((await run({ inbox: undefined })).accountId, "account1");
  assert.match(warnings.join(), /CONTACT_TO/);
});

test("setup: a token that can't see the domain stops the run", async () => {
  account.zones = [];
  await assert.rejects(run(), /can't see site\.example/);
});

test("setup: a token without the database permission stops the run and says what to add", async () => {
  const noDatabase = (path, body) => (path.includes("/d1/") ? Promise.reject(new Error("Authentication error")) : call(path, body));
  await assert.rejects(run({ call: noDatabase }), /D1 > Edit.*Authentication error/);
});

test("setup: if the site's secrets can't be read, the run stops instead of replacing them", async () => {
  const noList = (path, body) => (path.endsWith("/secrets") ? Promise.reject(Object.assign(new Error("server error"), { status: 500 })) : call(path, body));
  await assert.rejects(run({ call: noList }), /server error/);
});

test("setup: a token without the Turnstile permission only warns", async () => {
  const noTurnstile = (path, body) => (path.includes("/challenges/") ? Promise.reject(new Error("Authentication error")) : call(path, body));
  assert.deepEqual(await run({ call: noTurnstile }), { accountId: "account1", siteSecrets: [], botCheck: undefined });
  assert.match(warnings.join(), /Turnstile > Edit/);
});

test("setup: the inbox address and the bot check's secret are never printed", async () => {
  await run();
  assert.doesNotMatch([...messages, ...warnings].join(), /owner@|bot-secret/);
});

test("stripe: the endpoint is made once, and replaced only if its secret was lost", async () => {
  let endpoints = [{ id: "other", url: "https://other.example/api/stripe-webhook" }];
  const changes = [];
  const stripe = async (method, path, fields) => {
    if (method === "GET") return { data: endpoints };
    changes.push(`${method} ${path}`);
    if (method === "DELETE") return (endpoints = endpoints.filter((endpoint) => !path.endsWith(endpoint.id)));
    endpoints.push({ id: `we_${changes.length}`, url: Object.fromEntries(fields).url });
    return { secret: `signing-${changes.length}` };
  };
  const setUp = (siteHasSecret) => setUpStripe({ call: stripe, host: "studio.example", siteHasSecret, log: () => {} });
  assert.equal(await setUp(false), "signing-1");
  assert.equal(await setUp(true), undefined);
  assert.deepEqual(changes, ["POST /webhook_endpoints"]);
  assert.equal(await setUp(false), "signing-3");
  assert.deepEqual(changes.slice(1), ["DELETE /webhook_endpoints/we_1", "POST /webhook_endpoints"]);
  assert.ok(endpoints.some((endpoint) => endpoint.id === "other"), "other endpoints are left alone");
});
