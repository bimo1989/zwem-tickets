"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import QrScanner from "qr-scanner";

type ScanResult = {
  status: "ok" | "invalid" | "unpaid" | "already_used" | "error";
  message: string;
  /** Set when the scanned ticket belongs to an event other than the open list. */
  otherEvent?: boolean;
};

type DoorListEntry = {
  id: string;
  order_number: number;
  buyer_name: string;
  quantity: number;
  checked_in_count: number;
  price_tier_label: string;
  status: string;
};

type EventOption = { id: string; title: string; event_date: string };

export default function Scanner() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const busyRef = useRef(false);
  // Read inside the scan callback, which is created once: a piece of state
  // would be the value from the first render forever.
  const eventIdRef = useRef<string | null>(null);

  const [result, setResult] = useState<ScanResult | null>(null);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [history, setHistory] = useState<{ time: string; message: string; ok: boolean }[]>(
    []
  );

  const [events, setEvents] = useState<EventOption[]>([]);
  const [eventId, setEventId] = useState<string | null>(null);
  const [entries, setEntries] = useState<DoorListEntry[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  const loadList = useCallback((requestedEvent: string | null) => {
    const search = requestedEvent ? `?event=${requestedEvent}` : "";

    fetch(`/api/admin/checkin/list${search}`)
      .then((res) => res.json().then((body) => ({ ok: res.ok, body })))
      .then(({ ok, body }) => {
        setListLoading(false);
        if (!ok) {
          setListError(body.error ?? "Kon de lijst niet laden.");
          return;
        }
        setListError(null);
        setEvents(body.events ?? []);
        setEventId(body.eventId ?? null);
        eventIdRef.current = body.eventId ?? null;
        setEntries(body.entries ?? []);
      })
      .catch(() => {
        setListLoading(false);
        setListError("Kon de lijst niet laden.");
      });
  }, []);

  useEffect(() => {
    loadList(null);
  }, [loadList]);

  function handleEventChange(next: string) {
    setEventId(next);
    eventIdRef.current = next;
    setListLoading(true);
    setEntries([]);
    loadList(next);
  }

  const handleScan = useCallback(async (ticketCode: string) => {
    if (busyRef.current) return;
    busyRef.current = true;

    try {
      const res = await fetch("/api/admin/checkin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ticketCode }),
      });
      const data = await res.json();

      const status: ScanResult["status"] = res.ok ? data.status : "error";
      const message: string = data.message ?? data.error ?? "Onbekende fout.";

      // Tick the line on the list straight away, rather than reloading it.
      let otherEvent = false;
      if (data.checkin) {
        if (eventIdRef.current && data.checkin.event_id !== eventIdRef.current) {
          otherEvent = true;
        } else {
          setEntries((list) =>
            list.map((entry) =>
              entry.id === data.checkin.order_id
                ? { ...entry, checked_in_count: data.checkin.checked_in_count }
                : entry
            )
          );
        }
      }

      setResult({ status, message, otherEvent });
      setHistory((h) =>
        [
          {
            time: new Date().toLocaleTimeString("nl-BE"),
            message,
            ok: status === "ok",
          },
          ...h,
        ].slice(0, 20)
      );
    } catch {
      setResult({ status: "error", message: "Netwerkfout, probeer opnieuw." });
    } finally {
      // Brief cooldown so the same badge isn't scanned twice in a row.
      setTimeout(() => {
        busyRef.current = false;
      }, 1500);
    }
  }, []);

  useEffect(() => {
    if (!videoRef.current) return;

    const scanner = new QrScanner(
      videoRef.current,
      (scanResult) => handleScan(scanResult.data),
      {
        highlightScanRegion: true,
        highlightCodeOutline: true,
        maxScansPerSecond: 5,
      }
    );

    scanner.start().catch((err) => {
      setCameraError(
        "Kon de camera niet starten. Geef camera-toegang in de browser en herlaad de pagina."
      );
      console.error(err);
    });

    return () => {
      scanner.stop();
      scanner.destroy();
    };
  }, [handleScan]);

  const paidEntries = entries.filter((e) => e.status === "paid");
  const unpaidEntries = entries.filter((e) => e.status !== "paid");
  const expected = paidEntries.reduce((sum, e) => sum + e.quantity, 0);
  const arrived = paidEntries.reduce((sum, e) => sum + e.checked_in_count, 0);

  const needle = query.trim().toLowerCase();
  const matches = (entry: DoorListEntry) =>
    needle.length === 0 || entry.buyer_name.toLowerCase().includes(needle);

  const shownPaid = paidEntries.filter(matches);
  const shownUnpaid = unpaidEntries.filter(matches);

  return (
    <main className="mx-auto max-w-md px-4 py-8 sm:px-6 sm:py-12">
      <h1 className="text-xl font-semibold text-zinc-900 dark:text-zinc-50">
        Check-in scanner
      </h1>
      <p className="mt-1 text-sm text-zinc-500">
        Richt de camera op de QR-code van het ticket. Wie gescand is, krijgt een
        groen vinkje in de lijst hieronder.
      </p>

      <div className="mt-6 overflow-hidden rounded-xl border border-zinc-200 bg-black dark:border-zinc-800">
        <video ref={videoRef} className="w-full" muted playsInline />
      </div>

      {cameraError && <p className="mt-3 text-sm text-red-500">{cameraError}</p>}

      {result && (
        <div
          className={`mt-6 rounded-xl border p-4 text-center font-medium ${
            result.status === "ok"
              ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-400"
              : "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-400"
          }`}
        >
          {result.message}
          {result.otherEvent && (
            <p className="mt-1 text-sm font-normal text-amber-700 dark:text-amber-400">
              Let op: dit ticket hoort bij een ander evenement dan de lijst die
              je open hebt.
            </p>
          )}
        </div>
      )}

      {/* The door list: who is expected, and who already came in. */}
      <div className="mt-8">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-medium text-zinc-600 dark:text-zinc-400">
            Deelnemers
          </h2>
          <button
            onClick={() => {
              setListLoading(true);
              loadList(eventId);
            }}
            className="rounded-md border border-zinc-300 px-2 py-1 text-xs font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-800"
          >
            Vernieuw
          </button>
        </div>

        {events.length > 1 && (
          <select
            value={eventId ?? ""}
            onChange={(e) => handleEventChange(e.target.value)}
            className="mt-2 w-full rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
          >
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.event_date} — {ev.title}
              </option>
            ))}
          </select>
        )}

        {listError && <p className="mt-2 text-sm text-red-500">{listError}</p>}
        {listLoading && <p className="mt-2 text-sm text-zinc-500">Laden...</p>}

        {!listLoading && !listError && (
          <>
            <p className="mt-2 text-sm text-zinc-500">
              <span className="font-medium text-emerald-700 dark:text-emerald-400">
                {arrived}
              </span>{" "}
              van {expected} ingecheckt
              {unpaidEntries.length > 0 && (
                <span className="text-amber-600 dark:text-amber-400">
                  {` · ${unpaidEntries.length} niet betaald`}
                </span>
              )}
            </p>

            {entries.length > 5 && (
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Zoek op naam"
                className="mt-2 w-full rounded-md border border-zinc-300 px-3 py-2 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
              />
            )}

            {entries.length === 0 && (
              <p className="mt-3 text-sm text-zinc-500">
                Nog niemand ingeschreven voor dit evenement.
              </p>
            )}

            {entries.length > 0 && shownPaid.length === 0 && shownUnpaid.length === 0 && (
              <p className="mt-3 text-sm text-zinc-500">Geen naam gevonden.</p>
            )}

            <ul className="mt-3 flex flex-col gap-1.5">
              {shownPaid.map((entry) => (
                <DoorListRow key={entry.id} entry={entry} />
              ))}
            </ul>

            {shownUnpaid.length > 0 && (
              <>
                <p className="mt-5 text-xs font-medium uppercase tracking-wide text-amber-600 dark:text-amber-400">
                  Niet betaald
                </p>
                <ul className="mt-2 flex flex-col gap-1.5">
                  {shownUnpaid.map((entry) => (
                    <DoorListRow key={entry.id} entry={entry} />
                  ))}
                </ul>
              </>
            )}
          </>
        )}
      </div>

      {history.length > 0 && (
        <div className="mt-8">
          <h2 className="text-sm font-medium text-zinc-600 dark:text-zinc-400">
            Recente scans
          </h2>
          <ul className="mt-2 flex flex-col gap-1 text-sm">
            {history.map((h, i) => (
              <li key={i} className={h.ok ? "text-emerald-600" : "text-red-500"}>
                {h.time} — {h.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </main>
  );
}

function DoorListRow({ entry }: { entry: DoorListEntry }) {
  const done = entry.checked_in_count >= entry.quantity;
  const partly = entry.checked_in_count > 0 && !done;
  const unpaid = entry.status !== "paid";

  return (
    <li
      className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-sm ${
        done
          ? "border-emerald-300 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/50"
          : "border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900"
      }`}
    >
      <div className="min-w-0">
        <p
          className={`truncate font-medium ${
            done
              ? "text-emerald-800 dark:text-emerald-300"
              : "text-zinc-800 dark:text-zinc-200"
          }`}
        >
          {entry.buyer_name}
        </p>
        <p className="text-xs text-zinc-500">
          {entry.quantity} ticket{entry.quantity === 1 ? "" : "s"} ·{" "}
          {entry.price_tier_label}
          {unpaid && (
            <span className="text-amber-600 dark:text-amber-400">
              {" · niet betaald"}
            </span>
          )}
        </p>
      </div>

      {/* The tick is the whole point: one glance says who is already in. */}
      <span className="shrink-0 text-sm font-medium">
        {done ? (
          <span className="text-emerald-600 dark:text-emerald-400" aria-label="ingecheckt">
            ✓ {entry.quantity > 1 && `${entry.checked_in_count}/${entry.quantity}`}
          </span>
        ) : partly ? (
          <span className="text-amber-600 dark:text-amber-400">
            {entry.checked_in_count}/{entry.quantity}
          </span>
        ) : (
          <span className="text-zinc-300 dark:text-zinc-600">○</span>
        )}
      </span>
    </li>
  );
}
