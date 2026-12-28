// Who the admins are. Nothing on the site can make an account an admin: that only
// happens from the repository, with .github/workflows/admins.yml. To everyone else
// the admin page and its API don't exist, so they get the site's "not found" answers.
import { authenticatorIsOn } from "../account/authenticator.js";
import { ApiError } from "../account/http.js";
import { hasPassword } from "../account/passwords.js";
import { findSession } from "../account/sessions.js";
import { remember } from "./activity.js";

export const isAdmin = async (env, userId) => Boolean(await env.DB.prepare("SELECT 1 FROM admins WHERE user_id = ?").bind(userId).first());

// The admin page holds other people's details, so a password alone isn't enough.
// A passkey already asks for a fingerprint, face or PIN as well as the device.
const hasTwoSteps = async (env, userId) => (await authenticatorIsOn(env, userId)) || !(await hasPassword(env, userId));

// The admin who is asking, or null for everyone else. ready is false until they have a second step.
export async function findAdmin(request, env) {
  const session = await findSession(request, env);
  if (!session || !(await isAdmin(env, session.user_id))) return null;
  return { userId: session.user_id, ready: await hasTwoSteps(env, session.user_id) };
}

// Wraps everything on the admin page, so no part of it can forget to check or to be listed
// under Activity (see index.js). action is a name, a function that picks one from what was sent, or empty for only looking.
export const adminOnly = (work, action) => async (request, env, body, ctx) => {
  const admin = await findAdmin(request, env);
  if (!admin) throw new ApiError(404, "Not found.");
  if (!admin.ready) throw new ApiError(403, "Turn on the authenticator app first.");
  const response = await work(request, env, body, ctx);
  if (action) {
    // A session is known by its day, and after a move that is the new one.
    const { id, date } = await response.clone().json();
    await remember(env, admin.userId, typeof action === "function" ? action(body) : action, body.id ?? id ?? date);
  }
  return response;
};

// Everything under /admin/, with the content editor: the file for an admin, and for others
// exactly what any address that doesn't exist gives.
export async function adminPage(request, env) {
  let admin = null;
  try {
    admin = await findAdmin(request, env);
  } catch (error) {
    console.error("The admin page could not check who is asking:", error.message);
  }
  if (!admin) return env.ASSETS.fetch(new Request(new URL("/no-such-page", request.url)));
  const asset = await env.ASSETS.fetch(request);
  const page = new Response(asset.body, asset);
  // The editor's script is large, so the browser may keep it and ask whether it changed.
  page.headers.set("cache-control", new URL(request.url).pathname.startsWith("/admin/editor/") ? "private, no-cache" : "private, no-store");
  return page;
}
