// The admin page's first screen, the calendar and the list of what admins did.
import { html } from "../core.js";
import { callAccount } from "../lib/account-api.js";
import { addDays, ago, clientsOf, dayInWords, eventsOf, fullDay, needsAnswer, needsYou, sessionHash, stageOf, today } from "../lib/admin-data.js";
import { counted, emptyState, filterBar, icon, links, tiles, watchFilters } from "./admin-parts.js";

// What makes the page useful, until it has been done once.
const firstSteps = ({ replies, sessions, reminders, hours }) => [
  [replies.length, "Add a saved reply", "Ready-made ones are a tap away.", "#replies"],
  [sessions.length, "Add your first session", "From a request, or for someone who called you.", "#new-session"],
  [hours.daysOff.length, "Close the days you're away", "Visitors can't pick them in the booking form.", "#settings"],
  [reminders.length, "Write yourself a reminder", "It shows up here and on the calendar.", "#reminders"],
];

export function showOverview(page, options) {
  const { data } = page;
  const { requests, sessions, reminders, latest, hours } = data;
  const groups = needsYou(data);
  const steps = firstSteps(data);
  page.showTab("overview", html`
    <h2 class="admin-title" tabindex="-1">Overview</h2>
    <p class="account-hint">${fullDay(today())}</p>
    ${hours.paused ? html`<p class="portal-demo admin-paused">New bookings are paused. <a href="#settings">Open them again</a></p>` : ""}
    ${tiles([
      [requests.filter(needsAnswer).length, "to answer", "#requests"],
      [sessions.filter((session) => stageOf(session) === "ahead").length, "booked ahead", "#sessions"],
      [clientsOf(data).length, clientsOf(data).length === 1 ? "client" : "clients", "#clients"],
      [data.viewsThisWeek.toLocaleString("en-US"), "page views in 7 days", "#visitors=7"],
    ])}
    <div class="account-actions">
      <a class="btn btn-small" href="#new-session">Add session</a>
      <a class="btn btn-small btn-ghost" href="#search">Find someone</a>
      <a class="btn btn-small btn-ghost" href="#calendar">See the month</a>
    </div>
    <div class="admin-groups">
      ${groups.length
        ? groups.map(({ title, items }, index) => html`
          <section class="portal-panel" aria-labelledby="group-${index}">
            <h3 id="group-${index}">${title} <span class="admin-count">${items.length}</span></h3>
            ${links(items)}
          </section>`)
        : html`<section class="portal-panel admin-calm">${icon("done")}<div><h3>All caught up</h3><p>New requests, sessions coming up and photos to finish show up here.</p></div></section>`}
      ${steps.every(([done]) => done) ? "" : html`
        <section class="portal-panel" aria-labelledby="steps-title">
          <h3 id="steps-title">First steps <span class="admin-count">${steps.filter(([done]) => done).length} of ${steps.length}</span></h3>
          <ul class="admin-steps">${steps.map(([done, title, text, hash]) => html`<li class="${done ? "is-done" : ""}"><span class="admin-step-mark">${done ? icon("done") : ""}</span><div>${done ? html`<span>${title}<span class="visually-hidden">, done</span></span>` : html`<a href="${hash}">${title}</a><p>${text}</p>`}</div></li>`)}</ul>
        </section>`}
      <section class="portal-panel" aria-labelledby="reminders-title">
        <h3 id="reminders-title">Reminders</h3>
        ${reminders.length
          ? html`<ul class="admin-links admin-reminders">${reminders.map(({ id, text, day, done }, index) => html`
              <li class="${done ? "is-done" : ""}">
                <label class="account-check"><input type="checkbox" data-tick="${id}"${done ? html` checked` : ""} /><span>${text}</span></label>
                <span>${day ? dayInWords(day) : ""}</span>
                <button class="link-button" type="button" data-action="delete-reminder-${index}">Delete<span class="visually-hidden"> ${text}</span></button>
              </li>`)}</ul>`
          : html`<p>Nothing to remember yet. Every admin sees the same list.</p>`}
        <form data-form="reminder" data-keep>
          <label class="field"><span>Remind me to</span><input name="text" required maxlength="200" autocomplete="off" placeholder="Order the prints for the lake session" /></label>
          <label class="field"><span>Day (optional)</span><input type="date" name="day" /></label>
          <button class="btn btn-small" type="submit">Add reminder</button>
        </form>
      </section>
      ${latest.length ? html`
        <section class="portal-panel" aria-labelledby="latest-title">
          <h3 id="latest-title">Latest changes</h3>
          <ul class="admin-links">${latest.map((entry) => html`<li><div>${whatWasDone(entry)}</div><span>${whoDid(entry)}, ${ago(entry.createdAt)}</span></li>`)}</ul>
          <p><a href="#activity">All activity</a></p>
        </section>` : ""}
    </div>
  `, options);

  page.onSubmit("reminder", async ({ text, day }) => {
    await callAccount("/admin/reminders/add", { text: text.value, day: day.value });
    await page.go("#overview", "Reminder added.");
  });
  reminders.forEach(({ id }, index) =>
    page.onClick(`delete-reminder-${index}`, async () => {
      await callAccount("/admin/reminders/delete", { id });
      await page.go("#overview", "Reminder deleted.");
    }));
  for (const box of page.view.querySelectorAll("[data-tick]")) {
    box.addEventListener("change", async () => {
      box.disabled = true;
      try {
        await callAccount("/admin/reminders/tick", { id: Number(box.dataset.tick), done: box.checked });
        box.closest("li").classList.toggle("is-done", box.checked);
        page.say(box.checked ? "Done." : "Back on the list.");
      } catch (error) {
        box.checked = !box.checked;
        page.say(error.message);
      }
      box.disabled = false;
    });
  }
  if (window.location.hash === "#reminders") page.view.querySelector("[data-form=reminder] input").focus();
}

const KINDS = [["session", "Session"], ["asked", "Asked for"], ["reminder", "Reminder"], ["off", "Day off"]];

// month is "2027-06".
export function showCalendar(page, month, options) {
  const now = today();
  const shown = /^\d{4}-(0[1-9]|1[0-2])$/.test(month ?? "") ? month : now.slice(0, 7);
  const first = `${shown}-01`;
  const next = addDays(first, 31).slice(0, 7);
  const length = Number(addDays(`${next}-01`, -1).slice(8));
  const events = eventsOf(page.data);
  const coming = events.filter(({ day, kind }) => day >= now && kind !== "off").slice(0, 6);
  const monthLink = (day) => `#calendar=${day.slice(0, 7)}`;
  page.showTab("calendar", html`
    <div class="admin-card-head is-wide">
      <h2 class="admin-title" tabindex="-1">${dayInWords(first, { month: "long", year: "numeric" })}</h2>
      <div class="account-actions">
        <a class="btn btn-small btn-ghost" href="${monthLink(addDays(first, -1))}">Earlier<span class="visually-hidden"> month</span></a>
        ${shown === now.slice(0, 7) ? "" : html`<a class="btn btn-small btn-ghost" href="${monthLink(now)}">This month</a>`}
        <a class="btn btn-small btn-ghost" href="#calendar=${next}">Later<span class="visually-hidden"> month</span></a>
      </div>
    </div>
    <ul class="calendar-key">${KINDS.map(([kind, label]) => html`<li class="is-${kind}">${label}</li>`)}</ul>
    ${events.some(({ day }) => day.startsWith(shown)) ? "" : html`<p class="account-hint">Nothing in this month.</p>`}
    <ol class="calendar starts-${new Date(`${first}T00:00:00Z`).getUTCDay()}">
      ${Array.from({ length }, (_, index) => addDays(first, index)).map((day) => {
        const here = events.filter((event) => event.day === day);
        return html`<li class="${here.length ? "" : "is-empty"}${day === now ? " is-today" : ""}">
          <time datetime="${day}"><span class="calendar-weekday">${dayInWords(day, { weekday: "short" })} </span>${Number(day.slice(8))}${day === now ? html`<span class="visually-hidden">, today</span>` : ""}</time>
          ${here.map(({ kind, text, hash }) => html`<a class="calendar-event is-${kind}" href="${hash}">${text}</a>`)}
        </li>`;
      })}
    </ol>
    <div class="admin-groups">
      <section class="portal-panel" aria-labelledby="coming-title">
        <h3 id="coming-title">Coming up</h3>
        ${coming.length ? links(coming.map(({ day, text, hash }) => ({ text, note: dayInWords(day), hash }))) : html`<p>Nothing is planned from today on. Sessions, days people ask for and reminders with a day show up by themselves.</p>`}
        <div class="account-actions">
          <a class="btn btn-small" href="#new-session">Add session</a>
          <a class="btn btn-small btn-ghost" href="#settings">Close a day</a>
          <a class="btn btn-small btn-ghost" href="#reminders">Add a reminder</a>
        </div>
      </section>
    </div>
  `, options);
}

const DONE = {
  "request-new": "Reopened the request from", "request-answered": "Answered the request from", "request-booked": "Booked the request from", "request-closed": "Closed the request from", "request-replied": "Replied to", "request-deleted": "Deleted a request",
  "session-added": "Added the session with", "session-changed": "Changed the session with", "session-moved": "Moved the session with", "session-cancelled": "Cancelled or deleted a session",
  "notes-changed": "Changed the notes on a client", "reply-saved": "Saved a reply", "reply-deleted": "Deleted a saved reply",
  "reminder-added": "Added a reminder", "reminder-done": "Finished a reminder", "reminder-reopened": "Reopened a reminder", "reminder-deleted": "Deleted a reminder",
  "bookings-paused": "Paused new bookings", "bookings-open": "Opened new bookings", "days-closed": "Closed days", "days-opened": "Opened closed days", "list-downloaded": "Downloaded a spreadsheet",
  "admin-added": "An admin was added on GitHub", "admin-removed": "An admin was removed on GitHub",
};
// The first word of an action, and the tab it belongs to.
const AREAS = { request: "requests", session: "sessions", notes: "clients", list: "clients", reminder: "calendar", reply: "replies" };
const AREA_NAMES = [["requests", "Requests"], ["sessions", "Sessions"], ["clients", "Clients"], ["calendar", "Reminders"], ["replies", "Replies"], ["settings", "Settings and admins"]];
const areaOf = ({ action }) => AREAS[action.split("-")[0]] ?? "settings";
const whoDid = ({ who, action }) => who ?? (action.startsWith("admin-") ? "GitHub" : "A deleted account");

function whatWasDone({ action, subject, title }) {
  const words = DONE[action] ?? action;
  if (["request-deleted", "session-cancelled"].includes(action) || !/^(session|request)-/.test(action)) return words;
  if (!title) return `${words} a client (moved or deleted since)`;
  return action.startsWith("session-") ? html`${words} <a href="${sessionHash({ date: subject })}">${title}</a>` : `${words} ${title}`;
}

export async function showActivity(page, options) {
  const { activity } = await callAccount("/admin/activity");
  const time = (seconds) => new Date(seconds * 1000).toLocaleTimeString("en-US", { timeStyle: "short" });
  const byDay = Map.groupBy(activity, ({ createdAt }) => today(new Date(createdAt * 1000)));
  const heading = (day) => (day === today() ? "Today" : day === addDays(today(), -1) ? "Yesterday" : fullDay(day));
  page.showTab("activity", html`
    <h2 class="admin-title" tabindex="-1">Activity</h2>
    <p class="account-hint">What admins changed, newest first. It is kept for 12 months, and the newest 300 show here.</p>
    ${activity.length ? "" : emptyState({ icon: "activity", title: "Nothing has changed yet", text: "Every change an admin makes is listed here, with who did it and when." })}
    ${filterBar(AREA_NAMES, activity.map(areaOf))}
    ${[...byDay].map(([day, entries]) => html`
      <section class="admin-day" data-kind-group aria-label="${heading(day)}">
        <h3>${heading(day)}</h3>
        <ul class="admin-log">${entries.map((entry) => html`<li data-kind="${areaOf(entry)}">${icon(areaOf(entry))}<div><span>${whatWasDone(entry)}</span><p class="security-when">${whoDid(entry)}, ${time(entry.createdAt)}</p></div></li>`)}</ul>
      </section>`)}
    ${activity.length ? html`<p class="account-hint">${counted(activity.length, "change")} in the list.</p>` : ""}
  `, options);
  watchFilters(page.view);
}
