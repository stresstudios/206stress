# Stress Studios booking platform

Online booking for Stress Studios, LLC. Clients pick a service from the price
list, see the times when someone on that service's team is free, and lock
the slot with a deposit or full payment. Work that has no fixed slot (mixing,
mastering, music videos, reels) is taken as a paid request. The team gets
booking alerts, receipts and schedule reminders in Discord (and Lark, if set
up). Sign-in is by email or phone code, passkey, or Google.

**Stack:** Next.js 16 (App Router, TypeScript), Tailwind CSS 4, Supabase
(Auth + Postgres), Google Calendar API, Square Web Payments SDK + Payments
API, Lark Open Platform.

## How a booking works

```
client                    server                          third parties
------                    ------                          -------------
pick service + date  ->   GET /api/availability      ->   Google Freebusy (one call per
                          merge all busy time             required staff member) + held and
                          return open slots only          confirmed bookings in Postgres

pick slot            ->   POST /api/bookings
                          re-check live calendars
                          create_booking_hold()           status = pending_payment,
                                                          slot held for 15 minutes

enter card           ->   (Square iframe)            ->   Square returns a one-time token
                     ->   POST /api/payments         ->   Square CreatePayment
                          amount comes from the DB        (reference_id = booking id)

poll booking status       POST /api/webhooks/square  <-   Square payment.updated (signed)
                          verify signature
                          record_square_payment()         status = confirmed
                          then, after responding:    ->   Google Calendar events for the team
                                                     ->   Discord (+ Lark): booking + receipt alerts
                                                     ->   Lark Base: tracking-sheet row
```

Three rules hold the design together:

1. **A booking is confirmed only by Square's signed webhook.** The payment
   route never confirms, so nothing the browser sends can produce a
   confirmed session.
2. **Availability fails closed.** If a required staff member has not linked a
   calendar, or Google cannot be reached, no slots are offered rather than
   risk a double-booking.
3. **Postgres has the last word on double-booking.** An exclusion constraint
   on `booking_staff` makes overlapping active bookings for one person
   impossible, whatever the application does.

## Hours

The studio is hybrid and open 24/7, so there are no opening hours. Any start
time is offered (every 30 minutes, around the clock) as long as it is at
least 2 hours away and someone on the service's team is free; sessions may run
past midnight. The 2-hour notice is enforced in the database as well as in
the app. `MIN_NOTICE_MINUTES` and `SLOT_STEP_MINUTES` in
`src/lib/availability/index.ts` change the notice and the spacing.

## Services and pricing

The price list lives in the `services` table (`supabase/seed.sql` holds the
2026 prices). Two columns decide how a service behaves:

| `pricing` | Charged online                                   | Used for                      |
| --------- | ------------------------------------------------ | ----------------------------- |
| `hourly`  | rate x hours chosen (at least `min_hours`)       | Tracking, podcast, photo shoot |
| `flat`    | `price_cents`                                    | Mastering, music video        |
| `quote`   | `fixed_deposit_cents` only; team quotes the rest | Mixing, reels                 |

| `scheduling` | Behaviour                                                        |
| ------------ | ---------------------------------------------------------------- |
| `slot`       | Customer picks a time from the consolidated team calendar        |
| `request`    | No time picked; customer describes the project and pays, and the request shows under "Open requests" on `/admin` and in Lark |

Deposits are `deposit_percent` of the total unless `fixed_deposit_cents` is
set. Services with `allow_pay_in_full = false` (mastering) take only the
deposit online; the balance is collected once the work is delivered.
`details` holds the bullet points shown under each price.

**Session length.** `max_hours` is empty by default, meaning no limit. Admins
can set or clear a limit per hourly service under "Session length limits" on
`/admin`. (The API still refuses anything over a week, as a guard against
nonsense input.)

**Add-ons** are optional paid extras chosen at checkout, stored in
`service_addons`. Rush mix and master (+$50, priority delivery in 3-5 days)
is an add-on on Tracking Session. Its price is added to the total, so the
deposit covers half of it. Each booking keeps a copy of the add-on's name and
price in `booking_addons`, and add-ons appear in Lark messages, the tracking
sheet and calendar events. Overtime and extra photo edits are still listed
for customers but charged on the day.

## Balances

Whatever is left after the deposit (the rest of a session, mastering once the
final master is done, a quoted price) can be settled two ways:

- **Online.** A confirmed booking with money owed shows a "Pay balance"
  button under My bookings, leading to `/pay/{booking id}`. The charge goes
  through `POST /api/payments` like a deposit, and the amount paid only moves
  when Square's signed webhook arrives. The route refuses to charge if the
  balance changed since the page loaded, or if another card payment for the
  booking is still waiting on its webhook, so a balance cannot be charged
  twice by accident.
- **Marked paid by staff.** Employees and admins see "Balances due" on
  `/admin`. If a client paid cash, by card at the studio or by transfer,
  staff enter the amount (blank means the whole balance), how it was paid and
  an optional note, then press "Mark paid". These rows are stored in
  `payments` with the staff member's id. Admins can undo one entered by
  mistake; online card payments are refunded in Square instead.

For quote-priced work (mixing, reels), staff first set the final price on the
same list. The deposit counts towards it, and the rest becomes the balance.
Every change posts to Discord (and the Lark finance channel, if set up) and
updates the tracking sheet. If a client pays online at the same moment staff mark it paid, the
booking shows as overpaid on `/admin` and in the alert so the difference can be
refunded.

## Sign-in and accounts

There are no passwords. `/login` offers four ways in, and the first time any
of them is used it creates the account:

1. **Passkey** (Supabase Auth's WebAuthn support): Face ID, Touch ID, Windows
   Hello, a phone or a security key.
2. **Google** (Supabase's Google provider).
3. **Email code.** Supabase emails a 6-digit code (the email also carries a
   link, which works on the same device).
4. **Phone code.** Supabase texts a 6-digit code.

New accounts land on `/account/passkey`, which asks for their name and a
contact email (where receipts and quotes go), then offers a passkey.

`/account` is where people manage everything later:

- **Your details:** name, contact email and phone.
- **Sign-in methods:** add or change the sign-in email or phone (confirmed
  with a code) and connect or disconnect Google. Google can only be removed
  while another way in exists.
- **Passkeys:** add or remove them.
- **Google Calendars:** see below.

## Google Calendars

Anyone can connect one or more Google accounts from `/account` (staff can
also use `/admin`). Each connection has switches:

- **Add my sessions** (everyone): confirmed sessions are put on that
  calendar. Customers get "Session at Stress Studios" with the studio
  address; staff get the client's name, contact details and notes.
  Connecting a calendar also adds sessions that are already booked.
- **Block bookings when I'm busy** (staff only): busy times on that calendar
  hide clashing slots. Only busy/free blocks are read, never event details.

A staff member can be booked only when at least one of their calendars
blocks bookings and none of those calendars needs reconnecting (the site
fails closed rather than risk a double booking). Admins see everyone's
connections under "Team calendars" on `/admin` and can remove a stale one.

Tokens are encrypted (AES-256-GCM, `TOKEN_ENCRYPTION_KEY`) in
`calendar_connections`, which only the server can read.

## Customer emails

Sent through [Resend](https://resend.com) when `RESEND_API_KEY` and
`EMAIL_FROM` are set (otherwise skipped and logged), to the email on the
customer's profile:

| Email | Sent when |
| --- | --- |
| Booking confirmed / request received | Square confirms the first payment |
| Payment received | A balance is paid online, or staff mark a payment |
| Your quote is ready | Staff set the final price; shows quote − deposit = balance, with a pay link |
| Your balance is ready to pay | Staff press "Email … a payment request" on `/admin` (e.g. when a final master is delivered) |
| Session reminder | The day before a session, from the daily job |

Each email is recorded in `notification_log` before it is sent, so retries
never send it twice. Square also emails its own card receipt for every
online payment. The site does not use Square Invoices; the quote and payment
request emails, with their pay links, take that role.

## Managing bookings

On `/admin`, each booking has buttons for the team:

- **Mark done** (and **Undo done**) once a session or request is finished.
  Sessions from the last 30 days are listed under "Past and cancelled
  sessions", so finished ones can be closed out.
- **Cancel…** frees the time, removes the session from Google Calendars,
  alerts the team and, unless unticked, emails the client with the optional
  reason. It doesn't refund: refund anything owed in the Square Dashboard.
- **Delete…** (admins only) removes a booking for good. Only bookings with
  no money taken can be deleted; paid bookings are cancelled so payment records
  are kept.
- **Edit balance…** (admins only) raises or lowers what a client still owes
  on a booking that isn't paid in full. The deposit or anything else already
  paid is never changed, and paid-in-full bookings can't be edited. Quotes
  still waiting for a price use the quote form under "Balances due".

### Cash bookings

Admins can add a session for a client paying cash under "Add a cash
booking" on `/admin`. The client must already have an active account (found
by email or phone). Nothing is charged or owed on the site; the booking is
marked "Paid in person" everywhere and exists so the team gets the Discord
alert and calendar events, and the client gets the confirmation email
(optional) and the day-before reminder. The person running it is the one
picked, or the least busy free person on that service's team; their Google
Calendar and existing sessions are checked first. The 2-hour notice for
online bookings doesn't apply.

### Who gets the work

- **Sessions** go to one person. A time is offered when anyone ticked for
  that service is free; the booking goes to whichever free person has the
  fewest upcoming sessions, so work is spread evenly.
- **Offer to team**: whoever runs a session (or an admin) can offer it up.
  They stay on it until someone takes it. Any other team member can press
  **Take it** under "Up for grabs"; their Google Calendar is checked first,
  and the calendar event moves from the old person to the new one.
- **Paid requests** are first come, first served. Anyone on the team can
  **Claim** one; the claimer or an admin can **Release** it again.
- Discord is told when a session is offered, taken, claimed or released.

### Prices

Admins change what each service and add-on costs under "Prices" on
`/admin`. New prices apply to new bookings; existing bookings keep theirs.

## File delivery (Cloudflare R2)

Files live in a private R2 bucket (no public access, no r2.dev URL). The
browser uploads and downloads straight to R2 with signed links that last 15
minutes, made only after the site checks who is asking.

- **Previews** (tagged mixes, watermarked or low-res photos and video) and
  **finals** are uploaded by staff from the booking's **Files** page on
  `/admin`. Clients can upload their own **stems and references** from My
  bookings. Big files go up in parts and resume if the upload is cut off:
  pick the same file again.
- Clients see their files under My bookings. Previews download any time.
  **Finals stay locked** (padlock and "Pay $X to unlock") until the booking is
  paid off: nothing owed and no quote still waiting. Cash bookings unlock
  only when an admin presses **Release files**.
- When finals unlock (or more finals land on a paid booking), the client is
  emailed "Your files are ready" and Discord is told.
- **Storage stays under Cloudflare's free 10 GB.** New uploads are refused
  past 9.5 GB. Previews and finals the client has downloaded are cleared by
  the daily job 3 days after the first download, and when space is needed
  for an upload, files downloaded at least 6 hours earlier go first, oldest
  download first. The bucket's lifecycle rule deletes anything after 90 days,
  and unfinished uploads after 7. Staff can delete any file; client uploads
  are not cleared automatically, so delete stems once you have them.
- Setup: an R2 API token with **Object Read & Write** on this bucket only,
  then `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and
  `R2_BUCKET` in Vercel. The bucket's CORS policy must allow the site's
  origins (GET, PUT, HEAD, all headers, expose `ETag`).

## Discord

Set `DISCORD_WEBHOOK_URL` (Discord: channel settings > Integrations >
Webhooks > New Webhook > Copy Webhook URL) to get every team alert in one
channel:

- **New booking or request:** client name, email / phone, session type,
  requested date and time, notes, and what was paid. Posted once Square
  confirms payment, so abandoned checkouts don't appear.
- **Payments:** online card payments and balances, and payments staff mark
  as paid or remove, with a link to the Square receipt.
- **Quotes:** when staff set the final price of quote-priced work.
- **Refund needed:** money that arrived for a slot that was no longer free.
- **Daily schedule:** the next day's sessions, at 01:00 UTC.

The same alerts also go to Lark when its webhooks are set (see setup
step 6). The URL is read only on the server and never sent to the browser. Mentions are switched off,
so "@everyone" in a client's notes can't ping the server.

## Project layout

```
supabase/migrations/        schema, RLS policies, booking/payment functions
supabase/seed.sql           2026 price list and the rush add-on
src/proxy.ts                session refresh + sign-in gate (/dashboard, /admin, /pay)
src/lib/
  auth.ts                   session user, role guards
  availability/intervals.ts pure interval maths (merge, consolidate, slots)
  availability/index.ts     multi-calendar aggregation engine
  google/                   OAuth flow, token refresh, Freebusy, event insert
  square.ts                 CreatePayment, webhook signature check
  lark/                     bot webhooks, Open API client, cards, Base sync
  bookings.ts               post-payment side effects
  email/                    Resend sender, customer email templates
  discord.ts                new-booking webhook (server only)
  phone.ts                  phone number normalising and display
  crypto.ts                 AES-256-GCM token encryption, signed OAuth state
src/app/
  api/availability          GET   public slot list
  api/bookings              POST  place a hold; GET /:id for status
  api/payments              POST  charge a card token (deposit or balance)
  api/webhooks/square       POST  payment confirmation
  api/webhooks/lark         POST  Lark event subscription ("schedule" command)
  api/google/oauth/*        staff calendar linking
  api/cron/reminders        GET   daily schedule post + hold clean-up
  book, dashboard, admin, pay/[id], login, account, account/passkey
tests/                      availability, pricing, balance, time-zone and webhook tests
```

## Roles

| Role       | Can                                                                 |
| ---------- | ------------------------------------------------------------------- |
| `customer` | Book and pay, see their own bookings and payments, add sessions to their Google Calendar |
| `employee` | Also: block bookings with their Google Calendars, see all bookings and their own sessions, mark balances paid and set quoted prices on `/admin` |
| `admin`    | Also: undo a payment marked by mistake, add and remove team members, see and remove team calendar connections, set session length limits, edit services and staff assignments |

Roles live in `profiles.role` and are enforced twice: by row level security in
Postgres, and by `requireRole()` in every route handler. New sign-ups are
always `customer`. Browser clients have no write access to `role` at the
column-privilege level; role changes go through the admin page.

## Setup

1. **Install**

   ```bash
   npm install
   ```

   ```bash
   cp .env.example .env.local
   ```

2. **Supabase.** Create a project, run every file in `supabase/migrations/`
   in order (SQL editor or `supabase db push`), then run `supabase/seed.sql`.
   Then, under Authentication:
   - **URL Configuration:** set Site URL to `APP_URL` and add
     `{APP_URL}/auth/callback` to Redirect URLs.
   - **Sign In / Providers:** enable **Google** (an OAuth client whose
     redirect URI is `https://<project>.supabase.co/auth/v1/callback`), and
     **Allow manual linking** so people can connect Google to an existing
     account. For phone codes, enable **Phone** and connect an SMS provider
     (Twilio, MessageBird, Vonage or Textlocal).
   - **Emails > Templates:** add `{{ .Token }}` to the Magic Link, Confirm
     signup and Change email address templates so the email includes the
     6-digit code.
   - **Passkeys:** enable passkey authentication and set the Relying Party ID
     to the site's bare domain (`madebystress.com`) and the origin to
     `APP_URL`. Choose the domain before launch: changing the Relying Party
     ID later invalidates every passkey.

3. **First admin.** Sign in once through `/login`, then in the SQL editor:

   ```sql
   update public.profiles set role = 'admin' where email = 'you@example.com';
   ```

   Engineers sign up on the site, then you add them under Team on `/admin`
   by the email or phone they used. (The admin page lists only the team;
   customers appear there only through their bookings.) Then, under
   "Who runs each session", tick who can run each calendar-booked service.
   People ticked are bookable once they connect a Google Calendar (from
   `/account` or `/admin`); until then they are skipped.

4. **Google.** In Google Cloud, enable the Calendar API and create an OAuth
   client (Web application) with redirect URI
   `{APP_URL}/api/google/oauth/callback`. Scopes requested: `calendar.events`
   (everyone, to add confirmed sessions) and `calendar.freebusy` (staff only:
   busy blocks, never event details). `calendar.events` is a sensitive scope:
   until the OAuth consent screen is published and verified by Google, only
   the test users listed on it can connect.

5. **Square.** Create an application, copy the application id, location id
   and access token. Under Webhooks, add a subscription for
   `payment.created` and `payment.updated` pointing at
   `{APP_URL}/api/webhooks/square` and copy its signature key. The URL
   registered must match `APP_URL` exactly, since it is part of the signature.

6. **Lark (optional).** Discord already gets every alert. To also use Lark,
   add a custom bot to each channel (bookings, finance, schedule)
   and paste the webhook URLs into `.env.local`. One URL is enough to start;
   the others fall back to it. Optionally create a self-built app for:
   - **Tracking sheet:** a Base table with columns `Booking ID`, `Client`,
     `Email`, `Service`, `Team` (text), `Start`, `End` (date), `Status`
     (text), `Total`, `Paid`, `Balance` (number). Give the app edit access.
   - **Schedule command:** subscribe to `im.message.receive_v1` with request
     URL `{APP_URL}/api/webhooks/lark`; mention the bot with "schedule" or
     "schedule tomorrow".

7. **Emails and Discord.** Create a Resend account, verify your domain, and
   set `RESEND_API_KEY` and `EMAIL_FROM`. Put the Discord webhook URL in
   `DISCORD_WEBHOOK_URL`. Locally these go in `.env.local`; on Vercel, in
   Project Settings > Environment Variables (then redeploy).

8. **Reminders.** `vercel.json` calls `/api/cron/reminders` daily at 01:00
   UTC, posting the next day's sessions to Discord (and Lark) and emailing each client. Any scheduler works: send
   `Authorization: Bearer $CRON_SECRET`.

## Hosting

- **Code:** `stresstudios/206stress` on GitHub, branch `main`. GitHub Actions
  (`.github/workflows/ci.yml`) runs typecheck, lint and tests on every push
  and pull request.
- **Site:** the Vercel project `madebystress` builds every push to `main` and
  serves `https://madebystress.com` (`www` redirects to it). Environment
  variables live in Project Settings > Environment Variables; a change only
  takes effect after a redeploy.
- **Before payments are set up:** until `NEXT_PUBLIC_SQUARE_APPLICATION_ID`,
  `NEXT_PUBLIC_SQUARE_LOCATION_ID`, `SQUARE_ACCESS_TOKEN` and
  `SUPABASE_SERVICE_ROLE_KEY` are all set, `/book` and `/pay` show an
  "opens soon" notice in place of the card form.
- **Database:** Supabase project `madebystress`. New migrations in
  `supabase/migrations/` are applied by hand (SQL editor or
  `supabase db push`); Vercel does not run them.

## Development

```bash
npm run dev
```

```bash
npm test
```

```bash
npm run typecheck
```

```bash
npm run lint
```

Square can only deliver webhooks to a public URL, so local checkout stays at
"Confirming your payment" unless the dev server is exposed through a tunnel
and that URL is registered in the Square sandbox (set `APP_URL` to match).

## Not built yet

- Cancellation, rescheduling and refunds (bookings can be cancelled in SQL;
  refunds are issued in the Square Dashboard).
- Charging on-the-day extras (overtime, extra photos) online: add them to the
  booking total in SQL, or take them in person and mark them paid.
- Text-message notifications (emails only; customers who signed up by
  phone are asked for an email address).
- Marking a request as scheduled or completed (edit the row).
- Client-facing email confirmations (Square emails its own receipt).
- An admin UI for prices, add-ons and staff assignments (edit the tables;
  session length limits already have one).
