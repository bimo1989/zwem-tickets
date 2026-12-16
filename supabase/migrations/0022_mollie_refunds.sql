-- Refunding a Bancontact or card payment from the admin.
--
-- Migration 0021 recorded what an admin decided about the money; this is the
-- money actually moving. Mollie performs the refund, so what has to be kept
-- here is its answer: which refund it created and what became of it.
--
-- Mollie does not pay out instantly. A refund starts as 'queued' or
-- 'pending', and if the Mollie balance is too low it stays queued until it
-- isn't. So "we asked for a refund" and "the buyer has their money" are two
-- different facts, and the admin needs to see which one they are looking at.
--
-- refunded_cents (from 0021) stays the single source of truth for the amount,
-- for both a Mollie refund and one the treasurer transferred by hand.

alter table orders add column if not exists mollie_refund_id text;
-- queued | pending | processing | refunded | failed | canceled, as Mollie
-- reports it. Null means no refund was ever requested through Mollie.
alter table orders add column if not exists refund_status text;
