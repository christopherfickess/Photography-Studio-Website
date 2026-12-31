// The admin page from start to finish in a real browser: adding an admin, booking a session from
// a request, following it until the photos are delivered, and closing days. Runs against the real Worker and a
// throwaway local database, and nothing leaves this machine. SHOTS=folder saves screenshots.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright-core";

const PORT = 4528, BASE = `http://localhost:${PORT}`;
const folder = mkdtempSync(join(tmpdir(), "admin-"));
const wrangler = "node_modules/wrangler/bin/wrangler.js";
const migrated = spawnSync(process.execPath, [wrangler, "d1", "migrations", "apply", "DB", "--local", "--persist-to", folder], { encoding: "utf8" });
assert.equal(migrated.status, 0, migrated.stderr);
const until = async (what, check) => {
  for (let i = 0; i < 240; i++) { const found = await check(); if (found) return found; await new Promise((r) => setTimeout(r, 250)); }
  throw new Error(`Waited too long for ${what}`);
};
// Stands in for Resend, which sends the emails to customers.
const clientEmails = [];
const resend = createServer((request, response) => {
  let body = "";
  request.on("data", (part) => (body += part)).on("end", () => { clientEmails.push(JSON.parse(body)); response.setHeader("content-type", "application/json"); response.end('{"id":"1"}'); });
}).listen(4529);
const pinFor = (address) => until(`a PIN for ${address}`, () => clientEmails.find(({ to, subject }) => to[0] === address && subject.includes("is your PIN"))?.subject.slice(0, 6));

const server = spawn(process.execPath, [wrangler, "dev", "--port", String(PORT), "--host", `localhost:${PORT}`, "--upstream-protocol", "http", "--persist-to", folder, "--var", "CONTACT_TO:inbox@example.com", "--var", "MANAGE_SECRET:link-secret", "--var", "RESEND_API_KEY:test", "--var", "RESEND_URL:http://localhost:4529/", "--var", "REPLIES_ON:yes", "--show-interactive-dev-session=false"], { stdio: "ignore" });
process.on("exit", () => { server.kill(); rmSync(folder, { recursive: true, force: true }); });
await until("wrangler dev", async () => { try { return (await fetch(`${BASE}/api/account`)).ok; } catch { return false; } });

const ok = (message) => console.log("ok " + message);
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });
let addresses = 0;

// A person with a browser of their own, signed up with a passkey and a confirmed email address.
async function person(name) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const cdp = await context.newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  // Every request counts towards one visitor's limit of 30 a minute, and this run is faster than any person.
  const newAddress = () => context.setExtraHTTPHeaders({ "cf-connecting-ip": `10.1.0.${++addresses}` });
  await newAddress();
  const heading = (text) => page.locator("main h2", { hasText: text }).first().waitFor();
  const status = (text) => page.locator(".account-status, .form-error, .field-error", { hasText: text }).first().waitFor().catch(async () => { throw new Error(`Expected "${text}", but the page says "${(await page.locator(".account-status, .form-error, .field-error").allTextContents()).join(" ")}"`); });
  const email = `${name.toLowerCase()}@example.com`;
  await page.goto(`${BASE}/account/#sign-up`);
  await page.fill("[name=username]", name);
  await page.fill("[name=email]", email);
  await page.click("[data-action=passkey]");
  await heading("Save your backup codes");
  await page.check("[data-form=saved] input");
  await page.click("[data-form=saved] button");
  await page.fill("[name=code]", await pinFor(email));
  await page.click("[data-form=email-pin] [type=submit]");
  await status("address is confirmed");
  return { page, heading, status, newAddress, close: async () => { assert.deepEqual(errors, []); await context.close(); } };
}
async function shot(page, name, { width = 1280 } = {}) {
  if (!process.env.SHOTS) return;
  await page.setViewportSize({ width, height: 900 });
  await page.screenshot({ path: join(process.env.SHOTS, `${name}.png`), fullPage: true });
  await page.setViewportSize({ width: 1280, height: 900 });
}
const noSidewaysScroll = async (page) => {
  await page.setViewportSize({ width: 390, height: 800 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), "the page fits a phone");
  await page.setViewportSize({ width: 1280, height: 900 });
};
const axeSource = readFileSync("node_modules/axe-core/axe.min.js", "utf8");
async function accessible(page) {
  // A button that lands under the mouse changes color for a moment, and can't be measured then.
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
  await page.evaluate(axeSource);
  const { violations } = await page.evaluate(() => axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }));
  assert.deepEqual(violations.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target).join(", ")}`), []);
}

try {
  const [gwen, pat] = await Promise.all([person("Gwen"), person("Pat")]);
  const { page, heading, status, newAddress } = gwen;
  const look = async (name) => { await accessible(page); await noSidewaysScroll(page); await shot(page, name); await shot(page, `${name}-phone`, { width: 390 }); };
  const inDays = (count) => new Date(Date.now() + count * 864e5).toISOString().slice(0, 10);
  const [asked, moved, off] = [20, 24, 40].map(inDays);
  {
    // To everyone, the page is one that doesn't exist, whether or not they are signed in.
    const open = async ({ request }, path) => { const response = await request.get(BASE + path, { maxRedirects: 0 }); return [response.status(), await response.text(), response.headers()["content-security-policy"]]; };
    const missing = await open(pat.page.context(), "/nothing-here/");
    assert.equal(missing[0], 404);
    assert.ok(missing[2]);
    const stranger = await browser.newContext();
    for (const context of [stranger, pat.page.context(), page.context()]) for (const path of ["/admin", "/admin/", "/admin/index.html", "/admin/editor/", "/admin/editor/config.yml"]) assert.deepEqual(await open(context, path), missing, path);
    await stranger.close();
    // The workflow adds admins by username, however it is capitalised.
    const admins = (action, username) => {
      writeFileSync(join(folder, "event.json"), JSON.stringify({ inputs: { action, username } }));
      return spawnSync(process.execPath, ["tools/admins.mjs", "--local", "--persist-to", folder], { encoding: "utf8", env: { ...process.env, GITHUB_EVENT_PATH: join(folder, "event.json") } });
    };
    for (const wrong of ["nobody-here", "x' OR '1'='1", ""]) assert.equal(admins("add", wrong).status, 1, wrong);
    for (const [action, count] of [["add", 1], ["remove", 0], ["add", 1]]) {
      const { status: exit, stdout, stderr } = admins(action, " gwen ");
      assert.equal(exit, 0, stdout + stderr);
      assert.match(stdout, new RegExp(`Admins now: ${count}`));
      assert.ok(!/gwen/i.test(stdout.replace(/::add-mask::.*/g, "") + stderr), "the log doesn't name the admin");
    }
    const [code, , policy] = await open(page.context(), "/admin/editor/");
    assert.equal(code, 200);
    assert.match(policy, /'unsafe-eval'/);
    assert.equal(policy.match(/default-src/g).length, 1, "the editor has one policy, not two");
    assert.ok(!(await open(page.context(), "/admin/"))[2].includes("unsafe"), "the admin page has the strict one");
    assert.equal((await open(pat.page.context(), "/admin/"))[0], 404);
    await pat.page.goto(`${BASE}/account/`);
    await pat.heading("Hello, Pat");
    assert.equal(await pat.page.locator("text=Admin page").count(), 0);
    await page.goto(`${BASE}/account/`);
    await page.click("text=Admin page");
    await heading("Overview");
    // With nothing in them yet, the tabs say what they are for and what to do first.
    for (const [tab, text] of [["overview", "All caught up"], ["requests", "No requests yet"], ["sessions", "No sessions yet"], ["clients", "No clients yet"], ["calendar", "Nothing is planned"], ["replies", "Ready-made replies"], ["settings", "Days off"], ["search", "Download as a spreadsheet"]]) {
      await page.goto(`${BASE}/admin/#${tab}`);
      await page.locator("main", { hasText: text }).waitFor();
      await accessible(page);
      await noSidewaysScroll(page);
      await shot(page, `empty-${tab}-phone`, { width: 390 });
    }
    ok("only an account added from the repository gets the admin page, and nobody else can see there is one");
  }
  {
    await pat.newAddress();
    await pat.page.goto(`${BASE}/?package=Half%20day#contact`);
    await pat.page.locator("#slot").waitFor();
    await pat.page.fill("#name", "Pat Lee");
    await pat.page.fill("#email", "pat@example.com");
    await pat.page.fill("#date", asked);
    await pat.page.selectOption("#slot", "Golden hour");
    await pat.page.fill("#message", "A walk by the <b>lake</b>");
    await Promise.all([pat.page.waitForURL("**/thanks/**"), pat.page.click("text=Send demo request")]);
    await page.goto(`${BASE}/admin/#replies`);
    await page.click("[data-action=starter-0]");
    await status("Reply saved");
    await look("replies");
    await page.goto(`${BASE}/admin/#requests`);
    await page.locator(".admin-card", { hasText: "A walk by the <b>lake</b>" }).waitFor();
    assert.equal(await page.textContent(".admin-tabs .admin-count"), "1 waiting");
    const card = page.locator(".admin-card", { hasText: "A walk by the" });
    await card.locator(".talk-reply summary").click();
    await page.locator("[data-reply]").selectOption({ label: "First answer" });
    assert.match(await card.locator("textarea").inputValue(), /^Hi Pat,/);
    await look("requests");
    await newAddress();
    // A reply goes out from the page, and what the client writes back shows up under the request.
    await card.locator("textarea").fill("Hi Pat,\n\n<b>gladly</b>.");
    await card.locator(".talk-reply [type=submit]").click();
    await status("Sent to Pat Lee");
    const reply = await until("the reply", () => clientEmails.find(({ subject }) => subject === "Your session request"));
    assert.deepEqual(reply.to, ["pat@example.com"]);
    await card.locator(".talk-entry.is-mine", { hasText: "<b>gladly</b>" }).waitFor();
    assert.equal(await page.locator(".admin-tabs .admin-count").count(), 0);
    const answered = await fetch(`${BASE}/cdn-cgi/local/email?from=pat%40example.com&to=${encodeURIComponent(reply.reply_to)}`, { method: "POST", body: ["From: Pat <pat@example.com>", `To: ${reply.reply_to}`, "Subject: Re: Your session request", "Message-ID: <1@mail.example>", "Content-Type: text/plain; charset=utf-8", "", "How <i>nice</i>!", "", "> gladly"].join("\r\n") });
    assert.ok(answered.ok, await answered.text());
    await page.goto(`${BASE}/admin/`);
    await page.locator(".admin-links li", { hasText: "How <i>nice</i>!" }).locator("a").click();
    await card.locator("text=New reply").waitFor();
    assert.equal(await card.locator(".talk-entry").count(), 2);
    await card.locator(".talk-reply summary").click();
    await look("conversation");
    await pat.newAddress();
    // Pat reads the reply on the account page and answers it there.
    const mine = pat.page.locator(".account-talk").first();
    await pat.page.goto(`${BASE}/account/`);
    await pat.page.locator(".talk-notice a", { hasText: "You have a new reply" }).waitFor();
    assert.ok(!(await mine.locator("textarea").isVisible()));
    await pat.page.click(".talk-notice a");
    await mine.locator(".talk-entry", { hasText: "gladly" }).waitFor();
    await mine.locator("textarea").fill("Tuesday,\n<b>please</b>");
    await accessible(pat.page);
    await noSidewaysScroll(pat.page);
    await shot(pat.page, "account-conversation");
    await shot(pat.page, "account-conversation-phone", { width: 390 });
    await pat.page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await pat.page.waitForTimeout(300);
    assert.match(await mine.locator("textarea").inputValue(), /^Tuesday/, "coming back to the tab keeps what is typed");
    await mine.locator("[type=submit]").click();
    await pat.status("Sent.");
    await mine.locator(".talk-entry.is-mine", { hasText: "<b>please</b>" }).waitFor();
    assert.deepEqual([await mine.locator("textarea").inputValue(), await pat.page.locator(".talk-notice").count()], ["", 0]);
    // The link in the emails opens the conversation, and asks to sign in first if needed.
    await pat.page.goto("about:blank");
    await pat.page.goto(`${BASE}/account/#replies`);
    await mine.locator("textarea").waitFor();
    const elsewhere = await browser.newContext();
    const signedOut = await elsewhere.newPage();
    await signedOut.goto(`${BASE}/account/#replies`);
    await signedOut.locator(".account h2", { hasText: "Sign in" }).waitFor();
    await elsewhere.close();
    await newAddress();
    await page.reload();
    await card.locator(".talk-entry", { hasText: "Tuesday" }).waitFor();
    assert.equal(await card.locator(".talk-entry").count(), 3);
    await page.click("[data-action=answered-0]");
    await status("Marked as answered");
    await page.click("text=Book this session");
    await heading("Add a session");
    assert.deepEqual(await page.locator("[data-form=new-session] :is(input, select, textarea)").evaluateAll((all) => all.slice(0, 7).map(({ value }) => value)), ["Pat Lee", "pat@example.com", "Half day", asked, "Golden hour", "", "A walk by the <b>lake</b>"]);
    await page.fill("[name=location]", "Lake Hefner");
    await look("new-session");
    await page.fill("[name=name]", "");
    await page.click("[data-form=new-session] [type=submit]");
    assert.equal(await page.locator(".field-error").count(), 1);
    await page.fill("[name=name]", "Pat Lee");
    await page.click("[data-form=new-session] [type=submit]");
    await status("Session added. The client got an email.");
    await until("the confirmation", () => clientEmails.find(({ subject }) => subject === `Your session is booked, ${asked}`));
    ok("a request is answered with a saved reply and becomes a session, and the client hears about it");
  }
  {
    await newAddress();
    await page.selectOption("[name=stage]", "editing");
    await page.check("[name=depositPaid]");
    await page.fill("[name=notes]", "Bring the long lens.");
    // A link inside the page doesn't throw away typing.
    await page.click(".admin-tabs a[href='#clients']");
    await status("changes that aren't saved");
    await page.click("[data-form=session] [type=submit]");
    await status("Saved.");
    await page.locator(".account-details", { hasText: "Deposit paid, $450 to pay" }).waitFor();
    await page.selectOption("[name=stage]", "booked");
    await page.click("[data-form=session] [type=submit]");
    await status("Saved.");
    await page.click("summary:text('Move to another day')");
    await page.fill("[name=to]", moved);
    await page.click("[data-form=move] [type=submit]");
    await status("Session moved. The client got an email.");
    await look("session");
    const email = await until("the new date", () => clientEmails.find(({ subject }) => subject === `Your session is moved to ${moved}`));
    // The client's own link still works.
    await pat.page.goto(email.text.match(/http\S+/)[0]);
    await pat.page.locator("#manage-summary", { hasText: `Half day on ${moved}. Balance of $450` }).waitFor();
    ok("a session's progress, payment and notes are saved, and it moves to another day with a new link for the client");
  }
  {
    await newAddress();
    await page.goto(`${BASE}/admin/#settings`);
    await page.fill("[name=from]", off);
    await page.fill("[name=until]", inDays(42));
    await page.fill("[name=reason]", "Vacation");
    await page.click("[data-form=days-off] [type=submit]");
    await status("Closed.");
    await page.check("[name=paused]");
    await page.fill("[name=message]", "Back in <b>spring</b>.");
    await page.click("[data-form=pause] [type=submit]");
    await status("New bookings are paused");
    await look("settings");
    await pat.page.goto(`${BASE}/#contact`);
    await pat.page.locator(".contact-closed", { hasText: "Back in <b>spring</b>." }).waitFor();
    assert.ok(!(await pat.page.isVisible(".contact-form")));
    await shot(pat.page, "paused-form");
    await page.uncheck("[name=paused]");
    await page.click("[data-form=pause] [type=submit]");
    await status("New bookings are open");
    await pat.page.reload();
    await pat.page.locator("#slot").waitFor();
    for (const taken of [moved, off]) {
      await pat.page.fill("#date", taken);
      await pat.page.locator(".book-msg", { hasText: "not available" }).waitFor();
    }
    ok("days off and the pause switch change the booking form at once");
  }
  {
    await newAddress();
    await page.goto(`${BASE}/admin/#reminders`);
    await page.fill("[data-form=reminder] [name=text]", "Charge the <b>batteries</b>");
    await page.fill("[data-form=reminder] [name=day]", moved);
    await page.click("[data-form=reminder] [type=submit]");
    await status("Reminder added");
    await page.goto(`${BASE}/admin/#clients`);
    await look("clients");
    await page.fill("[data-find]", "zzz");
    assert.equal(await page.locator(".admin-client:visible").count(), 0);
    await page.fill("[data-find]", "lee");
    await page.click(".admin-client h3 a");
    await heading("Pat Lee");
    await page.fill("[data-form=notes] [name=text]", "Prefers mornings.");
    await page.click("[data-form=notes] [type=submit]");
    await status("Notes saved");
    assert.equal(await page.inputValue("[data-form=notes] [name=text]"), "Prefers mornings.");
    await look("client");
    await page.goto(`${BASE}/admin/#calendar=${moved.slice(0, 7)}`);
    await page.locator(".calendar li", { hasText: "Pat Lee, Half day" }).waitFor();
    await page.locator(".calendar li", { hasText: "Charge the <b>batteries</b>" }).waitFor();
    await look("calendar");
    await page.goto(`${BASE}/admin/#calendar=${off.slice(0, 7)}`);
    await page.locator(".calendar .is-off", { hasText: "Vacation" }).first().waitFor();
    // Some visits from the last month, as the site counts them.
    const days = Array.from({ length: 30 }, (_, index) => `('day:${inDays(-index)}', '${JSON.stringify({ views: 4 + ((index * 7) % 23), paths: { "/": 3, "/privacy/": 1 }, refs: { "www.google.com": 2 } })}')`);
    const added = spawnSync(process.execPath, [wrangler, "d1", "execute", "DB", "--local", "--persist-to", folder, "--command", `INSERT OR REPLACE INTO records (key, value) VALUES ${days.join(", ")}`], { encoding: "utf8" });
    assert.equal(added.status, 0, added.stderr);
    await page.goto(`${BASE}/admin/#visitors`);
    await heading("page views");
    await page.hover("[data-day='29'] .visit-hit");
    await page.locator("[data-reading]", { hasText: /: \d+ views?$/ }).waitFor();
    await look("visitors");
    await page.goto(`${BASE}/admin/#search`);
    await page.fill("[data-search]", "lee hefner");
    await page.locator("[data-count]", { hasText: "1 result." }).waitFor();
    const [download] = await Promise.all([page.waitForEvent("download"), page.click("[data-action=download-sessions]")]);
    assert.match(readFileSync(await download.path(), "utf8"), /"Pat Lee","pat@example\.com","Half day"/);
    await page.goto(`${BASE}/admin/#activity`);
    await heading("Activity");
    const log = await page.textContent(".admin-day");
    for (const text of ["Downloaded a spreadsheet", "Changed the notes on a client", "Moved the session with Pat Lee", "Paused new bookings", "An admin was added on GitHub"]) assert.ok(log.includes(text), text);
    await look("activity");
    await page.goto(`${BASE}/admin/#sessions`);
    await heading("Sessions");
    await look("sessions");
    await page.goto(`${BASE}/admin/#overview`);
    await heading("Overview");
    await look("overview");
    await page.check("[data-tick]");
    await status("Done.");
    ok("clients, reminders, the calendar, visitor counts, search, spreadsheets and the activity list work");
  }
  {
    await newAddress();
    await page.goto(`${BASE}/admin/#session=${moved}`);
    await page.click("summary:text('Cancel this session')");
    await page.click("[data-form=cancel] [type=submit]");
    await status("Session cancelled. The client got an email.");
    await page.locator("text=No sessions yet").waitFor();
    await page.click("text=Visitors");
    await heading("Visitors");
    // Signed out in another tab.
    await page.evaluate(() => fetch("/api/account/sign-out", { method: "POST", body: "{}" }));
    await page.click(".admin-tabs a[href='#requests']");
    await heading("You're signed out");
    assert.equal((await page.goto(`${BASE}/admin/`)).status(), 404);
    ok("a session can be cancelled, and signing out closes the page");
  }
  await Promise.all([gwen.close(), pat.close()]);
} finally { await browser.close(); server.kill(); resend.close(); }
console.log("admin checks passed");
process.exit(0);
