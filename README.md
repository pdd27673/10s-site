# Tennis Court Notifier

[![CI](https://github.com/pdd27673/10s-court-monitor/actions/workflows/ci.yml/badge.svg)](https://github.com/pdd27673/10s-court-monitor/actions/workflows/ci.yml)
[![codecov](https://codecov.io/gh/pdd27673/10s-court-monitor/branch/main/graph/badge.svg)](https://codecov.io/gh/pdd27673/10s-court-monitor)

A notification service that monitors tennis court availability across London venues (Courtside and ClubSpark platforms) and alerts users via Telegram or Email when slots become available.

## Table of Contents

- [Quick Start](#quick-start)
- [Environment Variables](#environment-variables)
- [Database Setup](#database-setup)
- [Adding Users](#adding-users)
- [Managing Watches](#managing-watches)
- [Notification Channels](#notification-channels)
- [Running Ingestion](#running-ingestion)
- [Scheduling](#scheduling)
- [Deployment](#deployment)
- [API Reference](#api-reference)
- [Troubleshooting](#troubleshooting)

---

## Quick Start

```bash
# Install dependencies
npm install

# Copy environment file and configure
cp .env.example .env

# Apply migrations (needs a running Postgres; see DATABASE_URL)
npm run db:migrate

# Create yourself an account
npx tsx scripts/maintain.ts add-user

# Start development server
npm run dev
```

The app will be available at http://localhost:3000

---

## Environment Variables

Create a `.env` file based on `.env.example`:

```bash
# Database (Postgres)
DATABASE_URL=postgresql://postgres:postgres@localhost:5432/tennis

# Cron job protection (generate a random string)
CRON_SECRET=your-random-secret-here

# Telegram Bot (get from @BotFather on Telegram)
TELEGRAM_BOT_TOKEN=123456:ABC-xxxxx
TELEGRAM_WEBHOOK_SECRET=your-random-webhook-secret

# Email via Resend (HTTP API - works on Railway/cloud)
# Sign up at https://resend.com (free: 3000 emails/month)
RESEND_API_KEY=re_xxxxxxxxxxxx
EMAIL_FROM=Time for Tennis <hello@timefor10s.com>

# Auth secret (generate a random string)
AUTH_SECRET=your-random-secret-here

# Public URL of the app, for sign-in and links in emails and messages.
# Required in production, on both the web service and the worker.
# AUTH_URL=https://your-app.railway.app
# Used for links when AUTH_URL is not set
NEXT_PUBLIC_APP_URL=http://localhost:3000

# Who gets an email when the booking site blocks a sweep (optional)
# ADMIN_EMAIL=you@yourdomain.com
```

### Setting up Resend

1. Sign up at [resend.com](https://resend.com) (free tier: 3000 emails/month)
2. Create an API key in the dashboard
3. Copy the API key to `RESEND_API_KEY`
4. Optionally verify a domain to customize the sender address in `EMAIL_FROM`

### Setting up Telegram Bot

1. Open Telegram and message [@BotFather](https://t.me/BotFather)
2. Send `/newbot` and follow prompts
3. Copy the token to `TELEGRAM_BOT_TOKEN`
4. Set `TELEGRAM_WEBHOOK_SECRET` to the same random value in the web service and the webhook setup environment
5. **Set up the webhook** (see [Telegram Webhook Setup](#telegram-webhook-setup) below)
6. To get your chat ID, message your bot (e.g., [@MvgMonitorBot](https://t.me/MvgMonitorBot)) - it will automatically respond with your Chat ID

The ingestion worker also needs `TELEGRAM_BOT_TOKEN` to send court alerts. Railway service variables are configured per service.

---

## Telegram Webhook Setup

The Telegram bot requires a webhook to be configured so it can receive messages from users and respond with their Chat ID.

### Quick Setup

After deploying your app, run:

```bash
npx tsx scripts/setup-telegram-webhook.ts
```

**Requirements:**
- `TELEGRAM_BOT_TOKEN` must be set in environment
- `TELEGRAM_WEBHOOK_SECRET` must match the value configured on the deployed web service
- `NEXT_PUBLIC_APP_URL` or `AUTH_URL` must be set to your deployed app URL
- The webhook endpoint must be publicly accessible

### What It Does

The setup script:
1. Checks the current webhook URL and delivery errors
2. Registers the URL and secret token, even if the URL was already set
3. Verifies the configuration and shows any errors

### When to Run It

You **only need to run it:**
- Once after initial deployment
- If you change your app URL (`NEXT_PUBLIC_APP_URL`)
- If you change `TELEGRAM_WEBHOOK_SECRET`
- If you need to reset/update the webhook

The webhook persists on Telegram's servers, so you don't need to run it every time you deploy.

### Testing

1. Message your bot: [@MvgMonitorBot](https://t.me/MvgMonitorBot)
2. Send any message (e.g., "Hello")
3. The bot will respond with your Chat ID and a link to the dashboard
4. Use that Chat ID when creating a Telegram notification channel

### Troubleshooting

**Bot not responding:**
- Run the webhook setup script: `npx tsx scripts/setup-telegram-webhook.ts`
- Check webhook status: `curl https://api.telegram.org/bot$TELEGRAM_BOT_TOKEN/getWebhookInfo`
- Verify your app URL is accessible: `curl https://your-app.railway.app/api/telegram/webhook`
- Check deployment logs for errors

**Webhook errors:**
- Ensure `NEXT_PUBLIC_APP_URL` matches your actual deployment URL
- Verify the `/api/telegram/webhook` endpoint is deployed
- Check that `TELEGRAM_BOT_TOKEN` is correct

---

## Database Setup

The app uses Postgres with Drizzle ORM. Tests run against an in-memory Postgres
(PGlite), so they need no database.

```bash
# Generate migrations from schema changes
npm run db:generate

# Apply migrations
npm run db:migrate

# Load venue addresses and coordinates
npm run db:seed-venues

# Open Drizzle Studio (database GUI)
npm run db:studio
```

### Database Schema

- **users** - User accounts (email)
- **venues** - Tennis court venues (Tower Hamlets and Newham)
- **courts** - Individual courts within a venue
- **slots** - Court availability (time, court, status, price)
- **watches** - User alert preferences (venue, times for each day)
- **notification_channels** - Where to send alerts (telegram, email)
- **notification_log** - Sent notification history (prevents duplicates)
- **feed_state** - Feed cursors and when each ingest stage last ran

---

## Adding Users

Accounts are normally created by approving a registration request in
**Dashboard → Admin → Requests**, or with **Dashboard → Admin → Users → Add User**.
From a shell (uses `DATABASE_URL`):

```bash
npx tsx scripts/maintain.ts add-user             # create a user
npx tsx scripts/maintain.ts allow-user <email>   # let them sign in
npx tsx scripts/maintain.ts set-admin <email>    # give them the Admin tab
```

---

## Managing Watches

A "watch" defines what slots a user wants to be notified about.

Users manage their own watches in the dashboard. In the database:

| Field | Description |
|-------|-------------|
| `user_id` | The user to notify |
| `venue_id` | `null` for all venues, or a specific venue ID |
| `day_times` | JSON of times per day, e.g. `{"monday":["19:00","20:00"],"saturday":["10:00"]}`. A missing or empty day never alerts |
| `active` | `1` to enable, `0` to pause |

`weekday_times` and `weekend_times` are a deprecated format that is still read.

---

## Notification Channels

### Adding Email Channel

```typescript
await db.insert(notificationChannels).values({
  userId: 1,
  type: "email",
  destination: "user@example.com",
  active: 1
});
```

### Adding Telegram Channel

```typescript
await db.insert(notificationChannels).values({
  userId: 1,
  type: "telegram",
  destination: "123456789",  // Telegram chat ID
  active: 1
});
```

### Testing Notifications

```bash
# Test email
npx tsx -e "
import { sendEmail } from './src/lib/notifiers/email';
await sendEmail('your@email.com', 'Test', '<p>Test notification</p>');
"

# Test telegram
npx tsx -e "
import { sendTelegramMessage } from './src/lib/notifiers/telegram';
await sendTelegramMessage('YOUR_CHAT_ID', 'Test notification');
"
```

---

## Running Ingestion

```bash
# The worker: polls continuously (this is what runs in production)
npm run worker

# Or run one cycle through the API
curl -X POST http://localhost:3000/api/cron/scrape

# Read-only previews (write nothing):
npx tsx scripts/poll-slots-preview.ts        # OpenActive feed poll
npx tsx scripts/clubspark-poll-preview.ts    # ClubSpark poll
npx tsx scripts/sweep-preview.ts             # full sweep
```

### What Ingestion Does

Each tick runs these stages, each on its own interval:

1. **Feed poll (every tick):** apply OpenActive changes to `slots`.
2. **Confirm:** before alerting on a watched slot, check it on the live booking site
   and drop the alert if it's already taken. If the site can't be reached, the alert
   is sent anyway.
3. **ClubSpark poll (5 min):** read the Newham venues' availability.
4. **Alerts:** notify users whose watches match what stages 1-3 found.
5. **Full sweep (2 hours):** read every Courtside booking page to catch courts the
   feed misses, and alert on those. If at least 40% of pages fail, `ADMIN_EMAIL` gets
   an email.
6. **Cleanup (6 hours):** delete slots and notification history older than 7 days.

Intervals are configurable; see `.env.example`.

---

## Scheduling

Run the worker as its own service, one instance only: `railway.worker.json` configures
it on Railway. No cron job is needed.

If you can't run a worker, have a scheduler POST to `/api/cron/scrape` instead:

```
URL: https://your-app.railway.app/api/cron/scrape
Method: POST
Header: Authorization: Bearer YOUR_CRON_SECRET
```

---

## Deployment

### Railway (Recommended)

1. Create a Railway account at [railway.app](https://railway.app)

2. Connect your GitHub repo or use Railway CLI:
   ```bash
   npm i -g @railway/cli
   railway login
   railway init
   ```

3. Add a Postgres database to the project.

4. Set environment variables in Railway dashboard:
   - `DATABASE_URL=${{Postgres.DATABASE_URL}}`
   - `CRON_SECRET=your-secret`
   - `TELEGRAM_BOT_TOKEN=your-token`
   - `RESEND_API_KEY=your-resend-api-key`
   - `EMAIL_FROM=Time for Tennis <hello@timefor10s.com>` (must be verified domain)
   - `AUTH_SECRET=your-auth-secret`
   - `AUTH_URL=https://your-app.railway.app`

   Add a second service for the worker, using `railway.worker.json`. It needs
   `DATABASE_URL`, `TELEGRAM_BOT_TOKEN`, `RESEND_API_KEY`, `EMAIL_FROM`, `AUTH_URL`
   and `ADMIN_EMAIL`.

5. Deploy (the web service applies database migrations on start):
   ```bash
   railway up
   ```

6. **Set up Telegram webhook** (after deployment):
   ```bash
   npx tsx scripts/setup-telegram-webhook.ts
   ```
   See [Telegram Webhook Setup](#telegram-webhook-setup) for details.

---

## API Reference

### GET /api/venues

List all venues.

```bash
curl http://localhost:3000/api/venues
```

### GET /api/availability

Get availability for a venue and date.

```bash
curl "http://localhost:3000/api/availability?venue=victoria-park&date=2025-01-21"
```

### GET /api/watches

List watches (requires user context).

### POST /api/watches

Create a watch.

```bash
curl -X POST http://localhost:3000/api/watches \
  -H "Content-Type: application/json" \
  -d '{
    "venueSlug": "victoria-park",
    "dayTimes": { "monday": ["18:00", "19:00"] }
  }'
```

### GET /api/channels

List notification channels.

### POST /api/channels

Add a notification channel.

### POST /api/cron/scrape

Run one ingest cycle. Protected by `CRON_SECRET` in production.

```bash
curl -X POST http://localhost:3000/api/cron/scrape \
  -H "Authorization: Bearer YOUR_CRON_SECRET"
```

---

## Troubleshooting

### Scraper returns no slots

1. Check if the website structure changed
2. Test manually: `curl https://tennistowerhamlets.com/book/courts/victoria-park/2025-01-21`
3. Run a read-only sweep: `npx tsx scripts/sweep-preview.ts`

### Notifications not sending

1. Check env vars are set correctly
2. Test notification channels individually (see Testing Notifications section)
3. Check notification log for duplicates (same slot won't notify twice)

### Email not sending

1. Check `RESEND_API_KEY` is set correctly
2. Verify your Resend account is active
3. Check the Resend dashboard for delivery logs

### Telegram bot not responding

1. **Set up the webhook** (see [Telegram Webhook Setup](#telegram-webhook-setup) section)
2. Verify token with: `curl https://api.telegram.org/bot<TOKEN>/getMe`
3. Check webhook status: `curl https://api.telegram.org/bot<TOKEN>/getWebhookInfo`
4. Run webhook setup script: `npx tsx scripts/setup-telegram-webhook.ts`
5. Message the bot to get your Chat ID (it will respond automatically)
6. Ensure you've started a conversation with the bot
7. Check deployment logs for webhook errors

---

## Project Structure

```
packages/
└── contract/                 # @pdd27673/10s-contract (GitHub Packages)
    └── src/index.ts          # Shared REST response/request types
src/
├── app/
│   ├── page.tsx              # Landing page
│   ├── dashboard/
│   │   └── page.tsx          # Availability dashboard + admin tabs
│   └── api/
│       ├── availability/     # GET availability
│       ├── venues/           # GET venues
│       ├── watches/          # CRUD watches
│       ├── channels/         # CRUD channels
│       └── cron/scrape/      # Scrape trigger
└── lib/
    ├── db.ts                 # Drizzle client
    ├── schema.ts             # Database schema
    ├── constants.ts          # Venue list
    ├── ingest/               # Feed-primary ingestion
    │   ├── openactive/       # RPDE client, parsers, facility/slot ingest, poll
    │   ├── clubspark/        # ClubSpark snapshot poll
    │   ├── reconcile.ts      # Confirm-on-notify + full sweep
    │   ├── run.ts            # One ingest tick
    │   └── worker.ts         # Runs ticks on a timer
    ├── scrapers/             # Courtside/ClubSpark HTML fetchers (confirm + sweep, ClubSpark poll)
    ├── differ.ts             # SlotChange type + ensureVenuesExist
    └── notifiers/
        ├── index.ts          # Notification orchestrator
        ├── email.ts          # Email via Resend HTTP API
        └── telegram.ts       # Telegram Bot API
scripts/
├── maintain.ts               # User and data maintenance CLI
├── setup-telegram-webhook.ts # Telegram webhook setup
└── *-preview.ts              # Read-only ingest previews
```

### Shared contract (`packages/contract`)

API response shapes live in `@pdd27673/10s-contract`. Route handlers import from
it so the backend is type-checked against the same contract it publishes.
`10s-mobile` consumes the package (local `file:` link, or a published version
from GitHub Packages).

Publish a new version:

```bash
git tag contract-v0.1.1
git push origin contract-v0.1.1
```

---

## License

MIT
