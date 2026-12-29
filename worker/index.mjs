// The site's server code. Cloudflare sends /api/* and /admin/ here (see run_worker_first in wrangler.jsonc),
// serves every other path from public/, runs scheduled() once a day, and email() when a client answers an email from the admin page.
import { handleAccount } from "./account/index.js";
import { rememberRequest } from "./account/saved.js";
import { adminPage } from "./admin/access.js";
import { keepInquiry } from "./admin/requests.js";
import { catalog } from "./catalog.mjs";
import { receiveAnswer } from "./conversation/index.js";
import { begin, finish } from "./oauth.mjs";
import { dependencies } from "./store.mjs";
import { alertOwner, availability, collect, createCheckout, exportData, handleRequest, handleStripeEvent, json, manageAct, manageView, reportError, sameOrigin, sendReminders, tokenOk, verifySignature } from "./studio.mjs";
import { quoteTravel } from "./travel.mjs";

// Cloudflare runs this one by itself (see durable_objects in wrangler.jsonc).
export { PasswordHasher } from "./account/hasher.js";

// True when one visitor sends too much (see ratelimits in wrangler.jsonc). Their address is not stored.
async function tooMany(limiter, request) {
  const { success } = await limiter.limit({ key: request.headers.get("cf-connecting-ip") || "unknown" });
  return !success;
}

async function readJson(request) {
  try { return await request.json(); } catch { return undefined; }
}

async function showAvailability(request, deps) {
  const body = await availability(deps);
  // /api/availability?setup=1 also says which settings this site has (yes or no, never the values).
  if (new URL(request.url).searchParams.has("setup")) {
    const names = ["CONTACT_TO", "RESEND_API_KEY", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "MANAGE_SECRET", "STATS_TOKEN", "OAUTH_GITHUB_CLIENT_ID", "OAUTH_GITHUB_CLIENT_SECRET"];
    body.setup = Object.fromEntries(names.map((name) => [name, Boolean(deps.env[name])]));
    body.setup.stripeMode = /^[sr]k_(test|live)_/.exec(deps.env.STRIPE_SECRET_KEY || "")?.[1] || "none";
  }
  return json(200, body);
}

async function startCheckout(request, deps) {
  if (await tooMany(deps.env.FORM_RATE_LIMIT, request)) return json(429, { error: "slow-down" });
  const body = await readJson(request);
  if (!body) return json(400, { error: "bad-json" });
  try {
    return await createCheckout(body, deps);
  } catch (error) {
    await alertOwner(deps, "A visitor could not start checkout", error);
    return json(error.status || 500, { error: "checkout-failed" });
  }
}

// The booking form. The page's script sends JSON. Without the script the browser posts the form itself,
// and gets the thank-you page or a line of text instead.
async function takeRequest(request, deps) {
  const plainForm = /^application\/x-www-form-urlencoded/i.test(request.headers.get("content-type") || "");
  const sorry = "Your request could not be sent. Go back, check the form, and try again in a minute.";
  const answer = (response) => {
    if (!plainForm) return response;
    if (response.ok) return new Response(null, { status: 303, headers: { Location: "/thanks/" } });
    return new Response(response.status === 409 ? "We aren't taking new bookings right now. Please try again later." : sorry, { status: response.status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  };
  if (await tooMany(deps.env.FORM_RATE_LIMIT, request)) return answer(json(429, { error: "slow-down" }));
  const body = plainForm ? Object.fromEntries(new URLSearchParams(await request.text())) : await readJson(request);
  if (!body) return answer(json(400, { error: "bad-json" }));
  let receivedId;
  const response = await handleRequest(body, { ...deps, keep: async (inquiry) => (receivedId = await keepInquiry(request, deps.env, inquiry)) });
  if (!response.ok || body["bot-field"]) return answer(response);
  return answer(json(200, { ok: true, saved: await rememberRequest(request, deps.env, body, receivedId) }));
}

async function manage(request, deps) {
  if (await tooMany(deps.env.LOOKUP_RATE_LIMIT, request)) return json(429, { error: "slow-down" });
  if (request.method === "GET") {
    const { searchParams } = new URL(request.url);
    return manageView({ date: searchParams.get("d") || "", t: searchParams.get("t") || "" }, deps);
  }
  const body = await readJson(request);
  if (!body) return json(400, { error: "bad-json" });
  try {
    return await manageAct(body, deps);
  } catch (error) {
    console.error("manage failed:", error.message);
    return json(500, { error: "manage-failed" });
  }
}

async function stripeWebhook(request, deps) {
  const raw = await request.text();
  if (!verifySignature(raw, request.headers.get("stripe-signature"), deps.env.STRIPE_WEBHOOK_SECRET, Math.floor(deps.now / 1000))) return json(400, { error: "bad-signature" });
  try {
    return json(200, await handleStripeEvent(JSON.parse(raw), deps));
  } catch (error) {
    await alertOwner(deps, "A payment notice could not be processed", error);
    return json(500, { error: "processing-failed" }); // Stripe tries again after a 500
  }
}

async function travelQuote(request, deps) {
  const { travel } = catalog.booking;
  if (!travel || travel.enabled === false) return json(404, { error: "travel-off" });
  if (await tooMany(deps.env.LOOKUP_RATE_LIMIT, request)) return json(429, { error: "slow-down" });
  const quote = await quoteTravel(new URL(request.url).searchParams.get("to") || "", deps, travel);
  return json(quote.ok ? 200 : 422, quote);
}

// JavaScript errors in visitors' browsers (js/lib/errors.js).
async function clientError(request, deps) {
  if (await tooMany(deps.env.LOOKUP_RATE_LIMIT, request)) return json(204, null);
  const text = await request.text();
  if (text.length > 4000) return json(413, { error: "too-big" });
  let body;
  try { body = JSON.parse(text); } catch { return json(400, { error: "bad-json" }); }
  try { return await reportError(request, body, deps); } catch { return json(204, null); }
}

async function countVisit(request, deps) {
  return collect(request, (await readJson(request)) || {}, deps);
}

async function exportBookings(request, deps) {
  if (!tokenOk(request, deps.env)) return json(401, { error: "unauthorised" });
  return json(200, await exportData(deps));
}

// Sign-in for the content editor at /admin/editor/.
const editorSignIn = (request, { env, now }) => begin({ env, url: request.url, now });
const editorSignedIn = (request, { env, now, fetch: fetchFn }) => finish({ env, url: request.url, cookie: request.headers.get("cookie"), fetch: fetchFn, now });

// ownPages: only this site's own pages may call it.
const ROUTES = {
  "/api/availability": { methods: ["GET"], answer: showAvailability },
  "/api/checkout": { methods: ["POST"], answer: startCheckout, ownPages: true },
  "/api/request": { methods: ["POST"], answer: takeRequest, ownPages: true },
  "/api/manage": { methods: ["GET", "POST"], answer: manage, ownPages: true },
  "/api/stripe-webhook": { methods: ["POST"], answer: stripeWebhook },
  "/api/travel-quote": { methods: ["GET"], answer: travelQuote },
  "/api/client-error": { methods: ["POST"], answer: clientError, ownPages: true },
  "/api/collect": { methods: ["POST"], answer: countVisit, ownPages: true },
  "/api/export": { methods: ["GET"], answer: exportBookings },
  "/api/oauth/auth": { methods: ["GET"], answer: editorSignIn },
  "/api/oauth/callback": { methods: ["GET"], answer: editorSignedIn },
};

export default {
  async fetch(request, env, ctx) {
    const { origin, pathname } = new URL(request.url);
    if (pathname === "/api/account" || pathname.startsWith("/api/account/")) return handleAccount(request, env, ctx);
    if (pathname === "/admin" || pathname.startsWith("/admin/")) return adminPage(request, env);
    const route = Object.hasOwn(ROUTES, pathname) ? ROUTES[pathname] : null;
    if (!route) return json(404, { error: "not-found" });
    if (!route.methods.includes(request.method)) return json(405, { error: "wrong-method" });
    if (route.ownPages && request.method === "POST" && !sameOrigin(request)) return json(403, { error: "bad-origin" });
    return route.answer(request, dependencies(env, origin));
  },

  // An email to REPLY_ADDRESS (wrangler.jsonc): a client answered.
  async email(message, env) {
    await receiveAnswer(message, env);
  },

  // Emails clients two days before their session.
  async scheduled(event, env) {
    const deps = dependencies(env, catalog.origin);
    try {
      await sendReminders(deps);
    } catch (error) {
      await alertOwner(deps, "Session reminders failed", error);
    }
  },
};
