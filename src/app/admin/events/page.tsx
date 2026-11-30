"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import InvoicesPanel from "./invoices-panel";
import ReminderPanel from "./reminder-panel";
import RulesPanel from "./rules-panel";
import type { BankAccountRow, EventPriceTierRow, EventRow } from "@/lib/supabase";

type EventWithTiers = EventRow & { event_price_tiers: EventPriceTierRow[] };

/**
 * Sold tickets, revenue and check-ins per event, from the event_sales view.
 *
 * Everything migration 0020 added is optional: a database that is one
 * migration behind should show fewer numbers, not break the page.
 */
type EventSales = {
  event_id: string;
  tickets_paid: number;
  tickets_pending: number;
  revenue_cents: number;
  checked_in?: number;
  revenue_online_cents?: number;
  revenue_transfer_cents?: number;
  paid_orders_online?: number;
  paid_orders_transfer?: number;
};

type TierForm = { label: string; price_euro: string };

type FormState = {
  title: string;
  description: string;
  event_date: string;
  start_time: string;
  end_time: string;
  location: string;
  priceTiers: TierForm[];
  capacity: string;
  registration_deadline: string;
  bank_account_id: string;
  waitlist_enabled: boolean;
  online_payment_enabled: boolean;
  is_published: boolean;
  /** Set when duplicating: the event whose rules should be copied along. */
  duplicateFromId: string | null;
};

const emptyForm: FormState = {
  title: "",
  description: "",
  event_date: "",
  start_time: "18:00",
  end_time: "20:00",
  location: "",
  priceTiers: [{ label: "Standaard", price_euro: "" }],
  capacity: "20",
  registration_deadline: "",
  bank_account_id: "",
  waitlist_enabled: false,
  // Bank transfer is the default; Bancontact is switched on per event.
  online_payment_enabled: false,
  is_published: true,
  duplicateFromId: null,
};

// Formats an ISO timestamp as a value the <input type="datetime-local">
// element accepts (local time, no seconds/timezone).
function toDatetimeLocalValue(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const DELETE_CONFIRM_PHRASE = "verwijder evenement";

export default function AdminEventsPage() {
  const [events, setEvents] = useState<EventWithTiers[]>([]);
  const [sales, setSales] = useState<EventSales[]>([]);
  const [bankAccounts, setBankAccounts] = useState<BankAccountRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState<FormState>(emptyForm);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [editingEventId, setEditingEventId] = useState<string | null>(null);

  function loadEvents() {
    fetch("/api/admin/events")
      .then((res) => res.json())
      .then((data) => {
        setEvents(data.events ?? []);
        setSales(data.sales ?? []);
        setLoading(false);
      });
  }

  function salesFor(eventId: string): EventSales {
    return (
      sales.find((s) => s.event_id === eventId) ?? {
        event_id: eventId,
        tickets_paid: 0,
        tickets_pending: 0,
        revenue_cents: 0,
      }
    );
  }

  useEffect(() => {
    loadEvents();
    fetch("/api/admin/bank-accounts")
      .then((res) => res.json())
      .then((data) => {
        const accounts: BankAccountRow[] = data.bankAccounts ?? [];
        setBankAccounts(accounts);
        const defaultAccount = accounts.find((a) => a.is_default);
        if (defaultAccount) {
          setForm((f) => ({ ...f, bank_account_id: defaultAccount.id }));
        }
      });
  }, []);

  function updateTier(index: number, patch: Partial<TierForm>) {
    setForm((f) => ({
      ...f,
      priceTiers: f.priceTiers.map((t, i) => (i === index ? { ...t, ...patch } : t)),
    }));
  }

  function addTier() {
    setForm((f) => ({ ...f, priceTiers: [...f.priceTiers, { label: "", price_euro: "" }] }));
  }

  function removeTier(index: number) {
    setForm((f) => ({ ...f, priceTiers: f.priceTiers.filter((_, i) => i !== index) }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);

    const price_tiers = form.priceTiers
      .filter((t) => t.label.trim() && t.price_euro.trim())
      .map((t) => ({
        label: t.label.trim(),
        price_cents: Math.round(parseFloat(t.price_euro) * 100),
      }));

    if (price_tiers.length === 0) {
      setError("Voeg minstens 1 prijscategorie met naam en prijs toe.");
      setSubmitting(false);
      return;
    }

    const payload = {
      title: form.title,
      description: form.description,
      event_date: form.event_date,
      start_time: form.start_time,
      end_time: form.end_time,
      location: form.location,
      price_tiers,
      capacity: parseInt(form.capacity, 10),
      registration_deadline: form.registration_deadline
        ? new Date(form.registration_deadline).toISOString()
        : null,
      bank_account_id: form.bank_account_id || null,
      waitlist_enabled: form.waitlist_enabled,
      online_payment_enabled: form.online_payment_enabled,
      is_published: form.is_published,
    };

    const res = editingEventId
      ? await fetch(`/api/admin/events/${editingEventId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        })
      : await fetch("/api/admin/events", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...payload,
            // Only on create, and only when this came from "Dupliceer".
            ...(form.duplicateFromId
              ? { duplicate_from_event_id: form.duplicateFromId }
              : {}),
          }),
        });

    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Kon evenement niet opslaan.");
      setSubmitting(false);
      return;
    }
    if (data.rulesWarning) {
      // The event was created; only copying the rules fell over.
      alert(`${data.rulesWarning} Vul het reglement handmatig aan bij het nieuwe evenement.`);
    }

    setForm(emptyForm);
    setShowForm(false);
    setEditingEventId(null);
    setSubmitting(false);
    loadEvents();
  }

  async function handleChangeBankAccount(ev: EventRow, bankAccountId: string) {
    await fetch(`/api/admin/events/${ev.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bank_account_id: bankAccountId || null }),
    });
    loadEvents();
  }

  async function handleChangeDeadline(ev: EventRow, localValue: string) {
    await fetch(`/api/admin/events/${ev.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        registration_deadline: localValue ? new Date(localValue).toISOString() : null,
      }),
    });
    loadEvents();
  }

  async function toggleOnlinePayment(ev: EventRow) {
    await fetch(`/api/admin/events/${ev.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ online_payment_enabled: !ev.online_payment_enabled }),
    });
    loadEvents();
  }

  async function togglePublished(ev: EventRow) {
    await fetch(`/api/admin/events/${ev.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ is_published: !ev.is_published }),
    });
    loadEvents();
  }

  function startDelete(ev: EventRow) {
    setDeletingId(ev.id);
    setDeleteConfirmText("");
    setDeleteError(null);
  }

  function cancelDelete() {
    setDeletingId(null);
    setDeleteConfirmText("");
    setDeleteError(null);
  }

  async function confirmDelete(ev: EventRow) {
    if (deleteConfirmText.trim().toLowerCase() !== DELETE_CONFIRM_PHRASE) return;

    const res = await fetch(`/api/admin/events/${ev.id}`, { method: "DELETE" });
    const data = await res.json();
    if (!res.ok) {
      setDeleteError(data.error ?? "Kon evenement niet verwijderen.");
      return;
    }
    setDeletingId(null);
    setDeleteConfirmText("");
    loadEvents();
  }

  function handleDuplicate(ev: EventWithTiers) {
    const sortedTiers = [...ev.event_price_tiers].sort(
      (a, b) => a.display_order - b.display_order
    );
    setForm({
      title: `${ev.title} (kopie)`,
      description: ev.description ?? "",
      event_date: "",
      start_time: ev.start_time.slice(0, 5),
      end_time: ev.end_time.slice(0, 5),
      location: ev.location ?? "",
      priceTiers: sortedTiers.length
        ? sortedTiers.map((t) => ({ label: t.label, price_euro: (t.price_cents / 100).toFixed(2) }))
        : [{ label: "Standaard", price_euro: "" }],
      capacity: String(ev.capacity),
      registration_deadline: "",
      bank_account_id: ev.bank_account_id ?? "",
      waitlist_enabled: false,
      online_payment_enabled: ev.online_payment_enabled,
      is_published: false,
      // Carries the rules (text, document and checkboxes) over to the copy.
      duplicateFromId: ev.id,
    });
    setEditingEventId(null);
    setShowForm(true);
    setError(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleEdit(ev: EventWithTiers) {
    const sortedTiers = [...ev.event_price_tiers].sort(
      (a, b) => a.display_order - b.display_order
    );
    setForm({
      title: ev.title,
      description: ev.description ?? "",
      event_date: ev.event_date,
      start_time: ev.start_time.slice(0, 5),
      end_time: ev.end_time.slice(0, 5),
      location: ev.location ?? "",
      priceTiers: sortedTiers.length
        ? sortedTiers.map((t) => ({ label: t.label, price_euro: (t.price_cents / 100).toFixed(2) }))
        : [{ label: "Standaard", price_euro: "" }],
      capacity: String(ev.capacity),
      registration_deadline: ev.registration_deadline
        ? toDatetimeLocalValue(ev.registration_deadline)
        : "",
      bank_account_id: ev.bank_account_id ?? "",
      waitlist_enabled: ev.waitlist_enabled,
      online_payment_enabled: ev.online_payment_enabled,
      is_published: ev.is_published,
      duplicateFromId: null,
    });
    setEditingEventId(ev.id);
    setShowForm(true);
    setError(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function handleCancelForm() {
    setShowForm(false);
    setEditingEventId(null);
    setError(null);
  }

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6 sm:py-12">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">
          Evenementen
        </h1>
        <button
          onClick={() => {
            if (showForm) {
              handleCancelForm();
            } else {
              const defaultAccount = bankAccounts.find((a) => a.is_default);
              setForm({ ...emptyForm, bank_account_id: defaultAccount?.id ?? "" });
              setEditingEventId(null);
              setShowForm(true);
            }
          }}
          className="rounded-full bg-zinc-900 px-4 py-2 text-sm font-medium text-white dark:bg-zinc-100 dark:text-zinc-900"
        >
          {showForm ? "Annuleren" : "+ Nieuw evenement"}
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="mt-6 flex flex-col gap-4 rounded-xl border border-zinc-200 bg-white p-6 dark:border-zinc-800 dark:bg-zinc-900"
        >
          {editingEventId && (
            <p className="rounded-md bg-amber-50 px-3 py-2 text-xs font-medium text-amber-700 dark:bg-amber-950 dark:text-amber-400">
              Je past een bestaand evenement aan.
            </p>
          )}
          {form.duplicateFromId && (
            <p className="rounded-md bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-400">
              Kopie van een bestaand evenement. Het reglement (tekst, document en
              vinkjes) wordt mee overgenomen.
            </p>
          )}
          <Field label="Titel">
            <input
              required
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
              className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              placeholder="Privé zwemmen voor mannen"
            />
          </Field>

          <Field label="Beschrijving (optioneel)">
            <textarea
              value={form.description}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
              className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              rows={3}
            />
          </Field>

          <div className="grid grid-cols-3 gap-4">
            <Field label="Datum">
              <input
                required
                type="date"
                value={form.event_date}
                onChange={(e) => setForm({ ...form, event_date: e.target.value })}
                className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              />
            </Field>
            <Field label="Van">
              <input
                required
                type="time"
                value={form.start_time}
                onChange={(e) => setForm({ ...form, start_time: e.target.value })}
                className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              />
            </Field>
            <Field label="Tot">
              <input
                required
                type="time"
                value={form.end_time}
                onChange={(e) => setForm({ ...form, end_time: e.target.value })}
                className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              />
            </Field>
          </div>

          <Field label="Locatie">
            <input
              value={form.location}
              onChange={(e) => setForm({ ...form, location: e.target.value })}
              className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              placeholder="Weldoenerslaan 5, B-3630 Maasmechelen"
            />
          </Field>

          <div>
            <span className="block text-sm font-medium text-zinc-700 dark:text-zinc-300">
              Prijscategorieën
            </span>
            <p className="mt-1 text-xs text-zinc-400">
              Voeg zoveel categorieën toe als je nodig hebt (bv. Leden, Niet-leden,
              Studenten, ...). De koper kiest er bij het bestellen één.
            </p>
            <div className="mt-2 flex flex-col gap-2">
              {form.priceTiers.map((tier, index) => (
                <div key={index} className="flex items-center gap-2">
                  <input
                    value={tier.label}
                    onChange={(e) => updateTier(index, { label: e.target.value })}
                    placeholder="Naam (bv. Leden)"
                    className="flex-1 rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={tier.price_euro}
                    onChange={(e) => updateTier(index, { price_euro: e.target.value })}
                    placeholder="€"
                    className="w-28 rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                  />
                  <button
                    type="button"
                    onClick={() => removeTier(index)}
                    disabled={form.priceTiers.length <= 1}
                    className="rounded-md border border-zinc-300 px-3 py-2 text-sm text-zinc-500 hover:bg-zinc-100 disabled:opacity-30 dark:border-zinc-700 dark:hover:bg-zinc-800"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={addTier}
              className="mt-2 rounded-md border border-zinc-300 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              + Categorie toevoegen
            </button>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <Field label="Capaciteit (aantal tickets)">
              <input
                required
                type="number"
                min="1"
                value={form.capacity}
                onChange={(e) => setForm({ ...form, capacity: e.target.value })}
                className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              />
            </Field>
            <Field label="Inschrijving sluit op (optioneel)">
              <input
                type="datetime-local"
                value={form.registration_deadline}
                onChange={(e) => setForm({ ...form, registration_deadline: e.target.value })}
                className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              />
            </Field>
          </div>
          <p className="-mt-2 text-xs text-zinc-400">
            Laat leeg om inschrijvingen open te houden tot het evenement start of
            uitverkocht is.
          </p>

          <Field label="Rekening voor overschrijvingen">
            <select
              value={form.bank_account_id}
              onChange={(e) => setForm({ ...form, bank_account_id: e.target.value })}
              className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
            >
              <option value="">Geen (enkel Mollie)</option>
              {bankAccounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.label}
                </option>
              ))}
            </select>
            {bankAccounts.length === 0 && (
              <p className="mt-1 text-xs text-zinc-400">
                Nog geen rekeningen — voeg er een toe onder{" "}
                <Link href="/admin/settings" className="underline">
                  Instellingen
                </Link>
                .
              </p>
            )}
          </Field>

          <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
            <input
              type="checkbox"
              checked={form.is_published}
              onChange={(e) => setForm({ ...form, is_published: e.target.checked })}
            />
            Meteen publiceren (zichtbaar op de site)
          </label>

          <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
            <input
              type="checkbox"
              checked={form.waitlist_enabled}
              onChange={(e) => setForm({ ...form, waitlist_enabled: e.target.checked })}
            />
            Wachtlijst aanbieden zodra uitverkocht
          </label>

          <label className="flex items-center gap-2 text-sm text-zinc-700 dark:text-zinc-300">
            <input
              type="checkbox"
              checked={form.online_payment_enabled}
              onChange={(e) =>
                setForm({ ...form, online_payment_enabled: e.target.checked })
              }
            />
            Online betalen toestaan (Bancontact, kaart, ...) — standaard enkel
            overschrijven
          </label>

          {error && <p className="text-sm text-red-500">{error}</p>}

          <button
            type="submit"
            disabled={submitting}
            className="h-11 rounded-full bg-zinc-900 text-sm font-medium text-white disabled:opacity-60 dark:bg-zinc-100 dark:text-zinc-900"
          >
            {submitting
              ? "Bezig..."
              : editingEventId
                ? "Wijzigingen opslaan"
                : "Evenement aanmaken"}
          </button>
        </form>
      )}

      <div className="mt-8 flex flex-col gap-3">
        {loading && <p className="text-zinc-500">Laden...</p>}
        {!loading && events.length === 0 && (
          <p className="text-zinc-500">Nog geen evenementen aangemaakt.</p>
        )}
        {events.map((ev) => (
          <div
            key={ev.id}
            className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
          >
            {/* Stacks on a phone: the title first, the controls underneath,
                instead of a row that runs off the screen. */}
            <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
              <div className="min-w-0">
                <p className="font-medium text-zinc-900 dark:text-zinc-50">{ev.title}</p>
                <p className="text-sm text-zinc-500">
                  {ev.event_date} · {ev.start_time.slice(0, 5)}–{ev.end_time.slice(0, 5)} ·{" "}
                  {[...ev.event_price_tiers]
                    .sort((a, b) => a.display_order - b.display_order)
                    .map((t) => `${t.label} €${(t.price_cents / 100).toFixed(2)}`)
                    .join(" · ")}{" "}
                  · capaciteit {ev.capacity}
                  {ev.waitlist_enabled && (
                    <>
                      {" "}
                      · <span className="text-amber-600 dark:text-amber-400">wachtlijst aan</span>
                    </>
                  )}
                  {ev.registration_deadline && (
                    <>
                      {" "}
                      · inschrijving sluit{" "}
                      {new Date(ev.registration_deadline).toLocaleString("nl-BE", {
                        dateStyle: "short",
                        timeStyle: "short",
                      })}
                    </>
                  )}
                </p>
                {/* Only paid orders count towards the revenue; pending ones
                    still hold a seat, so they're shown separately. */}
                <p className="mt-1 text-sm">
                  <span className="font-medium text-emerald-700 dark:text-emerald-400">
                    €{(salesFor(ev.id).revenue_cents / 100).toFixed(2)}
                  </span>
                  <span className="text-zinc-500">
                    {" · "}
                    {salesFor(ev.id).tickets_paid} deelnemer
                    {salesFor(ev.id).tickets_paid === 1 ? "" : "s"}
                    {" · "}
                    {salesFor(ev.id).checked_in ?? 0} ingecheckt
                    {salesFor(ev.id).tickets_pending > 0 &&
                      ` · ${salesFor(ev.id).tickets_pending} in afwachting`}
                    {" · nog "}
                    {Math.max(
                      ev.capacity -
                        salesFor(ev.id).tickets_paid -
                        salesFor(ev.id).tickets_pending,
                      0
                    )}
                    {" vrij"}
                  </span>
                </p>
                {/* How the money came in. Hidden when nothing is paid yet,
                    and when migration 0020 hasn't run — two zeroes next to a
                    real revenue figure would just be wrong. */}
                {salesFor(ev.id).revenue_cents > 0 &&
                  salesFor(ev.id).revenue_online_cents !== undefined && (
                  <p className="text-xs text-zinc-500">
                    Bancontact €
                    {((salesFor(ev.id).revenue_online_cents ?? 0) / 100).toFixed(2)} (
                    {salesFor(ev.id).paid_orders_online ?? 0}) · overschrijving €
                    {((salesFor(ev.id).revenue_transfer_cents ?? 0) / 100).toFixed(2)} (
                    {salesFor(ev.id).paid_orders_transfer ?? 0})
                  </p>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="datetime-local"
                  value={
                    ev.registration_deadline ? toDatetimeLocalValue(ev.registration_deadline) : ""
                  }
                  onChange={(e) => handleChangeDeadline(ev, e.target.value)}
                  title="Inschrijving sluit op"
                  className="rounded-md border border-zinc-300 px-2 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                />
                <select
                  value={ev.bank_account_id ?? ""}
                  onChange={(e) => handleChangeBankAccount(ev, e.target.value)}
                  title="Rekening voor overschrijvingen"
                  className="rounded-md border border-zinc-300 px-2 py-1.5 text-xs dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                >
                  <option value="">Geen rekening</option>
                  {bankAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.label}
                    </option>
                  ))}
                </select>
                <Link
                  href={`/admin?event=${ev.id}`}
                  className="rounded-md border border-zinc-300 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                >
                  Tickets
                </Link>
                <button
                  onClick={() => handleEdit(ev)}
                  className="rounded-md border border-zinc-300 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                >
                  Bewerk
                </button>
                <RulesPanel event={ev} onEventChange={loadEvents} />
                <InvoicesPanel eventId={ev.id} eventTitle={ev.title} />
                <ReminderPanel eventId={ev.id} eventTitle={ev.title} />
                <button
                  onClick={() => handleDuplicate(ev)}
                  className="rounded-md border border-zinc-300 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                >
                  Dupliceer
                </button>
                <button
                  onClick={() => toggleOnlinePayment(ev)}
                  title={
                    ev.online_payment_enabled
                      ? "Bezoekers kunnen online betalen (Bancontact, kaart, ...). Klik om uit te zetten."
                      : "Enkel overschrijven met QR-code. Klik om online betalen aan te zetten."
                  }
                  className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                    ev.online_payment_enabled
                      ? "bg-sky-100 text-sky-700 dark:bg-sky-900/40 dark:text-sky-400"
                      : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
                  }`}
                >
                  {ev.online_payment_enabled ? "Bancontact aan" : "Bancontact uit"}
                </button>
                <button
                  onClick={() => togglePublished(ev)}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium ${
                    ev.is_published
                      ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-400"
                      : "bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400"
                  }`}
                >
                  {ev.is_published ? "Gepubliceerd" : "Verborgen"}
                </button>
                <button
                  onClick={() => startDelete(ev)}
                  className="rounded-md border border-red-200 px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
                >
                  Verwijder
                </button>
              </div>
            </div>

            {deletingId === ev.id && (
              <div className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-900 dark:bg-red-950">
                <p className="text-sm text-red-700 dark:text-red-400">
                  Dit verwijdert <strong>{ev.title}</strong> permanent, inclusief alle
                  bestellingen en verkoopgeschiedenis. Typ{" "}
                  <code className="rounded bg-red-100 px-1 dark:bg-red-900">
                    {DELETE_CONFIRM_PHRASE}
                  </code>{" "}
                  om te bevestigen.
                </p>
                <div className="mt-2 flex items-center gap-2">
                  <input
                    autoFocus
                    value={deleteConfirmText}
                    onChange={(e) => setDeleteConfirmText(e.target.value)}
                    placeholder={DELETE_CONFIRM_PHRASE}
                    className="rounded-md border border-red-300 px-3 py-1.5 text-sm dark:border-red-800 dark:bg-zinc-900 dark:text-zinc-100"
                  />
                  <button
                    onClick={() => confirmDelete(ev)}
                    disabled={
                      deleteConfirmText.trim().toLowerCase() !== DELETE_CONFIRM_PHRASE
                    }
                    className="rounded-md bg-red-600 px-3 py-1.5 text-sm font-medium text-white disabled:opacity-40"
                  >
                    Definitief verwijderen
                  </button>
                  <button
                    onClick={cancelDelete}
                    className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                  >
                    Annuleer
                  </button>
                </div>
                {deleteError && (
                  <p className="mt-2 text-sm text-red-600 dark:text-red-400">{deleteError}</p>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </main>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <label className="text-sm font-medium text-zinc-700 dark:text-zinc-300">
        {label}
      </label>
      {children}
    </div>
  );
}
