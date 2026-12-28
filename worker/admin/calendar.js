// When the studio takes bookings: a pause switch and the days off. Both work at once.
// The rest of the rules are in content/booking.json, which is changed in the content editor.
import { ApiError, FieldError, json, optionalText } from "../account/http.js";
import { d1Store } from "../store.mjs";
import { update } from "../studio.mjs";
import { inField, neededDay } from "./fields.js";

const MOST = 100;
const LONGEST = 366;

export async function readHours(env) {
  const { paused = false, message = "", daysOff = [] } = (await d1Store(env.DB).get("hours")) ?? {};
  return { paused, message, daysOff };
}

export async function pauseBookings(request, env, body) {
  const message = inField("message", () => optionalText(body.message, 300, "message"));
  await update(d1Store(env.DB), "hours", (hours) => ({ ...hours, paused: Boolean(body.paused), message }));
  return json({ ok: true });
}

export async function addDaysOff(request, env, body) {
  const from = neededDay(body.from, "from");
  const until = body.until ? neededDay(body.until, "until") : from;
  const reason = inField("reason", () => optionalText(body.reason, 100, "reason"));
  const yesterday = new Date(Date.now() - 864e5).toISOString().slice(0, 10);
  if (until < from) throw new FieldError("until", "Pick a last day that comes after the first.");
  if (until < yesterday) throw new FieldError("from", "Those days have passed.");
  if ((Date.parse(until) - Date.parse(from)) / 864e5 >= LONGEST) throw new FieldError("until", "Close up to a year at a time.");
  let full = false;
  await update(d1Store(env.DB), "hours", (hours) => {
    // Days that have passed make room for new ones.
    const daysOff = (hours.daysOff ?? []).filter((other) => other.until >= yesterday && !(other.from === from && other.until === until));
    full = daysOff.length >= MOST;
    return full ? undefined : { ...hours, daysOff: [...daysOff, { from, until, reason }].sort((one, other) => (one.from < other.from ? -1 : 1)) };
  });
  if (full) throw new ApiError(400, `There is room for ${MOST} entries. Delete one first.`);
  return json({ ok: true });
}

export async function removeDaysOff(request, env, body) {
  await update(d1Store(env.DB), "hours", (hours) => ({ ...hours, daysOff: (hours.daysOff ?? []).filter(({ from, until }) => from !== body.from || until !== body.until) }));
  return json({ ok: true });
}
