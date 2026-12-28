// The admin page's clients, and the search over everything with its spreadsheets.
import { html } from "../core.js";
import { callAccount } from "../lib/account-api.js";
import { clientHash, clientsOf, countdown, dayInWords, mailLink, matches, paymentOf, requestHash, sessionHash, spreadsheet, stageOf, today } from "../lib/admin-data.js";
import { badge, counted, emptyState, filterBar, links, tiles, watchFilters } from "./admin-parts.js";

const MOST_REQUESTS = 500; // as many as the server sends (worker/admin/requests.js)
const shortDay = (day) => dayInWords(day, { month: "short", day: "numeric", year: "numeric" });
// The emails themselves are with the request.
const emailsOf = (request) => (request.conversation.length ? html`. <a href="${requestHash(request)}">${counted(request.conversation.length, "email")}</a>` : "");
const sent = ({ createdAt }) => today(new Date(createdAt * 1000));
const have = ({ requests, sessions }) => `${counted(requests.length, "request")}, ${counted(sessions.length, "session")}`;

const clientItem = (client) => ({ text: client.name || client.email, note: `${client.name ? `${client.email} \u00b7 ` : ""}${have(client)}`, hash: clientHash(client.email) });
const requestItem = (request) => ({ text: `${request.name}: ${request.session || "Not sure yet"}`, note: `Request, ${shortDay(sent(request))}`, hash: clientHash(request.email) });
const sessionItem = (session) => ({ text: `${session.name}: ${session.package}`, note: `Session, ${shortDay(session.date)}`, hash: sessionHash(session) });

const nextSession = ({ sessions }) => sessions.find((session) => stageOf(session) === "ahead");
const KINDS = [["asked", "Asked, no session yet"], ["booked", "With a session"]];
const kindOf = ({ sessions }) => (sessions.length ? "booked" : "asked");

function clientCard(client) {
  const next = nextSession(client);
  return html`
    <li class="portal-panel admin-card admin-client" data-kind="${kindOf(client)}" data-name="${client.name} ${client.email}">
      ${badge(client.name || client.email)}
      <div>
        <h3><a href="${clientHash(client.email)}">${client.name || client.email}</a></h3>
        ${client.name ? html`<p class="security-when">${client.email}</p>` : ""}
        <p>${have(client)}</p>
        ${next ? html`<p class="admin-countdown">${next.package}: ${countdown(next).toLowerCase()}</p>` : ""}
      </div>
    </li>`;
}

export function showClients(page, options) {
  const clients = clientsOf(page.data);
  page.showTab("clients", html`
    <h2 class="admin-title" tabindex="-1">Clients</h2>
    <p class="account-hint">Everyone who sent a request or has a session, the latest first.</p>
    ${clients.length
      ? html`
        <label class="field admin-search"><span>Find by name or email</span><input type="search" data-find autocomplete="off" /></label>
        ${filterBar(KINDS, clients.map(kindOf))}
        <ul class="admin-list is-wide">${clients.map(clientCard)}</ul>`
      : emptyState({
        icon: "clients",
        title: "No clients yet",
        text: "A client shows up by themselves when they send a request or book, or when you add a session for them. Their page has all their sessions and requests, and room for your own notes.",
        actions: html`<a class="btn btn-small" href="#new-session">Add a session for someone</a>`,
      })}
  `, options);
  watchFilters(page.view);
  page.view.querySelector("[data-find]")?.addEventListener("input", ({ target }) => {
    for (const card of page.view.querySelectorAll("[data-name]")) card.classList.toggle("is-not-found", !matches(target.value, [card.dataset.name]));
  });
}

export async function showClient(page, email, options) {
  const client = clientsOf(page.data).find((other) => other.email === email);
  if (!client) {
    showClients(page, options);
    page.say("That client isn't there any more.");
    return;
  }
  const { notes } = await callAccount(`/admin/client?email=${encodeURIComponent(email)}`);
  const { name, sessions, requests } = client;
  page.showTab("clients", html`
    <section class="portal-panel" aria-labelledby="client-title">
      <div class="admin-client">
        ${badge(name || email)}
        <div>
          <h2 id="client-title" tabindex="-1">${name || email}</h2>
          <p>${email}${client.account ? `. Account: ${client.account}` : ""}</p>
        </div>
      </div>
      ${tiles([[sessions.length, sessions.length === 1 ? "session" : "sessions"], [requests.length, requests.length === 1 ? "request" : "requests"]])}
      <div class="account-actions">
        <a class="btn btn-small" href="#new-session-for=${encodeURIComponent(email)}">New session for them</a>
        <a class="btn btn-small btn-ghost" href="${mailLink(email, "Your photo session")}">Write an email</a>
        <a class="btn btn-small btn-ghost" href="#clients">All clients</a>
      </div>
    </section>
    <section class="portal-panel" aria-labelledby="notes-title">
      <h2 id="notes-title">Notes</h2>
      <p>Only admins see these. They are deleted with the client's last request and session.</p>
      <form data-form="notes" data-keep>
        <label class="field"><span>Notes about this client</span><textarea name="text" rows="5" maxlength="5000">${notes.text}</textarea></label>
        <button class="btn btn-small" type="submit">Save notes</button>
      </form>
    </section>
    <section class="portal-panel" aria-labelledby="client-sessions">
      <h2 id="client-sessions">Sessions</h2>
      ${sessions.length ? links(sessions.toReversed().map((session) => ({ text: `${session.package}, ${shortDay(session.date)}`, note: paymentOf(session), hash: sessionHash(session) }))) : html`<p>No sessions yet.</p>`}
    </section>
    <section class="portal-panel" aria-labelledby="client-requests">
      <h2 id="client-requests">Requests</h2>
      ${requests.length
        ? html`<ul class="admin-links">${requests.map((request) => html`<li><a href="#new-session=${request.id}">Book ${request.session && request.session !== "Not sure yet" ? request.session : "a session"}</a><span>Sent ${shortDay(sent(request))}${request.date ? `, for ${shortDay(request.date)}` : ""}${emailsOf(request)}</span><p class="saved-notes">${request.message}</p></li>`)}</ul>`
        : html`<p>No requests in the last 12 months.</p>`}
    </section>
  `, options);
  page.onSubmit("notes", async ({ text }) => {
    try {
      await callAccount("/admin/clients/notes", { email, text: text.value, version: notes.version });
    } catch (error) {
      if (error.code === "changed") throw new Error(`${error.message} Copy what you typed, then reload the page.`);
      throw error;
    }
    await page.go(clientHash(email), "Notes saved.");
  });
}

const FILES = {
  requests: {
    columns: { sent: "Sent", status: "Status", name: "Name", email: "Email", session: "Session", date: "Date", slot: "Time", location: "Place", travel: "Travel estimate", message: "Message" },
    rows: ({ requests }) => requests.map((request) => ({ ...request, sent: sent(request) })),
  },
  sessions: {
    columns: { date: "Date", name: "Client", email: "Email", package: "Package", slot: "Time", location: "Place", stage: "Stage", payment: "Payment", notes: "Notes" },
    rows: ({ sessions }) => sessions.map((session) => ({ ...session, payment: paymentOf(session) })),
  },
  clients: {
    columns: { name: "Name", email: "Email", account: "Account", requestCount: "Requests", sessionCount: "Sessions" },
    rows: (data) => clientsOf(data).map((client) => ({ ...client, requestCount: client.requests.length, sessionCount: client.sessions.length })),
  },
};

export function showSearch(page, options) {
  const { data } = page;
  const newest = clientsOf(data).slice(0, 5);
  page.showTab("search", html`
    <h2 class="admin-title" tabindex="-1">Search</h2>
    <label class="field admin-search"><span>Find a client, session, request or reply</span><input type="search" data-search autocomplete="off" placeholder="A name, an email address or a place" /></label>
    <p class="account-hint" role="status" data-count></p>
    <div data-results></div>
    ${newest.length ? html`<section class="portal-panel admin-wide" data-newest aria-labelledby="newest-title"><h2 id="newest-title">Latest clients</h2>${links(newest.map(clientItem))}</section>` : ""}
    <section class="portal-panel admin-wide" aria-labelledby="download-title">
      <h2 id="download-title">Download as a spreadsheet</h2>
      <p>The files open in Excel, Google Sheets and Numbers. They hold people's details, so delete them when you're done.${data.requests.length >= MOST_REQUESTS ? ` Only the newest ${MOST_REQUESTS} requests are in them.` : ""}</p>
      <div class="account-actions">${Object.keys(FILES).map((kind) => html`<button class="btn btn-small btn-ghost" type="button" data-action="download-${kind}">${kind[0].toUpperCase() + kind.slice(1)}</button>`)}</div>
    </section>
  `, options);

  const input = page.view.querySelector("[data-search]");
  input.addEventListener("input", () => {
    const typed = input.value.trim();
    const found = typed
      ? [
          ...clientsOf(data).filter((client) => matches(typed, [client.name, client.email, client.account])).map(clientItem),
          ...data.sessions.filter((session) => matches(typed, [session.name, session.email, session.package, session.location, session.notes])).map(sessionItem),
          ...data.requests.filter((request) => matches(typed, [request.name, request.email, request.session, request.location, request.message])).map(requestItem),
          ...data.replies.filter((reply) => matches(typed, [reply.name, reply.text])).map((reply) => ({ text: reply.name, note: "Saved reply", hash: "#replies" })),
        ]
      : [];
    page.view.querySelector("[data-count]").textContent = typed ? `${counted(found.length, "result")}.` : "";
    const latest = page.view.querySelector("[data-newest]");
    if (latest) latest.hidden = Boolean(typed);
    page.view.querySelector("[data-results]").innerHTML = found.length ? String(html`<section class="portal-panel admin-wide" aria-label="Results">${links(found)}</section>`) : "";
  });
  for (const [kind, { columns, rows }] of Object.entries(FILES)) {
    page.onClick(`download-${kind}`, async () => {
      await callAccount("/admin/exported", {});
      page.save(`fox-and-fern-${kind}-${today()}.csv`, "text/csv", spreadsheet(columns, rows(data)));
      page.say("Downloaded.");
    });
  }
}
