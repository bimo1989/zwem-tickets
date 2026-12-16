import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSupabaseAdmin } from "@/lib/supabase";
import { canFollowUpOrders, getRole } from "@/lib/auth";

const patchSchema = z.object({
  buyer_name: z.string().trim().min(1).max(200).optional(),
  buyer_email: z.string().trim().email("Vul een geldig e-mailadres in.").optional(),
  // Empty clears it: better an empty field than a number that belongs to
  // somebody else entirely.
  buyer_phone: z.string().trim().max(40).nullable().optional(),
});

/**
 * Corrects the contact details on an order.
 *
 * People mistype their own phone number often enough that the WhatsApp round
 * runs into it every time, and until now the only way out was to cancel the
 * order and have them book again.
 *
 * What is NOT editable here: the event, the quantity, the amount and the
 * status. Those are what the money and the capacity are based on.
 */
export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const role = await getRole();
  if (!canFollowUpOrders(role)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const parsed = patchSchema.safeParse(await req.json());
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Ongeldige aanvraag." },
      { status: 400 }
    );
  }

  // A volunteer may fix a wrong phone number — that is what they run into
  // during a WhatsApp round. The name and the e-mail address decide where a
  // ticket lands, so those stay with the admin.
  if (role !== "admin") {
    const touchesMore =
      parsed.data.buyer_name !== undefined || parsed.data.buyer_email !== undefined;
    if (touchesMore) {
      return NextResponse.json(
        { error: "Enkel een beheerder kan de naam of het e-mailadres aanpassen." },
        { status: 403 }
      );
    }
  }

  const patch: Record<string, string | null> = {};
  if (parsed.data.buyer_name !== undefined) patch.buyer_name = parsed.data.buyer_name;
  if (parsed.data.buyer_email !== undefined) patch.buyer_email = parsed.data.buyer_email;
  if (parsed.data.buyer_phone !== undefined) {
    patch.buyer_phone = parsed.data.buyer_phone || null;
  }

  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: "Niets om aan te passen." }, { status: 400 });
  }

  const { id } = await params;
  const supabase = getSupabaseAdmin();

  // maybeSingle, not single: an id that matches nothing should come back as
  // a plain "not found" rather than a Postgrest error about coercion.
  const { data: updated, error } = await supabase
    .from("orders")
    .update(patch)
    .eq("id", id)
    .select()
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!updated) {
    return NextResponse.json({ error: "Bestelling niet gevonden." }, { status: 404 });
  }

  return NextResponse.json({ order: updated });
}
