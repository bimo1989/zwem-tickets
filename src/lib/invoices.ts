/**
 * Shared facts about event invoices. Deliberately free of server-only imports
 * (no next/headers, no Supabase client) so the admin panel can use the same
 * list of accepted file types that the upload route enforces.
 */

export const INVOICE_BUCKET = "event-invoices";

export const INVOICE_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Validated on the extension rather than the MIME type: browsers hand over
 * `application/octet-stream` for an .xlsx often enough that a MIME check
 * would reject real invoices.
 */
export const INVOICE_EXTENSIONS = [
  "pdf",
  "xlsx",
  "xls",
  "csv",
  "jpg",
  "jpeg",
  "png",
  "webp",
] as const;

/** The `accept` attribute for the file input, kept in step with the list above. */
export const INVOICE_ACCEPT = INVOICE_EXTENSIONS.map((e) => `.${e}`).join(",");

export function invoiceExtension(fileName: string): string | null {
  const match = /\.([a-z0-9]+)$/i.exec(fileName.trim());
  if (!match) return null;
  const extension = match[1].toLowerCase();
  return (INVOICE_EXTENSIONS as readonly string[]).includes(extension)
    ? extension
    : null;
}

export const INVOICE_MIGRATION_HINT =
  "De database kent de facturen nog niet. Run supabase/migrations/0020_event_invoices.sql in de Supabase SQL Editor en probeer opnieuw.";

/** True when the error is Postgres saying the table from 0020 isn't there. */
export function isMissingInvoiceTable(message: string): boolean {
  return message.includes("event_invoices");
}

export function formatFileSize(bytes: number | null): string {
  if (bytes === null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} kB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
