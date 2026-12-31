# Fox & Fern Photography

A photographer's website: a photo gallery, a print preview, packages, and
online booking with deposits. It is a design template, so the business and its
prices are placeholders.

It is plain HTML, CSS and JavaScript component classes, plus a Cloudflare
Worker that takes bookings, payments and visitor counts, and runs the demo customer
accounts. Two packages run in the Worker: `@simplewebauthn/server` checks passkeys and
`uqr` draws a QR code. `libheif-js` opens HEIC photos in the browser. The others in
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
checks the site, creates the database, turns on email sending for the
domain, registers your inbox, and deploys. The deploy creates the web address
with its DNS record and certificate. Setup only adds what is missing, so it is
safe to run again.

1. **Create a Cloudflare API token.** Open [this link](https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_routes%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22dns%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22zone%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22account_settings%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22d1%22%2C%22type%22%3A%22edit%22%7D%5D&accountId=%2A&zoneId=all&name=Photography%20Studio%20deploy),
   which fills in the first six permissions, and add the last five yourself.
   Under Zone Resources, choose only `starlight-dogfood.me`. If you saved the
   travel site's token, you can use that one instead.

   | Scope | Permission | Access | Why |
   | --- | --- | --- | --- |
   | Account | Workers Scripts | Edit | Deploy the site |
   | Account | Account Settings | Read | Deploy the site |
   | Zone | Workers Routes | Edit | Connect the address |
   | Zone | DNS | Edit | Add DNS records |
   | Zone | Zone | Read | Find the domain |
   | Account | D1 | Edit | Create and update the database for bookings and accounts |
   | Account | **Email Sending** | Edit | Turn on the emails to you |
   | Account | **Email Routing Addresses** | Edit | Register your inbox |
   | Account | **Turnstile** | Edit | Create the bot check for sign-up (optional) |
   | Zone | **Email Routing Rules** | Edit | Bring answers to your replies back to the admin page (optional) |
   | Zone | **Zone Settings** | Edit | The same, unless you turn on Email Routing by hand (optional) |

   To add a permission to a token you already have, open
   [API Tokens](https://dash.cloudflare.com/profile/api-tokens), choose **...** >
   **Edit** beside it, and save. The token itself stays the same.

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
| Emails to clients about bookings and accounts | `RESEND_API_KEY` | Add `mail.starlight-dogfood.me` under [Domains](https://resend.com/domains) in Resend, then make a key with sending access to it. The travel site, Fox & Fern and the portfolio share that domain, because the free plan allows three. The senders are `BOOKINGS_FROM` and `ACCOUNT_FROM` in `wrangler.jsonc`. |
| Deposits and print orders | `STRIPE_SECRET_KEY` | [API keys](https://dashboard.stripe.com/test/apikeys) in Stripe. The pipeline sets up the payment notices. Turn on client emails too: the link to change or cancel a booking is in them. |
| A backup download of the bookings ([how](docs/HANDOVER.md#reminders-backups-and-problem-alerts)) | `STATS_TOKEN` | A password you make up, 16 characters or more. |
| Content editor at `/admin/editor/`, for admins | `OAUTH_GITHUB_CLIENT_ID`, `OAUTH_GITHUB_CLIENT_SECRET` | A [new OAuth app](https://github.com/settings/applications/new) in GitHub, with the callback URL `https://photography.starlight-dogfood.me/api/oauth/callback`. |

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
3. **Database:** run `npx wrangler d1 create photography-studio` once.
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

## Customer accounts

Demo accounts only. They work like the travel site's, and the two share most of their
code: `worker/account/` and the `account-*`, `security-settings`, `passkeys`, `password-box`
and `field-errors` scripts. When you fix something there, fix it on the other site too.
`worker/account/site.js` and `worker/account/saved.js` hold what is different here. Users
are separate: an account on one site doesn't work on the other.

- **Signing up** asks for a username, an email address and a password twice, or a passkey
  instead. Name, phone and home city are optional. Ten one-time backup codes follow, and then
  a PIN by email. Only a confirmed address can sign in or reset a password.
- **Passwords** are 12 characters or more, and are stored as salted scrypt hashes. A Durable
  Object does the hashing (`worker/account/hasher.js`), because the free plan gives a normal
  request too little time. After ten wrong ones in 15 minutes a username has to wait.
- **Passkeys** only work on the web address they were made on, so changing the address
  means everyone needs a new one.
- **Security settings:** password, passkeys, signed-in devices, an optional authenticator
  app, new backup codes, downloading the data and deleting the account. Changes there need a
  sign-in from the last ten minutes.
- **Bots.** Signing up needs Cloudflare Turnstile, which is free. The pipeline creates it.
  Without the Turnstile permission it warns, and sign-up works without the check.
- **Emails** go through Resend. Without `RESEND_API_KEY` none are sent and the rest works.
  `DAILY_TOTAL` in `worker/account/site.js` keeps room for the booking emails in the free
  plan's 100 a day.
- **Saved photos and requests.** Gallery photos can be saved with notes. Booking requests
  sent while signed in are listed, without the name, email or message.

To change the database, add a file to `migrations/` with the next number. Never edit one
that has been deployed. `npm run accounts` tests all of it in a browser with a pretend
fingerprint reader.

## Admin page

`/admin/` is for the people who run the site. It lists booking requests, follows each
session until the photos are delivered, and closes days for new bookings.

- **Who sees it.** Only admins. Everyone else gets the normal "page not found" at `/admin/`, and
  the account page shows an **Admin page** button to admins only.
- **Adding or removing an admin.** Create a normal account on this site first. Then open the
  [Admins workflow](https://github.com/christopherfickess/Photography-Studio-Website/actions/workflows/admins.yml), choose **Run workflow**, and type the username. Only people who can
  change this repository can run it, and nothing on the site itself can make an admin. The log is
  public, so it never shows the username. Admins of the travel site or the portfolio aren't admins here.
- **Two steps.** An admin with a password also has to turn on the authenticator app. An admin
  who only uses passkeys is fine as is.
- **Requests** are kept for 12 months (`KEEP_FOR` in `worker/admin/requests.js`, and the privacy
  page). The email is still sent as before. **Book this session** fills in the new session.
- **Replies from the admin page** go out through Resend and count toward its free 100 emails a day. The client's
  answer goes to `REPLY_ADDRESS` (`wrangler.jsonc`) with a key after a `+` that says which request it is about.
  Cloudflare's Email Routing hands it to `worker/conversation/`, which keeps it under the request and emails you
  that it came. Files aren't kept: the original email is forwarded to `CONTACT_TO`, and so is any answer that can't be saved.
  `worker/conversation/` is the same on the portfolio and the travel site, except for `site.js`.
  - **In their account:** clients who were signed in when they sent the request also see the replies on their account page, under
    **Past requests**, and can answer there (20 answers a day at most). Those answers land in the same conversation. Reading and
    answering there works without Email Routing. Someone who removed the request from their account only gets the emails.
  - **Set up once:** `tools/setup-replies.mjs` does it after each deploy, with the two optional Zone permissions
    in the table above and `RESEND_API_KEY`. It turns on Email Routing for the domain, which adds MX records to it. After adding
    the permissions, run the [Deploy workflow](https://github.com/christopherfickess/Photography-Studio-Website/actions/workflows/deploy.yml) again.
    Until then **Reply by email** opens your own mail program.
  - **Without Zone Settings:** in the [dashboard](https://dash.cloudflare.com/?to=/:account/email-service/routing), choose
    **Onboard Domain** and the domain, then turn on **subaddressing** in its **Settings**. Once is enough for every site on the
    domain. Run the Deploy workflow again: it checks the domain's mail records and adds the rule. It can't check subaddressing.
    If the domain has another provider's MX records, Cloudflare stops with an error.
  - **All by hand:** in Compute > Email Service > Email Routing, turn it on for the domain, turn on subaddressing in its
    settings, and add a rule that sends `REPLY_ADDRESS` to this site's Worker. Then give the Worker a secret `REPLIES_ON` with the value `yes`.
- **Sessions** come from paid deposits or are added by hand. There is one a day. Moving or
  cancelling one emails the client. Cancelling can refund what was paid on the site.
- **Clients** are everyone with a request or a session, told apart by email address. Notes on
  them are only for admins.
- **Calendar** has the sessions, the days people asked for, reminders and days off.
- **Replies.** `{name}` in a saved reply becomes the client's first name.
- **Visitors** has the page views. They are counted without cookies.
- **Settings.** Days off and pausing new bookings work at once. Words, prices and booking rules
  are changed in the content editor, which opens a pull request for each change.
- **Activity** lists what admins changed, for 12 months. **Search** also downloads spreadsheets (CSV).

`npm run admin` tests all of it in a browser.

## Structure

```
content/                  words, prices, photo list and booking rules; edit these
public/                   the site, published as it is
  index.html              home: gallery, print preview, packages, booking form
  account/                customer accounts and their security settings
  manage/                 where a client moves, cancels or pays for a booking
  thanks/, privacy/, security/, terms/, 404.html
  admin/                  the admin page, and the content editor (Decap CMS) in editor/
  _headers                security headers, and how long browsers keep photos and fonts
  js/, css/, fonts/, img/
worker/                   server code
  index.mjs               every /api/ address, and the daily reminders
  studio.mjs              bookings, payments, emails and counts
  account/                customer accounts
  admin/                  the admin page's server code, and who may open it
  travel.mjs              the travel fee estimate
  oauth.mjs               the content editor's sign-in
  store.mjs               reads and writes the database
migrations/               the database, one file per change
wrangler.jsonc            Cloudflare settings: address, email senders, rate limits
.github/workflows/        deploy.yml deploys main, quality.yml checks pull requests
tools/                    build scripts, Cloudflare setup, photo tool and checks
photo-inbox/              where new photos go before the photo tool runs
```

`npm run build` writes `public/js/content.generated.js`, `worker/catalog.mjs`,
`public/sitemap.xml`, `public/robots.txt` and parts of `public/index.html`.
Commit the result. The pull request checks fail if they don't match `content/`.
