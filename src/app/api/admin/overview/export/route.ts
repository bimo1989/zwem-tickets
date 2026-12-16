import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import {
  getSupabaseAdmin,
  type EventInvoiceRow,
  type EventRow,
  type EventSalesRow,
} from "@/lib/supabase";
import { getRole } from "@/lib/auth";
import { isMissingInvoiceTable } from "@/lib/invoices";

const MONEY = '"€" #,##0.00';

/**
 * The year overview as an Excel file: one sheet with a line per event, one
 * with every invoice.
 *
 * An .xlsx rather than a CSV on purpose — a CSV of euro amounts opened in
 * Excel here is a coin toss between comma and semicolon separators, and this
 * file is meant to be handed to someone doing the bookkeeping.
 */
export async function GET(req: NextRequest) {
  if ((await getRole()) !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const supabase = getSupabaseAdmin();

  const { data: eventData, error: eventError } = await supabase
    .from("events")
    .select("id, title, event_date, start_time, location")
    .order("event_date", { ascending: true });

  if (eventError) {
    return NextResponse.json({ error: eventError.message }, { status: 500 });
  }

  const allEvents = (eventData ?? []) as Pick<
    EventRow,
    "id" | "title" | "event_date" | "start_time" | "location"
  >[];

  const requestedYear = Number(req.nextUrl.searchParams.get("year"));
  const year =
    Number.isInteger(requestedYear) && requestedYear > 2000
      ? requestedYear
      : new Date().getFullYear();

  const events = allEvents.filter((e) => e.event_date.startsWith(String(year)));

  const { data: salesData } = await supabase.from("event_sales").select("*");
  const sales = (salesData ?? []) as EventSalesRow[];

  const { data: invoiceData, error: invoiceError } = await supabase
    .from("event_invoices")
    .select("*");
  if (invoiceError && !isMissingInvoiceTable(invoiceError.message)) {
    return NextResponse.json({ error: invoiceError.message }, { status: 500 });
  }
  const invoices = (invoiceData ?? []) as EventInvoiceRow[];

  const workbook = new ExcelJS.Workbook();
  workbook.creator = "vzw MC Attawassul";
  workbook.created = new Date();

  // ---- Sheet 1: one line per event
  const sheet = workbook.addWorksheet(`Overzicht ${year}`);
  sheet.columns = [
    { header: "Datum", key: "date", width: 12 },
    { header: "Evenement", key: "title", width: 32 },
    { header: "Locatie", key: "location", width: 28 },
    { header: "Deelnemers", key: "participants", width: 12 },
    { header: "Ingecheckt", key: "checkedIn", width: 12 },
    { header: "Bancontact", key: "online", width: 14, style: { numFmt: MONEY } },
    { header: "Aantal BC", key: "onlineCount", width: 11 },
    { header: "Overschrijving", key: "transfer", width: 15, style: { numFmt: MONEY } },
    { header: "Aantal OS", key: "transferCount", width: 11 },
    { header: "Totaal ontvangen", key: "revenue", width: 17, style: { numFmt: MONEY } },
    { header: "Terugbetaald", key: "refunded", width: 14, style: { numFmt: MONEY } },
    { header: "Facturen", key: "invoiceCount", width: 10 },
    { header: "Kosten", key: "costs", width: 14, style: { numFmt: MONEY } },
    { header: "Resultaat", key: "result", width: 14, style: { numFmt: MONEY } },
  ];
  sheet.getRow(1).font = { bold: true };

  const totals = {
    participants: 0,
    checkedIn: 0,
    online: 0,
    onlineCount: 0,
    transfer: 0,
    transferCount: 0,
    revenue: 0,
    refunded: 0,
    invoiceCount: 0,
    costs: 0,
  };

  for (const event of events) {
    const s = sales.find((row) => row.event_id === event.id);
    const own = invoices.filter((i) => i.event_id === event.id);
    const costs = own.reduce((sum, i) => sum + (i.amount_cents ?? 0), 0) / 100;
    const revenue = (s?.revenue_cents ?? 0) / 100;

    sheet.addRow({
      date: event.event_date,
      title: event.title,
      location: event.location ?? "",
      participants: s?.tickets_paid ?? 0,
      checkedIn: s?.checked_in ?? 0,
      online: (s?.revenue_online_cents ?? 0) / 100,
      onlineCount: s?.paid_orders_online ?? 0,
      transfer: (s?.revenue_transfer_cents ?? 0) / 100,
      transferCount: s?.paid_orders_transfer ?? 0,
      revenue,
      refunded: (s?.refunded_cents ?? 0) / 100,
      invoiceCount: own.length,
      costs,
      result: revenue - costs,
    });

    totals.participants += s?.tickets_paid ?? 0;
    totals.checkedIn += s?.checked_in ?? 0;
    totals.online += (s?.revenue_online_cents ?? 0) / 100;
    totals.onlineCount += s?.paid_orders_online ?? 0;
    totals.transfer += (s?.revenue_transfer_cents ?? 0) / 100;
    totals.transferCount += s?.paid_orders_transfer ?? 0;
    totals.revenue += revenue;
    totals.refunded += (s?.refunded_cents ?? 0) / 100;
    totals.invoiceCount += own.length;
    totals.costs += costs;
  }

  const totalRow = sheet.addRow({
    date: "",
    title: `Totaal ${year}`,
    location: "",
    participants: totals.participants,
    checkedIn: totals.checkedIn,
    online: totals.online,
    onlineCount: totals.onlineCount,
    transfer: totals.transfer,
    transferCount: totals.transferCount,
    revenue: totals.revenue,
    refunded: totals.refunded,
    invoiceCount: totals.invoiceCount,
    costs: totals.costs,
    result: totals.revenue - totals.costs,
  });
  totalRow.font = { bold: true };
  totalRow.border = { top: { style: "thin" } };

  // ---- Sheet 2: every invoice of the year
  const invoiceSheet = workbook.addWorksheet(`Facturen ${year}`);
  invoiceSheet.columns = [
    { header: "Factuurdatum", key: "invoiceDate", width: 14 },
    { header: "Evenement", key: "event", width: 32 },
    { header: "Evenementdatum", key: "eventDate", width: 15 },
    { header: "Omschrijving", key: "label", width: 36 },
    { header: "Bedrag", key: "amount", width: 14, style: { numFmt: MONEY } },
    { header: "Bestand", key: "file", width: 34 },
  ];
  invoiceSheet.getRow(1).font = { bold: true };

  for (const event of events) {
    for (const invoice of invoices
      .filter((i) => i.event_id === event.id)
      .sort((a, b) => (a.invoice_date ?? "").localeCompare(b.invoice_date ?? ""))) {
      invoiceSheet.addRow({
        invoiceDate: invoice.invoice_date ?? "",
        event: event.title,
        eventDate: event.event_date,
        label: invoice.label,
        // Left empty rather than zero when the amount isn't settled yet, so
        // a sum over the column can't quietly swallow it.
        amount: invoice.amount_cents === null ? null : invoice.amount_cents / 100,
        file: invoice.file_name,
      });
    }
  }

  if (invoiceSheet.rowCount > 1) {
    const sumRow = invoiceSheet.addRow({ label: "Totaal", amount: totals.costs });
    sumRow.font = { bold: true };
    sumRow.border = { top: { style: "thin" } };
  }

  const buffer = await workbook.xlsx.writeBuffer();

  return new Response(buffer as ArrayBuffer, {
    headers: {
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="overzicht-${year}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
