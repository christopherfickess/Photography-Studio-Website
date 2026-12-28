// Prepares Cloudflare, and Stripe if there is a key for it, before a deploy. Run by .github/workflows/deploy.yml.
//   1. Finds the account that holds the site's domain, for the deploy step.
//   2. Creates the free database for bookings and customer accounts.
//   3. Turns on email sending for that domain. Cloudflare adds its DNS records.
//   4. Registers the owner's inbox. Cloudflare then emails that inbox a
//      link, which its owner has to click once.
//   5. Makes the secret that signs clients' booking links, once.
//   6. Tells Stripe where to send payment notices, once.
//   7. Creates the free bot check for sign-up.
// It reads first and only adds what is missing, so running it again is safe.
// A problem with email or the bot check is reported as a warning and does not stop the deploy.
// Any other problem does, and the site stays as it was.
import { randomBytes } from "node:crypto";
import { appendFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const API = "https://api.cloudflare.com/client/v4";
const STRIPE_EVENTS = ["checkout.session.completed", "charge.refunded"];

// A call with a body creates something, unless method says otherwise.
export function cloudflareClient(token) {
  return async function call(path, body, method = body ? "POST" : "GET") {
    const response = await fetch(API + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    const answer = await response.json().catch(() => ({}));
    if (!response.ok || answer.success === false) {
      const reasons = (answer.errors || []).map((error) => error.message).join("; ");
      throw Object.assign(new Error(`Cloudflare refused ${path.split("?")[0]} (HTTP ${response.status}) ${reasons}`.trim()), { status: response.status });
    }
    return answer.result;
  };
}

async function setUpDatabase(call, accountId, name, log) {
  const databasesPath = `/accounts/${accountId}/d1/database`;
  try {
    const databases = (await call(`${databasesPath}?name=${name}`)) || [];
    if (databases.some((candidate) => candidate.name === name)) {
      log(`The ${name} database is there.`);
      return;
    }
    await call(databasesPath, { name });
    log(`Created the ${name} database.`);
  } catch (error) {
    throw new Error(`The database for bookings can't be set up, so nothing was deployed. Add the permission Account > D1 > Edit to the API token at https://dash.cloudflare.com/profile/api-tokens, then run this again. ${error.message}`);
  }
}

async function setUpEmailSending(call, zoneId, domain, log) {
  const sendingPath = `/zones/${zoneId}/email/sending/subdomains`;
  const sender = ((await call(sendingPath)) || []).find((candidate) => candidate.name === domain);
  if (sender?.enabled) {
    log(`Email sending is already on for ${domain}.`);
    return;
  }
  await call(sendingPath, { name: domain }); // Cloudflare adds the DNS records itself
  log(`Turned on email sending for ${domain}.`);
}

async function registerInbox(call, accountId, inbox, log, warn) {
  const addressesPath = `/accounts/${accountId}/email/routing/addresses`;
  const registered = (await call(`${addressesPath}?per_page=50`)) || [];
  let address = registered.find((candidate) => candidate.email.toLowerCase() === inbox.toLowerCase());
  if (!address) address = await call(addressesPath, { email: inbox });
  // The address itself is never printed: logs can be read by anyone who can see the repository.
  if (address.verified) log("The owner's inbox is confirmed.");
  else warn("One click left: open the email Cloudflare sent to your CONTACT_TO inbox and confirm the address. Booking requests can't arrive until you do.");
}

// Returns the keys of the bot check. The secret is never printed.
async function setUpBotCheck(call, accountId, name, host, log) {
  const widgetsPath = `/accounts/${accountId}/challenges/widgets`;
  const existing = ((await call(`${widgetsPath}?per_page=50`)) || []).find((candidate) => candidate.name === name);
  const { sitekey, secret } = existing ? await call(`${widgetsPath}/${existing.sitekey}`) : await call(widgetsPath, { name, domains: [host], mode: "managed" });
  log(existing ? "The bot check is there." : `Created the bot check for ${host}.`);
  return { sitekey, secret };
}

// The names of the secrets the site already has. Cloudflare never shows their values.
async function existingSecrets(call, accountId, worker) {
  try {
    const secrets = (await call(`/accounts/${accountId}/workers/scripts/${worker}/secrets`)) || [];
    return secrets.map((secret) => secret.name);
  } catch (error) {
    if (error.status === 404) return []; // not deployed yet
    throw error;
  }
}

export function stripeClient(key) {
  return async function call(method, path, fields) {
    const response = await fetch(`https://api.stripe.com/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/x-www-form-urlencoded" },
      body: fields && new URLSearchParams(fields),
    });
    const answer = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`Stripe refused ${path} (HTTP ${response.status}) ${answer.error?.message || ""}`.trim());
    return answer;
  };
}

// Returns the secret that signs Stripe's notices when it is new, or nothing when the site has it.
export async function setUpStripe({ call, host, siteHasSecret, log }) {
  const url = `https://${host}/api/stripe-webhook`;
  const { data } = await call("GET", "/webhook_endpoints?limit=100");
  const existing = data.find((endpoint) => endpoint.url === url);
  if (existing && siteHasSecret) {
    log("Stripe sends payment notices to the site.");
    return undefined;
  }
  // Stripe shows the secret only when it creates an endpoint, so one whose secret was lost is replaced.
  if (existing) await call("DELETE", `/webhook_endpoints/${existing.id}`);
  const events = STRIPE_EVENTS.map((name, index) => [`enabled_events[${index}]`, name]);
  const { secret } = await call("POST", "/webhook_endpoints", [["url", url], ["description", "Bookings (made by the deploy pipeline)"], ...events]);
  log(`Told Stripe to send payment notices to ${url}.`);
  return secret;
}

// Returns the account's id, the secrets the site already has and, if it could be set up, the bot check's keys.
export async function setUpCloudflare({ call, domain, host, worker, database, inbox, log, warn }) {
  const [zone] = (await call(`/zones?name=${domain}`)) || [];
  if (!zone) throw new Error(`The API token can't see ${domain}. Check that the token's zone and account settings include it.`);

  await setUpDatabase(call, zone.account.id, database, log);
  try {
    await setUpEmailSending(call, zone.id, domain, log);
  } catch (error) {
    warn(`Email sending is not set up, so the booking form won't work yet. ${error.message}`);
  }
  if (inbox) {
    try {
      await registerInbox(call, zone.account.id, inbox, log, warn);
    } catch (error) {
      warn(`The owner's inbox is not registered. ${error.message}`);
    }
  } else {
    warn("The CONTACT_TO secret is not set, so the booking form won't work yet.");
  }
  let botCheck;
  try {
    botCheck = await setUpBotCheck(call, zone.account.id, `${database} sign-up`, host, log);
  } catch (error) {
    warn(`Sign-up has no bot check from this run. Add the permission Account > Turnstile > Edit to the API token at https://dash.cloudflare.com/profile/api-tokens, then run this again. ${error.message}`);
  }
  return { accountId: zone.account.id, siteSecrets: await existingSecrets(call, zone.account.id, worker), botCheck };
}

async function main() {
  const { CLOUDFLARE_API_TOKEN, CONTACT_TO, STRIPE_SECRET_KEY, GO_LIVE, GITHUB_ENV } = process.env;
  if (!CLOUDFLARE_API_TOKEN) throw new Error("The CLOUDFLARE_API_TOKEN secret is not set. README.md explains how to create it.");
  const stripeKey = STRIPE_SECRET_KEY?.trim();
  if (/^[sr]k_live_/.test(stripeKey || "") && GO_LIVE !== "true") throw new Error("STRIPE_SECRET_KEY is a live key, which takes real money. To allow that, set the repository variable GO_LIVE to true. Nothing was deployed.");
  const { unstable_readConfig: readConfig } = await import("wrangler");
  const config = readConfig({ config: "wrangler.jsonc" });
  const { accountId, siteSecrets, botCheck } = await setUpCloudflare({
    call: cloudflareClient(CLOUDFLARE_API_TOKEN),
    domain: config.vars.CONTACT_FROM.split("@")[1],
    host: config.routes[0].pattern,
    worker: config.name,
    database: config.d1_databases[0].database_name,
    inbox: CONTACT_TO?.trim(),
    log: console.log,
    warn: (message) => console.log(`::warning::${message}`),
  });

  const made = botCheck?.secret ? { TURNSTILE_SITE_KEY: botCheck.sitekey, TURNSTILE_SECRET: botCheck.secret } : {};
  if (!siteSecrets.includes("MANAGE_SECRET")) made.MANAGE_SECRET = randomBytes(32).toString("hex");
  if (stripeKey && GITHUB_ENV) made.STRIPE_WEBHOOK_SECRET = await setUpStripe({ call: stripeClient(stripeKey), host: config.routes[0].pattern, siteHasSecret: siteSecrets.includes("STRIPE_WEBHOOK_SECRET"), log: console.log });

  // Later steps in the workflow read these.
  if (!GITHUB_ENV) return;
  appendFileSync(GITHUB_ENV, `CLOUDFLARE_ACCOUNT_ID=${accountId}\n`);
  for (const [name, value] of Object.entries(made)) {
    if (!value) continue;
    console.log(`::add-mask::${value}`); // GitHub hides it from the log from here on
    appendFileSync(GITHUB_ENV, `${name}=${value}\n`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main().catch((error) => {
    console.log(`::error::${error.message}`);
    process.exit(1);
  });
}
