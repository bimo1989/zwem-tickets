import { NextRequest, NextResponse } from "next/server";
import {
  getSupabaseAdmin,
  type EventInvoiceRow,
  type EventRow,
  type EventSalesRow,
} from "@/lib/supabase";
import { getRole } from "@/lib/auth";
import { isMissingInvoiceTable } from "@/lib/invoices";

/** One event's line in the year overview: what came in, and what it cost. */
export type OverviewRow = {
  event_id: string;
  title: string;
  event_date: string;
  tickets_paid: number;
  tickets_pending: number;
  checked_in: number;
  revenue_cents: number;
  revenue_online_cents: number;
  revenue_transfer_cents: number;
  paid_orders_online: number;
  paid_orders_transfer: number;
  /** Money that went back to buyers who cancelled (migration 0021). */
  refunded_cents: number;
  invoices: EventInvoiceRow[];
  invoice_total_cents: number;
  /** Invoices filed without an amount: they are missing from the total. */
  invoices_without_amount: number;
};

export type OverviewTotals = Omit<
  OverviewRow,
  "event_id" | "title" | "event_date" | "invoices"
> & { events: number; invoice_count: number };

const EMPTY_TOTALS: OverviewTotals = {
  events: 0,
  tickets_paid: 0,
  tickets_pending: 0,
  checked_in: 0,
  revenue_cents: 0,
  revenue_online_cents: 0,
  revenue_transfer_cents: 0,
  paid_orders_online: 0,
  paid_orders_transfer: 0,
  refunded_cents: 0,
  invoice_count: 0,
  invoice_total_cents: 0,
  invoices_without_amount: 0,
};

/**
 * The year overview: every event of one calendar year with the money that
 * came in, split by how it was paid, next to the invoices filed against it.
 *
 * Assembled here rather than in one SQL view because the three sources answer
 * different questions — events are the list, event_sales the income,
 * event_invoices the costs — and a missing migration should degrade into
 * fewer numbers rather than an error page.
 */
export async function GET(req: NextRequest) {
  if ((await getRole()) !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const supabase = getSupabaseAdmin();

  const { data: eventData, error: eventError } = await supabase
    .from("events")
    .select("id, title, event_date")
    .order("event_date", { ascending: true });

  if (eventError) {
    return NextResponse.json({ error: eventError.message }, { status: 500 });
  }

  const events = (eventData ?? []) as Pick<EventRow, "id" | "title" | "event_date">[];

  // Every year that has an event, newest first, for the year picker.
  const years = [...new Set(events.map((e) => Number(e.event_date.slice(0, 4))))].sort(
    (a, b) => b - a
  );

  // Opens on the running year when there is anything in it, not on the
  // newest year in the database — an event already planned for next year
  // shouldn't hijack the page you open in December.
  const currentYear = new Date().getFullYear();
  const requestedYear = Number(req.nextUrl.searchParams.get("year"));
  const year =
    Number.isInteger(requestedYear) && requestedYear > 2000
      ? requestedYear
      : years.includes(currentYear)
        ? currentYear
        : (years[0] ?? currentYear);

  // select("*") on purpose: before migration 0020 the view has fewer columns,
  // and naming them would turn that into an error instead of fewer figures.
  const { data: salesData } = await supabase.from("event_sales").select("*");
  const sales = (salesData ?? []) as EventSalesRow[];
  const figuresAvailable = sales.length === 0 || sales[0].checked_in !== undefined;

  const { data: invoiceData, error: invoiceError } = await supabase
    .from("event_invoices")
    .select("*")
    .order("invoice_date", { ascending: true, nullsFirst: false });

  // A missing table just means no invoices have been filed yet, as far as
  // this page is concerned; the panel on /admin/events says what to run.
  const invoicesAvailable = !invoiceError || !isMissingInvoiceTable(invoiceError.message);
  if (invoiceError && invoicesAvailable) {
    return NextResponse.json({ error: invoiceError.message }, { status: 500 });
  }
  const invoices = (invoiceData ?? []) as EventInvoiceRow[];

  const rows: OverviewRow[] = events
    .filter((e) => e.event_date.startsWith(String(year)))
    .map((event) => {
      const s = sales.find((row) => row.event_id === event.id);
      const own = invoices.filter((i) => i.event_id === event.id);

      return {
        event_id: event.id,
        title: event.title,
        event_date: event.event_date,
        tickets_paid: s?.tickets_paid ?? 0,
        tickets_pending: s?.tickets_pending ?? 0,
        checked_in: s?.checked_in ?? 0,
        revenue_cents: s?.revenue_cents ?? 0,
        revenue_online_cents: s?.revenue_online_cents ?? 0,
        revenue_transfer_cents: s?.revenue_transfer_cents ?? 0,
        paid_orders_online: s?.paid_orders_online ?? 0,
        paid_orders_transfer: s?.paid_orders_transfer ?? 0,
        refunded_cents: s?.refunded_cents ?? 0,
        invoices: own,
        invoice_total_cents: own.reduce((sum, i) => sum + (i.amount_cents ?? 0), 0),
        invoices_without_amount: own.filter((i) => i.amount_cents === null).length,
      };
    });

  const totals = rows.reduce<OverviewTotals>(
    (acc, row) => ({
      events: acc.events + 1,
      tickets_paid: acc.tickets_paid + row.tickets_paid,
      tickets_pending: acc.tickets_pending + row.tickets_pending,
      checked_in: acc.checked_in + row.checked_in,
      revenue_cents: acc.revenue_cents + row.revenue_cents,
      revenue_online_cents: acc.revenue_online_cents + row.revenue_online_cents,
      revenue_transfer_cents: acc.revenue_transfer_cents + row.revenue_transfer_cents,
      paid_orders_online: acc.paid_orders_online + row.paid_orders_online,
      paid_orders_transfer: acc.paid_orders_transfer + row.paid_orders_transfer,
      refunded_cents: acc.refunded_cents + row.refunded_cents,
      invoice_count: acc.invoice_count + row.invoices.length,
      invoice_total_cents: acc.invoice_total_cents + row.invoice_total_cents,
      invoices_without_amount: acc.invoices_without_amount + row.invoices_without_amount,
    }),
    { ...EMPTY_TOTALS }
  );

  return NextResponse.json({
    year,
    years,
    rows,
    totals,
    figuresAvailable,
    invoicesAvailable,
  });
}
