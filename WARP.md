# WARP.md

This file provides guidance to WARP (warp.dev) when working with code in this repository.

## Project Overview

Tennis Court Notifier - A Next.js application that monitors tennis court availability on Courtside Tower Hamlets and alerts users via Telegram or Email when slots become available.

## Commands

### Development
```bash
npm run dev          # Start development server (http://localhost:3000)
npm run build        # Build for production
npm start            # Run production build
npm run lint         # Run ESLint
```

### Database
```bash
npm run db:generate  # Generate migrations from schema changes
npm run db:migrate   # Apply migrations to database
npm run db:push      # Push schema changes directly (dev only)
npm run db:studio    # Open Drizzle Studio (database GUI)
npm run db:seed-venues  # Load venue addresses and coordinates
```

### Scripts
```bash
npm run maintain     # Run maintenance tasks
npx tsx scripts/poll-slots-preview.ts  # Read-only preview of the feed head-poll
```

### Manual Testing
```bash
# Trigger a full ingest cycle via API
curl -X POST http://localhost:3000/api/cron/scrape

# Check health
curl http://localhost:3000/api/health

# Get availability
curl "http://localhost:3000/api/availability?venue=victoria-park&date=2025-01-21"
```

## Architecture

### Tech Stack
- **Frontend/Backend**: Next.js 16 (App Router, React 19)
- **Database**: Railway Postgres with Drizzle ORM (node-postgres)
- **Ingestion**: OpenActive RPDE feed (primary) + Cheerio HTML scrape (full sweep + confirm-on-notify backstop)
- **Notifications**: Telegram Bot API, email via Resend
- **Deployment**: Railway (recommended)

### Core Components

**Feed-primary ingestion** (`src/lib/ingest/`)
- Clock 1 (`ingest/openactive/ingest.ts` `pollSlots`): applies OpenActive RPDE
  deltas to `slots` — no HTML. Instant notifications for the ~95% the feed reports
  correctly.
- Confirm-on-notify (`ingest/reconcile.ts` `confirmFeedChanges`): scrapes only the
  venue-days of *watched* feed flips to suppress false-positive alerts (site wins);
  per-transition cost. Fails safe to direct-notify when the proxy is off.
- Full sweep (`ingest/reconcile.ts` `fullSweep`): periodic scrape of every active
  Courtside venue-day, throttled to `SWEEP_INTERVAL_HOURS` (default 2). The only
  false-negative discovery mechanism + dashboard-correctness net; FIXED cost,
  independent of watcher count.
- Scrapers (`src/lib/scrapers/courtside.ts`) return structured slot data
  (venue, date, time, court, status, price) for the sweep and confirm-on-notify

**Change Detection** (`src/lib/differ.ts`)
- Compares scraped slots against database state
- Detects newly available slots (booked → available, closed → available)
- Triggers notifications only for status changes to "available"
- Prevents duplicate notifications via `notification_log` table

**Notification System** (`src/lib/notifiers/`)
- Matches slot changes against user watch preferences (venue, time, weekday filters)
- Supports multiple channels per user (Telegram, Email)
- Deduplication: won't notify same user+channel for same slot twice
- Format-specific message builders (Telegram markdown, HTML email)

**Watch System**
- Users define preferences: preferred times (["5pm", "6pm"]), venue filter, weekday/weekend only
- Each watch can monitor all venues or a specific venue
- Active/inactive toggle without deleting watch

### Database Schema

**Core Tables**
- `users` - User accounts (email only for now)
- `venues` - 7 Tower Hamlets tennis venues (slug, name)
- `slots` - Court availability (venue, date, time, court, status, price)
- `watches` - User alert preferences (filters for venue, times, weekdays)
- `notification_channels` - Telegram chat IDs or email addresses
- `notification_log` - Sent notification history (prevents duplicates)

**Key Relationships**
- User → many Watches → many NotificationChannels
- Venue → many Slots
- NotificationLog tracks (userId, channelId, slotKey, sentAt)

### API Routes

**Public**
- `GET /api/venues` - List all venues
- `GET /api/availability?venue=<slug>&date=<YYYY-MM-DD>` - Get slots
- `GET /api/health` - Health check endpoint

**Protected (require authentication in production)**
- `GET /api/watches` - List user's watches
- `POST /api/watches` - Create watch
- `GET /api/channels` - List notification channels
- `POST /api/channels` - Add channel

**Cron Job**
- `POST /api/cron/scrape` - Trigger scraping job
  - Protected by `Authorization: Bearer <CRON_SECRET>` in production
  - Runs one ingest tick (production uses the worker, `npm run worker`)

## Development Workflow

### First-Time Setup
```bash
npm install
cp .env.example .env
# Edit .env with your credentials
npm run db:migrate
npx tsx scripts/maintain.ts add-user
npm run dev
```

### Adding Users
```bash
npx tsx scripts/maintain.ts add-user
npx tsx scripts/maintain.ts allow-user <email>
```

### Testing Ingest Changes
```bash
npx tsx scripts/sweep-preview.ts  # Read-only preview of a full sweep
```

### Testing Notifications
```bash
# Test email
npx tsx -e "
import { sendEmail } from './src/lib/notifiers/email';
await sendEmail('your@email.com', 'Test', '<p>Test notification</p>');
"

# Test Telegram
npx tsx -e "
import { sendTelegramMessage } from './src/lib/notifiers/telegram';
await sendTelegramMessage('YOUR_CHAT_ID', 'Test notification');
"
```

## Deployment Notes

### Railway (Recommended)
- Two services share one Postgres: the web app (`railway.json`, applies migrations on
  start) and the ingestion worker (`railway.worker.json`, single instance)
- Set all env vars in the Railway dashboard, per service

### Environment Variables
See `.env.example`.

## Venue Information

The system monitors 7 Tower Hamlets venues (defined in `src/lib/constants.ts`):
1. Bethnal Green Gardens (bethnal-green-gardens)
2. King Edward Memorial Park (king-edward-memorial-park)
3. Poplar Rec Ground (poplar-rec-ground)
4. Ropemakers Field (ropemakers-field)
5. St Johns Park (st-johns-park)
6. Victoria Park (victoria-park)
7. Wapping Gardens (wapping-gardens)

Slug format matches tennistowerhamlets.com URL structure.

## Important Notes

- Run only one ingestion worker at a time
- The scraper only notifies on status changes TO "available" (not FROM available)
- Time format: slots are labelled "7pm", watches store "19:00", `notification_log` keys use minutes (1140). Compare through `src/lib/time.ts` and `src/lib/slot-key.ts`, never as strings
- Notification deduplication: same slot won't notify same user+channel twice (via `notification_log`)
- Telegram chat ID can be found via `https://api.telegram.org/bot<TOKEN>/getUpdates` after messaging the bot
