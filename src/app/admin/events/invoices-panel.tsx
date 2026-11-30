"use client";

import { useState } from "react";
import type { EventInvoiceRow } from "@/lib/supabase";
import { INVOICE_ACCEPT, formatFileSize } from "@/lib/invoices";

function euro(cents: number): string {
  return `€${(cents / 100).toFixed(2)}`;
}

/**
 * Files the invoices for one event: the PDF or Excel sheet itself, plus the
 * amount typed next to it. The amount is what makes /admin/jaaroverzicht able
 * to total a year without anyone opening a single file.
 */
export default function InvoicesPanel({
  eventId,
  eventTitle,
}: {
  eventId: string;
  eventTitle: string;
}) {
  const [open, setOpen] = useState(false);
  const [invoices, setInvoices] = useState<EventInvoiceRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [label, setLabel] = useState("");
  const [amount, setAmount] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [file, setFile] = useState<File | null>(null);

  const total = invoices.reduce((sum, i) => sum + (i.amount_cents ?? 0), 0);
  const withoutAmount = invoices.filter((i) => i.amount_cents === null).length;

  async function handleOpen() {
    setOpen(true);
    setError(null);
    setLoading(true);

    const res = await fetch(`/api/admin/events/${eventId}/invoices`);
    const data = await res.json();
    setLoading(false);

    if (!res.ok) {
      setError(data.error ?? "Kon de facturen niet laden.");
      return;
    }
    setInvoices(data.invoices ?? []);
  }

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!file) return;

    setUploading(true);
    setError(null);

    const body = new FormData();
    body.append("file", file);
    body.append("label", label.trim());
    body.append("amount_euro", amount.trim());
    body.append("invoice_date", invoiceDate);

    const res = await fetch(`/api/admin/events/${eventId}/invoices`, {
      method: "POST",
      body,
    });
    const data = await res.json();
    setUploading(false);

    if (!res.ok) {
      setError(data.error ?? "Uploaden mislukt.");
      return;
    }

    setInvoices((prev) => [data.invoice, ...prev]);
    setLabel("");
    setAmount("");
    setInvoiceDate("");
    setFile(null);
  }

  async function handleDelete(invoice: EventInvoiceRow) {
    const confirmed = window.confirm(
      `"${invoice.label}" en het bestand ${invoice.file_name} definitief verwijderen? Dit kan niet ongedaan gemaakt worden.`
    );
    if (!confirmed) return;

    const res = await fetch(`/api/admin/events/${eventId}/invoices/${invoice.id}`, {
      method: "DELETE",
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      setError(data.error ?? "Verwijderen mislukt.");
      return;
    }
    setInvoices((prev) => prev.filter((i) => i.id !== invoice.id));
  }

  if (!open) {
    return (
      <button
        onClick={handleOpen}
        className="rounded-md border border-zinc-300 px-3 py-1.5 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
      >
        Facturen
      </button>
    );
  }

  return (
    <div className="mt-3 w-full rounded-lg border border-zinc-200 bg-zinc-50 p-4 dark:border-zinc-800 dark:bg-zinc-950">
      <p className="text-sm font-medium text-zinc-900 dark:text-zinc-50">
        Facturen voor {eventTitle}
      </p>
      <p className="mt-1 text-xs text-zinc-500">
        Upload de factuur als PDF of Excel en typ het bedrag ernaast. Daarmee
        telt het jaaroverzicht de kosten per jaar op, zonder dat je de
        bestanden moet openen. De bestanden zijn niet publiek: enkel een
        ingelogde beheerder kan ze openen.
      </p>

      {error && <p className="mt-2 text-sm text-red-500">{error}</p>}

      {loading && <p className="mt-3 text-sm text-zinc-500">Laden...</p>}

      {!loading && invoices.length === 0 && (
        <p className="mt-3 text-sm text-zinc-500">
          Nog geen facturen voor dit evenement.
        </p>
      )}

      {invoices.length > 0 && (
        <>
          <ul className="mt-3 flex flex-col gap-2">
            {invoices.map((invoice) => (
              <li
                key={invoice.id}
                className="flex flex-col gap-2 rounded-md border border-zinc-200 bg-white px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between dark:border-zinc-800 dark:bg-zinc-900"
              >
                <div className="min-w-0">
                  <p className="font-medium text-zinc-800 dark:text-zinc-200">
                    {invoice.label}
                  </p>
                  <p className="text-xs text-zinc-500">
                    {invoice.amount_cents === null ? (
                      <span className="text-amber-600 dark:text-amber-400">
                        bedrag nog niet ingevuld
                      </span>
                    ) : (
                      euro(invoice.amount_cents)
                    )}
                    {invoice.invoice_date && ` · ${invoice.invoice_date}`}
                    {" · "}
                    {invoice.file_name}
                    {invoice.file_size_bytes
                      ? ` (${formatFileSize(invoice.file_size_bytes)})`
                      : ""}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <a
                    href={`/api/admin/events/${eventId}/invoices/${invoice.id}/file`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-md border border-zinc-300 px-2 py-1 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                  >
                    Open
                  </a>
                  <button
                    onClick={() => handleDelete(invoice)}
                    className="rounded-md border border-red-200 px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400 dark:hover:bg-red-950"
                  >
                    Verwijder
                  </button>
                </div>
              </li>
            ))}
          </ul>

          <p className="mt-2 text-sm text-zinc-700 dark:text-zinc-300">
            Totaal: <span className="font-medium">{euro(total)}</span>
            {withoutAmount > 0 && (
              <span className="text-amber-600 dark:text-amber-400">
                {` · ${withoutAmount} zonder bedrag, niet meegeteld`}
              </span>
            )}
          </p>
        </>
      )}

      <form
        onSubmit={handleUpload}
        className="mt-4 border-t border-zinc-200 pt-4 dark:border-zinc-800"
      >
        <p className="text-xs font-medium text-zinc-700 dark:text-zinc-300">
          Factuur toevoegen
        </p>

        <div className="mt-2 grid gap-2 sm:grid-cols-[1fr_7rem_auto]">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={200}
            placeholder="Waarvoor? Bv. huur zwembad"
            className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
          />
          <input
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            inputMode="decimal"
            placeholder="Bedrag €"
            className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
          />
          <input
            type="date"
            value={invoiceDate}
            onChange={(e) => setInvoiceDate(e.target.value)}
            title="Factuurdatum"
            className="rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
          />
        </div>

        <input
          type="file"
          accept={INVOICE_ACCEPT}
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="mt-2 block w-full text-xs text-zinc-600 file:mr-3 file:rounded-md file:border file:border-zinc-300 file:bg-white file:px-3 file:py-1.5 file:text-xs file:font-medium dark:text-zinc-400 dark:file:border-zinc-700 dark:file:bg-zinc-800 dark:file:text-zinc-200"
        />
        <p className="mt-1 text-xs text-zinc-500">
          PDF, Excel, CSV of een foto, max 10 MB. Het bedrag mag je later nog
          aanvullen.
        </p>

        <button
          type="submit"
          disabled={uploading || !file || label.trim().length === 0}
          className="mt-2 rounded-full bg-zinc-900 px-5 py-2 text-sm font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900"
        >
          {uploading ? "Uploaden..." : "Factuur opslaan"}
        </button>
      </form>

      <button
        onClick={() => setOpen(false)}
        className="mt-4 rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
      >
        Sluiten
      </button>
    </div>
  );
}
