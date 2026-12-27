// A booking from start to finish: a real browser against the real Worker and a throwaway local database.
// Stripe and Resend are played by a small server here. Nothing leaves this machine.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

const PORT = 4524, BASE = `http://localhost:${PORT}`, SERVICES = "http://localhost:4525";
const SIGNING_SECRET = "pretend-signing-secret";
const folder = mkdtempSync(join(tmpdir(), "booking-"));
const wrangler = "node_modules/wrangler/bin/wrangler.js";
const migrated = spawnSync(process.execPath, [wrangler, "d1", "migrations", "apply", "DB", "--local", "--persist-to", folder], { encoding: "utf8" });
assert.equal(migrated.status, 0, migrated.stderr);

const clientMails = [];
let checkout;
const services = createServer((request, response) => {
  let body = "";
  request.on("data", (part) => (body += part)).on("end", () => {
    response.setHeader("content-type", "application/json");
    if (request.url === "/emails") { clientMails.push(JSON.parse(body)); return response.end("{}"); }
    if (request.url === "/refunds") return response.end("{}");
    checkout = new URLSearchParams(body);
    response.end(JSON.stringify({ id: "cs_1", url: checkout.get("success_url") }));
  });
}).listen(4525);

const settings = { CONTACT_TO: "owner@example.com", RESEND_API_KEY: "test", RESEND_URL: `${SERVICES}/emails`, STRIPE_URL: SERVICES, STRIPE_SECRET_KEY: "sk_test_pretend", STRIPE_WEBHOOK_SECRET: SIGNING_SECRET, MANAGE_SECRET: "pretend-manage-secret" };
const server = spawn(process.execPath, [wrangler, "dev", "--port", String(PORT), "--host", `localhost:${PORT}`, "--upstream-protocol", "http", "--persist-to", folder, "--show-interactive-dev-session=false", ...Object.entries(settings).flatMap(([name, value]) => ["--var", `${name}:${value}`])], { stdio: ["ignore", "pipe", "pipe"] });
let log = ""; // wrangler writes the owner's emails here instead of sending them
server.stdout.on("data", (part) => (log += part));
server.stderr.on("data", (part) => (log += part));
process.on("exit", () => { server.kill(); rmSync(folder, { recursive: true, force: true }); });
for (let i = 0; ; i++) { try { if ((await fetch(`${BASE}/api/availability`)).ok) break; } catch {} if (i > 120) throw new Error(`wrangler dev did not start\n${log}`); await new Promise((r) => setTimeout(r, 500)); }

const ok = (message) => console.log("ok " + message);
async function until(what, ready) {
  for (let i = 0; i < 50; i++) { if (ready()) return; await new Promise((r) => setTimeout(r, 100)); }
  throw new Error(`Timed out waiting for ${what}\n${log}`);
}
const day = new Date(Date.now() + 20 * 864e5);
const date = day.toISOString().slice(0, 10);
const later = new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10);

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });
try {
  {
    const [home, editor, missing] = await Promise.all(["/", "/admin/", "/nothing-here/"].map((path) => fetch(BASE + path)));
    assert.match(home.headers.get("content-security-policy"), /script-src 'self';/);
    assert.match(editor.headers.get("content-security-policy"), /'unsafe-eval'/);
    assert.equal(editor.headers.get("content-security-policy").match(/default-src/g).length, 1, "the editor has one policy, not two");
    assert.equal(missing.status, 404);
    assert.match(await missing.text(), /Page not found/);
    ok("pages carry the security headers, and a wrong address gets the 404 page");
  }

  const page = await browser.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const fill = async (email) => {
    await page.goto(`${BASE}/#contact`);
    await page.waitForSelector("text=Reserve date with deposit");
    await page.fill("#name", "Pat Lee");
    await page.fill("#email", email);
    await page.selectOption("#session", "Half day");
    await page.fill("#date", date);
    await page.fill("#message", "A walk by the lake");
  };

  await fill("pat@example.com");
  await Promise.all([page.waitForURL("**/thanks/"), page.click("text=Send request")]);
  await until("the owner's email", () => log.includes("New request: Pat Lee"));
  assert.equal(clientMails.shift().subject, "We received your request");
  ok("a request reaches the owner and the client");

  await fill("pat@example.com");
  await Promise.all([page.waitForURL("**/thanks/?paid=1"), page.click("text=Reserve date with deposit")]);
  assert.equal(checkout.get("line_items[0][price_data][unit_amount]"), "15000");
  const unavailable = async () => (await (await fetch(`${BASE}/api/availability`)).json()).unavailable;
  assert.ok((await unavailable()).includes(date));
  ok("a deposit starts at Stripe and holds the date");

  const metadata = Object.fromEntries([...checkout].filter(([name]) => name.startsWith("metadata[")).map(([name, value]) => [name.slice(9, -1), value]));
  const notice = JSON.stringify({ id: "evt_1", type: "checkout.session.completed", data: { object: { payment_intent: "pi_1", customer_details: { email: "pat@example.com" }, metadata } } });
  const seconds = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", SIGNING_SECRET).update(`${seconds}.${notice}`).digest("hex");
  const notify = (value) => fetch(`${BASE}/api/stripe-webhook`, { method: "POST", headers: { "stripe-signature": `t=${seconds},v1=${value}` }, body: notice });
  assert.equal((await notify("00")).status, 400);
  assert.equal((await notify(signature)).status, 200);
  const confirmation = clientMails.shift();
  assert.match(confirmation.subject, /Your date is booked/);
  assert.equal(confirmation.attachments[0].filename, "session.ics");
  await until("the owner's email", () => log.includes("Deposit paid: Pat Lee"));
  ok("Stripe's signed notice books the date and emails both, and a forged one is refused");

  const link = new URL(confirmation.text.match(/http\S+\/manage\/\S+/)[0]);
  await page.goto(BASE + link.pathname + link.search);
  await page.fill("#manage-date", later);
  await page.click("#manage-move");
  await page.locator("#manage-msg", { hasText: later }).waitFor();
  assert.deepEqual((await unavailable()).filter((taken) => [date, later].includes(taken)), [later]);
  ok("the link in the email moves the booking");

  assert.deepEqual(errors, []);

  const withoutScripts = await browser.newPage({ javaScriptEnabled: false });
  await withoutScripts.goto(BASE);
  await withoutScripts.fill("#name", "Sam");
  await withoutScripts.fill("#email", "sam@example.com");
  await withoutScripts.fill("#message", "No scripts here");
  await Promise.all([withoutScripts.waitForURL("**/thanks/"), withoutScripts.click("text=Send request")]);
  await until("the owner's email", () => log.includes("New request: Sam"));
  ok("the form works with scripts off");
} finally {
  await browser.close();
  services.close();
  server.kill();
}
console.log("booking checks passed");
process.exit(0);
