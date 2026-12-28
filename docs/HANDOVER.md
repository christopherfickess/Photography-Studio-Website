# Handover: how to run your site

The site is made of plain files. Words, prices and photos live in small data files in `content/`. After changing one, run `npm run build` (the deploy does this too). It checks your edits and stops with a plain message if something is wrong.

## Requests, sessions and clients
Sign in to the site with an admin account and choose **Admin page**. README.md says how to add an admin, and what each tab does.

## Edit in a browser (recommended)
Sign in to the site as an admin, open the admin page, and choose the content editor under Settings (`/admin/editor/`). Then sign in with GitHub. It needs a one-time setup (see README.md). Pick a section and save it: each edit becomes a pull request, and publishing merges it, which updates the site in a few minutes. Only people with write access to the repository can sign in.

## Edit the files directly
| File in `content/` | What it holds |
|---|---|
| `site.json` | Business name, menu, location, colours, footer links, search-engine details |
| `hero.json`, `about.json` | The top of the page and the About section |
| `packages.json` | Packages, prices, and deposits (`amount` and `deposit` are whole dollars; the deposit cannot exceed the price) |
| `print-sizes.json` | Print sizes and prices |
| `booking.json` | Minimum notice, closed weekdays, dates you are away |
| `faq.json`, `day.json` | Questions and the "day on a session" steps |
| `photos.json` | Photo titles, descriptions, and time of day |

## Change the colours
Edit `theme` in `site.json` (`accent`, `text`, `muted`, `soft`, and four `sky` colours). Run `npm run quality` afterwards: it fails if contrast gets too low.

## Change the fonts
Fonts are files in `public/fonts/`, set at the top of `public/css/style.css`. Only use fonts you are licensed to use (see [LICENSES.md](LICENSES.md)).

## Add or replace photos
See `photo-inbox/README.md`.

## Set your location
In `site.json`, set `location`. The booking form then shows sunrise, golden hour and sunset for the date a client picks.

## Take bookings and payments
All keys are secrets in GitHub, never files. [README.md](../README.md#optional-extras) lists them and where to get each one.
Until Resend is set up, booking requests reach you but clients get no emails. Until Stripe is set up, visitors see only the request form.
Paid dates disappear from the calendar by themselves, and a full refund in Stripe frees the date again. To close days yourself, or stop taking bookings for a while, use Settings on the admin page. It works at once. `blockedDates` in `booking.json` still works too.

## Reminders, backups, and problem alerts
- Clients get a reminder email two days before their session (once, with the balance due).
- The admin page downloads requests, sessions and clients as spreadsheets, under Search. To save a full copy of the bookings, set `STATS_TOKEN` (16 or more random characters) and run: `curl -H "Authorization: Bearer YOUR_STATS_TOKEN" https://your-site/api/export > bookings.json`. The file contains client names and emails, so keep it private.
- Cloudflare can put the database back to an earlier moment: `npx wrangler d1 time-travel restore photography-studio --timestamp=...` (7 days back on the free plan, 30 on the paid one).
- If a payment notice fails to process, you get an email.

## Kind words (testimonials)
Add real quotes in the editor under "Kind words", or in `content/testimonials.json`. Only use quotes a client has agreed you may publish. With none added, the section does not appear.

## If a request or booking does not arrive
Open `/api/availability?setup=1` on the live site. It shows `true` for each setting the site has. If one you added in GitHub shows `false`, run the Deploy workflow again. For the emails to you, Cloudflare keeps a log under Compute > Email Service > Email Sending > Activity log.

## Visitor counts
The site counts page views without cookies, IP addresses or user ids, and ignores visitors who send Do Not Track. They are under Visitors on the admin page.

## Replace the placeholder business details
Replace the business details in `site.json`, and the text in `public/privacy/index.html` and `public/terms/index.html`. Have a lawyer review them.

## Check everything still works
Run `npm run quality` for the page checks, and `npm test` and `npm run booking` for the booking and payment logic.

## Calm mode
Visitors can switch off the moving sky, walking fox and animations with the "Calm mode" button in the footer. The site also respects the device's "reduce motion" setting.
