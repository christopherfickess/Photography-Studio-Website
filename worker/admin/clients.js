// Clients are the people behind the requests and sessions, told apart by email address.
// The page groups them itself. Only the admins' notes come from here.
import { ApiError, EMAIL_PATTERN, json } from "../account/http.js";
import { longText } from "./fields.js";

const MOST_TEXT = 5000;
const KNOWN = `(SELECT lower(email) FROM inquiries UNION SELECT lower(json_extract(one.value, '$.email')) FROM json_each((SELECT value FROM records WHERE key = 'bookings')) AS one WHERE json_extract(one.value, '$.email') IS NOT NULL)`;

const addressOf = (value) => {
  const email = String(value ?? "").trim().toLowerCase();
  if (email.length > 254 || !EMAIL_PATTERN.test(email)) throw new ApiError(404, "That client isn't there any more.");
  return email;
};

// Notes go once the last request and session of that person are gone.
export const dropLooseNotes = (env) => env.DB.prepare(`DELETE FROM client_notes WHERE email NOT IN ${KNOWN}`).run();

// For deleting an account. Runs before the account itself goes, because the address is looked up there.
export const deleteNotesOn = (env, userId) => env.DB.prepare("DELETE FROM client_notes WHERE email = (SELECT lower(email) FROM profiles WHERE user_id = ? AND confirmed_at IS NOT NULL)").bind(userId);

export async function showClient(request, env) {
  const email = addressOf(new URL(request.url).searchParams.get("email"));
  const notes = await env.DB.prepare("SELECT text, version FROM client_notes WHERE email = ?").bind(email).first();
  return json({ notes: notes ?? { text: "", version: 0 } });
}

export async function saveNotes(request, env, body) {
  const email = addressOf(body.email);
  const text = longText("text", body.text, MOST_TEXT);
  const { meta } = await env.DB.prepare(
    `INSERT INTO client_notes (email, text) SELECT ?1, ?2 WHERE (?3 = 0 OR EXISTS (SELECT 1 FROM client_notes WHERE email = ?1)) AND ?1 IN ${KNOWN} ON CONFLICT (email) DO UPDATE SET text = ?2, version = version + 1 WHERE version = ?3`
  ).bind(email, text, Number(body.version) || 0).run();
  if (!meta.changes) throw new ApiError(409, "These notes were changed on another device, or the client is gone, so your edit wasn't saved.", "changed");
  return json({ ok: true });
}
