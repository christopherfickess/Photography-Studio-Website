// Deploys the site to Cloudflare. The pipeline runs this on every merge to main (see README.md).
// First it brings the database up to date with migrations/. If that fails, nothing is deployed.
// wrangler.jsonc describes everything the deploy sets up. The things it can't hold are
// secrets. They are passed along here, and one that is missing keeps its value from an earlier deploy.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SECRETS = ["CONTACT_TO", "RESEND_API_KEY", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", "MANAGE_SECRET", "STATS_TOKEN", "OAUTH_GITHUB_CLIENT_ID", "OAUTH_GITHUB_CLIENT_SECRET", "TURNSTILE_SITE_KEY", "TURNSTILE_SECRET"];

const run = (wranglerArguments) => spawnSync("npx", wranglerArguments, { stdio: "inherit" }).status ?? 1;

const migrated = process.argv.includes("--dry-run") ? 0 : run(["wrangler", "d1", "migrations", "apply", "DB", "--remote"]);
if (migrated !== 0) {
  console.error("The database could not be updated, so nothing was deployed.");
  process.exit(migrated);
}

const secrets = Object.fromEntries(SECRETS.map((name) => [name, process.env[name]?.trim()]).filter(([, value]) => value));
if (!secrets.CONTACT_TO) console.warn("CONTACT_TO is not set. The booking form keeps the inbox from an earlier deploy, or shows an error if there was none.");
if (!secrets.RESEND_API_KEY) console.log("::warning::RESEND_API_KEY is not set, so clients get no emails about bookings or accounts unless an earlier deploy had it. Requests still reach the owner.");
const wranglerArguments = ["wrangler", "deploy", ...process.argv.slice(2)];
const folder = mkdtempSync(join(tmpdir(), "deploy-"));
try {
  if (Object.keys(secrets).length) {
    const secretsFile = join(folder, "secrets.json");
    writeFileSync(secretsFile, JSON.stringify(secrets), { mode: 0o600 });
    wranglerArguments.push("--secrets-file", secretsFile);
  }
  process.exitCode = run(wranglerArguments);
} finally {
  rmSync(folder, { recursive: true });
}
