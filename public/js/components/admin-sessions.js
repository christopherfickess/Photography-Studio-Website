// The admin page's sessions: the list, one session, and adding one by hand.
import { html, resolve } from "../core.js";
import { callAccount } from "../lib/account-api.js";
import { clientHash, clientsOf, countdown, dayInWords, fullDay, mailLink, money, paymentOf, sessionHash, stageOf, today } from "../lib/admin-data.js";
import { badge, emptyState, filterBar, mark, watchFilters } from "./admin-parts.js";
import { replyMenu, watchReplyMenu } from "./admin-replies.js";

const GROUPS = [["ahead", "Coming up"], ["editing", "Photos to finish"], ["delivered", "Delivered"]];
const STAGES = [["booked", "Booked"], ["editing", "Editing the photos"], ["delivered", "Photos delivered"]];
const TOLD = { sent: " The client got an email.", failed: " The email to the client didn't go through, so write to them yourself.", off: "" };

const tellBox = ({ setUp }, text) =>
  setUp.clientEmails
    ? html`<label class="account-check"><input type="checkbox" name="tell" checked /><span>${text}</span></label>`
    : html`<p class="account-hint">The site can't email clients yet, so write to them yourself. The README on GitHub says how to turn that on.</p>`;

function sessionCard(session) {
  const stage = stageOf(session);
  return html`
    <li class="portal-panel admin-card admin-client" data-kind="${stage}">
      ${badge(session.name)}
      <div>
        <div class="admin-card-head">
          <h3><a href="${sessionHash(session)}">${session.name}: ${session.package}</a></h3>
          ${mark(GROUPS.find(([name]) => name === stage)[1], stage === "editing")}
        </div>
        <p class="security-when">${[dayInWords(session.date, { weekday: "short", month: "long", day: "numeric", year: "numeric" }), session.slot, session.location].filter(Boolean).join(" \u00b7 ")}</p>
        <p class="admin-countdown">${countdown(session)}</p>
        <p>${paymentOf(session)}</p>
      </div>
    </li>`;
}

export function showSessions(page, options) {
  // The next one first, then the ones to finish, then the latest that are done.
  const order = GROUPS.map(([name]) => name);
  const sessions = page.data.sessions.toSorted((one, other) => order.indexOf(stageOf(one)) - order.indexOf(stageOf(other)) || (one.date < other.date ? -1 : 1) * (stageOf(one) === "delivered" ? -1 : 1));
  page.showTab("sessions", html`
    <div class="admin-card-head">
      <h2 class="admin-title" tabindex="-1">Sessions</h2>
      <a class="btn btn-small" href="#new-session">Add session</a>
    </div>
    <p class="account-hint">There is one session a day, and its date is closed for everyone else.</p>
    ${sessions.length ? "" : emptyState({
      icon: "sessions",
      title: "No sessions yet",
      text: "A session appears here when a client pays the deposit on the site, or when you add one yourself. You can follow it until the photos are delivered.",
      actions: html`<a class="btn btn-small" href="#new-session">Add your first session</a><a class="btn btn-small btn-ghost" href="#requests">Look at the requests</a>`,
    })}
    ${filterBar(GROUPS, sessions.map((session) => stageOf(session)))}
    <ul class="admin-list">${sessions.map(sessionCard)}</ul>
  `, options);
  watchFilters(page.view);
}

export function showNewSession(page, { requestId, email = "" }) {
  const { requests, setUp } = page.data;
  const request = requests.find(({ id }) => id === requestId);
  const client = clientsOf(page.data).find((other) => other.email === email);
  const start = request ?? { name: client?.name ?? "", email, session: "", date: "", slot: "", location: "", message: "" };
  const { slots = [] } = resolve("booking");
  const packages = resolve("packages");
  page.showTab("sessions", html`
    <h2 class="admin-title" tabindex="-1">Add a session</h2>
    <p class="account-hint">${request ? "Filled in from the request. Check it before you save." : "For a client who booked by email, by phone or in person."}</p>
    <form class="portal-panel admin-wide" data-form="new-session" data-keep>
      <div class="field-row">
        <label class="field"><span>Client's name</span><input name="name" value="${start.name}" required maxlength="100" autocomplete="off" /></label>
        <label class="field"><span>Client's email</span><input type="email" name="email" value="${start.email}" required maxlength="200" autocomplete="off" /></label>
      </div>
      <div class="field-row">
        <label class="field"><span>Package</span><select name="package">${packages.map(({ name, amount }) => html`<option value="${name}"${name === start.session ? html` selected` : ""}>${name}, ${money(amount)}</option>`)}</select></label>
        <label class="field"><span>Date</span><input type="date" name="date" value="${start.date}" min="${today()}" required /></label>
      </div>
      <div class="field-row">
        <label class="field"><span>Time (optional)</span><input name="slot" value="${start.slot}" maxlength="40" autocomplete="off" placeholder="${slots.at(-1) ?? ""}" /></label>
        <label class="field"><span>Place (optional)</span><input name="location" value="${start.location}" maxlength="120" autocomplete="off" /></label>
      </div>
      <label class="field"><span>Notes, only for admins</span><textarea name="notes" rows="4" maxlength="2000">${start.message}</textarea></label>
      <label class="account-check"><input type="checkbox" name="depositPaid" /><span>The deposit is paid</span></label>
      ${tellBox({ setUp }, "Email the client that the session is booked")}
      <div class="account-actions">
        <button class="btn btn-small" type="submit">Add session</button>
        <a class="btn btn-small btn-ghost" href="${request ? "#requests" : "#sessions"}">Back</a>
      </div>
    </form>
  `);
  page.onSubmit("new-session", async (fields) => {
    const { date, told } = await callAccount("/admin/sessions/add", {
      name: fields.name.value, email: fields.email.value, package: fields.package.value, date: fields.date.value, slot: fields.slot.value, location: fields.location.value,
      notes: fields.notes.value, depositPaid: fields.depositPaid.checked, tell: Boolean(fields.tell?.checked), request: request?.id,
    });
    await page.go(sessionHash({ date }), `Session added.${TOLD[told]}`);
  });
}

export function showSession(page, date, options) {
  const session = page.data.sessions.find((other) => other.date === date);
  if (!session) {
    showSessions(page, options);
    page.say("There is no session on that day any more.");
    return;
  }
  const { name, email } = session;
  const past = date < today();
  const refundable = session.online && page.data.setUp.payments;
  const subject = `Your session on ${date}`;
  const paidBox = (field, label, checked, online) => (online ? html`<p>${label}, paid on the site.</p>` : html`<label class="account-check"><input type="checkbox" name="${field}"${checked ? html` checked` : ""} /><span>${label} is paid</span></label>`);
  page.showTab("sessions", html`
    <section class="portal-panel" aria-labelledby="session-title">
      <div class="admin-client">
        ${badge(name)}
        <div>
          <h2 id="session-title" tabindex="-1">${name}</h2>
          <p>${session.package} on ${fullDay(date)}</p>
          <p class="admin-countdown">${countdown(session)}</p>
        </div>
      </div>
      <dl class="account-details">
        ${[["Time", session.slot || "Not agreed"], ["Place", session.location || "Not agreed"], ["Email", email], ["Payment", paymentOf(session)], ...(session.message ? [["Message", session.message]] : [])].map(([label, value]) => html`<div><dt>${label}</dt><dd>${value}</dd></div>`)}
      </dl>
      ${replyMenu(page.data)}
      <div class="account-actions">
        <a class="btn btn-small" data-mail href="${mailLink(email, subject)}">Write an email</a>
        <a class="btn btn-small btn-ghost" href="${clientHash(email)}">Client</a>
        <a class="btn btn-small btn-ghost" href="#sessions">All sessions</a>
      </div>
    </section>
    <section class="portal-panel" aria-labelledby="progress-title">
      <h2 id="progress-title">Progress and payment</h2>
      <form data-form="session" data-keep>
        <label class="field"><span>Where it stands</span><select name="stage">${STAGES.map(([value, label]) => html`<option value="${value}"${value === session.stage ? html` selected` : ""}>${label}</option>`)}</select></label>
        ${paidBox("depositPaid", "The deposit", session.depositPaid, session.online)}
        ${paidBox("balancePaid", "The balance", session.balancePaid, session.balanceOnline)}
        <label class="field"><span>Notes, only for admins</span><textarea name="notes" rows="5" maxlength="2000" placeholder="Two kids and a dog. Wants the lake in the background.">${session.notes}</textarea></label>
        <button class="btn btn-small" type="submit">Save</button>
      </form>
    </section>
    <section class="portal-panel" aria-labelledby="change-title">
      <h2 id="change-title">Change the booking</h2>
      <details>
        <summary>Move to another day</summary>
        <form data-form="move">
          <label class="field"><span>New date</span><input type="date" name="to" min="${today()}" required /></label>
          ${tellBox(page.data, "Email the client the new date")}
          <button class="btn btn-small" type="submit">Move session</button>
        </form>
      </details>
      <details>
        <summary>${past ? "Delete this session" : "Cancel this session"}</summary>
        <form data-form="cancel">
          <p>${past ? "This deletes the session and its notes for good." : "This deletes the session and its notes, and opens the day for new bookings."}</p>
          ${refundable ? html`<label class="account-check"><input type="checkbox" name="refund" /><span>Refund what the client paid on the site, through Stripe</span></label>` : ""}
          ${past ? "" : tellBox(page.data, "Email the client that it is cancelled")}
          <button class="btn btn-small btn-danger" type="submit">${past ? "Delete session" : "Cancel session"}</button>
        </form>
      </details>
    </section>
  `, options);
  watchReplyMenu(page.view, page.data, name, (text) => (page.view.querySelector("[data-mail]").href = mailLink(email, subject, text)));
  page.onSubmit("session", async ({ stage, notes, depositPaid, balancePaid }) => {
    await callAccount("/admin/sessions/update", { date, stage: stage.value, notes: notes.value, before: session.notes, depositPaid: depositPaid?.checked, balancePaid: balancePaid?.checked });
    await page.go(sessionHash({ date }), "Saved.");
  });
  page.onSubmit("move", async ({ to, tell }) => {
    const moved = await callAccount("/admin/sessions/move", { date, to: to.value, tell: Boolean(tell?.checked) });
    await page.go(sessionHash(moved), `Session moved.${TOLD[moved.told]}`);
  });
  page.onSubmit("cancel", async ({ refund, tell }) => {
    const { refunded, told } = await callAccount("/admin/sessions/cancel", { date, refund: Boolean(refund?.checked), tell: Boolean(tell?.checked) });
    await page.go("#sessions", `Session ${past ? "deleted" : "cancelled"}.${refunded ? " The refund is on its way." : ""}${TOLD[told]}`);
  });
}
