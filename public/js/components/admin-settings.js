// The admin page's settings: when the studio takes bookings, and the way to the content editor.
import { html, link, resolve } from "../core.js";
import { callAccount } from "../lib/account-api.js";
import { dayInWords, today } from "../lib/admin-data.js";
import { mark } from "./admin-parts.js";

const SETUP = "https://github.com/christopherfickess/Photography-Studio-Website#optional-extras";
const shortDay = (day) => dayInWords(day, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
const period = ({ from, until }) => (from === until ? shortDay(from) : `${shortDay(from)} to ${shortDay(until)}`);

export function showSettings(page, options) {
  const { hours, setUp, sessions } = page.data;
  const { minLeadDays, blockedDates = [] } = resolve("booking");
  const service = (on, name, text) => html`<li><div><p class="security-what">${name}</p><p class="security-when">${text}</p></div>${mark(on ? "On" : "Off", !on)}</li>`;
  page.showTab("settings", html`
    <h2 class="admin-title" tabindex="-1">Settings</h2>
    <section class="portal-panel" aria-labelledby="pause-title">
      <h2 id="pause-title">New bookings</h2>
      <p>${hours.paused ? "Closed. Visitors see your message instead of the booking form." : "Open. Visitors can send requests."} A change here works at once.</p>
      <form data-form="pause" data-keep>
        <label class="account-check"><input type="checkbox" name="paused"${hours.paused ? html` checked` : ""} /><span>Stop taking new bookings for now</span></label>
        <label class="field"><span>Message shown instead of the form (optional)</span><input name="message" value="${hours.message}" maxlength="300" autocomplete="off" placeholder="I'm fully booked until spring. New dates open on March 1." /></label>
        <button class="btn btn-small" type="submit">Save</button>
      </form>
    </section>
    <section class="portal-panel" aria-labelledby="off-title">
      <h2 id="off-title">Days off</h2>
      <p>Visitors can't pick these days in the booking form, and this works at once. Sessions you have already stay as they are.</p>
      ${hours.daysOff.length ? html`<ul class="admin-links">${hours.daysOff.map((entry, index) => html`<li><div><p class="security-what">${period(entry)}</p>${entry.reason ? html`<p class="security-when">${entry.reason}</p>` : ""}</div><button class="link-button" type="button" data-action="open-${index}">Open again<span class="visually-hidden"> ${period(entry)}</span></button></li>`)}</ul>` : ""}
      <form data-form="days-off" data-keep>
        <div class="field-row">
          <label class="field"><span>First day</span><input type="date" name="from" min="${today()}" required /></label>
          <label class="field"><span>Last day (optional)</span><input type="date" name="until" min="${today()}" /></label>
        </div>
        <label class="field"><span>Reason, only for admins (optional)</span><input name="reason" maxlength="100" autocomplete="off" placeholder="Vacation" /></label>
        <button class="btn btn-small" type="submit">Close these days</button>
      </form>
    </section>
    <section class="portal-panel" aria-labelledby="editor-title">
      <h2 id="editor-title">Words, prices and booking rules</h2>
      <p>These are changed in the content editor, with your GitHub account. Every change is a pull request that you review before visitors see it. Visitors need ${minLeadDays} days' notice now${blockedDates.length ? `, and ${blockedDates.length} more closed dates are set there` : ""}.</p>
      ${setUp.editor
        ? html`<a class="btn btn-small" href="${link("admin/editor/")}">Open the content editor</a>`
        : html`<p class="admin-note">The editor needs a sign-in with GitHub that isn't set up yet.</p><a class="btn btn-small btn-ghost" href="${SETUP}" rel="noopener" target="_blank">How to set it up</a>`}
    </section>
    <section class="portal-panel" aria-labelledby="services-title">
      <h2 id="services-title">What is switched on</h2>
      <ul class="admin-links">
        ${service(setUp.clientEmails, "Emails to clients", "Confirmations, reminders and account emails")}
        ${service(setUp.payments, "Payments", "Deposits, balances and print orders with Stripe")}
        ${service(setUp.editor, "Content editor", "Changing the site's words and prices in the browser")}
      </ul>
      <p class="admin-note"><a href="${SETUP}" rel="noopener" target="_blank">How to switch them on</a></p>
    </section>
  `, options);

  page.onSubmit("pause", async ({ paused, message }) => {
    await callAccount("/admin/pause", { paused: paused.checked, message: message.value });
    await page.go("#settings", paused.checked ? "New bookings are paused." : "Saved. New bookings are open.");
  });
  page.onSubmit("days-off", async ({ from, until, reason }) => {
    await callAccount("/admin/days-off/add", { from: from.value, until: until.value, reason: reason.value });
    const last = until.value || from.value;
    const there = sessions.filter(({ date }) => date >= from.value && date <= last).length;
    await page.go("#settings", `Closed.${there ? ` You still have ${there === 1 ? "a session" : `${there} sessions`} in that time.` : ""}`);
  });
  hours.daysOff.forEach(({ from, until }, index) =>
    page.onClick(`open-${index}`, async () => {
      await callAccount("/admin/days-off/remove", { from, until });
      await page.go("#settings", "Open for bookings again.");
    }));
}
