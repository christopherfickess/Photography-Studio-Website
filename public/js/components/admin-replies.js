// The admin page's saved replies, and the menu that puts one in a message.
import { html } from "../core.js";
import { callAccount } from "../lib/account-api.js";
import { fillReply } from "../lib/admin-data.js";

// To start from. Nothing is saved until one is added.
const STARTERS = [
  { name: "First answer", text: "Hi {name},\n\nThank you for your request. I'll check the date and the light at your location, and get back to you within two business days. Is there a photo in the gallery that looks like what you have in mind?" },
  { name: "Ask for more details", text: "Hi {name},\n\nI'd love to hear a little more before we pick a date. How many people are coming, where would you like to go, and is there a time of day you prefer?" },
  { name: "That date is taken", text: "Hi {name},\n\nThe date you asked for is already booked. I could do the day before or the day after. Would one of those work for you?" },
  { name: "Before the session", text: "Hi {name},\n\nOur session is coming up. Wear comfortable shoes and layers, and plan to arrive ten minutes early so we don't miss the light. If the weather turns, I'll write to you the day before." },
  { name: "Your photos are ready", text: "Hi {name},\n\nYour photos are ready. Here is the link to your private gallery:\n\n[paste the link]\n\nTell me which ones you'd like to print. I hope you love them." },
  { name: "Ask for kind words", text: "Hi {name},\n\nI hope you're enjoying your photos. Would you write a sentence or two about the session? With your permission, I'd like to put it on my website." },
];

const fields = ({ name, text }) => html`
  <label class="field"><span>Name</span><input name="name" value="${name}" required maxlength="100" autocomplete="off" placeholder="First answer" /></label>
  <label class="field"><span>Text</span><textarea name="text" rows="6" required maxlength="1000" placeholder="Hi {name}, thanks for your request.">${text}</textarea></label>`;

export function showReplies(page, options) {
  const { replies } = page.data;
  const starters = STARTERS.filter(({ name }) => !replies.some((reply) => reply.name === name));
  page.showTab("replies", html`
    <h2 class="admin-title" tabindex="-1">Saved replies</h2>
    <p class="account-hint">Pick one when you write to a client about a request or a session. {name} becomes their first name, and you can change the text before you send it from your own email.</p>
    ${replies.length ? html`
      <ul class="admin-list">
        ${replies.map((reply, index) => html`
          <li class="portal-panel admin-card">
            <h3>${reply.name}</h3>
            <p class="admin-quote">${reply.text}</p>
            <button class="btn btn-small btn-ghost" type="button" data-action="copy-${index}">Copy text<span class="visually-hidden"> of ${reply.name}</span></button>
            <details>
              <summary>Change<span class="visually-hidden"> ${reply.name}</span></summary>
              <form data-form="reply-${index}" data-keep>
                ${fields(reply)}
                <div class="account-actions">
                  <button class="btn btn-small" type="submit">Save<span class="visually-hidden"> ${reply.name}</span></button>
                  <button class="btn btn-small btn-ghost" type="button" data-action="delete-reply-${index}">Delete<span class="visually-hidden"> ${reply.name}</span></button>
                </div>
              </form>
            </details>
          </li>`)}
      </ul>` : ""}
    ${starters.length ? html`
      <section class="portal-panel admin-wide" aria-labelledby="starters-title">
        <h2 id="starters-title">Ready-made replies</h2>
        <p>Add the ones you like, and then change the words to sound like you.</p>
        <ul class="admin-starters">${starters.map(({ name, text }, index) => html`<li><div><h3>${name}</h3><p class="admin-quote">${text}</p></div><button class="btn btn-small btn-ghost" type="button" data-action="starter-${index}">Add<span class="visually-hidden"> ${name}</span></button></li>`)}</ul>
      </section>` : ""}
    <section class="portal-panel admin-wide" aria-labelledby="new-reply">
      <h2 id="new-reply">Write your own</h2>
      <form data-form="new-reply" data-keep>
        ${fields({ name: "", text: "" })}
        <button class="btn btn-small" type="submit">Add reply</button>
      </form>
    </section>
  `, options);
  const save = async (reply) => {
    await callAccount("/admin/replies/save", reply);
    await page.go("#replies", "Reply saved.");
  };
  page.onSubmit("new-reply", ({ name, text }) => save({ name: name.value, text: text.value }));
  starters.forEach((starter, index) => page.onClick(`starter-${index}`, () => save(starter)));
  replies.forEach(({ id, text: saved }, index) => {
    page.onSubmit(`reply-${index}`, ({ name, text }) => save({ id, name: name.value, text: text.value }));
    page.onClick(`copy-${index}`, async () => {
      await navigator.clipboard.writeText(saved).catch(() => {
        throw new Error("The text couldn't be copied. Select it and copy it by hand.");
      });
      page.say("Copied.");
    });
    page.onClick(`delete-reply-${index}`, async () => {
      await callAccount("/admin/replies/delete", { id });
      await page.go("#replies", "Reply deleted.");
    });
  });
}

// Shows nothing while there are no saved replies.
export const replyMenu = ({ replies }) =>
  replies.length
    ? html`<label class="field"><span>Start from a saved reply</span>
        <select data-reply><option value="">None</option>${replies.map(({ name }, index) => html`<option value="${index}">${name}</option>`)}</select>
      </label>`
    : "";

// use gets the text with the client's name in it, or "" for none.
export function watchReplyMenu(root, { replies }, clientName, use) {
  const menu = root.querySelector("[data-reply]");
  menu?.addEventListener("change", () => use(menu.value === "" ? "" : fillReply(replies[menu.value].text, clientName)));
}
