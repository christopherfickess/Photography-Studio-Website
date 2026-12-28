// The admin API, under /api/account/admin. account/index.js runs it, with the
// same checks on where a request comes from and how many there are.
import { ApiError, json } from "../account/http.js";
import { canReply, sendReply } from "../conversation/index.js";
import { adminOnly, findAdmin } from "./access.js";
import { latestActivity, listActivity, noteExport } from "./activity.js";
import { addSession, cancelSession, listSessions, moveSession, updateSession } from "./bookings.js";
import { addDaysOff, pauseBookings, readHours, removeDaysOff } from "./calendar.js";
import { dropLooseNotes, saveNotes, showClient } from "./clients.js";
import { addReminder, deleteReminder, listReminders, tickReminder } from "./reminders.js";
import { deleteReply, listReplies, saveReply } from "./replies.js";
import { deleteInquiry, listInquiries, markInquiry } from "./requests.js";
import { countVisitors, showVisitors } from "./visitors.js";

// Which of the optional services in README.md are on. Never the keys themselves.
const setUp = (env) => ({ clientEmails: Boolean(env.RESEND_API_KEY), payments: Boolean(env.STRIPE_SECRET_KEY), editor: Boolean(env.OAUTH_GITHUB_CLIENT_ID && env.OAUTH_GITHUB_CLIENT_SECRET) });

// Everything the page starts with. An admin without a second step is told to turn it on.
async function overview(request, env) {
  const admin = await findAdmin(request, env);
  if (!admin) throw new ApiError(404, "Not found.");
  if (!admin.ready) return json({ state: "needs-two-steps" });
  const [requests, sessions, hours, replies, reminders, latest, week] = await Promise.all([listInquiries(env), listSessions(env), readHours(env), listReplies(env), listReminders(env), latestActivity(env, 5), countVisitors(env, 7)]);
  await dropLooseNotes(env);
  return json({ state: "ok", requests, sessions, hours, replies, reminders, latest, viewsThisWeek: week.days.reduce((sum, { views }) => sum + views, 0), setUp: setUp(env), canReply: canReply(env) });
}

// What each one does, and its name in the activity list if it changes something.
const PROTECTED_ROUTES = {
  "GET /api/account/admin/client": [showClient],
  "GET /api/account/admin/activity": [listActivity],
  "GET /api/account/admin/visitors": [showVisitors],
  "POST /api/account/admin/requests/mark": [markInquiry, ({ status }) => `request-${status}`],
  "POST /api/account/admin/requests/reply": [sendReply, "request-replied"],
  "POST /api/account/admin/requests/delete": [deleteInquiry, "request-deleted"],
  "POST /api/account/admin/sessions/add": [addSession, "session-added"],
  "POST /api/account/admin/sessions/update": [updateSession, "session-changed"],
  "POST /api/account/admin/sessions/move": [moveSession, "session-moved"],
  "POST /api/account/admin/sessions/cancel": [cancelSession, "session-cancelled"],
  "POST /api/account/admin/clients/notes": [saveNotes, "notes-changed"],
  "POST /api/account/admin/reminders/add": [addReminder, "reminder-added"],
  "POST /api/account/admin/reminders/tick": [tickReminder, ({ done }) => (done ? "reminder-done" : "reminder-reopened")],
  "POST /api/account/admin/reminders/delete": [deleteReminder, "reminder-deleted"],
  "POST /api/account/admin/replies/save": [saveReply, "reply-saved"],
  "POST /api/account/admin/replies/delete": [deleteReply, "reply-deleted"],
  "POST /api/account/admin/pause": [pauseBookings, ({ paused }) => (paused ? "bookings-paused" : "bookings-open")],
  "POST /api/account/admin/days-off/add": [addDaysOff, "days-closed"],
  "POST /api/account/admin/days-off/remove": [removeDaysOff, "days-opened"],
  "POST /api/account/admin/exported": [noteExport, "list-downloaded"],
};
export const PROTECTED_PATHS = Object.keys(PROTECTED_ROUTES);

export const ADMIN_ROUTES = {
  "GET /api/account/admin": overview,
  ...Object.fromEntries(Object.entries(PROTECTED_ROUTES).map(([name, [work, action]]) => [name, adminOnly(work, action)])),
};
