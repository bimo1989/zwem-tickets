"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { EventInvoiceRow } from "@/lib/supabase";

type OverviewRow = {
  event_id: string;
  title: string;
  event_date: string;
  tickets_paid: number;
  tickets_pending: number;
  checked_in: number;
  revenue_cents: number;
  revenue_online_cents: number;
  revenue_transfer_cents: number;
  paid_orders_online: number;
  paid_orders_transfer: number;
  refunded_cents: number;
  invoices: EventInvoiceRow[];
  invoice_total_cents: number;
  invoices_without_amount: number;
};

type Totals = {
  events: number;
  tickets_paid: number;
  tickets_pending: number;
  checked_in: number;
  revenue_cents: number;
  revenue_online_cents: number;
  revenue_transfer_cents: number;
  paid_orders_online: number;
  paid_orders_transfer: number;
  refunded_cents: number;
  invoice_count: number;
  invoice_total_cents: number;
  invoices_without_amount: number;
};

type Overview = {
  year: number;
  years: number[];
  rows: OverviewRow[];
  totals: Totals;
  figuresAvailable: boolean;
  invoicesAvailable: boolean;
};

function euro(cents: number): string {
  return `€${(cents / 100).toFixed(2)}`;
}

function dayMonth(date: string): string {
  return new Date(`${date}T12:00:00`).toLocaleDateString("nl-BE", {
    day: "numeric",
    month: "short",
  });
}

/**
 * The year in one page: what came in per event and how it was paid, next to
 * the invoices filed against it — the thing you need when the year closes and
 * someone asks what the swimming actually cost.
 */
export default function YearOverviewPage() {
  const [year, setYear] = useState<number | null>(null);
  const [data, setData] = useState<Overview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Promise chain rather than async/await: the state is set from callbacks,
  // never synchronously while an effect runs. `loading` starts as true, so
  // the first render is already the loading state.
  const loadOverview = useCallback((requestedYear: number | null) => {
    const query = requestedYear ? `?year=${requestedYear}` : "";

    fetch(`/api/admin/overview${query}`)
      .then((res) => res.json().then((body) => ({ ok: res.ok, body })))
      .then(({ ok, body }) => {
        setLoading(false);
        if (!ok) {
          setError(body.error ?? "Kon het overzicht niet laden.");
          return;
        }
        setData(body as Overview);
        setYear(body.year);
      })
      .catch(() => {
        setLoading(false);
        setError("Kon het overzicht niet laden.");
      });
  }, []);

  useEffect(() => {
    loadOverview(null);
  }, [loadOverview]);

  function handleYearChange(next: number) {
    setYear(next);
    setLoading(true);
    setError(null);
    loadOverview(next);
  }

  const totals = data?.totals;
  const result = totals ? totals.revenue_cents - totals.invoice_total_cents : 0;

  // Before migration 0020 the view has no payment split and no check-in
  // count. Those read as a dash rather than as a very convincing zero.
  const hasFigures = data?.figuresAvailable ?? true;
  const splitMoney = (cents: number) => (hasFigures ? euro(cents) : "—");
  const splitCount = (n: number) => (hasFigures ? String(n) : "—");

  return (
    <main className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-zinc-900 dark:text-zinc-50">
            Jaaroverzicht
          </h1>
          <p className="mt-1 text-sm text-zinc-500">
            Wat er per evenement binnenkwam, hoe het betaald werd, en welke
            facturen eraan hangen.
          </p>
        </div>

        <div className="flex items-center gap-2">
          {data && data.years.length > 0 && (
            <select
              value={year ?? data.year}
              onChange={(e) => handleYearChange(Number(e.target.value))}
              className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
            >
              {data.years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {error && <p className="mt-4 text-sm text-red-500">{error}</p>}
      {loading && <p className="mt-6 text-zinc-500">Laden...</p>}

      {!loading && data && !data.figuresAvailable && (
        <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300">
          De splitsing per betaalmethode en het aantal ingecheckte personen
          ontbreken nog. Run{" "}
          <code className="break-all">supabase/migrations/0020_event_invoices.sql</code> in de
          Supabase SQL Editor.
        </p>
      )}

      {!loading && data && data.figuresAvailable && !data.invoicesAvailable && (
        <p className="mt-4 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-300">
          Facturen kunnen nog niet bewaard worden. Run{" "}
          <code className="break-all">supabase/migrations/0020_event_invoices.sql</code> in de
          Supabase SQL Editor.
        </p>
      )}

      {!loading && data && totals && (
        <>
          {/* The four numbers you actually want when the year closes. */}
          <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Card
              label="Binnengekomen"
              value={euro(totals.revenue_cents)}
              note={`${totals.events} evenement${totals.events === 1 ? "" : "en"}`}
              tone="emerald"
            />
            <Card
              label="Via Bancontact"
              value={splitMoney(totals.revenue_online_cents)}
              note={
                hasFigures
                  ? `${totals.paid_orders_online} betaling${
                      totals.paid_orders_online === 1 ? "" : "en"
                    }`
                  : "nog niet bijgehouden"
              }
            />
            <Card
              label="Via overschrijving"
              value={splitMoney(totals.revenue_transfer_cents)}
              note={
                hasFigures
                  ? `${totals.paid_orders_transfer} betaling${
                      totals.paid_orders_transfer === 1 ? "" : "en"
                    }`
                  : "nog niet bijgehouden"
              }
            />
            <Card
              label="Facturen"
              value={euro(totals.invoice_total_cents)}
              note={
                totals.invoices_without_amount > 0
                  ? `${totals.invoice_count} stuks · ${totals.invoices_without_amount} zonder bedrag`
                  : `${totals.invoice_count} stuk${totals.invoice_count === 1 ? "" : "s"}`
              }
              tone="amber"
            />
          </div>

          <div
            className={`mt-3 grid gap-3 sm:grid-cols-3 ${
              totals.refunded_cents > 0 ? "lg:grid-cols-4" : ""
            }`}
          >
            <Card
              label="Resultaat"
              value={euro(result)}
              note="binnengekomen min facturen"
              tone={result < 0 ? "red" : "emerald"}
            />
            <Card
              label="Deelnemers"
              value={String(totals.tickets_paid)}
              note={
                totals.tickets_pending > 0
                  ? `${totals.tickets_pending} nog niet betaald`
                  : "betaalde tickets"
              }
            />
            {totals.refunded_cents > 0 && (
              <Card
                label="Terugbetaald"
                value={euro(totals.refunded_cents)}
                note="aan wie annuleerde"
                tone="amber"
              />
            )}
            <Card
              label="Ingecheckt"
              value={splitCount(totals.checked_in)}
              note={
                !hasFigures
                  ? "nog niet bijgehouden"
                  : totals.tickets_paid > 0
                    ? `${Math.round((totals.checked_in / totals.tickets_paid) * 100)}% kwam opdagen`
                    : "nog niemand gescand"
              }
            />
          </div>

          {/* Two sheets: a line per evenement, and every factuur separately. */}
          <div className="mt-4">
            <a
              href={`/api/admin/overview/export?year=${data.year}`}
              className="inline-block rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              Download als Excel
            </a>
          </div>

          {data.rows.length === 0 && (
            <p className="mt-6 text-zinc-500">
              Geen evenementen in {data.year}.
            </p>
          )}

          {/* A table on a wide screen, cards on a phone — the same numbers. */}
          {data.rows.length > 0 && (
            <>
              <div className="mt-6 hidden overflow-hidden rounded-xl border border-zinc-200 bg-white lg:block dark:border-zinc-800 dark:bg-zinc-900">
                <table className="w-full text-sm">
                  <thead className="bg-zinc-50 text-left text-xs uppercase tracking-wide text-zinc-500 dark:bg-zinc-950">
                    <tr>
                      <th className="px-3 py-2 font-medium">Evenement</th>
                      <th className="px-3 py-2 text-right font-medium">Deeln.</th>
                      <th className="px-3 py-2 text-right font-medium">Ingecheckt</th>
                      <th className="px-3 py-2 text-right font-medium">Bancontact</th>
                      <th className="px-3 py-2 text-right font-medium">Overschr.</th>
                      <th className="px-3 py-2 text-right font-medium">Totaal</th>
                      <th className="px-3 py-2 text-right font-medium">Facturen</th>
                      <th className="px-3 py-2 text-right font-medium">Resultaat</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.rows.map((row) => (
                      <tr
                        key={row.event_id}
                        className="border-t border-zinc-100 dark:border-zinc-800"
                      >
                        <td className="px-3 py-2">
                          <Link
                            href={`/admin?event=${row.event_id}`}
                            className="font-medium text-zinc-900 hover:underline dark:text-zinc-100"
                          >
                            {row.title}
                          </Link>
                          <span className="ml-2 text-xs text-zinc-500">
                            {dayMonth(row.event_date)}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-right">{row.tickets_paid}</td>
                        <td className="px-3 py-2 text-right">
                          {splitCount(row.checked_in)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {splitMoney(row.revenue_online_cents)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {splitMoney(row.revenue_transfer_cents)}
                        </td>
                        <td className="px-3 py-2 text-right font-medium">
                          {euro(row.revenue_cents)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {row.invoices.length === 0 ? (
                            <span className="text-zinc-400">—</span>
                          ) : (
                            <>
                              {euro(row.invoice_total_cents)}
                              <span className="ml-1 text-xs text-zinc-500">
                                ({row.invoices.length})
                              </span>
                            </>
                          )}
                        </td>
                        <td
                          className={`px-3 py-2 text-right font-medium ${
                            row.revenue_cents - row.invoice_total_cents < 0
                              ? "text-red-600 dark:text-red-400"
                              : "text-emerald-700 dark:text-emerald-400"
                          }`}
                        >
                          {euro(row.revenue_cents - row.invoice_total_cents)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t-2 border-zinc-200 bg-zinc-50 font-medium dark:border-zinc-700 dark:bg-zinc-950">
                    <tr>
                      <td className="px-3 py-2">Totaal {data.year}</td>
                      <td className="px-3 py-2 text-right">{totals.tickets_paid}</td>
                      <td className="px-3 py-2 text-right">
                        {splitCount(totals.checked_in)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {splitMoney(totals.revenue_online_cents)}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {splitMoney(totals.revenue_transfer_cents)}
                      </td>
                      <td className="px-3 py-2 text-right">{euro(totals.revenue_cents)}</td>
                      <td className="px-3 py-2 text-right">
                        {euro(totals.invoice_total_cents)}
                      </td>
                      <td className="px-3 py-2 text-right">{euro(result)}</td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              <div className="mt-6 flex flex-col gap-3 lg:hidden">
                {data.rows.map((row) => (
                  <div
                    key={row.event_id}
                    className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-medium text-zinc-900 dark:text-zinc-50">
                          {row.title}
                        </p>
                        <p className="text-xs text-zinc-500">{row.event_date}</p>
                      </div>
                      <p className="shrink-0 font-medium text-emerald-700 dark:text-emerald-400">
                        {euro(row.revenue_cents)}
                      </p>
                    </div>

                    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
                      <Line label="Deelnemers" value={String(row.tickets_paid)} />
                      <Line label="Ingecheckt" value={splitCount(row.checked_in)} />
                      <Line
                        label="Bancontact"
                        value={
                          hasFigures
                            ? `${euro(row.revenue_online_cents)} (${row.paid_orders_online})`
                            : "—"
                        }
                      />
                      <Line
                        label="Overschrijving"
                        value={
                          hasFigures
                            ? `${euro(row.revenue_transfer_cents)} (${row.paid_orders_transfer})`
                            : "—"
                        }
                      />
                      <Line
                        label="Facturen"
                        value={
                          row.invoices.length === 0
                            ? "geen"
                            : `${euro(row.invoice_total_cents)} (${row.invoices.length})`
                        }
                      />
                      <Line
                        label="Resultaat"
                        value={euro(row.revenue_cents - row.invoice_total_cents)}
                      />
                    </dl>

                    {row.invoices.length > 0 && (
                      <ul className="mt-3 flex flex-col gap-1 border-t border-zinc-100 pt-2 text-xs dark:border-zinc-800">
                        {row.invoices.map((invoice) => (
                          <li key={invoice.id} className="flex justify-between gap-2">
                            <a
                              href={`/api/admin/events/${row.event_id}/invoices/${invoice.id}/file`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="truncate text-zinc-600 underline dark:text-zinc-400"
                            >
                              {invoice.label}
                            </a>
                            <span className="shrink-0 text-zinc-500">
                              {invoice.amount_cents === null
                                ? "—"
                                : euro(invoice.amount_cents)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>

              {/* Every invoice of the year, in one list, with its file. */}
              {totals.invoice_count > 0 && (
                <div className="mt-8">
                  <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-50">
                    Facturen {data.year}
                  </h2>
                  <ul className="mt-3 flex flex-col gap-2">
                    {data.rows.flatMap((row) =>
                      row.invoices.map((invoice) => (
                        <li
                          key={invoice.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm dark:border-zinc-800 dark:bg-zinc-900"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-zinc-800 dark:text-zinc-200">
                              {invoice.label}
                            </p>
                            <p className="text-xs text-zinc-500">
                              {row.title}
                              {invoice.invoice_date && ` · ${invoice.invoice_date}`}
                            </p>
                          </div>
                          <div className="flex shrink-0 items-center gap-3">
                            <span
                              className={
                                invoice.amount_cents === null
                                  ? "text-xs text-amber-600 dark:text-amber-400"
                                  : "font-medium"
                              }
                            >
                              {invoice.amount_cents === null
                                ? "geen bedrag"
                                : euro(invoice.amount_cents)}
                            </span>
                            <a
                              href={`/api/admin/events/${row.event_id}/invoices/${invoice.id}/file`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="rounded-md border border-zinc-300 px-2 py-1 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
                            >
                              Open
                            </a>
                          </div>
                        </li>
                      ))
                    )}
                  </ul>
                </div>
              )}
            </>
          )}
        </>
      )}
    </main>
  );
}

function Card({
  label,
  value,
  note,
  tone,
}: {
  label: string;
  value: string;
  note?: string;
  tone?: "emerald" | "amber" | "red";
}) {
  const valueColor =
    tone === "emerald"
      ? "text-emerald-700 dark:text-emerald-400"
      : tone === "amber"
        ? "text-amber-700 dark:text-amber-400"
        : tone === "red"
          ? "text-red-600 dark:text-red-400"
          : "text-zinc-900 dark:text-zinc-50";

  return (
    <div className="rounded-xl border border-zinc-200 bg-white p-4 dark:border-zinc-800 dark:bg-zinc-900">
      <p className="text-xs uppercase tracking-wide text-zinc-500">{label}</p>
      <p className={`mt-1 text-xl font-semibold ${valueColor}`}>{value}</p>
      {note && <p className="mt-0.5 text-xs text-zinc-500">{note}</p>}
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-zinc-500">{label}</dt>
      <dd className="text-right text-zinc-800 dark:text-zinc-200">{value}</dd>
    </>
  );
}
