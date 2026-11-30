import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin, type EventInvoiceRow } from "@/lib/supabase";
import { getRole } from "@/lib/auth";
import {
  INVOICE_BUCKET,
  INVOICE_MAX_BYTES,
  INVOICE_MIGRATION_HINT,
  invoiceExtension,
  isMissingInvoiceTable,
} from "@/lib/invoices";

function fail(message: string) {
  const missing = isMissingInvoiceTable(message);
  return NextResponse.json(
    { error: missing ? INVOICE_MIGRATION_HINT : message },
    { status: missing ? 409 : 500 }
  );
}

/** Every invoice filed against this event, newest first. */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if ((await getRole()) !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from("event_invoices")
    .select("*")
    .eq("event_id", id)
    .order("created_at", { ascending: false });

  if (error) return fail(error.message);

  return NextResponse.json({ invoices: (data ?? []) as EventInvoiceRow[] });
}

/**
 * Files one invoice: the document goes into the private event-invoices bucket,
 * the amount next to it into the row, so a year can be totalled without
 * opening a single file.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  if ((await getRole()) !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id } = await params;

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const label = String(form?.get("label") ?? "").trim();
  const amountRaw = String(form?.get("amount_euro") ?? "").trim();
  const invoiceDate = String(form?.get("invoice_date") ?? "").trim();

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Geen bestand meegestuurd." }, { status: 400 });
  }
  if (label.length === 0 || label.length > 200) {
    return NextResponse.json(
      { error: "Geef kort op waarvoor de factuur is (max 200 tekens)." },
      { status: 400 }
    );
  }

  const extension = invoiceExtension(file.name);
  if (!extension) {
    return NextResponse.json(
      { error: "Enkel PDF, Excel (xlsx, xls), CSV of een foto (jpg, png, webp)." },
      { status: 400 }
    );
  }
  if (file.size > INVOICE_MAX_BYTES) {
    return NextResponse.json(
      { error: "Het bestand is te groot (max 10 MB)." },
      { status: 400 }
    );
  }

  // Comma or dot, because a Belgian keyboard types "12,50".
  let amountCents: number | null = null;
  if (amountRaw.length > 0) {
    const parsed = Number(amountRaw.replace(",", "."));
    if (!Number.isFinite(parsed) || parsed < 0) {
      return NextResponse.json({ error: "Ongeldig bedrag." }, { status: 400 });
    }
    amountCents = Math.round(parsed * 100);
  }

  if (invoiceDate.length > 0 && !/^\d{4}-\d{2}-\d{2}$/.test(invoiceDate)) {
    return NextResponse.json({ error: "Ongeldige factuurdatum." }, { status: 400 });
  }

  const supabase = getSupabaseAdmin();
  const path = `${id}/${Date.now()}-${crypto.randomUUID()}.${extension}`;

  const { error: uploadError } = await supabase.storage
    .from(INVOICE_BUCKET)
    .upload(path, file, {
      contentType: file.type || "application/octet-stream",
      upsert: false,
    });

  if (uploadError) {
    console.error("Invoice upload failed:", uploadError);
    const missingBucket = uploadError.message.toLowerCase().includes("bucket");
    return NextResponse.json(
      {
        error: missingBucket ? INVOICE_MIGRATION_HINT : `Uploaden mislukt: ${uploadError.message}`,
      },
      { status: missingBucket ? 409 : 500 }
    );
  }

  const { data, error } = await supabase
    .from("event_invoices")
    .insert({
      event_id: id,
      label,
      amount_cents: amountCents,
      invoice_date: invoiceDate || null,
      file_path: path,
      file_name: file.name,
      file_size_bytes: file.size,
    })
    .select()
    .single();

  if (error) {
    // Don't leave the uploaded file behind without a row pointing at it.
    await supabase.storage.from(INVOICE_BUCKET).remove([path]);
    return fail(error.message);
  }

  return NextResponse.json({ invoice: data as EventInvoiceRow });
}
