-- Bookkeeping per event: the invoices that came in, and the figures the
-- year overview adds up.
--
-- Two separate things:
--
--   1. event_invoices  - the costs. A PDF or Excel file per invoice (pool
--      rental, referee, catering), with the amount typed next to it so a
--      year can be totalled without opening every file.
--
--   2. extra columns on the event_sales view - the income, split the way the
--      money actually arrives: online through Mollie (Bancontact) versus by
--      bank transfer. Plus how many people were actually checked in, which is
--      not the same as how many tickets were sold.
--
-- The files go in a PRIVATE bucket, unlike the rules document. An invoice
-- carries supplier details and amounts, so it is only ever handed out through
-- an admin route that signs a short-lived URL.

create table if not exists event_invoices (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references events(id) on delete cascade,
  -- What the invoice is for, e.g. "Huur zwembad" or "Scheidsrechter".
  label text not null,
  -- Optional: an invoice can be filed before the amount is settled, and a
  -- year total should say so rather than silently counting it as zero.
  amount_cents integer,
  invoice_date date,
  -- Path inside the event-invoices bucket, not a public URL.
  file_path text not null,
  -- The name as uploaded, so the admin recognises it in the list.
  file_name text not null,
  file_size_bytes integer,
  created_at timestamptz not null default now()
);
alter table event_invoices enable row level security;
create index if not exists event_invoices_event_id_idx on event_invoices(event_id);

insert into storage.buckets (id, name, public)
values ('event-invoices', 'event-invoices', false)
on conflict (id) do nothing;

-- Columns are appended, never reordered: 'create or replace view' only
-- accepts a query that still starts with the existing column list.
create or replace view event_sales as
select
  e.id as event_id,
  e.title,
  e.capacity,
  coalesce(sum(o.quantity) filter (where o.status = 'paid'), 0) as tickets_paid,
  coalesce(sum(o.quantity) filter (where o.status = 'open'), 0) as tickets_pending,
  coalesce(sum(o.amount_cents) filter (where o.status = 'paid'), 0) as revenue_cents,
  -- Scanned at the door. Lower than tickets_paid when people didn't show up.
  coalesce(sum(o.checked_in_count) filter (where o.status = 'paid'), 0) as checked_in,
  coalesce(
    sum(o.amount_cents) filter (where o.status = 'paid' and o.payment_method = 'mollie'),
    0
  ) as revenue_online_cents,
  coalesce(
    sum(o.amount_cents) filter (where o.status = 'paid' and o.payment_method = 'bank_transfer'),
    0
  ) as revenue_transfer_cents,
  count(*) filter (where o.status = 'paid' and o.payment_method = 'mollie') as paid_orders_online,
  count(*) filter (where o.status = 'paid' and o.payment_method = 'bank_transfer') as paid_orders_transfer
from events e
left join orders o on o.event_id = e.id
group by e.id, e.title, e.capacity;
