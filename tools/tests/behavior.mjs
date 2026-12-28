// The gallery and the manage page in a real browser, served with the site's real headers.
// Run `npm run build` first. API calls are answered by tools/quality/serve.mjs or mocked per test.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";

const PORT = 4521, BASE = `http://localhost:${PORT}`;
const srv = spawn(process.execPath, ["tools/quality/serve.mjs"], { env: { ...process.env, PORT: String(PORT) }, stdio: "ignore" });
const stop = () => srv.kill();
process.on("exit", stop);
for (let i = 0; ; i++) { try { if ((await fetch(BASE + "/")).ok) break; } catch {} if (i > 60) throw new Error("server did not start"); await new Promise((r) => setTimeout(r, 250)); }

const ok = (m) => console.log("ok " + m);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });
// Every test gets a fresh context, fails on any console or page error, and keeps third-party requests off the network.
async function open(path, { mock, reducedMotion = "no-preference", scheme = "light" } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion, colorScheme: scheme });
  await ctx.route(/^https?:\/\/(?!localhost)/, (r) => r.abort());
  if (mock) await mock(ctx);
  const page = await ctx.newPage(); const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource|net::ERR/.test(m.text()) && errors.push(m.text()));
  await page.goto(BASE + path, { waitUntil: "load" });
  return { page, ctx, errors, done: async () => { assert.deepEqual(errors, [], `${path}: ${errors.join(" | ")}`); await ctx.close(); } };
}
try {
  {
    const t = await open("/");
    const { page } = t;
    await page.waitForSelector("fx-gallery img", { timeout: 15000 });
    assert.ok((await page.locator("fx-gallery img").count()) >= 3, "the gallery shows photos");
    for (const alt of await page.$$eval("fx-gallery img", (is) => is.map((i) => i.alt))) assert.ok(alt && alt.length > 3, "every gallery photo has alt text");
    await page.locator("fx-gallery img").first().click();
    await page.waitForSelector("dialog.lightbox[open]");
    await page.keyboard.press("Escape");
    await page.waitForFunction(() => !document.querySelector("dialog.lightbox")?.open);
    await t.done(); ok("gallery: photos have alt text and open and close in the viewer");
  }
  const manageMock = (state) => async (ctx) => {
    await ctx.route("**/api/manage**", (r) => {
      const req = r.request();
      if (req.method() === "GET") return r.fulfill({ status: state.get ?? 200, contentType: "application/json", body: JSON.stringify(state.view ?? { date: "2099-02-02", package: "Half day", deposit: 150, balance: 450, balancePaid: false, canRefund: true, paidOnline: true, refundFullDays: 14 }) });
      state.posted = JSON.parse(req.postData() || "{}");
      return r.fulfill({ status: state.post ?? 200, contentType: "application/json", body: JSON.stringify(state.reply ?? { ok: true, refunded: true, date: state.posted.newDate }) });
    });
  };
  {
    const st = {}; const t = await open("/manage/?d=2099-02-02&t=abc", { mock: manageMock(st) });
    const { page } = t;
    await page.waitForSelector("#manage-actions:not([hidden])");
    assert.match(await page.textContent("#manage-summary"), /Half day on 2099-02-02/);
    await page.click("#manage-move");
    assert.match(await page.textContent("#manage-msg"), /Choose a new date/, "changing with no date asks for one");
    assert.equal(st.posted, undefined, "and sends nothing");
    await page.fill("#manage-date", "2099-03-03"); await page.click("#manage-move");
    await page.waitForFunction(() => /Done/.test(document.querySelector("#manage-msg").textContent));
    assert.equal(st.posted.action, "reschedule"); assert.equal(st.posted.newDate, "2099-03-03");
    assert.equal(await page.isHidden("#manage-actions"), true, "the buttons go away once it has moved");
    await t.done(); ok("manage page: changing the date needs a date, sends it, and confirms");
  }
  {
    const st = { post: 409, reply: { error: "That date is no longer available." } }; const t = await open("/manage/?d=2099-02-02&t=abc", { mock: manageMock(st) });
    await t.page.waitForSelector("#manage-actions:not([hidden])"); await t.page.fill("#manage-date", "2099-03-03"); await t.page.click("#manage-move");
    await t.page.waitForFunction(() => document.querySelector("#manage-msg").textContent.length > 0);
    assert.equal(await t.page.isVisible("#manage-actions"), true, "a refused change leaves the buttons so they can try another date");
    assert.ok((await t.page.textContent("#manage-msg")).length > 5, "and says something");
    await t.done(); ok("manage page: a refused change shows a message and keeps the buttons");
  }
  for (const [canRefund, paidOnline, dlg, say] of [[true, true, /refunded in full/, /refunded/], [false, true, /keeps the deposit/, /^Cancelled\.$/], [false, false, /^Cancel this session\?\s*$/, /^Cancelled\.$/]]) {
    const st = { view: { date: "2099-02-02", package: "Half day", deposit: 150, balance: 450, balancePaid: false, canRefund, paidOnline, refundFullDays: 14 }, reply: { ok: true, refunded: canRefund } };
    const t = await open("/manage/?d=2099-02-02&t=abc", { mock: manageMock(st) });
    const { page } = t; let message = "";
    page.on("dialog", async (d) => { message = d.message(); await d.dismiss(); });
    await page.waitForSelector("#manage-actions:not([hidden])"); await page.click("#manage-cancel");
    assert.match(message, dlg, "the confirmation states the refund rule"); assert.equal(st.posted, undefined, "declining the confirmation sends nothing");
    page.removeAllListeners("dialog"); page.on("dialog", (d) => d.accept());
    await page.click("#manage-cancel"); await page.waitForFunction(() => /Cancelled/.test(document.querySelector("#manage-msg").textContent));
    assert.equal(st.posted.action, "cancel"); assert.match(await page.textContent("#manage-msg"), say);
    await t.done();
  }
  ok("manage page: cancelling asks first with the right refund rule, does nothing if declined, and reports refunded or kept deposit");
  {
    const t = await open("/manage/?d=2099-02-02&t=bad", { mock: manageMock({ get: 404, view: { error: "not-found" } }) });
    await t.page.waitForFunction(() => /not valid/.test(document.querySelector("#manage-summary").textContent));
    assert.equal(await t.page.isHidden("#manage-actions"), true, "a bad link shows no buttons");
    await t.done(); ok("manage page: a bad link says so and shows no buttons");
  }
} finally { await browser.close(); stop(); }
console.log("behaviour checks passed");
