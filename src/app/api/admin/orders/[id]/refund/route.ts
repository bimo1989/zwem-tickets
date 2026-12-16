import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin, type OrderRow } from "@/lib/supabase";
import { createMollieRefund } from "@/lib/mollie";
import { getRole } from "@/lib/auth";

const refundSchema = z.object({
  /** Always explicit. Nothing here guesses how much to send back. */
  amountCents: z.coerce.number().int().positive(),
});

const MIGRATION_HINT =
  "De database houdt terugbetalingen nog niet bij. Run supabase/migrations/0021_cancel_paid_order.sql en supabase/migrations/0022_mollie_refunds.sql in de Supabase SQL Editor en probeer opnieuw.";

/**
 * Sends money back through Mollie for one order.
 *
 * Separate from cancelling on purpose. Cancelling frees a seat; this moves
 * real money and cannot be undone, so it is its own call, admin-only, with
 * the amount always spelled out by the caller.
 *
 * Only Bancontact and card payments can be refunded this way. A bank transfer
 * never passed through a payment provider — that money sits in the club's own
 * account and has to be transferred back by hand.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // Moving money out of the account is the admin's alone.
  if ((await getRole()) !== "admin") {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const parsed = refundSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    return NextResponse.json({ error: "Geef een geldig bedrag mee." }, { status: 400 });
  }

  const { id } = await params;
  const supabase = getSupabaseAdmin();

  const { data, error: readError } = await supabase
    .from("orders")
    .select("*, events(title)")
    .eq("id", id)
    .maybeSingle();

  if (readError) {
    return NextResponse.json({ error: readError.message }, { status: 500 });
  }
  if (!data) {
    return NextResponse.json({ error: "Bestelling niet gevonden." }, { status: 404 });
  }

  const order = data as OrderRow & { events: { title: string } | null };

  if (order.payment_method !== "mollie" || !order.mollie_payment_id) {
    return NextResponse.json(
      {
        error:
          "Deze bestelling is via overschrijving betaald. Dat geld staat op jullie eigen rekening — stort het terug via je bankapp.",
      },
      { status: 400 }
    );
  }
  if (!order.paid_at) {
    return NextResponse.json(
      { error: "Er is voor deze bestelling nooit betaald." },
      { status: 400 }
    );
  }

  const alreadyRefunded = order.refunded_cents ?? 0;
  const remaining = order.amount_cents - alreadyRefunded;
  if (parsed.data.amountCents > remaining) {
    return NextResponse.json(
      {
        error:
          alreadyRefunded > 0
            ? `Er is al €${(alreadyRefunded / 100).toFixed(2)} terugbetaald. Je kan hoogstens €${(remaining / 100).toFixed(2)} terugstorten.`
            : "Je kan niet meer terugbetalen dan er betaald is.",
      },
      { status: 400 }
    );
  }

  let refund;
  try {
    refund = await createMollieRefund(
      order.mollie_payment_id,
      parsed.data.amountCents,
      `Terugbetaling ${order.events?.title ?? "inschrijving"} — MC Attawassul`
    );
  } catch (err) {
    console.error("Mollie refund failed:", err);
    const message = err instanceof Error ? err.message : "Onbekende fout.";
    return NextResponse.json(
      { error: `Mollie kon de terugbetaling niet uitvoeren: ${message}` },
      { status: 400 }
    );
  }

  // The money is on its way at this point, so a failure to write it down is
  // reported loudly rather than swallowed: the books would be wrong.
  const { data: updated, error } = await supabase
    .from("orders")
    .update({
      refunded_cents: alreadyRefunded + parsed.data.amountCents,
      mollie_refund_id: refund.id,
      refund_status: refund.status,
    })
    .eq("id", id)
    .select()
    .maybeSingle();

  if (error || !updated) {
    const missingColumn = error?.message.includes("refund") ?? false;
    return NextResponse.json(
      {
        error: missingColumn
          ? MIGRATION_HINT
          : `De terugbetaling van €${(parsed.data.amountCents / 100).toFixed(2)} is bij Mollie vertrokken (${refund.id}), maar kon niet bewaard worden: ${error?.message ?? "onbekende fout"}. Noteer dit.`,
      },
      { status: missingColumn ? 409 : 500 }
    );
  }

  return NextResponse.json({ order: updated, refund });
}
