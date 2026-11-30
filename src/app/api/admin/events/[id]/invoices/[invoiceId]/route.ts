import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin, type EventInvoiceRow } from "@/lib/supabase";
import { getRole } from "@/lib/auth";
import {
  INVOICE_BUCKET,
  INVOICE_MIGRATION_HINT,
  isMissingInvoiceTable,
} from "@/lib/invoices";

const patchSchema = z.object({
  label: z.string().trim().min(1).max(200).optional(),
  // null clears it again: an invoice may be filed before the amount is known.
  amount_cents: z.coerce.number().int().min(0).nullable().optional(),
  invoice_date: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .nullable()
    .optional(),
});

function fail(message: string) {
  const missing = isMissingInvoiceTable(message);
  return NextResponse.json(
    { error: missing ? INVOICE_MIGRATION_HINT : message },
    { status: missing ? 409 : 500 }
  );
}

/** Corrects the label, amount or date of an invoice that is already filed. */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; invoiceId: string }> }
) {
  if ((await getRole()) !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const parsed = patchSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Ongeldige aanpassing." }, { status: 400 });
  }

  const { id, invoiceId } = await params;
  const supabase = getSupabaseAdmin();

  const { data, error } = await supabase
    .from("event_invoices")
    .update(parsed.data)
    .eq("id", invoiceId)
    // Scoped to the event in the URL as well, so a wrong id can't reach
    // another event's invoice.
    .eq("event_id", id)
    .select()
    .single();

  if (error) return fail(error.message);

  return NextResponse.json({ invoice: data as EventInvoiceRow });
}

/** Removes the row and the stored file together. */
export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; invoiceId: string }> }
) {
  if ((await getRole()) !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id, invoiceId } = await params;
  const supabase = getSupabaseAdmin();

  const { data: invoice, error: readError } = await supabase
    .from("event_invoices")
    .select("file_path")
    .eq("id", invoiceId)
    .eq("event_id", id)
    .maybeSingle();

  if (readError) return fail(readError.message);
  if (!invoice) {
    return NextResponse.json({ error: "Factuur niet gevonden." }, { status: 404 });
  }

  const { error } = await supabase
    .from("event_invoices")
    .delete()
    .eq("id", invoiceId)
    .eq("event_id", id);

  if (error) return fail(error.message);

  // The row is what the overview reads, so a file that lingers is harmless;
  // a row pointing at a deleted file would not be.
  const { error: storageError } = await supabase.storage
    .from(INVOICE_BUCKET)
    .remove([invoice.file_path]);
  if (storageError) {
    console.error("Invoice file could not be removed:", storageError);
  }

  return NextResponse.json({ ok: true });
}
