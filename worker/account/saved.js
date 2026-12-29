// Saved photos and past booking requests. They live in the account, so every device
// that signs in sees the same ones.
import { catalog } from "../catalog.mjs";
import { ApiError, json, now } from "./http.js";
import { findSession, requireSession } from "./sessions.js";

const MAX_SAVED = 100;
const MAX_REQUESTS = 50;
const MAX_NOTES = 2000;

export async function listSaved(env, userId) {
  const [savedPhotos, requests] = await env.DB.batch([
    env.DB.prepare("SELECT id, photo, notes, version, created_at AS createdAt FROM saved_photos WHERE user_id = ? ORDER BY id DESC").bind(userId),
    env.DB.prepare("SELECT id, session, date, slot, location, created_at AS createdAt FROM session_requests WHERE user_id = ? ORDER BY id DESC").bind(userId),
  ]);
  return { savedPhotos: savedPhotos.results, requests: requests.results };
}

// Saving a photo that is saved already changes nothing.
export async function saveGalleryPhoto(request, env, body) {
  const session = await requireSession(request, env);
  const photo = String(body.photo);
  if (!catalog.photos.some(({ id }) => id === photo)) throw new ApiError(400, "That photo can't be saved.");
  const { meta } = await env.DB.prepare(
    "INSERT INTO saved_photos (user_id, photo, created_at) SELECT ?1, ?2, ?3 WHERE (SELECT COUNT(*) FROM saved_photos WHERE user_id = ?1) < ?4 ON CONFLICT DO NOTHING"
  ).bind(session.user_id, photo, now(), MAX_SAVED).run();
  if (!meta.changes) {
    const already = await env.DB.prepare("SELECT 1 FROM saved_photos WHERE user_id = ? AND photo = ?").bind(session.user_id, photo).first();
    if (!already) throw new ApiError(400, `An account can hold ${MAX_SAVED} photos. Remove one first.`);
  }
  return json({ ok: true });
}

export async function updateSaved(request, env, body) {
  const session = await requireSession(request, env);
  const notes = String(body.notes ?? "").trim();
  if (notes.length > MAX_NOTES) throw new ApiError(400, `Keep the notes to ${MAX_NOTES} characters.`);
  const { meta } = await env.DB.prepare("UPDATE saved_photos SET notes = ?, version = version + 1 WHERE id = ? AND user_id = ? AND version = ?")
    .bind(notes, Number(body.id) || 0, session.user_id, Number(body.version) || 0)
    .run();
  if (!meta.changes) throw new ApiError(409, "This photo's notes were changed or removed on another device, so your edit wasn't saved.", "changed");
  return json({ ok: true });
}

const removeFrom = (table) => async (request, env, body) => {
  const session = await requireSession(request, env);
  await env.DB.prepare(`DELETE FROM ${table} WHERE id = ? AND user_id = ?`).bind(Number(body.id) || 0, session.user_id).run();
  return json({ ok: true });
};
export const removeSaved = removeFrom("saved_photos");
export const removeRequest = removeFrom("session_requests");

const clip = (value, maxLength) => String(value ?? "").trim().slice(0, maxLength);

// Called once a booking request is sent. receivedId is its number in inquiries.
// Returns whether it was saved. It never fails, because the request itself has already gone through.
export async function rememberRequest(request, env, { session: wanted, date, slot, location }, receivedId) {
  try {
    const session = await findSession(request, env);
    if (!session) return false;
    await env.DB.batch([
      env.DB.prepare("INSERT INTO session_requests (user_id, session, date, slot, location, created_at, received_id) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .bind(session.user_id, clip(wanted, 60), clip(date, 10), clip(slot, 40), clip(location, 120), now(), receivedId ?? null),
      env.DB.prepare("DELETE FROM session_requests WHERE user_id = ?1 AND id NOT IN (SELECT id FROM session_requests WHERE user_id = ?1 ORDER BY id DESC LIMIT ?2)").bind(session.user_id, MAX_REQUESTS),
    ]);
    return true;
  } catch (error) {
    console.error("The request was sent but not saved to the account:", error.message);
    return false;
  }
}
