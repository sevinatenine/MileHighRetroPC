-- Mile High Retro + PC: Supabase schema.
-- Run once in Supabase: SQL Editor > New query > paste > Run.
-- All tables have RLS enabled with NO policies, so the public anon key can read/write nothing.
-- Only the server (service_role key, kept in Netlify env vars) can touch the data.

create table if not exists admins (
  id uuid primary key default gen_random_uuid(),
  username text not null unique,
  password_hash text not null,
  created_at timestamptz not null default now()
);

create table if not exists listings (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  category text not null default 'console' check (category in ('console','pc','other')),
  platform text not null default '',
  condition text not null default '',
  description text not null default '',
  image_url text not null default '',
  ebay_url text not null,
  ebay_item_id text,
  status text not null default 'active' check (status in ('active','sold','hidden')),
  price numeric(9,2),
  sold_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists listings_ebay_item_id_key on listings (ebay_item_id) where ebay_item_id is not null;
create index if not exists listings_status_created on listings (status, created_at desc);

create table if not exists messages (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  topic text not null default 'other',
  message text not null,
  read boolean not null default false,
  email_status text not null default 'pending',
  email_error text,
  discord_status text not null default 'pending',
  created_at timestamptz not null default now()
);
create index if not exists messages_created on messages (created_at desc);

create table if not exists notifications (
  id uuid primary key default gen_random_uuid(),
  type text not null,
  title text not null,
  body text not null default '',
  link text,
  read boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists notifications_created on notifications (created_at desc);

-- Page views and "Buy on eBay" click-throughs. `visitor` is a salted hash that changes daily; no raw IPs stored.
create table if not exists listing_events (
  id bigint generated always as identity primary key,
  listing_id uuid not null references listings(id) on delete cascade,
  kind text not null check (kind in ('view','click')),
  visitor text not null,
  created_at timestamptz not null default now()
);
create index if not exists listing_events_listing_time on listing_events (listing_id, created_at desc);
create index if not exists listing_events_time on listing_events (created_at desc);

create table if not exists ebay_orders (
  id uuid primary key default gen_random_uuid(),
  ebay_order_id text not null unique,
  buyer_username text,
  total numeric(10,2),
  currency text not null default 'USD',
  payment_status text,
  cancelled boolean not null default false,
  items jsonb not null default '[]'::jsonb,
  ordered_at timestamptz,
  notified boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists ebay_orders_ordered on ebay_orders (ordered_at desc);

-- Small key/value store (eBay connection, sync cursor, cron heartbeats).
create table if not exists settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- "Have I already sent this alert?" markers, so a hot item pings Discord once, not every 15 minutes.
create table if not exists alert_log (
  key text primary key,
  created_at timestamptz not null default now()
);

-- Serverless functions have no shared memory, so rate limiting lives in the database.
create table if not exists rate_limits (
  id bigint generated always as identity primary key,
  key text not null,
  created_at timestamptz not null default now()
);
create index if not exists rate_limits_key_time on rate_limits (key, created_at desc);

alter table admins          enable row level security;
alter table listings        enable row level security;
alter table messages        enable row level security;
alter table notifications   enable row level security;
alter table listing_events  enable row level security;
alter table ebay_orders     enable row level security;
alter table settings        enable row level security;
alter table alert_log       enable row level security;
alter table rate_limits     enable row level security;

-- Traffic rollups (computed in SQL so Supabase's 1000-row response cap never truncates them).
create or replace function listing_stats(since timestamptz, until timestamptz default now())
returns table (listing_id uuid, views bigint, unique_viewers bigint, clicks bigint)
language sql stable as $$
  select e.listing_id,
         count(*) filter (where e.kind = 'view'),
         count(distinct e.visitor) filter (where e.kind = 'view'),
         count(*) filter (where e.kind = 'click')
  from listing_events e
  where e.created_at >= since and e.created_at < until
  group by e.listing_id;
$$;

create or replace function site_traffic(since timestamptz, until timestamptz default now())
returns table (views bigint, visitors bigint, clicks bigint)
language sql stable as $$
  select count(*) filter (where kind = 'view'),
         count(distinct visitor),
         count(*) filter (where kind = 'click')
  from listing_events
  where created_at >= since and created_at < until;
$$;

revoke execute on function listing_stats(timestamptz, timestamptz) from public, anon, authenticated;
revoke execute on function site_traffic(timestamptz, timestamptz) from public, anon, authenticated;
grant  execute on function listing_stats(timestamptz, timestamptz) to service_role;
grant  execute on function site_traffic(timestamptz, timestamptz) to service_role;

-- ===== Package tracking (outgoing eBay sales + incoming parts/purchases) =====
alter table ebay_orders add column if not exists fulfillment_status text;

create table if not exists shipments (
  id uuid primary key default gen_random_uuid(),
  direction text not null check (direction in ('outgoing','incoming')),
  carrier text not null default 'other',
  tracking_number text not null,
  label text not null default '',
  ebay_order_id text,
  status text not null default 'in_transit' check (status in ('pending','shipped','in_transit','out_for_delivery','delivered','exception')),
  expected_date date,
  delivered_at timestamptz,
  source text not null default 'manual',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists shipments_tracking_key on shipments (tracking_number);
create index if not exists shipments_dir_status on shipments (direction, status, created_at desc);
create index if not exists shipments_order on shipments (ebay_order_id);
alter table shipments enable row level security;