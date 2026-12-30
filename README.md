# SkillSync

SkillSync is a two-sided marketplace for local services. **Customers** browse freelancers by category, then either book a specific time slot or send a quick "call me back" inquiry. **Freelancers** get those requests in an inbox and can accept or decline. After acceptance, customers can try a simulated checkout. No real money is held or paid out. Both sides see in-app notifications as the booking progresses.

Categories covered out of the box: repairs, tutoring, food, beauty, garden, cleaning, photography, pet care, and other.

## How it works

- **One account, two roles.** Signing up as a customer or a freelancer creates a row in the same `users` table — freelancer-only fields (category, hourly rate, skills, location, bio) just stay empty on a customer account.
- **Two ways to request a freelancer.** An *appointment* books a specific date/time; an *inquiry* just asks the freelancer to call back — no time slot needed.
- **A booking moves through one pipeline.** `pending` → `accepted` or `declined` by the freelancer → `completed` once the job is done and paid out. The customer can cancel at any point before it's closed (a held payment is refunded automatically).
- **Payments are simulated.** Checkout offers success, decline, and insufficient-funds scenarios without collecting card details. The demo models a platform fee (`PLATFORM_FEE_PERCENT`, default 10%), a review window (`PAYMENT_REVIEW_DAYS`, default 3), and a dispute window (`PAYMENT_DISPUTE_DAYS`, default 14). Amounts are shown in SEK. The Earnings page is for testing only.
- **Notifications are polled, not pushed.** Every status change writes a notification row for the other side. There's no websocket — the notification bell in the navbar refetches every 30 seconds and whenever the browser tab regains focus.
- **Auth uses two-day bearer sessions.** Login/signup returns a token valid for two days and `expiresAt` (Unix milliseconds). Existing sessions keep their original expiry. The frontend keeps the session in `sessionStorage` to survive reloads of the same tab, not in `localStorage`. Resetting a password invalidates the account's existing tokens and outstanding reset links. Signing out clears only the local session.

## Tech stack

| | |
|---|---|
| **Frontend** | React 19, TypeScript, Vite, React Router, Tailwind CSS |
| **Backend** | NestJS 10, TypeORM, PostgreSQL, JWT auth (bcrypt-hashed passwords), Multer (avatar uploads) |
| **Hosting** | Vercel (frontend + backend), Neon (PostgreSQL) |

The frontend talks to the backend over plain `fetch` calls — no GraphQL or client-side cache library, each page just fetches what it needs in a `useEffect`.

## Project structure

```
SkillSync/
├── src/                     # Frontend (Vite root)
│   ├── Pages/               # Route-level pages
│   │   ├── Auth/            # Login, Signup, email verification, password reset
│   │   ├── Customer/        # Dashboard, BrowseFreelancers, MyBookings, Profile
│   │   ├── Freelancer/      # BookingRequests, Earnings
│   │   └── EditProfile.tsx, Settings.tsx
│   ├── components/          # Shared UI (Navbar, SideRail, NotificationBell, PaymentModal, cards, modals...)
│   ├── context/             # AuthContext, NotificationsContext, ThemeContext
│   ├── hooks/               # useNotifications, useUnreadNotifications
│   ├── lib/                 # api.ts (backend client), bookingDisplay.ts
│   └── data/                # Service category definitions
└── backend/                 # NestJS API
    └── src/
        ├── auth/            # Signup/login, email links, shared rate limits, JWT guard
        ├── users/           # Profile, avatars, public freelancer directory
        ├── bookings/        # Create/accept/decline/complete/cancel bookings
        ├── payments/        # Simulated payments, refunds, earnings, auto-release cron
        └── notifications/   # Per-user notification inbox
```

### Frontend routes

| Path | Who | Page |
|---|---|---|
| `/` | everyone | Dashboard |
| `/services` | everyone | Browse freelancers by category |
| `/login`, `/signup` | guests | Auth |
| `/forgot-password`, `/reset-password` | guests | Request a reset link and set a new password |
| `/bookings` | customer | My bookings, payments, release/report a problem |
| `/freelancer/bookings` | freelancer | Incoming booking requests |
| `/freelancer/earnings` | freelancer | Held, released, and refunded earnings |
| `/profile`, `/profile/edit` | signed in | View/edit your profile |
| `/settings` | signed in | Settings and theme |

## Running it locally

You'll need Node.js and a local PostgreSQL database.

**Backend**

```bash
cd backend
npm install
```

Copy `backend/.env.example` to `backend/.env` and fill it in:

```
NODE_ENV=development
DATABASE_URL=                 # optional, overrides DB_* (e.g. Neon)
DB_HOST=localhost
DB_PORT=5432
DB_USERNAME=<your postgres user>
DB_PASSWORD=<your postgres password>
DB_NAME=skillsync
JWT_SECRET=<generate a separate secret with openssl rand -hex 32>

PLATFORM_FEE_PERCENT=10       # SkillSync's cut of each payment
PAYMENT_REVIEW_DAYS=3         # auto-release after the job is marked done
PAYMENT_DISPUTE_DAYS=14       # auto-release after a reported problem
CRON_SECRET=                  # optional, protects GET /payments/auto-release
```

```bash
npm run start:dev
```

The API starts on `http://localhost:3000`. In development (`NODE_ENV` ≠ `production`), TypeORM auto-creates the tables from the entities — no manual migrations needed.

### Neon database only (no AI integration)

The backend can use Neon as an ordinary PostgreSQL host through its existing
TypeORM and `pg` driver. No Neon CLI, SDK, agent skills, MCP server, AI Gateway,
or Neon Auth is required. The app keeps its own signup/login and JWT authentication.

1. Open your project in the [Neon Console](https://console.neon.tech/) and use
   **Connect** to copy the PostgreSQL connection string for the intended branch
   and database. Keep its SSL parameters, including `sslmode=require`.
2. Copy `backend/.env.example` to `backend/.env` if you do not already have one.
   Set `DATABASE_URL` there privately, or in your backend host's environment
   settings. When nonempty, this overrides the separate `DB_*` connection settings.
3. Set a strong `JWT_SECRET` for the existing app login, then start the backend
   from `backend/` as described above. For local development against a **new,
   empty development database**, the existing TypeORM auto-sync creates the
   tables. Never use development auto-sync on a database containing valuable
   data. Production (`NODE_ENV=production`) still disables auto-sync and requires
   the schema to be provisioned separately before the app is used.

Only the backend should receive `DATABASE_URL`. Do not prefix it with `VITE_`,
put it in frontend code, paste it into chat, or commit the real environment file.
The frontend continues to use `VITE_API_URL` to reach the backend, not the database.
Neon hosts the database, not the NestJS server; the backend still needs its own host.

This configuration does not grant this assistant or an MCP server access to your
database, and makes no AI Gateway requests. PostgreSQL access is still granted to
your running backend through its database credentials. Review any previously
authorized agents or integrations in your Neon account separately; changing app
code does not revoke existing account permissions.

**Frontend**

```bash
npm install
```

Create a `.env` at the project root:

```
VITE_API_URL=http://localhost:3000
```

```bash
npm run dev
```

The app starts on `http://localhost:5173`.

## API overview

All routes are prefixed with the API origin. The authentication routes are
public and rate-limited on writes; most marketplace routes require a `Bearer`
token as shown below.

| Route | Auth | What it does |
|---|---|---|
| `GET /auth/options` | public | Whether email links and invite-only mode are enabled |
| `POST /auth/signup-link` | public | Request an email link; returns a generic `202` |
| `POST /auth/signup` | public | Create an account and return a token; requires the email link token when email is configured |
| `POST /auth/login` | public | Verify credentials, returns a token |
| `POST /auth/password-reset-link` | public | Request a reset email; returns a generic `202` |
| `POST /auth/reset-password` | public | Consume a reset link; returns `204` |
| `GET /freelancers` | JWT in pilot; otherwise public | Freelancer directory |
| `GET /users/me` / `PATCH /users/me` | JWT | View/edit your own profile (avatar upload included) |
| `GET /avatars/:userId` | public | Profile photo image |
| `POST /bookings` | JWT, customer | Request an appointment or inquiry |
| `GET /bookings/mine` | JWT, customer | Your own requests |
| `GET /bookings/me` | JWT, freelancer | Requests addressed to you |
| `PATCH /bookings/:id/status` | JWT, freelancer | Accept or decline a request |
| `PATCH /bookings/:id/complete` | JWT, freelancer | Mark the job done (starts the review window) |
| `PATCH /bookings/:id/cancel` | JWT, customer | Cancel your own request (refunds a held payment) |
| `POST /payments/bookings/:id/pay` | JWT, customer | Simulate payment for an accepted booking with `{"outcome":"success"}`, `declined`, or `insufficient_funds`; card fields are rejected |
| `POST /payments/bookings/:id/release` | JWT, customer | Release the held payment to the freelancer |
| `POST /payments/bookings/:id/dispute` | JWT, customer | Report a problem with the job |
| `POST /payments/bookings/:id/refund` | JWT, freelancer | Refund the customer and cancel the booking |
| `GET /payments/earnings` | JWT, freelancer | Earnings summary and payment history |
| `GET /payments/auto-release` | `CRON_SECRET` | Release overdue payments (for a scheduled job) |
| `GET /notifications` | JWT | Your notification inbox |
| `PATCH /notifications/:id/read`, `PATCH /notifications/read-all` | JWT | Mark notifications read |

Appointment requests require a valid `date` in `YYYY-MM-DD` format, a `time`
in 24-hour `HH:MM` format, and `hours` from 1 to 12. Callback inquiries do
not require these fields. Freelancers can receive multiple requests for the
same time, but cannot accept appointments that overlap an accepted or
completed appointment. Adjacent appointments are allowed. Dates and times
currently use a shared wall-clock calendar; per-user time zones are not yet
supported. Checkout, settlement, work completion, and cancellation lock the
booking before changing its payment so concurrent actions cannot settle a
test payment twice or leave a successful charge on a cancelled booking.

### Account security and invite-only pilot

Sign-in, sign-up, and email link requests share PostgreSQL-backed limits across
API instances. Per 15-minute window: sign-in allows 10 attempts per email and
30 per IP; sign-up 5 per email and 10 per IP; each email-link request 3 per
email and 15 per IP; reset submissions 15 per IP. Over-limit requests return
`429` with `Retry-After` in seconds. On Vercel the API uses the
[platform-supplied IP header](https://vercel.com/docs/headers/request-headers#x-vercel-forwarded-for);
on a direct host it uses the socket peer, not client-supplied forwarded headers.
Leave Vercel's system environment variables enabled so the API detects Vercel.
If you host behind another proxy, set up trusted edge limits before inviting users.
Periodically delete expired rows from `auth_rate_limits` and `auth_tokens`
using `WHERE "expiresAt" < now()` in a scheduled database maintenance job.

New passwords must be at least 15 characters and fit bcrypt's 72-byte limit.
To turn on verification and recovery, set these **backend-only** variables:

| Variable | Value |
|---|---|
| `RESEND_API_KEY` | Sending key for your verified [Resend](https://resend.com/docs/dashboard/domains/introduction) domain |
| `AUTH_EMAIL_FROM` | Sender on that verified domain |
| `AUTH_WEB_ORIGIN` | Exact frontend HTTPS origin (loopback HTTP is allowed in development) |
| `PILOT_ONLY` | `true` for the invite-only pilot |
| `PILOT_INVITED_EMAILS` | Comma-separated email addresses of your pilot participants; setting a list activates pilot restrictions. Leave empty with `PILOT_ONLY=true` to keep the pilot closed. |

With no email configuration and no pilot list, a local demo can still create an
account directly, but email recovery is unavailable. With email enabled, new
users follow the link before creating their account. Links are single-use and
expire after 30 minutes. Invited users with older accounts can verify their
mailbox by following **Forgot password?**. Keep the Resend key and allowlist
out of source control. Leave click tracking off for account emails and inspect
provider delivery logs if links don't arrive.

With `PILOT_ONLY=true` and no invites, signup and sign-in stay closed, and no
email provider is needed. Add the invite list and all three email variables
together before opening the pilot.

**Run the pilot on separate staging deployments and a disposable database:**

1. Provision the staging schema and apply the migration as shown below. Set
   the variables above, including a separate
   `JWT_SECRET`. Start with one consenting freelancer and one customer in the
   same service area and time zone. Share the staging signup link and a support
   email address privately. Explain that checkout is simulated, no money moves,
   and that availability, cancellation, and support are being tested.
2. Verify an uninvited address cannot create or use an account and signed-out
   visitors cannot browse the directory. Test email delivery, expired links, and
   password recovery on the actual staging deployment. Directory access is
   restricted; existing avatar image URLs are still public, so use non-identifying
   pilot profiles and do not upload sensitive photos.
3. Have a customer book a slot, the freelancer accept it, and both verify
   notifications. Try a simulated decline, then success, then cancel before
   work is marked done and verify the simulated refund. Check a callback inquiry
   separately. Record blockers and decide who handles missed bookings, privacy
   requests, and complaints before expanding the group.
4. To pause the pilot, keep `PILOT_ONLY=true`, clear the invite list, and
   redeploy. Remove individual addresses to withdraw their access on redeploy.

### Stripe Connect payment sandbox (Sweden / SEK)

Sweden and SEK are the first **sandbox** market, based on the app's existing
currency and Stockholm examples. [Stripe Connect](https://stripe.com/se/connect/features)
is the candidate, not an approved live payment processor. The standalone
`scripts/stripe-sandbox.mjs` fixture does not read or update SkillSync bookings
and refuses live keys and live Checkout Session IDs. It uses a fixed synthetic
SEK 100 appointment with a SEK 10 platform fee.

1. Create a dedicated [Stripe sandbox](https://docs.stripe.com/connect/testing)
   and a Swedish test connected account that supports hosted onboarding and
   transfers. Use test identity and bank details only. Start the frontend at
   `http://localhost:5173` for the fixture's return URL. Set
   `STRIPE_SANDBOX_SECRET_KEY` in the terminal privately to that sandbox's test
   key; never put it in a frontend or deployment variable.
2. Run `node scripts/stripe-sandbox.mjs onboard acct_...` and complete the hosted
   form. Rerun the command if its short-lived link expires. In the Stripe
   dashboard confirm that transfers and payouts are enabled for the test account.
3. Run `node scripts/stripe-sandbox.mjs checkout acct_... pilot1`, open the
   returned URL, and use [Stripe test cards](https://docs.stripe.com/testing).
   Try a decline and a successful payment. Verify the session is `paid` with
   `node scripts/stripe-sandbox.mjs status cs_test_...`; a browser redirect
   is not evidence that the payment succeeded. Run checkout again with the same
   run ID to check idempotency; use a new run ID for a separate attempt.
4. Run `node scripts/stripe-sandbox.mjs refund cs_test_...` and check for the
   refund, transfer reversal, and application-fee refund in Stripe. For a payout
   exercise, create a **separate** test payment with a new run ID, wait for
   its funds to become available, then run `node scripts/stripe-sandbox.mjs payout acct_... payout1`.
   Check the test payout status in the connected account. Test payouts don't
   reach a bank.
5. Record the test session, refund, payout and event IDs in your sandbox notes.
   The runner does not implement application webhooks, reconciliation,
   or the app's booking-cancellation flow for Stripe.

### Before a public launch

- **Accounts:** Use a different randomly generated `JWT_SECRET` per environment
  (at least 32 bytes). Verify sending-domain delivery, set limits at the edge
  for higher traffic, and plan sign-out that revokes copied tokens. Browser
  session storage is readable by JavaScript.
- **Payment provider:** Confirm the first launch country, currency, and
  marketplace onboarding and payout support. Use provider-hosted checkout in
  a separate sandbox integration. The app should send the booking identifier,
  not card data, and the server should calculate amounts and platform fees.
- **Payment correctness:** Use provider idempotency keys and verified webhooks
  as the source of truth. Persist event IDs with unique constraints, account
  for retries and out-of-order events, and reconcile charges, refunds, and
  payouts against the provider. Keep external calls out of booking transactions;
  database rollback alone cannot undo a real charge or refund.
- **Go-live gate:** Separate sandbox and live credentials/data, test onboarding,
  payouts, cancellations, refunds, disputes, and failed/duplicate webhook
  delivery, and agree on support and legal responsibilities before enabling any
  live checkout. Do not describe the simulation or a provider payout delay as
  escrow.

### Backend tests

Run `npm --prefix backend test` from the repository root. The PostgreSQL
integration tests are skipped unless `TEST_DATABASE_URL` points to a disposable
test database. They create and remove their own schemas and require
permission to create schemas. Never point it at a production database.

## Deployment

This project deploys as two Vercel projects from the same repository, plus a Neon database. All three are on free plans.

- **Frontend → Vercel.** Zero-config Vite build; `vercel.json` adds the SPA rewrite so client-side routes don't 404 on refresh. Set `VITE_API_URL` to the backend's public URL in the Vercel project's environment variables.
- **Backend → Vercel.** Import the same repository as a second Vercel project with **Root Directory** `backend`; Vercel detects NestJS and runs it as a serverless function. Set `DATABASE_URL`, `JWT_SECRET`, and `NODE_ENV=production`. Serverless functions have no persistent disk, so profile photos are stored in Postgres (`users.avatarData`) and served from `GET /avatars/:userId`, capped at 4 MB to stay under Vercel's request size limit.
- **Payment auto-release.** Held payments are released to the freelancer `PAYMENT_REVIEW_DAYS` (default 3) after the job is marked done, or `PAYMENT_DISPUTE_DAYS` (default 14) after the customer reports a problem. Overdue payments are released whenever bookings or earnings are loaded. To also release them when nobody uses the app, set `CRON_SECRET` and add a Vercel Cron Job for `GET /payments/auto-release` (Vercel sends the secret automatically).
- **Database → Neon.** See [Neon database only](#neon-database-only-no-ai-integration) above.

### Staging deployment

SkillSync staging uses two dedicated Vercel projects (`skillsync-staging-api`
and `skillsync-staging-web`) and an empty, separate Neon project
(`skillsync-staging`). Deploy committed source from the `staging` Git branch
only. Scope the environment variables and deployment commands to these named
staging projects. Their default deployment environment is named **Production**
in Vercel; that label applies only to the staging projects. The real production
projects stay on `main` and use separate credentials.

- Verify the Neon project and the database name before using the direct
  connection to apply the migration. Keep the staging API's `DATABASE_URL`
  and `JWT_SECRET` separate from any production values.
- Set `NODE_ENV=production` and `PILOT_ONLY=true` in the staging API. Leave
  email variables and the invite list unset for a closed deployment. Set the
  staging frontend's `VITE_API_URL` to the staging API URL.
- For a CLI deployment, export the backend from the release commit with
  `git archive <release-sha>:backend` and extract it into a standalone
  directory outside the frontend export. Deploy from that directory so the API
  does not inherit the root `vercel.json` SPA rewrite. Keep that rewrite in the
  frontend export so direct links such as `/signup` still work on refresh.
- After deployment, check that the staging API's `/auth/options` reports
  `pilotOnly: true` and `emailLinks: false` while enrollment is closed. A
  signed-out request to `/freelancers` should return `401`, and a valid
  synthetic request to `POST /auth/signup` should return `403`. Open and
  refresh `/signup` on the staging frontend to verify it says “Pilot signup
  is closed.” When opening enrollment, add the [pilot email settings](#account-security-and-invite-only-pilot),
  set `AUTH_WEB_ORIGIN` to the staging frontend URL, and redeploy the staging
  API. Confirm `/auth/options` then reports `emailLinks: true` and test
  delivery before inviting testers.

`NODE_ENV=production` turns off TypeORM's auto-sync. Apply reviewed schema
migrations before deploying entity changes; do not run development auto-sync
against production data.

For a brand-new **empty staging database**, create the base tables by starting
the app once with development auto-sync connected **only** to that empty
staging database. Stop that process before deploying staging with
`NODE_ENV=production`. For a database that already has the SkillSync tables,
skip auto-sync. In either case, apply the
[account and pilot migration](./backend/sql/001-account-pilot.sql)
using the database's direct (non-pooled) connection and
`psql -v ON_ERROR_STOP=1 -f backend/sql/001-account-pilot.sql`. Take a backup
and test on an isolated staging copy first. If accounts differ only by email
case, the migration aborts before changing the schema; resolve the duplicates
with their owners. Deploy the API before the frontend. On rollback, disable
pilot traffic and rotate `JWT_SECRET` if rolling back the session checks; the
additive schema changes can stay in place.
