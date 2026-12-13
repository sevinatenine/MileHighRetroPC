-- Run this once if you already ran schema.sql before package tracking was added.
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