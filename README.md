# Fox & Fern Photography

A photographer's website: a photo gallery, a print preview, packages, and
online booking with deposits. It is a design template, so the business and its
prices are placeholders.

It is plain HTML, CSS and JavaScript component classes, plus a Cloudflare
Worker that takes bookings, payments and visitor counts. The packages in
`package.json` are only for the content editor, building, checking and deploying.

[docs/HANDOVER.md](docs/HANDOVER.md) is the owner's guide: changing words, prices and photos.

## Run it on your computer

Needs Node 22 (the exact version is in `.node-version`).

```bash
npm install
npm run dev        # builds, then serves the site at http://localhost:4489 with made-up booking answers
npm run build      # checks content/ and rewrites the generated files
npm test           # tests of the booking code and the check scripts
npm run check:all  # everything the pull request checks run
npm run preview    # the site with its booking code, as Cloudflare runs it, at
                   # http://localhost:8787 (no real email, and a database of its own)
```

The browser checks need Chrome: run `npx playwright-core install chromium`
once, or set `CHROME_PATH` to a Chrome you already have.

## Deploying

Pick one of the two ways below. The pipeline is the easier one. Both need
`starlight-dogfood.me` to be in your Cloudflare account.

### With the pipeline (recommended)

`.github/workflows/deploy.yml` runs on every merge to `main`. It builds and
checks the site, creates the bookings database, turns on email sending for the
domain, registers your inbox, and deploys. The deploy creates the web address
with its DNS record and certificate. Setup only adds what is missing, so it is
safe to run again.

1. **Create a Cloudflare API token.** Open [this link](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_routes%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22dns%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22zone%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22account_settings%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22d1%22%2C%22type%22%3A%22edit%22%7D%5D&accountId=%2A&zoneId=all&name=Photography%20Studio%20deploy),
   which fills in the first six permissions, and add the two Email ones yourself.
   Under Zone Resources, choose only `starlight-dogfood.me`. If you saved the
   travel site's token, you can use that one instead: it has everything this needs.

   | Scope | Permission | Access | Why |
   | --- | --- | --- | --- |
   | Account | Workers Scripts | Edit | Deploy the site |
   | Account | Account Settings | Read | Deploy the site |
   | Zone | Workers Routes | Edit | Connect the address |
   | Zone | DNS | Edit | Add DNS records |
   | Zone | Zone | Read | Find the domain |
   | Account | D1 | Edit | Create and update the bookings database |
   | Account | **Email Sending** | Edit | Turn on the emails to you |
   | Account | **Email Routing Addresses** | Edit | Register your inbox |

2. **Add two secrets** in [this repository's Actions secrets](https://github.com/christopherfickess/Photography-Studio-Website/settings/secrets/actions):
   - `CLOUDFLARE_API_TOKEN`: the token from step 1
   - `CONTACT_TO`: the inbox for booking requests
3. **Run it.** Merging to `main` starts it, or use **Run workflow** on the
   [Deploy page](https://github.com/christopherfickess/Photography-Studio-Website/actions/workflows/deploy.yml).
   If the inbox is new to Cloudflare, it gets an email with a link to click
   once. The portfolio's inbox is already confirmed.

To change a secret, update it in GitHub and run the pipeline again.

### Optional extras

The site works without these. Add the secrets in the same place, then run the pipeline.

| What it turns on | Secret | Where it comes from |
| --- | --- | --- |
| Emails to clients | `RESEND_API_KEY` | Add `photography.starlight-dogfood.me` under [Domains](https://resend.com/domains) in Resend, then make a key with sending access to it. The sender is `BOOKINGS_FROM` in `wrangler.jsonc`. |
| Deposits and print orders | `STRIPE_SECRET_KEY` | [API keys](https://dashboard.stripe.com/test/apikeys) in Stripe. The pipeline sets up the payment notices. Turn on client emails too: the link to change or cancel a booking is in them. |
| Visitor counts at `/admin/stats.html` | `STATS_TOKEN` | A password you make up, 16 characters or more. |
| Content editor at `/admin/` | `OAUTH_GITHUB_CLIENT_ID`, `OAUTH_GITHUB_CLIENT_SECRET` | A [new OAuth app](https://github.com/settings/applications/new) in GitHub, with the callback URL `https://photography.starlight-dogfood.me/api/oauth/callback`. |

**Test and live payments.** Use a `sk_test_` key first. The pipeline refuses a
live key until the [repository variable](https://github.com/christopherfickess/Photography-Studio-Website/settings/variables/actions)
`GO_LIVE` is `true`. If you go back from live to test, first delete this site's
endpoint under Webhooks in Stripe's test mode, so the pipeline makes a new one.

### Manually

Cloudflare builds and deploys the site instead of GitHub. Do one or the other,
so the site isn't deployed twice.

1. **Turn the pipeline off:** on the [Deploy page](https://github.com/christopherfickess/Photography-Studio-Website/actions/workflows/deploy.yml),
   open the **...** menu and choose **Disable workflow**.
2. **Email:** in Cloudflare under Compute > Email Service, turn on Email
   Sending for `starlight-dogfood.me`, and add your inbox under Email Routing >
   Destination Addresses. Skip this if the portfolio already uses both.
3. **Bookings database:** run `npx wrangler d1 create photography-studio` once.
   The build's API token also needs Account > D1 > Edit.
4. **Connect this repository:** Workers & Pages > Create application > GitHub,
   then choose this repository.
   - Name: `photography-studio` (it must match `name` in `wrangler.jsonc`)
   - Production branch: `main`
   - Build command: `npm run build && npm run check:fast`
   - Deploy command: `npm run deploy`
   - Builds for other branches: off
   - Build variables, type Secret: `CONTACT_TO`, `MANAGE_SECRET` (a long random
     text that signs booking links; keep it the same), and any of the optional ones
5. **Payments**, if you use them: in Stripe, add a webhook for
   `https://photography.starlight-dogfood.me/api/stripe-webhook` with the events
   `checkout.session.completed` and `charge.refunded`, and add its signing
   secret as `STRIPE_WEBHOOK_SECRET`.

### Change the web address

Change `pattern` under `routes` in `wrangler.jsonc`, run `npm run build`, and
commit the result. The domain has to be in the same Cloudflare account. The
editor's OAuth app needs the new callback URL.

## Structure

```
content/                  words, prices, photo list and booking rules; edit these
public/                   the site, published as it is
  index.html              home: gallery, print preview, packages, booking form
  manage/                 where a client moves, cancels or pays for a booking
  thanks/, privacy/, terms/, 404.html
  admin/                  the content editor (Decap CMS) and visitor counts
  _headers                security headers, and how long browsers keep photos and fonts
  js/, css/, fonts/, img/
worker/                   server code
  index.mjs               every /api/ address, and the daily reminders
  studio.mjs              bookings, payments, emails and counts
  travel.mjs              the travel fee estimate
  oauth.mjs               the content editor's sign-in
  store.mjs               reads and writes the database
migrations/               the bookings database, one file per change
wrangler.jsonc            Cloudflare settings: address, email senders, rate limits
.github/workflows/        deploy.yml deploys main, quality.yml checks pull requests
tools/                    build scripts, Cloudflare setup, photo tool and checks
photo-inbox/              where new photos go before the photo tool runs
```

`npm run build` writes `public/js/content.generated.js`, `worker/catalog.mjs`,
`public/sitemap.xml`, `public/robots.txt` and parts of `public/index.html`.
Commit the result. The pull request checks fail if they don't match `content/`.
