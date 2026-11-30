"use client";

import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import type { Role } from "@/lib/auth";

const TABS = [
  { href: "/admin", label: "Tickets" },
  { href: "/admin/events", label: "Evenementen" },
  { href: "/admin/waitlist", label: "Wachtlijst" },
  { href: "/admin/scan", label: "Check-in" },
  { href: "/admin/reconcile", label: "Bankafschrift" },
  { href: "/admin/jaaroverzicht", label: "Jaaroverzicht" },
  { href: "/admin/settings", label: "Instellingen" },
];

// Volunteers only get the tabs their code actually opens: a scan code the
// camera, a helper code also the ticket overview.
const SCANNER_TABS = TABS.filter((tab) => tab.href === "/admin/scan");
const HELPER_TABS = TABS.filter(
  (tab) => tab.href === "/admin" || tab.href === "/admin/scan"
);

export default function AdminShell({
  role,
  children,
}: {
  role: Role | null;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();

  if (pathname === "/admin/login") {
    return <>{children}</>;
  }

  async function handleLogout() {
    await fetch("/api/admin/logout", { method: "POST" });
    router.push("/admin/login");
    router.refresh();
  }

  const tabs =
    role === "scanner" ? SCANNER_TABS : role === "helper" ? HELPER_TABS : TABS;

  return (
    <div className="min-h-screen bg-zinc-50 dark:bg-black">
      <header className="border-b border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-950">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <Image
              src="/logo-icon.jpg"
              alt="MC Attawassul"
              width={400}
              height={400}
              className="h-8 w-8 rounded-full"
            />
            {/* Scrolls sideways on a phone instead of pushing the page wide. */}
            <nav className="flex gap-1 overflow-x-auto">
              {tabs.map((tab) => {
                const active =
                  tab.href === "/admin"
                    ? pathname === "/admin"
                    : pathname.startsWith(tab.href);
                return (
                  <Link
                    key={tab.href}
                    href={tab.href}
                    className={`shrink-0 rounded-md px-3 py-1.5 text-sm font-medium transition ${
                      active
                        ? "bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900"
                        : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-800"
                    }`}
                  >
                    {tab.label}
                  </Link>
                );
              })}
            </nav>
          </div>
          <button
            onClick={handleLogout}
            className="text-sm text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"
          >
            Uitloggen
          </button>
        </div>
      </header>
      {children}
    </div>
  );
}
