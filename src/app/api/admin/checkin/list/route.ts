import { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin } from "@/lib/supabase";
import { getRole } from "@/lib/auth";

/**
 * One line on the door list. Deliberately not the whole order row: a
 * volunteer at the door needs a name and a number of tickets, not somebody's
 * e-mail address and phone number.
 */
export type DoorListEntry = {
  id: string;
  order_number: number;
  buyer_name: string;
  quantity: number;
  checked_in_count: number;
  price_tier_label: string;
  /** 'paid' or 'open' — an unpaid order still shows, flagged. */
  status: string;
};

/**
 * The list of people expected at an event, for whoever is on the door.
 *
 * Lives under /api/admin/checkin because that prefix is what a volunteer's
 * code may reach; the role is still verified here, the way every scanner
 * route has to.
 */
export async function GET(req: NextRequest) {
  const role = await getRole();
  if (!role) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const supabase = getSupabaseAdmin();

  const { data: eventData, error: eventError } = await supabase
    .from("events")
    .select("id, title, event_date")
    .order("event_date", { ascending: true });

  if (eventError) {
    return NextResponse.json({ error: eventError.message }, { status: 500 });
  }

  const events = (eventData ?? []) as {
    id: string;
    title: string;
    event_date: string;
  }[];

  if (events.length === 0) {
    return NextResponse.json({ events: [], eventId: null, entries: [] });
  }

  // Today's event if there is one, otherwise the next one coming up, and
  // only if neither exists the most recent past one. Someone opening this at
  // the door should not have to pick from a list first.
  const today = new Date().toLocaleDateString("en-CA"); // YYYY-MM-DD, local
  const requested = req.nextUrl.searchParams.get("event");
  const defaultEvent =
    events.find((e) => e.event_date === today) ??
    events.find((e) => e.event_date > today) ??
    events[events.length - 1];

  const eventId =
    requested && events.some((e) => e.id === requested) ? requested : defaultEvent.id;

  const { data: orderData, error: orderError } = await supabase
    .from("orders")
    .select(
      "id, order_number, buyer_name, quantity, checked_in_count, price_tier_label, status"
    )
    .eq("event_id", eventId)
    // Cancelled, expired and failed orders are not expected at the door.
    .in("status", ["paid", "open"])
    .order("buyer_name", { ascending: true });

  if (orderError) {
    return NextResponse.json({ error: orderError.message }, { status: 500 });
  }

  return NextResponse.json({
    // Newest first in the picker: that is where the door volunteer looks.
    events: [...events].reverse(),
    eventId,
    entries: (orderData ?? []) as DoorListEntry[],
  });
}
