"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import type { EventRow, OrderRow } from "@/lib/supabase";
// Type-only, so none of auth.ts's server imports reach the browser bundle.
import type { Role } from "@/lib/auth";
import {
  buildWhatsAppLink,
  buildWhatsAppShareLink,
  normalizePhoneForWhatsApp,
} from "@/lib/whatsapp";

const STATUS_LABELS: Record<OrderRow["status"], string> = {
  paid: "Betaald",
  open: "In afwachting",
  expired: "Verlopen",
  canceled: "Geannuleerd",
  failed: "Mislukt",
};

const STATUS_COLORS: Record<OrderRow["status"], string> = {
  paid: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-400",
  open: "bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-400",
  expired: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400",
  canceled: "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400",
  failed: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-400",
};

export default function OrdersView() {
  const [events, setEvents] = useState<EventRow[]>([]);
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string>("all");
  const [loading, setLoading] = useState(true);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [confirmingCancelId, setConfirmingCancelId] = useState<string | null>(null);
  // Cancelling a PAID order is its own thing: the ticket is withdrawn and
  // something has to be decided about the money.
  const [cancelPaidId, setCancelPaidId] = useState<string | null>(null);
  const [refundChoice, setRefundChoice] = useState<"refund" | "keep">("refund");
  const [refundAmount, setRefundAmount] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [cancelBusy, setCancelBusy] = useState(false);
  // Whether Mollie should send the money back itself, instead of the
  // treasurer transferring it by hand.
  const [refundViaMollie, setRefundViaMollie] = useState(true);
  // Correcting contact details — a mistyped phone number is the usual one.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ name: "", email: "", phone: "" });
  const [editBusy, setEditBusy] = useState(false);
  // Skipping is local to this sitting; marking someone done is shared, so a
  // second volunteer doesn't message them again.
  const [skippedIds, setSkippedIds] = useState<string[]>([]);
  // Comes back with the orders; decides which actions are shown. The server
  // refuses the rest regardless of what the page renders.
  const [role, setRole] = useState<Role | null>(null);
  const isAdmin = role === "admin";

  useEffect(() => {
    fetch("/api/admin/orders")
      .then((res) => res.json())
      .then((data) => {
        setEvents(data.events ?? []);
        setOrders(data.orders ?? []);
        setRole(data.role ?? null);
        setLoading(false);

        const eventIdFromUrl = new URLSearchParams(window.location.search).get(
          "event"
        );
        if (eventIdFromUrl) setSelectedEventId(eventIdFromUrl);
      });
  }, []);

  const filteredOrders = useMemo(() => {
    if (selectedEventId === "all") return orders;
    return orders.filter((o) => o.event_id === selectedEventId);
  }, [orders, selectedEventId]);

  const summary = useMemo(() => {
    const paid = filteredOrders.filter((o) => o.status === "paid");
    const pending = filteredOrders.filter((o) => o.status === "open");

    // Money that stayed with the club after a cancellation is still income,
    // which is how the year overview counts it too. Without this the two
    // pages would quietly disagree.
    const keptAfterCancel = filteredOrders
      .filter((o) => o.status === "canceled" && !!o.paid_at)
      .reduce((sum, o) => sum + (o.amount_cents - (o.refunded_cents ?? 0)), 0);

    return {
      paidCount: paid.reduce((sum, o) => sum + o.quantity, 0),
      pendingCount: pending.reduce((sum, o) => sum + o.quantity, 0),
      revenueCents: paid.reduce((sum, o) => sum + o.amount_cents, 0) + keptAfterCancel,
    };
  }, [filteredOrders]);

  async function handleCancel(
    orderId: string,
    body?: { refundedCents: number; reason?: string }
  ) {
    const res = await fetch(`/api/admin/orders/${orderId}/cancel`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body ?? {}),
    });
    const data = await res.json();
    setConfirmingCancelId(null);

    if (!res.ok) {
      alert(data.error ?? "Kon de bestelling niet annuleren.");
      return;
    }
    setOrders((prev) => prev.map((o) => (o.id === orderId ? data.order : o)));
  }

  /** Bancontact and card payments can be sent back through Mollie. */
  function canRefundViaMollie(o: OrderRow): boolean {
    return o.payment_method === "mollie" && !!o.mollie_payment_id && !!o.paid_at;
  }

  function remainingRefundCents(o: OrderRow): number {
    return o.amount_cents - (o.refunded_cents ?? 0);
  }

  /**
   * Asks Mollie to send money back. Returns false when it didn't happen, so
   * the caller can stop rather than record a refund that never left.
   */
  async function sendMollieRefund(o: OrderRow, amountCents: number): Promise<boolean> {
    const res = await fetch(`/api/admin/orders/${o.id}/refund`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amountCents }),
    });
    const data = await res.json();

    if (!res.ok) {
      alert(data.error ?? "De terugbetaling is niet gelukt.");
      return false;
    }
    setOrders((prev) => prev.map((x) => (x.id === o.id ? data.order : x)));
    return true;
  }

  /** Refunding an order that is already cancelled — a change of mind, or a
   *  first attempt that Mollie refused. */
  function startRefund(o: OrderRow) {
    setCancelPaidId(o.id);
    setRefundChoice("refund");
    setRefundAmount((remainingRefundCents(o) / 100).toFixed(2));
    setCancelReason("");
  }

  async function confirmRefundOnly(o: OrderRow) {
    const parsed = Number(refundAmount.replace(",", "."));
    if (!Number.isFinite(parsed) || parsed <= 0) {
      alert("Vul een geldig bedrag in.");
      return;
    }
    const amountCents = Math.round(parsed * 100);
    if (amountCents > remainingRefundCents(o)) {
      alert("Je kan niet meer terugbetalen dan er nog openstaat.");
      return;
    }

    setCancelBusy(true);
    const done = await sendMollieRefund(o, amountCents);
    setCancelBusy(false);
    if (done) setCancelPaidId(null);
  }

  function startCancelPaid(o: OrderRow) {
    setCancelPaidId(o.id);
    setRefundChoice("refund");
    // Defaults to the full amount: giving everything back is the normal case,
    // and a different figure should be typed on purpose.
    setRefundAmount((o.amount_cents / 100).toFixed(2));
    setCancelReason("");
    setRefundViaMollie(canRefundViaMollie(o));
  }

  async function confirmCancelPaid(o: OrderRow) {
    let refundedCents = 0;
    if (refundChoice === "refund") {
      const parsed = Number(refundAmount.replace(",", "."));
      if (!Number.isFinite(parsed) || parsed < 0) {
        alert("Vul een geldig bedrag in.");
        return;
      }
      refundedCents = Math.round(parsed * 100);
      if (refundedCents > o.amount_cents) {
        alert("Je kan niet meer terugbetalen dan er betaald is.");
        return;
      }
    }

    setCancelBusy(true);

    // Money first, bookkeeping second. The other way round would leave an
    // order marked as refunded when Mollie had in fact refused.
    if (refundedCents > 0 && refundViaMollie && canRefundViaMollie(o)) {
      const done = await sendMollieRefund(o, refundedCents);
      if (!done) {
        setCancelBusy(false);
        return;
      }
    }

    await handleCancel(o.id, { refundedCents, reason: cancelReason.trim() || undefined });
    setCancelBusy(false);
    setCancelPaidId(null);
  }

  function startEdit(o: OrderRow) {
    setEditingId(o.id);
    setEditForm({
      name: o.buyer_name,
      email: o.buyer_email,
      phone: o.buyer_phone ?? "",
    });
  }

  async function saveEdit(o: OrderRow) {
    setEditBusy(true);

    // A volunteer may only correct the phone number, so don't send fields
    // the server would refuse for them.
    const patch: Record<string, string | null> = { buyer_phone: editForm.phone.trim() };
    if (isAdmin) {
      patch.buyer_name = editForm.name.trim();
      patch.buyer_email = editForm.email.trim();
    }

    const res = await fetch(`/api/admin/orders/${o.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    setEditBusy(false);

    if (!res.ok) {
      alert(data.error ?? "Kon de gegevens niet aanpassen.");
      return;
    }
    setOrders((prev) => prev.map((x) => (x.id === o.id ? data.order : x)));
    setEditingId(null);
  }

  async function handleResendTicket(orderId: string) {
    setResendingId(orderId);
    const res = await fetch(`/api/admin/orders/${orderId}/resend-ticket`, {
      method: "POST",
    });
    const data = await res.json();
    setResendingId(null);

    if (!res.ok) {
      alert(data.error ?? "Kon de mail niet versturen.");
      return;
    }
    setOrders((prev) => prev.map((o) => (o.id === orderId ? data.order : o)));
  }

  async function handleMarkPaid(orderId: string) {
    const res = await fetch(`/api/admin/orders/${orderId}/mark-paid`, {
      method: "POST",
    });
    const data = await res.json();
    if (!res.ok) {
      alert(data.error ?? "Kon bestelling niet markeren als betaald.");
      return;
    }
    setOrders((prev) => prev.map((o) => (o.id === orderId ? data.order : o)));
  }

  function whatsAppLinkFor(order: OrderRow): string | null {
    if (!order.buyer_phone) return null;
    const event = events.find((e) => e.id === order.event_id);
    const shortCode = order.ticket_code.slice(0, 8).toUpperCase();
    const ticketUrl = `${window.location.origin}/ticket/${order.id}`;

    let message: string;
    if (order.status === "paid") {
      // Delivers the ticket itself — useful when the confirmation mail never
      // arrived, or didn't go out at all.
      message = `Hallo ${order.buyer_name}, je inschrijving voor "${event?.title ?? "het evenement"}" is bevestigd. Via deze link vind je je ticket met de QR-code die aan de ingang gescand wordt, en kan je het ook als PDF bewaren: ${ticketUrl} — tot dan!`;
    } else if (order.payment_method === "bank_transfer") {
      message = `Hallo ${order.buyer_name}, we zien nog geen betaling binnenkomen voor je ticket voor "${event?.title ?? "het evenement"}" (referentie ${shortCode}). Via deze link vind je de betaalgegevens (IBAN + QR-code) nog eens terug: ${ticketUrl} — kan je dit even in orde brengen? Bedankt!`;
    } else {
      message = `Hallo ${order.buyer_name}, we zien nog geen betaling binnenkomen voor je ticket voor "${event?.title ?? "het evenement"}" (referentie ${shortCode}). Kan je dit even nakijken? Bedankt!`;
    }

    return buildWhatsAppLink(order.buyer_phone, message);
  }

  function buildParticipantSummaryLink(eventId: string): string | null {
    const event = events.find((e) => e.id === eventId);
    if (!event) return null;

    const relevant = orders
      .filter((o) => o.event_id === eventId && (o.status === "paid" || o.status === "open"))
      .sort((a, b) => a.buyer_name.localeCompare(b.buyer_name, "nl"));

    if (relevant.length === 0) return null;

    const nameWidth = Math.min(
      Math.max(...relevant.map((o) => o.buyer_name.length), 4),
      20
    );
    const pad = (s: string, w: number) => (s.length > w ? s.slice(0, w - 1) + "…" : s.padEnd(w));

    const header = `${pad("Naam", nameWidth)} Aantal Betaald`;
    const lines = relevant.map((o) => {
      const naam = pad(o.buyer_name, nameWidth);
      const aantal = String(o.quantity).padEnd(6);
      const betaald = o.status === "paid" ? "Ja" : "Nee";
      return `${naam} ${aantal} ${betaald}`;
    });

    const totalPeople = relevant.reduce((sum, o) => sum + o.quantity, 0);
    const totalPaid = relevant
      .filter((o) => o.status === "paid")
      .reduce((sum, o) => sum + o.quantity, 0);

    const message = [
      `*${event.title}* (${event.event_date})`,
      "```",
      header,
      ...lines,
      "```",
      `Totaal: ${totalPeople} personen, ${totalPaid} betaald`,
    ].join("\n");

    return buildWhatsAppShareLink(message);
  }

  function exportCsv() {
    const rows = [
      ["Naam", "E-mail", "Telefoon", "Aantal", "Categorie", "Bedrag (EUR)", "Status", "Besteld op", "Ticketcode"],
      ...filteredOrders.map((o) => [
        o.buyer_name,
        o.buyer_email,
        o.buyer_phone ?? "",
        String(o.quantity),
        o.price_tier_label,
        (o.amount_cents / 100).toFixed(2),
        STATUS_LABELS[o.status],
        new Date(o.created_at).toLocaleString("nl-BE"),
        o.ticket_code,
      ]),
    ];
    const csv = rows.map((r) => r.map(csvEscape).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `tickets-${selectedEventId}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Who still needs a message, in the order the list shows them. Cancelled,
  // expired and failed orders are left out: there's nothing to say to them.
  const whatsAppCandidates = useMemo(
    () =>
      filteredOrders.filter(
        (o) =>
          !!o.buyer_phone &&
          (o.status === "paid" || o.status === "open") &&
          !!normalizePhoneForWhatsApp(o.buyer_phone)
      ),
    [filteredOrders]
  );
  const whatsAppDone = whatsAppCandidates.filter((o) => o.whatsapp_sent_at);
  const whatsAppQueue = whatsAppCandidates.filter((o) => !o.whatsapp_sent_at);
  const nextInQueue = whatsAppQueue.find((o) => !skippedIds.includes(o.id));

  async function markWhatsAppSent(orderId: string, reset = false) {
    const res = await fetch(`/api/admin/orders/${orderId}/whatsapp-sent`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reset }),
    });
    const data = await res.json();
    if (!res.ok) {
      alert(data.error ?? "Kon dit niet bijhouden.");
      return;
    }
    setOrders((prev) => prev.map((o) => (o.id === orderId ? data.order : o)));
  }

  /** Shared by the desktop table and the mobile cards. */
  function actionsFor(o: OrderRow) {
    const whatsAppLink = whatsAppLinkFor(o);

    return (
      <div className="flex flex-wrap gap-1.5">
        {isAdmin && o.status !== "paid" && (
          <button
            onClick={() => handleMarkPaid(o.id)}
            className="rounded-md border border-emerald-300 px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-400 dark:hover:bg-emerald-950"
          >
            Markeer betaald
          </button>
        )}
        {o.status === "open" &&
          (confirmingCancelId === o.id ? (
            <span className="inline-flex items-center gap-1.5 rounded-md border border-red-300 px-2 py-1 text-xs dark:border-red-800">
              <span className="text-red-700 dark:text-red-400">Plaats vrijgeven?</span>
              <button
                onClick={() => handleCancel(o.id)}
                className="font-medium text-red-700 underline dark:text-red-400"
              >
                Ja, annuleer
              </button>
              <button
                onClick={() => setConfirmingCancelId(null)}
                className="text-zinc-500 underline"
              >
                Nee
              </button>
            </span>
          ) : (
            <button
              onClick={() => setConfirmingCancelId(o.id)}
              className="rounded-md border border-red-200 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
            >
              Annuleer
            </button>
          ))}
        {isAdmin && o.status === "paid" && (
          <button
            onClick={() => handleResendTicket(o.id)}
            disabled={resendingId === o.id}
            className="rounded-md border border-zinc-300 px-2 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100 disabled:opacity-50 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            {resendingId === o.id
              ? "Versturen..."
              : o.ticket_email_sent_at
                ? "Mail opnieuw sturen"
                : "Mail versturen"}
          </button>
        )}
        {whatsAppLink && (
          <a
            href={whatsAppLink}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => markWhatsAppSent(o.id)}
            title={
              o.whatsapp_sent_at
                ? `Al gecontacteerd op ${new Date(o.whatsapp_sent_at).toLocaleString("nl-BE")}`
                : undefined
            }
            className="rounded-md border border-emerald-300 px-2 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-400 dark:hover:bg-emerald-950"
          >
            {o.whatsapp_sent_at ? "✓ " : ""}
            {o.status === "paid" ? "Ticket via WhatsApp" : "WhatsApp sturen"}
          </a>
        )}
        {/* Someone paid and can't come after all: the seat has to go back
            into the pool, and the ticket has to stop working. */}
        {isAdmin && o.status === "paid" && (
          <button
            onClick={() => startCancelPaid(o)}
            className="rounded-md border border-red-200 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
          >
            Annuleer ticket
          </button>
        )}
        {isAdmin &&
          o.status === "canceled" &&
          canRefundViaMollie(o) &&
          remainingRefundCents(o) > 0 && (
            <button
              onClick={() => startRefund(o)}
              className="rounded-md border border-amber-300 px-2 py-1 text-xs font-medium text-amber-700 hover:bg-amber-50 dark:border-amber-800 dark:text-amber-400 dark:hover:bg-amber-950"
            >
              Terugbetalen via Mollie
            </button>
          )}
        {o.status !== "canceled" && (
          <button
            onClick={() => startEdit(o)}
            className="rounded-md border border-zinc-300 px-2 py-1 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-800"
          >
            Gegevens
          </button>
        )}
      </div>
    );
  }

  /**
   * The cancel and edit forms. Rendered under the row rather than inside the
   * actions column, which is far too narrow on a wide screen.
   */
  function panelsFor(o: OrderRow) {
    if (cancelPaidId !== o.id && editingId !== o.id) return null;

    return (
      <div className="flex flex-col gap-2">
        {/* An order that is already cancelled gets the refund form instead:
            the seat is long free, only the money is still open. */}
        {cancelPaidId === o.id && o.status === "canceled" && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs dark:border-amber-900 dark:bg-amber-950/50">
            <p className="font-medium text-amber-900 dark:text-amber-300">
              {o.buyer_name} terugbetalen via Mollie?
            </p>
            <p className="mt-1 text-amber-800/80 dark:text-amber-300/70">
              Er staat nog €{(remainingRefundCents(o) / 100).toFixed(2)} open van de
              €{(o.amount_cents / 100).toFixed(2)} die betaald is. Het geld gaat terug
              naar de kaart of rekening waarmee betaald is, en dat kan je niet
              ongedaan maken.
            </p>

            <label className="mt-2 flex flex-wrap items-center gap-1.5 text-amber-900 dark:text-amber-200">
              <span>Bedrag:</span>
              <input
                value={refundAmount}
                onChange={(e) => setRefundAmount(e.target.value)}
                inputMode="decimal"
                className="w-20 rounded border border-amber-300 px-2 py-1 dark:border-amber-800 dark:bg-zinc-900 dark:text-zinc-100"
              />
              <span>euro</span>
            </label>

            <div className="mt-2 flex flex-wrap gap-2">
              <button
                onClick={() => confirmRefundOnly(o)}
                disabled={cancelBusy}
                className="rounded-md bg-amber-600 px-3 py-1.5 font-medium text-white disabled:opacity-50"
              >
                {cancelBusy ? "Bezig..." : "Ja, betaal terug"}
              </button>
              <button
                onClick={() => setCancelPaidId(null)}
                className="rounded-md border border-zinc-300 px-3 py-1.5 font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
              >
                Terug
              </button>
            </div>
          </div>
        )}

        {cancelPaidId === o.id && o.status !== "canceled" && (
          <div className="rounded-lg border border-red-300 bg-red-50 p-3 text-xs dark:border-red-900 dark:bg-red-950/50">
            <p className="font-medium text-red-800 dark:text-red-300">
              Ticket van {o.buyer_name} intrekken?
            </p>
            <p className="mt-1 text-red-700/80 dark:text-red-300/70">
              De QR-code werkt daarna niet meer en de plaats komt vrij. Vergist?
              Met &quot;Markeer betaald&quot; zet je het terug.
            </p>

            <div className="mt-2 flex flex-col gap-1.5 text-red-900 dark:text-red-200">
              <label className="flex flex-wrap items-center gap-1.5">
                <input
                  type="radio"
                  name={`refund-${o.id}`}
                  checked={refundChoice === "refund"}
                  onChange={() => setRefundChoice("refund")}
                />
                <span>Terugbetaald:</span>
                <input
                  value={refundAmount}
                  onChange={(e) => {
                    setRefundAmount(e.target.value);
                    setRefundChoice("refund");
                  }}
                  inputMode="decimal"
                  className="w-20 rounded border border-red-300 px-2 py-1 dark:border-red-800 dark:bg-zinc-900 dark:text-zinc-100"
                />
                <span>euro</span>
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name={`refund-${o.id}`}
                  checked={refundChoice === "keep"}
                  onChange={() => setRefundChoice("keep")}
                />
                <span>
                  Niets terugbetaald — de €{(o.amount_cents / 100).toFixed(2)} blijft
                  bij de club
                </span>
              </label>

              {/* Who moves the money. Only Bancontact and card payments can
                  be sent back from here; a transfer never left your own
                  account, so no payment provider can push it back. */}
              {refundChoice === "refund" &&
                (canRefundViaMollie(o) ? (
                  <label className="mt-1 flex items-start gap-1.5 rounded border border-red-300 bg-red-100/60 px-2 py-1.5 dark:border-red-800 dark:bg-red-900/30">
                    <input
                      type="checkbox"
                      checked={refundViaMollie}
                      onChange={(e) => setRefundViaMollie(e.target.checked)}
                      className="mt-0.5"
                    />
                    <span>
                      <strong>Meteen terugstorten via Mollie.</strong> Het geld gaat
                      terug naar de {o.payment_method === "mollie" ? "kaart of rekening" : "rekening"}{" "}
                      waarmee betaald is. Dit kan je niet ongedaan maken. Zet dit uit
                      als je zelf al gestort hebt.
                    </span>
                  </label>
                ) : (
                  <p className="mt-1 text-red-700/80 dark:text-red-300/70">
                    Betaald via overschrijving: dat geld staat op jullie eigen
                    rekening. Stort het zelf terug via je bankapp — hier wordt het
                    alleen genoteerd.
                  </p>
                ))}
            </div>

            <input
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              maxLength={300}
              placeholder="Reden (optioneel, bv. ziek)"
              className="mt-2 w-full rounded border border-red-300 px-2 py-1 dark:border-red-800 dark:bg-zinc-900 dark:text-zinc-100"
            />

            <div className="mt-2 flex flex-wrap gap-2">
              <button
                onClick={() => confirmCancelPaid(o)}
                disabled={cancelBusy}
                className="rounded-md bg-red-600 px-3 py-1.5 font-medium text-white disabled:opacity-50"
              >
                {cancelBusy
                  ? "Bezig..."
                  : refundChoice === "refund" && refundViaMollie && canRefundViaMollie(o)
                    ? "Terugbetalen en ticket intrekken"
                    : "Ja, trek het ticket in"}
              </button>
              <button
                onClick={() => setCancelPaidId(null)}
                className="rounded-md border border-zinc-300 px-3 py-1.5 font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
              >
                Terug
              </button>
            </div>
          </div>
        )}

        {editingId === o.id && (
          <div className="rounded-lg border border-zinc-300 bg-zinc-50 p-3 text-xs dark:border-zinc-700 dark:bg-zinc-950">
            <p className="font-medium text-zinc-800 dark:text-zinc-200">
              Gegevens aanpassen
            </p>

            <div className="mt-2 flex flex-col gap-1.5">
              {isAdmin && (
                <>
                  <input
                    value={editForm.name}
                    onChange={(e) =>
                      setEditForm((f) => ({ ...f, name: e.target.value }))
                    }
                    placeholder="Naam"
                    className="w-full rounded border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                  <input
                    value={editForm.email}
                    onChange={(e) =>
                      setEditForm((f) => ({ ...f, email: e.target.value }))
                    }
                    placeholder="E-mail"
                    className="w-full rounded border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                </>
              )}
              <input
                value={editForm.phone}
                onChange={(e) => setEditForm((f) => ({ ...f, phone: e.target.value }))}
                placeholder="Telefoon, bv. 0470 12 34 56"
                className="w-full rounded border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100"
              />
            </div>

            <p className="mt-1.5 text-zinc-500">
              {isAdmin
                ? "Verander je het e-mailadres? Stuur de ticketmail daarna opnieuw, anders ligt het ticket nog bij het oude adres."
                : "Als vrijwilliger kan je het telefoonnummer verbeteren."}
            </p>

            <div className="mt-2 flex flex-wrap gap-2">
              <button
                onClick={() => saveEdit(o)}
                disabled={editBusy}
                className="rounded-md bg-zinc-900 px-3 py-1.5 font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
              >
                {editBusy ? "Opslaan..." : "Opslaan"}
              </button>
              <button
                onClick={() => setEditingId(null)}
                className="rounded-md border border-zinc-300 px-3 py-1.5 font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
              >
                Terug
              </button>
            </div>
          </div>
        )}
      </div>
    );
  }

  if (loading) {
    return <div className="p-10 text-zinc-500">Laden...</div>;
  }

  return (
    <div>
      <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">
            Ticketoverzicht
          </h1>
          {/* Stacks to full width on a phone instead of squeezing into a row. */}
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:items-center">
            <select
              value={selectedEventId}
              onChange={(e) => setSelectedEventId(e.target.value)}
              className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
            >
              <option value="all">Alle evenementen</option>
              {events.map((ev) => (
                <option key={ev.id} value={ev.id}>
                  {ev.title} ({ev.event_date})
                </option>
              ))}
            </select>
            <button
              onClick={exportCsv}
              className="rounded-md border border-zinc-300 px-3 py-2 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              Exporteer CSV
            </button>
            {selectedEventId !== "all" &&
              (() => {
                const link = buildParticipantSummaryLink(selectedEventId);
                return link ? (
                  <a
                    href={link}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-md border border-emerald-300 px-3 py-2 text-sm font-medium text-emerald-700 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-400 dark:hover:bg-emerald-950"
                  >
                    Deel deelnemerslijst via WhatsApp
                  </a>
                ) : null;
              })()}
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-4">
          <SummaryCard label="Betaalde tickets" value={String(summary.paidCount)} />
          <SummaryCard label="In afwachting" value={String(summary.pendingCount)} />
          <SummaryCard
            label="Omzet"
            value={`€${(summary.revenueCents / 100).toFixed(2)}`}
          />
        </div>

        {/* WhatsApp doesn't let a website send to many people at once — every
            message is one send from your own phone. What this removes is the
            bookkeeping: who's next, and who already had theirs. */}
        {whatsAppQueue.length > 0 && (
          <div className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/30">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium text-emerald-900 dark:text-emerald-200">
                WhatsApp-ronde
              </p>
              <p className="text-xs text-emerald-800/80 dark:text-emerald-300/70">
                {whatsAppDone.length} van {whatsAppDone.length + whatsAppQueue.length}{" "}
                gecontacteerd
              </p>
            </div>

            {nextInQueue ? (
              <>
                <p className="mt-2 text-sm text-emerald-800 dark:text-emerald-300">
                  Volgende: <strong>{nextInQueue.buyer_name}</strong> ·{" "}
                  {STATUS_LABELS[nextInQueue.status].toLowerCase()} ·{" "}
                  {nextInQueue.buyer_phone}
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <a
                    href={whatsAppLinkFor(nextInQueue) ?? "#"}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => markWhatsAppSent(nextInQueue.id)}
                    className="rounded-full bg-emerald-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-emerald-800"
                  >
                    Open WhatsApp voor {nextInQueue.buyer_name.split(" ")[0]}
                  </a>
                  <button
                    onClick={() => setSkippedIds((prev) => [...prev, nextInQueue.id])}
                    className="rounded-md border border-emerald-300 px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-100 dark:border-emerald-800 dark:text-emerald-300 dark:hover:bg-emerald-900/40"
                  >
                    Overslaan
                  </button>
                </div>
                <p className="mt-2 text-xs text-emerald-800/70 dark:text-emerald-300/60">
                  WhatsApp opent met het bericht klaar — jij drukt zelf op
                  verzenden. Daarna kom je hier terug voor de volgende.
                </p>
              </>
            ) : (
              <p className="mt-2 text-sm text-emerald-800 dark:text-emerald-300">
                Iedereen is gecontacteerd of overgeslagen.
                {skippedIds.length > 0 && (
                  <button
                    onClick={() => setSkippedIds([])}
                    className="ml-2 underline"
                  >
                    Toon de {skippedIds.length} overgeslagen opnieuw
                  </button>
                )}
              </p>
            )}
          </div>
        )}

        <div className="mt-8 hidden overflow-x-auto rounded-xl border border-zinc-200 lg:block dark:border-zinc-800">
          <table className="w-full text-left text-sm">
            <thead className="bg-zinc-100 text-zinc-600 dark:bg-zinc-900 dark:text-zinc-400">
              <tr>
                <th className="px-4 py-2">Naam</th>
                <th className="px-4 py-2">E-mail</th>
                <th className="px-4 py-2">Aantal</th>
                <th className="px-4 py-2">Categorie</th>
                <th className="px-4 py-2">Bedrag</th>
                <th className="px-4 py-2">Methode</th>
                <th className="px-4 py-2">Status</th>
                <th className="px-4 py-2">Ingecheckt</th>
                <th className="px-4 py-2">Mail</th>
                <th className="px-4 py-2">Besteld op</th>
                <th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {filteredOrders.map((o) => (
                <Fragment key={o.id}>
                <tr className="border-t border-zinc-200 dark:border-zinc-800">
                  <td className="px-4 py-2">{o.buyer_name}</td>
                  <td className="px-4 py-2">
                    {o.buyer_email}
                    {o.buyer_phone && (
                      <span className="block text-xs text-zinc-500">{o.buyer_phone}</span>
                    )}
                  </td>
                  <td className="px-4 py-2">{o.quantity}</td>
                  <td className="px-4 py-2">{o.price_tier_label}</td>
                  <td className="px-4 py-2">€{(o.amount_cents / 100).toFixed(2)}</td>
                  <td className="px-4 py-2 text-zinc-500">
                    {o.payment_method === "bank_transfer" ? "Overschrijving" : "Mollie"}
                  </td>
                  <td className="px-4 py-2">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_COLORS[o.status]}`}
                    >
                      {STATUS_LABELS[o.status]}
                    </span>
                    <CancelNote order={o} />
                  </td>
                  <td className="px-4 py-2 text-zinc-500">
                    {o.status === "paid" ? `${o.checked_in_count} / ${o.quantity}` : "—"}
                  </td>
                  <td className="px-4 py-2">
                    <MailStatus order={o} />
                  </td>
                  <td className="px-4 py-2 text-zinc-500">
                    {new Date(o.created_at).toLocaleString("nl-BE")}
                  </td>
                  <td className="px-4 py-2">{actionsFor(o)}</td>
                </tr>
                {panelsFor(o) && (
                  <tr className="border-t border-zinc-100 dark:border-zinc-900">
                    <td colSpan={11} className="px-4 pb-3">
                      <div className="max-w-xl">{panelsFor(o)}</div>
                    </td>
                  </tr>
                )}
                </Fragment>
              ))}
              {filteredOrders.length === 0 && (
                <tr>
                  <td colSpan={11} className="px-4 py-6 text-center text-zinc-500">
                    Geen bestellingen gevonden.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Below lg the same rows as cards: eleven columns don't fit on a
            phone, and sideways scrolling makes the actions unreachable. */}
        <div className="mt-6 flex flex-col gap-3 lg:hidden">
          {filteredOrders.length === 0 && (
            <p className="rounded-xl border border-zinc-200 px-4 py-6 text-center text-zinc-500 dark:border-zinc-800">
              Geen bestellingen gevonden.
            </p>
          )}
          {filteredOrders.map((o) => (
            <div
              key={o.id}
              className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate font-medium text-zinc-900 dark:text-zinc-50">
                    {o.buyer_name}
                  </p>
                  <p className="truncate text-xs text-zinc-500">{o.buyer_email}</p>
                  {o.buyer_phone && (
                    <p className="truncate text-xs text-zinc-500">{o.buyer_phone}</p>
                  )}
                </div>
                <div className="shrink-0 text-right">
                  <span
                    className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_COLORS[o.status]}`}
                  >
                    {STATUS_LABELS[o.status]}
                  </span>
                  <CancelNote order={o} />
                </div>
              </div>

              <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm">
                <CardRow label="Aantal" value={`${o.quantity} · ${o.price_tier_label}`} />
                <CardRow label="Bedrag" value={`€${(o.amount_cents / 100).toFixed(2)}`} />
                <CardRow
                  label="Methode"
                  value={o.payment_method === "bank_transfer" ? "Overschrijving" : "Mollie"}
                />
                <CardRow
                  label="Ingecheckt"
                  value={o.status === "paid" ? `${o.checked_in_count} / ${o.quantity}` : "—"}
                />
                <div className="col-span-2 flex items-center gap-2">
                  <dt className="text-xs text-zinc-500">Mail</dt>
                  <dd>
                    <MailStatus order={o} />
                  </dd>
                </div>
              </dl>

              <p className="mt-3 text-xs text-zinc-400">
                Besteld op {new Date(o.created_at).toLocaleString("nl-BE")}
              </p>

              <div className="mt-3 border-t border-zinc-100 pt-3 dark:border-zinc-800">
                {actionsFor(o)}
                {panelsFor(o) && <div className="mt-2">{panelsFor(o)}</div>}
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}

/**
 * What happened to the money on a cancelled order. Only says something when
 * there was money to begin with: an order that was never paid has nothing to
 * report, and null means exactly that.
 */
function CancelNote({ order }: { order: OrderRow }) {
  if (order.status !== "canceled" || order.refunded_cents === null) return null;

  return (
    <span className="mt-0.5 block text-xs text-zinc-500">
      {order.refunded_cents > 0
        ? `€${(order.refunded_cents / 100).toFixed(2)} terugbetaald`
        : "geld behouden"}
      {/* Mollie doesn't pay out instantly: asked-for and arrived are two
          different things, and only the second one is good news. */}
      {order.refund_status && order.refund_status !== "refunded" && (
        <span
          className={
            order.refund_status === "failed" || order.refund_status === "canceled"
              ? "text-red-600 dark:text-red-400"
              : "text-amber-600 dark:text-amber-400"
          }
        >
          {order.refund_status === "failed"
            ? " · terugbetaling MISLUKT"
            : order.refund_status === "canceled"
              ? " · terugbetaling geannuleerd"
              : order.refund_status === "queued"
                ? " · wacht op saldo bij Mollie"
                : " · onderweg via Mollie"}
        </span>
      )}
      {order.cancel_reason && ` · ${order.cancel_reason}`}
    </span>
  );
}

function CardRow({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-zinc-500">{label}</dt>
      <dd className="text-zinc-800 dark:text-zinc-200">{value}</dd>
    </div>
  );
}

/**
 * Whether the confirmation mail actually went out. Worth showing: Resend's
 * free tier stops at 100 mails a day, so a busy day can leave a few buyers
 * without one while their ticket is perfectly valid.
 */
function MailStatus({ order }: { order: OrderRow }) {
  if (order.status !== "paid") {
    return <span className="text-zinc-400">—</span>;
  }
  if (order.ticket_email_sent_at) {
    return (
      <span
        title={new Date(order.ticket_email_sent_at).toLocaleString("nl-BE")}
        className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-400"
      >
        Verstuurd
      </span>
    );
  }
  return (
    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700 dark:bg-amber-900/40 dark:text-amber-400">
      Niet verstuurd
    </span>
  );
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
      <p className="text-xs text-zinc-500">{label}</p>
      <p className="mt-1 text-lg font-semibold text-zinc-900 dark:text-zinc-50">
        {value}
      </p>
    </div>
  );
}

function csvEscape(value: string): string {
  if (/[",\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}
