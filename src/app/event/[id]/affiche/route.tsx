import { ImageResponse } from "next/og";
import { getSupabaseAdmin, type EventPriceTierRow, type EventRow } from "@/lib/supabase";

export const dynamic = "force-dynamic";

/**
 * A shareable poster for one event, as a PNG.
 *
 * Generated from the event itself rather than drawn by hand, so the date,
 * time, location and prices on the poster can never drift from what the site
 * actually sells. Portrait and large-typed, because it is mostly forwarded
 * through WhatsApp and read on a phone.
 *
 * Public, like the event page it advertises.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const supabase = getSupabaseAdmin();

  const { data: event } = await supabase
    .from("events")
    .select("*")
    .eq("id", id)
    .eq("is_published", true)
    .maybeSingle();

  if (!event) {
    return new Response("Evenement niet gevonden.", { status: 404 });
  }

  const { data: tiers } = await supabase
    .from("event_price_tiers")
    .select("*")
    .eq("event_id", id)
    .order("display_order", { ascending: true });

  const ev = event as EventRow;
  const priceLine = ((tiers ?? []) as EventPriceTierRow[])
    .map((t) => `${t.label} €${(t.price_cents / 100).toFixed(0)}`)
    .join("   •   ");

  const date = new Date(`${ev.event_date}T12:00:00`);
  const weekday = date.toLocaleDateString("nl-BE", { weekday: "long" });
  const dayMonth = date.toLocaleDateString("nl-BE", { day: "numeric", month: "long" });
  const time = `${ev.start_time.slice(0, 5)} – ${ev.end_time.slice(0, 5)}`;

  // The address people should type. APP_URL is the real one in production;
  // the request host is the fallback so the poster is never blank.
  const host =
    process.env.APP_URL?.replace(/^https?:\/\//, "").replace(/\/$/, "") ||
    new URL(req.url).host;

  return new ImageResponse(
    (
      <div
        style={{
          width: "1080px",
          height: "1350px",
          display: "flex",
          flexDirection: "column",
          backgroundColor: "#0b3b36",
          color: "#ffffff",
          padding: "80px 72px",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", fontSize: 30, letterSpacing: 4, opacity: 0.75 }}>
          VZW MC ATTAWASSUL
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            marginTop: 70,
          }}
        >
          <div style={{ display: "flex", fontSize: 86, fontWeight: 700, lineHeight: 1.05 }}>
            {ev.title}
          </div>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            marginTop: 70,
            borderTop: "4px solid rgba(255,255,255,0.25)",
            paddingTop: 50,
          }}
        >
          <div style={{ display: "flex", fontSize: 64, fontWeight: 700, color: "#6ee7b7" }}>
            {weekday} {dayMonth}
          </div>
          <div style={{ display: "flex", fontSize: 54, marginTop: 18 }}>{time}</div>
          {ev.location && (
            <div style={{ display: "flex", fontSize: 38, marginTop: 28, opacity: 0.85 }}>
              {ev.location}
            </div>
          )}
        </div>

        {priceLine && (
          <div style={{ display: "flex", fontSize: 40, marginTop: 50, opacity: 0.9 }}>
            {priceLine}
          </div>
        )}

        {/* Pushes the call to action to the bottom of the poster */}
        <div style={{ display: "flex", flexGrow: 1 }} />

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            backgroundColor: "#ffffff",
            color: "#0b3b36",
            borderRadius: 28,
            padding: "40px 48px",
          }}
        >
          <div style={{ display: "flex", fontSize: 34, opacity: 0.7 }}>
            Schrijf je vooraf in
          </div>
          <div style={{ display: "flex", fontSize: 52, fontWeight: 700, marginTop: 10 }}>
            {host}
          </div>
          <div style={{ display: "flex", fontSize: 30, marginTop: 18, opacity: 0.7 }}>
            Plaatsen zijn beperkt — vol is vol
          </div>
        </div>
      </div>
    ),
    { width: 1080, height: 1350 }
  );
}
