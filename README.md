# Mile High Retro + PC

Storefront + admin portal. Node + Express, two dependencies (express, nodemailer), JSON file storage.

## Run it

    npm install
    cp .env.example .env     # then fill in SMTP + CONTACT_TO
    npm start

Site: http://localhost:3000   Admin: http://localhost:3000/admin

First start creates the admin account. Set ADMIN_USER / ADMIN_PASSWORD in `.env`, or leave the password
blank and a random one prints in the console. Change it under Admin > Account.

## What's here

- Public pages: Home, Available consoles, PC building, Repair services, About us, Contact (`lib/views-public.js`)
- Listings: create/edit/delete in the admin. Each has an eBay link (must be an https eBay URL) and
  shows a "Buy on eBay" button. Type "Console" shows on Available consoles, "PC" on PC building,
  and the newest four active listings show on Home. Status: Active / Sold / Hidden.
- Contact form: saves to the admin inbox, creates a notification, and emails CONTACT_TO. Reply-To is
  the customer, so hitting Reply in your mail app answers them. Honeypot field + 5 messages/hour per IP.
- Notifications: bell-style badges in the admin sidebar, polled every 30s, with a toast and tab-title
  count when something new arrives. Failed emails also create a notification.

## Editing page copy

All public text lives in `lib/views-public.js`. The wording on About, Repair, and PC building is
placeholder: replace it with your real details (services, pricing, hours, location).

## Email setup

Any SMTP account works. For Gmail, turn on 2-step verification, create an app password, and use
smtp.gmail.com, port 587, SMTP_SECURE=false. If email is not configured, messages still land in the
admin and the dashboard says so.

## Deploying

Run behind nginx/Caddy/Cloudflare with HTTPS, set NODE_ENV=production (marks the session cookie
Secure) and TRUST_PROXY=1. Back up `data/db.json`. Sessions are in memory, so a restart logs you out.

## Next steps worth doing

- Photo uploads (right now listings use an https image link)
- Move storage to SQLite once there are lots of listings or messages
- Sitemap and per-listing pages if you want search traffic beyond eBay
