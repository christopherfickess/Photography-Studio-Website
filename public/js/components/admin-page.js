import { html, link } from "../core.js";
import { callAccount } from "../lib/account-api.js";
import { ago, clientHash, dayInWords, mailLink, needsAnswer } from "../lib/admin-data.js";
import { AccountView } from "./account-view.js";
import { showClient, showClients, showSearch } from "./admin-clients.js";
import { conversationView, replyForm, watchReplyForm } from "./admin-conversation.js";
import { showActivity, showCalendar, showOverview } from "./admin-overview.js";
import { emptyState, filterBar, icon, mark, watchFilters } from "./admin-parts.js";
import { replyMenu, showReplies, watchReplyMenu } from "./admin-replies.js";
import { showNewSession, showSession, showSessions } from "./admin-sessions.js";
import { showSettings } from "./admin-settings.js";
import { showVisitors } from "./admin-visitors.js";

const TABS = [
  ["overview", "Overview"], ["requests", "Requests"], ["sessions", "Sessions"], ["clients", "Clients"], ["calendar", "Calendar"],
  ["replies", "Replies"], ["visitors", "Visitors"], ["settings", "Settings"], ["activity", "Activity"], ["search", "Search"],
];
const STATUS = { new: "New", answered: "Answered", booked: "Booked", closed: "Closed" };
const MARKED = { new: "Request reopened.", answered: "Marked as answered.", closed: "Request closed. It is at the end of the list." };
const readAddress = (value) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
};

// <fx-admin>
// The admins' page. This file has the menu and the requests, and the other views have files of their own.
// Which view shows is in the address after the #. The server checks who is
// asking every time (worker/admin/access.js), so nothing here has to be secret.
export class AdminPage extends AccountView {
  static tag = "fx-admin";

  afterRender() {
    super.afterRender();
    window.addEventListener("hashchange", () => this.load().catch((error) => this.say(error.message)));
    // Typing that isn't saved: the browser asks before the page closes, and a link inside it needs a second press.
    this.addEventListener("input", ({ target }) => (this.unsaved ||= Boolean(target.closest("[data-keep]"))));
    window.addEventListener("beforeunload", (event) => this.unsaved && event.preventDefault());
    this.addEventListener("click", (event) => {
      if (!this.unsaved || !event.target.closest('a[href^="#"]')) return;
      event.preventDefault();
      this.unsaved = false;
      this.say("You have changes that aren't saved. Save them first, or press the link again to leave without them.");
    });
  }

  get data() {
    return this.overview;
  }

  // Shows a view with the menu above it. tab is the menu entry it belongs to.
  showTab(tab, view, options) {
    this.unsaved = false;
    const waiting = { requests: this.data.requests.filter(needsAnswer).length };
    this.show(html`
      <nav class="admin-tabs" aria-label="Admin">
        ${TABS.map(([name, label]) => html`<a href="#${name}"${name === tab ? html` aria-current="page"` : ""}>${icon(name)}<span>${label}</span>${waiting[name] ? html`<span class="admin-count">${waiting[name]}<span class="visually-hidden"> waiting</span></span>` : ""}</a>`)}
      </nav>
      ${view}
    `, options);
  }

  // Goes to another view of this page, and says what was done.
  async go(hash, message) {
    this.unsaved = false;
    history.replaceState(null, "", hash);
    await this.load();
    this.say(message);
  }

  async load(options) {
    try {
      this.overview = await callAccount("/admin");
    } catch (error) {
      if (error.message !== "Not found.") throw error;
      return this.showClosed("signed-out");
    }
    if (this.overview.state !== "ok") return this.showClosed(this.overview.state);
    const [, name, value] = window.location.hash.match(/^#([a-z-]+)(?:=(.+))?$/) || [];
    if (name === "requests") return this.showRequests(options, value);
    if (name === "sessions") return showSessions(this, options);
    if (name === "session" && value) return showSession(this, value, options);
    if (name === "new-session") return showNewSession(this, { requestId: Number(value) });
    if (name === "new-session-for" && value) return showNewSession(this, { email: readAddress(value) });
    if (name === "clients") return showClients(this, options);
    if (name === "client" && value) return showClient(this, readAddress(value), options);
    if (name === "calendar") return showCalendar(this, value, options);
    if (name === "replies") return showReplies(this, options);
    if (name === "visitors") return showVisitors(this, value, options);
    if (name === "settings") return showSettings(this, options);
    if (name === "activity") return showActivity(this, options);
    if (name === "search") return showSearch(this, options);
    return showOverview(this, options);
  }

  // Only an admin gets this page at all (worker/admin/access.js), so these are the two ways it can still be closed.
  showClosed(state) {
    const noSecondStep = state === "needs-two-steps";
    this.show(html`
      <section class="portal-panel account-form" aria-labelledby="closed-title">
        <h2 id="closed-title" tabindex="-1">${noSecondStep ? "One more step" : "You're signed out"}</h2>
        <p>${noSecondStep ? "This page shows other people's details, so a password alone doesn't open it. Set up the authenticator app in your security settings, and then come back." : "Sign in again to go on."}</p>
        <a class="btn" href="${link(noSecondStep ? "account/security/" : "account/#sign-in")}">${noSecondStep ? "Open security settings" : "Go to sign in"}</a>
      </section>
    `, { focus: false });
  }

  requestCard(request, index) {
    const { name, status } = request;
    const rows = [["Date", request.date && dayInWords(request.date, { weekday: "short", month: "long", day: "numeric", year: "numeric" })], ["Time", request.slot], ["Place", request.location], ["Travel estimate", request.travel], ["Account", request.account]].filter(([, value]) => value);
    const of = html`<span class="visually-hidden"> the request from ${name}</span>`;
    return html`
      <li class="portal-panel admin-card" id="request-${request.id}" tabindex="-1" data-request="${index}" data-kind="${status}">
        <div class="admin-card-head">
          <h3>${name}: ${request.session || "Not sure yet"}</h3>
          ${mark(request.waiting ? "New reply" : STATUS[status], needsAnswer(request))}
        </div>
        <p class="security-when">Sent ${ago(request.createdAt)} from ${request.email}</p>
        <p class="saved-notes">${request.message}</p>
        <dl class="account-details">${rows.map(([label, value]) => html`<div><dt>${label}</dt><dd>${value}</dd></div>`)}</dl>
        ${conversationView(request)}
        ${this.data.canReply ? replyForm(request, this.data, index) : replyMenu(this.data)}
        <div class="account-actions">
          ${status === "booked" ? "" : html`<a class="btn btn-small" href="#new-session=${request.id}">Book this session</a>`}
          ${this.data.canReply ? "" : html`<a class="btn btn-small btn-ghost" data-mail href="${mailLink(request.email, "Your session request")}">Reply by email</a>`}
          ${needsAnswer(request) ? html`<button class="btn btn-small btn-ghost" type="button" data-action="answered-${index}">Mark as answered${of}</button>` : ""}
          <a class="btn btn-small btn-ghost" href="${clientHash(request.email)}">Client<span class="visually-hidden"> ${name}</span></a>
          <button class="btn btn-small btn-ghost" type="button" data-action="close-${index}">${status === "closed" ? "Reopen" : "Close"}${of}</button>
        </div>
        <details>
          <summary>Delete${of}</summary>
          <form data-form="delete-${index}">
            <p>This removes the request and the emails under it from the site for good. What was emailed to you stays in your inbox.</p>
            <button class="btn btn-small btn-danger" type="submit">Delete request</button>
          </form>
        </details>
      </li>`;
  }

  // chosen is the id of the request to go to, if there is one.
  showRequests(options, chosen) {
    const { requests } = this.data;
    this.showTab("requests", html`
      <h2 class="admin-title" tabindex="-1">Booking requests</h2>
      <p class="account-hint">Everything sent with the booking form, newest first. Each one is deleted after 12 months.${this.data.canReply ? "" : " To answer from this page, finish “Replies from the admin page” in the repository's README."}</p>
      ${requests.length ? "" : emptyState({
        icon: "requests",
        title: "No requests yet",
        text: "When someone fills in the booking form, you get an email and the request shows up here. From it you can answer, or book the session with everything they told you filled in.",
        actions: html`<a class="btn btn-small" href="${link("#contact")}">See the booking form</a><a class="btn btn-small btn-ghost" href="#replies">Prepare your answers</a>`,
      })}
      ${filterBar(Object.entries(STATUS), requests.map(({ status }) => status))}
      <ul class="admin-list">${requests.map((request, index) => this.requestCard(request, index))}</ul>
    `, options);
    watchFilters(this.view);
    requests.forEach((request, index) => {
      const { id, name, email, status } = request;
      const card = this.view.querySelector(`[data-request="${index}"]`);
      if (this.data.canReply) watchReplyForm(this, request, this.data, index, { path: "requests", done: () => this.go("#requests", `Sent to ${request.name}.`) });
      else watchReplyMenu(card, this.data, name, (text) => (card.querySelector("[data-mail]").href = mailLink(email, "Your session request", text)));
      const markAs = (next, message = MARKED[next]) => async () => {
        await callAccount("/admin/requests/mark", { id, status: next });
        await this.go("#requests", message);
      };
      this.onClick(`answered-${index}`, markAs(status === "new" ? "answered" : status, MARKED.answered));
      this.onClick(`close-${index}`, markAs(status === "closed" ? "new" : "closed"));
      this.onSubmit(`delete-${index}`, async () => {
        await callAccount("/admin/requests/delete", { id });
        await this.go("#requests", "Request deleted.");
      });
    });
    if (chosen) this.view.querySelector(`#request-${CSS.escape(chosen)}`)?.focus();
  }
}
