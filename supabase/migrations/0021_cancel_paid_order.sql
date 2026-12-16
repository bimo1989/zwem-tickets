-- Cancelling a ticket that was already paid.
--
-- Until now only an unpaid order could be cancelled: cancelling a paid one
-- would have thrown away a valid ticket with no record of what happened to
-- the money. But people do pay and then not turn up, and the seat has to go
-- back into the pool.
--
-- So a cancellation now records what happened to the money as well:
--
--   refunded_cents = null  -> the order was never cancelled
--   refunded_cents = 0     -> cancelled, the money stayed with the club
--   refunded_cents > 0     -> cancelled, that much went back
--
-- The order keeps status 'canceled', which is what frees the seat and what
-- makes the ticket useless at the door. paid_at stays as it was: it is the
-- proof that money did come in, and the year overview needs it to tell a
-- paid-then-cancelled order apart from one that was never paid at all.

alter table orders add column if not exists canceled_at timestamptz;
alter table orders add column if not exists refunded_cents integer;
alter table orders add column if not exists cancel_reason text;

-- Revenue follows the money rather than the ticket: what a cancelled buyer
-- did not get back is still income, what was refunded is not. Columns keep
-- their order; refunded_cents is appended, because 'create or replace view'
-- only accepts a query that still starts with the existing column list.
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
