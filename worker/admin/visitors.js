// The page counts that collect() in worker/studio.mjs writes, one record for each day.
import { json } from "../account/http.js";

const MOST_DAYS = 90;
const SHOWN = 15;

const top = (days, field) => {
  const totals = {};
  for (const day of days) for (const [name, count] of Object.entries(day[field] ?? {})) totals[name] = (totals[name] ?? 0) + count;
  return Object.entries(totals).sort(([, one], [, other]) => other - one).slice(0, SHOWN);
};

// Every day up to today (UTC, like the counts), also the ones without a visit.
export async function countVisitors(env, wanted) {
  const length = Math.min(MOST_DAYS, Math.max(1, Math.floor(Number(wanted)) || 30));
  const dates = Array.from({ length }, (_, index) => new Date(Date.now() - (length - 1 - index) * 864e5).toISOString().slice(0, 10));
  const { results } = await env.DB.prepare("SELECT key, value FROM records WHERE key >= ? AND key < 'day;'").bind(`day:${dates[0]}`).all();
  const found = new Map(results.map(({ key, value }) => [key.slice(4), JSON.parse(value)]));
  const days = dates.map((date) => ({ date, ...found.get(date) }));
  return { days: days.map(({ date, views = 0 }) => ({ date, views })), pages: top(days, "paths"), sources: top(days, "refs") };
}

export const showVisitors = async (request, env) => json(await countVisitors(env, new URL(request.url).searchParams.get("days")));
