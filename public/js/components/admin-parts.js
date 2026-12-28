// Small pieces the admin page's views share: icons, empty states, numbers and filters.
import { html } from "../core.js";
import { initials } from "../lib/admin-data.js";

// Drawn as lines in a 24 by 24 box.
const ICONS = {
  overview: "M4 11.5 12 5l8 6.5M6.5 10v9h11v-9",
  requests: "M4 6h16v12H4zM4 7l8 6 8-6",
  sessions: "M4 8h4l1.5-2.5h5L16 8h4v11H4zM12 16.5a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4z",
  clients: "M9 11a3.2 3.2 0 1 0 0-6.4A3.2 3.2 0 0 0 9 11zM3 19a6 6 0 0 1 12 0M16 5a3 3 0 0 1 0 6M17.5 13.5A6 6 0 0 1 21 19",
  calendar: "M4 6h16v14H4zM4 10.5h16M8 4v4M16 4v4",
  replies: "M4 5h16v11H10l-4 4v-4H4zM8 9h8M8 12.5h5",
  visitors: "M4 20h16M7 16v-4M12 16V6M17 16V9",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 9.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4zM9 19.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z",
  activity: "M12 20a8 8 0 1 0-8-8M4 7v5h5M12 8v4.5l3 2",
  search: "M10.5 17a6.5 6.5 0 1 0 0-13 6.5 6.5 0 0 0 0 13zM15.5 15.5 20 20",
  done: "M5 12.5 10 17l9-10",
};
export const icon = (name) => html`<svg class="admin-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}" /></svg>`;

export const counted = (count, one, more = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : more}`;

// For a view with nothing in it yet: what will be here, and what to do first.
export const emptyState = ({ icon: name, title, text, actions = "" }) => html`
  <section class="portal-panel admin-empty">
    ${icon(name)}
    <h3>${title}</h3>
    <p>${text}</p>
    ${actions ? html`<div class="account-actions">${actions}</div>` : ""}
  </section>`;

export const badge = (name) => html`<span class="admin-badge" aria-hidden="true">${initials(name)}</span>`;

// numbers is [count, label, hash] for each tile.
export const tiles = (numbers) => html`<ul class="admin-tiles">${numbers.map(([count, label, hash]) => html`<li>${hash ? html`<a href="${hash}"><strong>${count}</strong> ${label}</a>` : html`<span><strong>${count}</strong> ${label}</span>`}</li>`)}</ul>`;

// A list of links with a note beside each. items is { text, note, hash }.
export const links = (items) => html`<ul class="admin-links">${items.map(({ text, note, hash }) => html`<li><a href="${hash}">${text}</a>${note ? html`<span>${note}</span>` : ""}</li>`)}</ul>`;

export const mark = (text, waiting) => html`<span class="admin-mark${waiting ? " is-waiting" : ""}">${text}</span>`;

// Buttons that narrow down a list. kinds is [name, label] pairs. A kind nobody has is left out, and so is the whole
// row when there is nothing to choose between. Every item in the list says what it is with data-kind.
export function filterBar(kinds, itemKinds) {
  const present = kinds.map(([name, label]) => [name, label, itemKinds.filter((kind) => kind === name).length]).filter(([, , count]) => count);
  if (present.length < 2) return "";
  const button = (name, label, count) => html`<button type="button" class="admin-filter" data-filter="${name}" aria-pressed="${name === "" ? "true" : "false"}">${label} <span>${count}</span></button>`;
  return html`<div class="admin-filters" role="group" aria-label="Show">${button("", "All", itemKinds.length)}${present.map((kind) => button(...kind))}</div>`;
}

export function watchFilters(root) {
  root.querySelector(".admin-filters")?.addEventListener("click", ({ target }) => {
    const chosen = target.closest("[data-filter]");
    if (!chosen) return;
    for (const button of root.querySelectorAll("[data-filter]")) button.setAttribute("aria-pressed", String(button === chosen));
    for (const item of root.querySelectorAll("[data-kind]")) item.hidden = Boolean(chosen.dataset.filter) && item.dataset.kind !== chosen.dataset.filter;
    // A heading over nothing goes too.
    for (const group of root.querySelectorAll("[data-kind-group]")) group.hidden = !group.querySelector("[data-kind]:not([hidden])");
  });
}
