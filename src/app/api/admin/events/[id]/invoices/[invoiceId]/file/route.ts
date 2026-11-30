import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getRole } from "@/lib/auth";
import { INVOICE_BUCKET } from "@/lib/invoices";

// Long enough to open the file, short enough that a copied link is useless
// by the time it reaches anyone else.
const SIGNED_URL_SECONDS = 60;

/**
 * Hands out one invoice file. The bucket is private — an invoice carries
 * supplier details and amounts — so the admin is checked here and the browser
 * is then sent to a short-lived signed URL.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string; invoiceId: string }> }
) {
  if ((await getRole()) !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const { id, invoiceId } = await params;
  const supabase = getSupabaseAdmin();

  const { data: invoice } = await supabase
    .from("event_invoices")
    .select("file_path, file_name")
    .eq("id", invoiceId)
    .eq("event_id", id)
    .maybeSingle();

  if (!invoice) {
    return NextResponse.json({ error: "Factuur niet gevonden." }, { status: 404 });
  }

  const { data, error } = await supabase.storage
    .from(INVOICE_BUCKET)
    .createSignedUrl(invoice.file_path, SIGNED_URL_SECONDS, {
      download: invoice.file_name,
    });

  if (error || !data) {
    console.error("Signed invoice URL failed:", error);
    return NextResponse.json(
      { error: "Het bestand kon niet geopend worden." },
      { status: 500 }
    );
  }

  return NextResponse.redirect(data.signedUrl);
}
