// The studio's sessions: the bookings clients paid for, and the ones an admin adds by hand.
// They are kept by day in the records table, because there is one session a day (worker/studio.mjs).
import { ApiError, EMAIL_PATTERN, FieldError, json, optionalText } from "../account/http.js";
import { catalog } from "../catalog.mjs";
import { dependencies } from "../store.mjs";
import { balanceOf, calendarFile, dayProblem, freeDate, manageLink, moveBooking, refundBooking, sendEmail, unavailable, update } from "../studio.mjs";
import { inField, lineIn, longText, neededDay } from "./fields.js";

const STAGES = ["booked", "editing", "delivered"];
const NAME = catalog.business.name;
const GONE = "That session isn't on that day any more. The client may have moved or cancelled it. Go back to the list.";

const depsFor = (request, env) => dependencies(env, new URL(request.url).origin);
const readBookings = async (store) => (await store.get("bookings")) ?? {};

async function findBooking(store, date) {
  const bookings = await readBookings(store);
  if (!Object.hasOwn(bookings, date)) throw new ApiError(404, GONE);
  return bookings[date];
}

// online says that money came through Stripe, which only a refund there can undo.
export async function listSessions(env) {
  const bookings = await readBookings(dependencies(env).store);
  return Object.entries(bookings).sort(([one], [other]) => (one < other ? -1 : 1)).map(([date, booking]) => ({
    date,
    name: booking.name ?? "", email: booking.email ?? "", package: booking.package ?? "", slot: booking.slot ?? "", location: booking.location ?? "", message: booking.message ?? "",
    stage: booking.stage ?? "booked", notes: booking.notes ?? "",
    depositPaid: booking.paidAt !== null, balancePaid: Boolean(booking.balancePaidAt), balance: balanceOf(booking),
    online: Boolean(booking.pi), balanceOnline: Boolean(booking.balancePi),
  }));
}

// The page asks for the visitor's own "today", which can be a day behind UTC.
function futureDay(value, field) {
  const day = neededDay(value, field);
  if (day < new Date(Date.now() - 864e5).toISOString().slice(0, 10)) throw new FieldError(field, "Pick a day that hasn't passed.");
  return day;
}

// An admin may use days that are closed or too soon for visitors, but never one that somebody has.
async function refuseTaken({ store, now }, day, field) {
  const problem = dayProblem(day, now, { ...(await unavailable(store, now)), blocked: [] }, {});
  if (problem === "booked") throw new FieldError(field, "There is a session on that day already.");
  if (problem === "held") throw new FieldError(field, "Someone is paying a deposit for that day right now. Try again in half an hour.");
}

// Emails the client if the admin wants that, and says how it went: "sent", "off" (not asked for, or
// client emails aren't set up) or "failed". The change itself is done by then, so this never throws.
async function tell(deps, wanted, booking, { subject, text, attachments }) {
  if (!wanted || !booking.email) return "off";
  try {
    const { ok, skipped } = await sendEmail(deps, { to: booking.email, subject, text: `Hi ${booking.name},\n\n${text}\n\n${NAME}`, attachments });
    return ok ? "sent" : skipped ? "off" : "failed";
  } catch (error) {
    console.error("A client was not told about a change:", error.message);
    return "failed";
  }
}
const manageLine = (deps, date, email) => {
  const link = manageLink(deps, date, email);
  return link ? `\n\nChange the date or cancel here:\n${link}` : "";
};

export async function addSession(request, env, body) {
  const deps = depsFor(request, env);
  const date = futureDay(body.date, "date");
  const name = lineIn("name", body.name, 100, "the client's name");
  const email = String(body.email ?? "").trim();
  if (email.length > 200 || !EMAIL_PATTERN.test(email)) throw new FieldError("email", "Enter the client's email address, like name@example.com.");
  if (!Object.hasOwn(catalog.packages, body.package)) throw new FieldError("package", "Choose a package.");
  const booking = {
    name, email, package: body.package,
    slot: inField("slot", () => optionalText(body.slot, 40, "time")), location: inField("location", () => optionalText(body.location, 120, "place")),
    message: "", notes: longText("notes", body.notes, 2000),
    paidAt: body.depositPaid ? deps.now : null, reminded: false, pi: null, notified: true,
  };
  await refuseTaken(deps, date, "date");
  // The bookings are the last word on who has a day, for a deposit that is paid at this moment too.
  let taken = false;
  await update(deps.store, "bookings", (bookings) => {
    taken = Object.hasOwn(bookings, date);
    return taken ? undefined : { ...bookings, [date]: booking };
  });
  if (taken) throw new FieldError("date", "There is a session on that day already.");
  await update(deps.store, "booked", (days) => (days.includes(date) ? undefined : [...days, date].sort()), []);
  if (body.request) await env.DB.prepare("UPDATE inquiries SET status = 'booked' WHERE id = ?").bind(Number(body.request) || 0).run();
  const text = `Your ${booking.package} session is booked for ${date}${booking.slot ? `, ${booking.slot.toLowerCase()}` : ""}${booking.location ? `, at ${booking.location}` : ""}.${manageLine(deps, date, email)}\n\nReply to this email with any questions.`;
  return json({ date, told: await tell(deps, body.tell, booking, { subject: `Your session is booked, ${date}`, text, attachments: calendarFile(date, `Your ${booking.package} session.`, booking) }) });
}

export async function updateSession(request, env, body) {
  const deps = depsFor(request, env);
  const date = String(body.date);
  if (!STAGES.includes(body.stage)) throw new FieldError("stage", "Choose where the session stands.");
  const notes = longText("notes", body.notes, 2000);
  let problem;
  await update(deps.store, "bookings", (bookings) => {
    problem = null;
    const booking = Object.hasOwn(bookings, date) ? bookings[date] : null;
    if (!booking) problem = new ApiError(404, GONE);
    // before is what the notes were when the page was opened.
    else if ((booking.notes ?? "") !== String(body.before ?? "")) problem = new ApiError(409, "These notes were changed on another device, so nothing was saved. Copy what you typed, then reload the page.", "changed");
    if (problem) return undefined;
    Object.assign(booking, { stage: body.stage, notes });
    // Money that came through Stripe isn't changed by hand.
    if (!booking.pi) booking.paidAt = body.depositPaid ? booking.paidAt || deps.now : null;
    if (!booking.balancePi) booking.balancePaidAt = body.balancePaid ? booking.balancePaidAt || deps.now : null;
    return bookings;
  });
  if (problem) throw problem;
  return json({ date });
}

export async function moveSession(request, env, body) {
  const deps = depsFor(request, env);
  const date = String(body.date);
  const to = futureDay(body.to, "to");
  const booking = await findBooking(deps.store, date);
  if (to === date) throw new FieldError("to", "The session is on that day now.");
  await refuseTaken(deps, to, "to");
  const problem = await moveBooking(deps.store, date, to);
  if (problem === "gone") throw new ApiError(404, GONE);
  if (problem) throw new FieldError("to", "There is a session on that day already.");
  const text = `Your ${booking.package} session is now on ${to}.${manageLine(deps, to, booking.email)}\n\nIf that day doesn't suit you, reply to this email.`;
  return json({ date: to, told: await tell(deps, body.tell, booking, { subject: `Your session is moved to ${to}`, text, attachments: calendarFile(to, `Your ${booking.package} session.`, booking) }) });
}

export async function cancelSession(request, env, body) {
  const deps = depsFor(request, env);
  const date = String(body.date);
  const booking = await findBooking(deps.store, date);
  const refund = Boolean(body.refund && booking.pi);
  if (refund && !env.STRIPE_SECRET_KEY) throw new ApiError(400, "Payments aren't set up on this site right now, so refund it in the Stripe dashboard.");
  if (refund && !(await refundBooking(deps, date, booking))) throw new ApiError(502, "Stripe refused the refund, so the session is still booked. Try again, or refund it in the Stripe dashboard.");
  await freeDate(deps.store, date);
  const text = `Your ${booking.package} session on ${date} is cancelled.${refund ? " What you paid is being refunded and should reach you in 5 to 10 days." : ""}\n\nReply to this email if you'd like another date.`;
  return json({ date, refunded: refund, told: await tell(deps, body.tell, booking, { subject: `Your session on ${date} is cancelled`, text }) });
}
