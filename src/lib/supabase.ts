import { createClient } from "@supabase/supabase-js";

// Server-only client. Uses the service-role key, which has full access to
// the database and bypasses Row Level Security. NEVER import this file from
// client components, and never expose SUPABASE_SERVICE_ROLE_KEY to the browser.
export function getSupabaseAdmin() {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    throw new Error(
      "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables."
    );
  }

  return createClient(url, serviceKey, {
    auth: { persistSession: false },
  });
}

export type EventRow = {
  id: string;
  title: string;
  description: string | null;
  event_date: string;
  start_time: string;
  end_time: string;
  location: string | null;
  price_cents: number;
  capacity: number;
  registration_deadline: string | null;
  bank_account_id: string | null;
  waitlist_enabled: boolean;
  /** Offer Bancontact and the other Mollie methods for this event. */
  online_payment_enabled: boolean;
  rules_text: string | null;
  rules_file_url: string | null;
  /** Practical info for people who already booked; shown on the ticket. */
  info_text: string | null;
  info_file_url: string | null;
  is_published: boolean;
  created_at: string;
};

export type OrderRow = {
  id: string;
  order_number: number;
  event_id: string;
  buyer_name: string;
  buyer_email: string;
  buyer_phone: string | null;
  quantity: number;
  price_tier_label: string;
  amount_cents: number;
  status: "open" | "paid" | "expired" | "canceled" | "failed";
  payment_method: "mollie" | "bank_transfer";
  mollie_payment_id: string | null;
  checked_in_count: number;
  ticket_code: string;
  created_at: string;
  paid_at: string | null;
  ticket_email_sent_at: string | null;
  reminder_sent_at: string | null;
  /** When a WhatsApp chat was opened for this order from the admin. */
  whatsapp_sent_at: string | null;
  canceled_at: string | null;
  /**
   * null when the order was never cancelled, 0 when it was cancelled and the
   * money stayed with the club, and the amount that went back otherwise.
   */
  refunded_cents: number | null;
  cancel_reason: string | null;
  /** Set when the refund was performed by Mollie rather than by hand. */
  mollie_refund_id: string | null;
  /** Mollie's own status: queued, pending, processing, refunded, failed. */
  refund_status: string | null;
  agreed_at: string | null;
  /** Snapshot of the exact texts this buyer accepted, kept as proof. */
  agreed_items: string[] | null;
};

export type EventAgreementRow = {
  id: string;
  event_id: string;
  text: string;
  display_order: number;
  created_at: string;
};

export type EventPriceTierRow = {
  id: string;
  event_id: string;
  label: string;
  price_cents: number;
  display_order: number;
  created_at: string;
};

export type WaitlistEntryRow = {
  id: string;
  event_id: string;
  buyer_name: string;
  buyer_email: string;
  buyer_phone: string | null;
  quantity: number;
  created_at: string;
  promoted_order_id: string | null;
};

export type BankAccountRow = {
  id: string;
  label: string;
  account_holder: string;
  iban: string;
  bic: string | null;
  is_default: boolean;
  created_at: string;
};

export type AppSettingsRow = {
  id: true;
  remittance_template: string;
  mollie_api_key: string | null;
  mollie_enabled: boolean;
  resend_api_key: string | null;
  ticket_email_from: string | null;
  ticket_email_reply_to: string | null;
  email_enabled: boolean;
};

// What /api/admin/settings returns to the browser: the same row, but with the
// API keys replaced by masked hints so the secrets never leave the server.
export type PublicAppSettings = {
  remittance_template: string;
  mollie_enabled: boolean;
  mollie_key_hint: string | null;
  mollie_mode: "test" | "live" | null;
  mollie_key_source: "settings" | "env" | null;
  email_enabled: boolean;
  email_key_hint: string | null;
  email_from: string | null;
  email_reply_to: string | null;
  email_key_source: "settings" | "env" | null;
};

export type EventSalesRow = {
  event_id: string;
  title: string;
  capacity: number;
  tickets_paid: number;
  tickets_pending: number;
  revenue_cents: number;
  /**
   * Added by migration 0020, and optional because of it: until that migration
   * is run the view simply doesn't have these columns, and the admin has to
   * keep working rather than show NaN everywhere.
   */
  checked_in?: number;
  /** Paid online through Mollie (Bancontact, card). */
  revenue_online_cents?: number;
  revenue_transfer_cents?: number;
  paid_orders_online?: number;
  paid_orders_transfer?: number;
  /** Money that went back to buyers (migration 0021). */
  refunded_cents?: number;
};

/**
 * One invoice filed against an event (migration 0020). The file itself lives
 * in the private event-invoices bucket; `file_path` is a path inside it, so it
 * is never linked directly — see /api/admin/events/[id]/invoices/[invoiceId].
 */
export type EventInvoiceRow = {
  id: string;
  event_id: string;
  label: string;
  /** null when the amount isn't settled yet; a year total then says so. */
  amount_cents: number | null;
  invoice_date: string | null;
  file_path: string;
  file_name: string;
  file_size_bytes: number | null;
  created_at: string;
};
