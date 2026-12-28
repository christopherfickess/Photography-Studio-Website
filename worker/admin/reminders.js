// Reminders on the overview and the calendar. Every admin sees the same ones.
import { ApiError, json, now } from "../account/http.js";
import { checkDay, lineIn } from "./fields.js";

const MOST = 200;
const KEEP_DONE_FOR = 30 * 24 * 3600;

export async function listReminders(env) {
  const [, { results }] = await env.DB.batch([
    env.DB.prepare("DELETE FROM reminders WHERE done_at <= ?").bind(now() - KEEP_DONE_FOR),
    env.DB.prepare("SELECT id, text, day, done_at IS NOT NULL AS done FROM reminders ORDER BY done_at IS NOT NULL, day = '', day, id"),
  ]);
  return results.map((reminder) => ({ ...reminder, done: Boolean(reminder.done) }));
}

export async function addReminder(request, env, body) {
  const text = lineIn("text", body.text, 200, "what to remember");
  const day = checkDay(body.day, "day");
  const { meta } = await env.DB.prepare("INSERT INTO reminders (text, day) SELECT ?, ? WHERE (SELECT COUNT(*) FROM reminders) < ?").bind(text, day, MOST).run();
  if (!meta.changes) throw new ApiError(400, `There is room for ${MOST} reminders. Delete one first.`);
  return json({ ok: true });
}

export async function tickReminder(request, env, body) {
  const { meta } = await env.DB.prepare("UPDATE reminders SET done_at = ? WHERE id = ?").bind(body.done ? now() : null, Number(body.id) || 0).run();
  if (!meta.changes) throw new ApiError(404, "That reminder isn't there any more.");
  return json({ ok: true });
}

export async function deleteReminder(request, env, body) {
  await env.DB.prepare("DELETE FROM reminders WHERE id = ?").bind(Number(body.id) || 0).run();
  return json({ ok: true });
}
