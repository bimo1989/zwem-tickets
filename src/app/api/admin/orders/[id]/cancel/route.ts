import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/supabase";
import { canFollowUpOrders, getRole } from "@/lib/auth";

const cancelSchema = z.object({
  /**
   * Required to cancel an order that was already paid, and ignored otherwise.
   * 0 means the money stayed with the club. Asking for it explicitly is the
   * point: a paid cancellation without a decision about the money leaves the
   * books wrong, and nobody remembers three months later.
   */
  refundedCents: z.coerce.number().int().min(0).optional(),
  reason: z.string().trim().max(300).optional(),
});

const MIGRATION_HINT =
  "De database houdt annulaties van betaalde bestellingen nog niet bij. Run supabase/migrations/0021_cancel_paid_order.sql in de Supabase SQL Editor en probeer opnieuw.";

/**
 * Cancels an order, which is what frees the spot: the capacity check at
 * checkout counts paid and open orders, so an abandoned bank transfer — or a
 * paid seat nobody will use — would otherwise block it forever.
 *
 * The order is kept (status "canceled") rather than deleted, so the history
 * stays intact, the ticket stops working at the door, and marking it paid
 * again still works if it turns out to be a mistake.
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const role = await getRole();

  // Helpers may free a seat too: chasing a transfer that never arrives is
  // exactly their job, and the order is kept either way.
  if (!canFollowUpOrders(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const parsed = cancelSchema.safeParse(body ?? {});
  if (!parsed.success) {
    return NextResponse.json({ error: "Ongeldige aanvraag." }, { status: 400 });
  }

  const { id } = await params;
  const supabase = getSupabaseAdmin();

  const { data: order } = await supabase
    .from("orders")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (!order) {
    return NextResponse.json({ error: "Bestelling niet gevonden." }, { status: 404 });
  }
  if (order.status === "canceled") {
    return NextResponse.json({ order });
  }

  const wasPaid = order.status === "paid";

  if (wasPaid) {
    // Withdrawing a valid ticket and deciding what happens to the money is
    // not something a code handed out on a slip of paper should do.
    if (role !== "admin") {
      return NextResponse.json(
        {
          error:
            "Een betaalde bestelling annuleren kan enkel een beheerder, omdat er geld mee gemoeid is.",
        },
        { status: 403 }
      );
    }

    if (parsed.data.refundedCents === undefined) {
      return NextResponse.json(
        {
          error:
            "Deze bestelling is betaald. Geef mee wat er met het geld gebeurt voor ze geannuleerd wordt.",
        },
        { status: 409 }
      );
    }

    if (parsed.data.refundedCents > order.amount_cents) {
      return NextResponse.json(
        { error: "Je kan niet meer terugbetalen dan er betaald is." },
        { status: 400 }
      );
    }
  }

  const { data: updated, error } = await supabase
    .from("orders")
    .update({
      status: "canceled",
      canceled_at: new Date().toISOString(),
      // Only set for a paid order: on an unpaid one there was never money to
      // give back, and null keeps saying exactly that.
      //
      // A Mollie refund may have run just before this call, in which case the
      // amount it actually sent back is the truth and the form's figure must
      // not overwrite it.
      refunded_cents: wasPaid
        ? (order.refunded_cents ?? parsed.data.refundedCents)
        : null,
      cancel_reason: parsed.data.reason || null,
    })
    .eq("id", id)
    .select()
    .single();

  if (error) {
    const missingColumn = error.message.includes("refunded_cents");
    return NextResponse.json(
      { error: missingColumn ? MIGRATION_HINT : error.message },
      { status: missingColumn ? 409 : 500 }
    );
  }

  return NextResponse.json({ order: updated });
}
