# Mile High Retro + PC (Netlify + Supabase)

Storefront + admin portal. Pages and admin run as one Express app inside a Netlify Function; data lives in Supabase.
Added in this version: eBay sales tracking, auto-fill from eBay links, per-item pages with view and "Buy on eBay" click counts,
Discord alerts (sales, hot items, messages, problems), a weekly report, and an analytics page.

## Setup (about 20 minutes)

### 1. Supabase
1. Create a project at supabase.com.
2. SQL Editor > New query > paste `supabase/schema.sql` > Run.
3. Project Settings > API: copy the **Project URL** and the **service_role** key (keep it secret; it only goes in Netlify env vars).

### 2. Netlify
1. Push this folder to a GitHub repo, then Netlify > Add new site > Import from Git. Build settings are read from `netlify.toml`.
2. Site configuration > Environment variables: add everything marked required in `.env.example`
   (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`, `SITE_URL`, `ADMIN_USER`, `ADMIN_PASSWORD`). Redeploy.
3. Open `/admin/login`. If no admin exists yet, the first login with `ADMIN_USER`/`ADMIN_PASSWORD` creates it. Change the password under Account.

### 3. Bring over the old data (optional)
    npm install
    SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npm run import-json -- path/to/old/data/db.json
Old admin password hashes work as-is. Safe to re-run.

### 4. Discord
Channel settings > Integrations > Webhooks > New webhook > Copy URL. Set `DISCORD_WEBHOOK_URL` (and optionally `DISCORD_MENTION_USER_ID`
to be pinged on sales). Admin > Integrations has a "Send a test message" button. Mentions in customer text are always disabled.

You get alerts for: eBay sales and cancellations, hot items (default: 10 unique visitors or 3 eBay clicks in 24h, change with
`HOT_VIEWS`/`HOT_CLICKS`), new contact messages, eBay sync problems, and the Monday weekly report.

### 5. Email (optional)
Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `CONTACT_TO`. Gmail: app password, smtp.gmail.com, 587, `SMTP_SECURE=false`.

### 6. eBay (optional, needed for sales alerts and auto-fill)
1. Create a keyset at developer.ebay.com (Application Keys). Copy the **App ID** to `EBAY_CLIENT_ID` and **Cert ID** to `EBAY_CLIENT_SECRET`.
2. In the keyset's "User Tokens" section create a **RuName**. Set its "auth accepted URL" to `https://YOURSITE/admin/ebay/callback` and put the RuName in `EBAY_RUNAME`.
3. Production keys require the **Marketplace account deletion** notification endpoint: set `EBAY_VERIFICATION_TOKEN` to any 32-80 character string you invent,
   then enter `https://YOURSITE/ebay/account-deletion` and the same token in eBay's notification settings.
4. Admin > Integrations > **Connect eBay**. This grants read-only access to your orders. The first sync records the last 30 days without alerts.

Notes:
- Sales sync runs every 15 minutes. A paid order marks the matching listing Sold (needs the full `ebay.com/itm/...` link on the listing; turn off with `AUTO_MARK_SOLD=false`).
- The eBay connection lasts about 18 months; the dashboard and weekly report warn you 30 days ahead.
- "Fill from eBay link" and bulk import use eBay's Browse API. eBay sometimes limits it for new developer accounts; if it is refused, the form says so and you fill it in by hand.

## Package tracking (Admin > Shipments)
Run `supabase/add-shipments.sql` once in the Supabase SQL Editor (new installs get it from `schema.sql`).
- **Outgoing:** when you mark an eBay order shipped, its tracking number is imported automatically (read-only; same eBay connection). Paid orders with no tracking show under "Needs shipping", and you get a Discord alert once an order has gone 48 hours without it (`SHIP_ALERT_HOURS`).
- **Incoming** (Amazon, Walmart, other eBay sellers, parts, anything): paste a shipping email or order page into "Paste a shipping email" and tracking numbers are picked out (UPS, USPS, Amazon `TBA`, FedEx Ground), or add one by number. FedEx 12-digit, DHL and others are added with "Add a package".
- Each tracking number links to the carrier's page. Status is updated by you (dropdown) because live carrier lookups need a paid tracking API; "Delivered" posts to Discord.
- The weekly report and dashboard show to-ship / outgoing / incoming counts.

## What's here
- Public: Home, Consoles, PC building, Repair, About, Contact, plus a page per listing (structured data, sitemap.xml, robots.txt).
- "Buy on eBay" goes through `/go/<id>` so clicks are counted, then redirects to eBay. Bots are ignored; visitors are counted with a daily-rotating hash, no IPs stored.
- Admin: Dashboard, Listings (with 7-day views/clicks), Analytics, Messages, Notifications, Integrations, Account.
- Scheduled functions: `cron-sync` (every 15 min), `cron-weekly` (Mondays 15:00 UTC, 8am/9am Denver) which also prunes old rows.
- Security: sessions are signed cookies (a password change signs out every device), CSRF tokens on all admin posts, rate limits stored in Supabase,
  RLS enabled on every table with no policies (the public key can read nothing), eBay refresh token encrypted with a key derived from `SESSION_SECRET`.
  **Changing `SESSION_SECRET` signs you out and disconnects eBay** (reconnect it afterward).

## Local testing
    npm install
    npm test          # 77 checks against an in-memory fake of Supabase; no keys needed
    npm run dev       # netlify dev, needs a .env

## Editing page copy
Public text lives in `lib/views-public.js`. About, Repair and PC building are placeholder wording.