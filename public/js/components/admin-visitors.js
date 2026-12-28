// The admin page's visitor counts. They hold no cookies, addresses or names (collect() in worker/studio.mjs).
import { html } from "../core.js";
import { callAccount } from "../lib/account-api.js";
import { dayInWords } from "../lib/admin-data.js";
import { counted, emptyState } from "./admin-parts.js";

const PERIODS = [7, 30, 90];
const HEIGHT = 120;
const shortDay = (day) => dayInWords(day, { month: "short", day: "numeric" });

// One column a day. The numbers are also in the table under it, for anyone who can't use the picture.
function columns(days) {
  const most = Math.max(...days.map(({ views }) => views));
  const step = 600 / days.length;
  const width = Math.min(step - 2, 24);
  return html`
    <figure class="visit-chart">
      <p class="visit-reading" data-reading>Busiest day: ${counted(most, "view")}</p>
      <svg viewBox="0 0 600 ${HEIGHT}" preserveAspectRatio="none" aria-hidden="true">
        ${days.map(({ date, views }, index) => {
          const height = views ? Math.max((views / most) * HEIGHT, 2) : 0;
          return html`<g data-day="${index}"><rect class="visit-hit" x="${index * step}" y="0" width="${step}" height="${HEIGHT}" /><rect class="visit-bar" x="${index * step + (step - width) / 2}" y="${HEIGHT - height}" width="${width}" height="${height}" /></g>`;
        })}
      </svg>
      <figcaption><span>${shortDay(days[0].date)}</span><span>${shortDay(days.at(-1).date)}</span></figcaption>
    </figure>`;
}

const table = (caption, first, rows) => html`
  <table class="visit-table">
    <caption>${caption}</caption>
    <thead><tr><th scope="col">${first}</th><th scope="col">Views</th></tr></thead>
    <tbody>${rows.map(([name, count]) => html`<tr><th scope="row">${name}</th><td>${count.toLocaleString("en-US")}</td></tr>`)}</tbody>
  </table>`;

export async function showVisitors(page, period, options) {
  const length = PERIODS.includes(Number(period)) ? Number(period) : 30;
  const { days, pages, sources } = await callAccount(`/admin/visitors?days=${length}`);
  const total = days.reduce((sum, { views }) => sum + views, 0);
  page.showTab("visitors", html`
    <h2 class="admin-title" tabindex="-1">Visitors</h2>
    <p class="account-hint">Page views, counted without cookies. Visitors who send Do Not Track aren't in here. Days start at midnight UTC.</p>
    <nav class="admin-filters" aria-label="Period">${PERIODS.map((count) => html`<a class="admin-filter" href="#visitors=${count}"${count === length ? html` aria-current="true"` : ""}>${count} days</a>`)}</nav>
    ${total ? html`
      <section class="portal-panel admin-wide" aria-labelledby="views-title">
        <h2 id="views-title">${counted(total, "page view")}</h2>
        <p>In the last ${length} days.</p>
        ${columns(days)}
        <details><summary>Views for each day</summary>${table("Page views for each day", "Day", days.toReversed().map(({ date, views }) => [dayInWords(date), views]))}</details>
      </section>
      <section class="portal-panel admin-wide">${table("Most viewed pages", "Page", pages)}</section>
      <section class="portal-panel admin-wide">${sources.length ? table("Where visitors came from", "Site", sources) : html`<p>No visitor came from a link on another site in this time.</p>`}</section>`
      : emptyState({ icon: "visitors", title: "No views in this time", text: "Every page somebody opens is counted here, with the site they came from." })}
  `, options);
  const reading = page.view.querySelector("[data-reading]");
  const start = reading?.textContent;
  page.view.querySelector(".visit-chart svg")?.addEventListener("pointerover", ({ target }) => {
    const { date, views } = days[target.closest("[data-day]")?.dataset.day] ?? {};
    reading.textContent = date ? `${dayInWords(date)}: ${counted(views, "view")}` : start;
  });
  page.view.querySelector(".visit-chart svg")?.addEventListener("pointerleave", () => (reading.textContent = start));
}
