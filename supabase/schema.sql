-- Run this once in the Supabase SQL editor (Project > SQL Editor > New query)

create extension if not exists "pgcrypto";

create table if not exists bank_accounts (
  id uuid primary key default gen_random_uuid(),
  label text not null,            -- friendly name shown in the admin, e.g. "Hoofdrekening vzw"
  account_holder text not null,
  iban text not null,
  bic text,
  is_default boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists events (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  description text,
  event_date date not null,
  start_time time not null,
  end_time time not null,
  location text,
  price_cents integer not null,          -- lowest price tier, kept in sync automatically; used for homepage display/sorting
  capacity integer not null,             -- max number of tickets
  registration_deadline timestamptz,     -- optional; after this moment, no new orders even if not sold out
  bank_account_id uuid references bank_accounts(id), -- where a bank-transfer payment should land; null = bank transfer unavailable for this event
  waitlist_enabled boolean not null default false, -- offer a waitlist sign-up once sold out
  online_payment_enabled boolean not null default false, -- offer Bancontact/Mollie; off = bank transfer only
  rules_text text,                       -- optional rules shown before ordering
  rules_file_url text,                   -- optional uploaded PDF/photo of the rules
  info_text text,                        -- practical info shown on the ticket after booking
  info_file_url text,                    -- optional uploaded PDF/photo with that info
  is_published boolean not null default true,
  created_at timestamptz not null default now()
);

-- Free-form list of price categories per event (e.g. "Leden", "Niet-leden",
-- "Studenten" — as many as needed). The buyer picks exactly one at checkout.
create table if not exists event_price_tiers (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  label text not null,
  price_cents integer not null,
  display_order integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists orders (
  id uuid primary key default gen_random_uuid(),
  order_number bigserial,                 -- sequential number, usable in the remittance template
  event_id uuid not null references events(id) on delete cascade,
  buyer_name text not null,
  buyer_email text not null,
  buyer_phone text,                       -- used for the "WhatsApp sturen" admin action
  quantity integer not null check (quantity > 0),
  price_tier_label text not null default 'Standaard', -- snapshot of the chosen price category's name
  amount_cents integer not null,          -- quantity * the chosen tier's price at checkout time
  status text not null default 'open',    -- open | paid | expired | canceled | failed
  payment_method text not null default 'mollie', -- mollie | bank_transfer
  mollie_payment_id text,
  checked_in_count integer not null default 0,
  ticket_code text not null unique,       -- shown as QR code on the ticket
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  ticket_email_sent_at timestamptz,       -- when the confirmation mail went out (null = never)
  reminder_sent_at timestamptz,           -- when the reminder for this event went out
  whatsapp_sent_at timestamptz,           -- when a WhatsApp chat was opened for this order
  agreed_at timestamptz,                  -- when the buyer accepted the rules
  agreed_items jsonb,                     -- snapshot of the exact texts they accepted
  -- Cancelling an order that was already paid (see migration 0021).
  canceled_at timestamptz,
  -- null = never cancelled, 0 = cancelled and the money stayed with the club,
  -- > 0 = that much went back to the buyer.
  refunded_cents integer,
  cancel_reason text,
  -- A refund performed by Mollie (see migration 0022). Mollie doesn't pay out
  -- instantly, so its own status is kept: 'queued' means the refund is waiting
  -- for enough balance, 'refunded' means the money is on its way.
  mollie_refund_id text,
  refund_status text
);

-- The checkboxes a buyer must tick for an event (see migration 0014).
create table if not exists event_agreements (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  text text not null,
  display_order integer not null default 0,
  created_at timestamptz not null default now()
);

-- Waitlist sign-ups for a sold-out event (only offered when
-- events.waitlist_enabled is true). An admin manually converts an entry
-- into a real order once a spot frees up.
create table if not exists waitlist_entries (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  buyer_name text not null,
  buyer_email text not null,
  buyer_phone text,
  quantity integer not null check (quantity > 0),
  created_at timestamptz not null default now(),
  promoted_order_id uuid references orders(id)
);

create index if not exists orders_event_id_idx on orders(event_id);
create index if not exists orders_status_idx on orders(status);
create index if not exists orders_mollie_payment_id_idx on orders(mollie_payment_id);
create index if not exists event_price_tiers_event_id_idx on event_price_tiers(event_id);
create index if not exists waitlist_entries_event_id_idx on waitlist_entries(event_id);

-- Singleton settings row (the boolean-primary-key trick guarantees there's
-- ever only one row).
create table if not exists app_settings (
  id boolean primary key default true check (id),
  -- Tokens: {nummer} = sequential order number, {evenement} = event title,
  -- {naam} = buyer name.
  remittance_template text not null default '{nummer} - {evenement} - {naam}',
  -- Mollie (online payments), managed from /admin/settings. Only ever read
  -- server-side with the service-role key; falls back to the MOLLIE_API_KEY
  -- environment variable when empty.
  mollie_api_key text,
  mollie_enabled boolean not null default true,
  -- Resend (ticket confirmation mails), managed from /admin/settings. Same
  -- deal: server-side only, falls back to the RESEND_API_KEY and
  -- TICKET_EMAIL_FROM environment variables when empty.
  resend_api_key text,
  ticket_email_from text,
  -- Optional: where replies to a ticket mail should go (see migration 0012).
  ticket_email_reply_to text,
  email_enabled boolean not null default true
);
insert into app_settings (id) values (true) on conflict (id) do nothing;

-- Convenience view: how many tickets are already sold (paid) per event
create or replace view event_sales as
select
  e.id as event_id,
  e.title,
  e.capacity,
  coalesce(sum(o.quantity) filter (where o.status = 'paid'), 0) as tickets_paid,
  coalesce(sum(o.quantity) filter (where o.status = 'open'), 0) as tickets_pending,
  coalesce(
    sum(
      case
        when o.status = 'paid' then o.amount_cents
        when o.status = 'canceled' and o.paid_at is not null
          then o.amount_cents - coalesce(o.refunded_cents, 0)
        else 0
      end
    ),
    0
  ) as revenue_cents,
  -- Scanned at the door. Lower than tickets_paid when people didn't show up.
  coalesce(sum(o.checked_in_count) filter (where o.status = 'paid'), 0) as checked_in,
  coalesce(
    sum(
      case
        when o.payment_method <> 'mollie' then 0
        when o.status = 'paid' then o.amount_cents
        when o.status = 'canceled' and o.paid_at is not null
          then o.amount_cents - coalesce(o.refunded_cents, 0)
        else 0
      end
    ),
    0
  ) as revenue_online_cents,
  coalesce(
    sum(
      case
        when o.payment_method <> 'bank_transfer' then 0
        when o.status = 'paid' then o.amount_cents
        when o.status = 'canceled' and o.paid_at is not null
          then o.amount_cents - coalesce(o.refunded_cents, 0)
        else 0
      end
    ),
    0
  ) as revenue_transfer_cents,
  count(*) filter (where o.status = 'paid' and o.payment_method = 'mollie') as paid_orders_online,
  count(*) filter (where o.status = 'paid' and o.payment_method = 'bank_transfer') as paid_orders_transfer,
  -- What actually went back out, for the year overview.
  coalesce(sum(o.refunded_cents) filter (where o.status = 'canceled'), 0) as refunded_cents
from events e
left join orders o on o.event_id = e.id
group by e.id, e.title, e.capacity;

-- Row Level Security: lock the tables down. All access from the app goes
-- through the server using the Supabase service-role key, which bypasses RLS,
-- so the public/anon key can't read or write anything.
alter table bank_accounts enable row level security;
alter table events enable row level security;
alter table event_price_tiers enable row level security;
alter table orders enable row level security;
alter table app_settings enable row level security;
alter table waitlist_entries enable row level security;
alter table event_agreements enable row level security;

create index if not exists event_agreements_event_id_idx on event_agreements(event_id);

-- Public bucket for an event's rules document (PDF or photo).
insert into storage.buckets (id, name, public)
values ('event-rules', 'event-rules', true)
on conflict (id) do nothing;

-- Invoices per event: the costs, totalled per year in /admin/jaaroverzicht
-- (see migration 0020). The amount is typed in next to the file so a year
-- can be added up without opening every PDF.
create table if not exists event_invoices (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  label text not null,              -- e.g. "Huur zwembad"
  amount_cents integer,             -- null = amount not known yet
  invoice_date date,
  file_path text not null,          -- path inside the bucket, not a public URL
  file_name text not null,          -- the name as uploaded
  file_size_bytes integer,
  created_at timestamptz not null default now()
);
alter table event_invoices enable row level security;
create index if not exists event_invoices_event_id_idx on event_invoices(event_id);

-- PRIVATE bucket, unlike event-rules: an invoice carries supplier details and
-- amounts, so it is only handed out through a signed URL from an admin route.
insert into storage.buckets (id, name, public)
values ('event-invoices', 'event-invoices', false)
on conflict (id) do nothing;

-- Scan-only access codes for volunteers (see migration 0010). Handed out from
-- /admin/settings; a holder can only reach the check-in scanner.
create table if not exists scanner_codes (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  code text not null unique,
  -- 'scanner' = the check-in camera only; 'helper' = also the ticket
  -- overview, the WhatsApp buttons and cancelling an unpaid order.
  role text not null default 'scanner' check (role in ('scanner', 'helper')),
  expires_at timestamptz,        -- null = valid until deleted
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);
alter table scanner_codes enable row level security;

