"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/store/auth";
import { useHydrated } from "@/lib/useHydrated";
import GlobalSearch from "@/components/GlobalSearch";

interface NavItem { href: string; label: string; icon: string; perm?: string; superOnly?: boolean; adminOnly?: boolean; }
const NAV: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: "\uD83D\uDCCA", perm: "orders.view" },
  { href: "/orders", label: "Manage Orders", icon: "\uD83D\uDCE6", perm: "orders.view" },
  { href: "/reports", label: "Reports", icon: "\uD83D\uDCC8", perm: "reports.view" },
  { href: "/ranking", label: "Ranking", icon: "\uD83C\uDFC6", perm: "orders.view" },
  { href: "/reports/sales", label: "Sales Report", icon: "\uD83D\uDCB0", perm: "reports.view" },
  { href: "/users", label: "Users & Access", icon: "\uD83D\uDC64", perm: "users.manage" },
  { href: "/settings", label: "Settings", icon: "\u2699\uFE0F", superOnly: true },
  { href: "/system", label: "System Health", icon: "\uD83E\uDE7A", perm: "users.manage" },
  { href: "/audit", label: "Audit Logs", icon: "\uD83D\uDCDC", perm: "users.manage" },
  { href: "/shiprocket", label: "Shiprocket", icon: "\uD83D\uDE9A", perm: "users.manage" },
  { href: "/inventory", label: "Inventory", icon: "\uD83C\uDFED", perm: "inventory.view" },
  { href: "/india-post", label: "India Post", icon: "\uD83D\uDCEE", adminOnly: true },
  { href: "/meta-capi", label: "Meta Conversions API", icon: "\uD83C\uDFAF", perm: "metaCapi.settings" },
  { href: "/whatsapp", label: "WhatsApp", icon: "\uD83D\uDCAC", perm: "whatsapp.view" },
  { href: "/abandoned", label: "अधूरे ऑर्डर", icon: "\uD83D\uDED2", adminOnly: true },
  { href: "/website-analytics", label: "Website Analytics", icon: "\uD83D\uDCC9", adminOnly: true },
];

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { user, token, logout, can } = useAuth();
  const hydrated = useHydrated();
  const [open, setOpen] = useState(false);

  useEffect(() => { if (hydrated && !token) router.replace("/login"); }, [hydrated, token, router]);
  useEffect(() => { setOpen(false); }, [pathname]);
  if (!hydrated) return null;
  if (!token || !user) return null;
  const visible = NAV.filter((n) => (n.superOnly ? user.role === "SUPER_ADMIN" : n.adminOnly ? (user.role === "SUPER_ADMIN" || user.role === "MANAGER") : (!n.perm || can(n.perm))));
  const signOut = () => { logout(); router.replace("/login"); };

  return (
    <div className="h-screen flex bg-[#EEF2F7] overflow-hidden">
      {open && <div className="fixed inset-0 bg-black/40 z-30 lg:hidden" onClick={() => setOpen(false)} />}
      {/* Green/teal gradient sidebar */}
      <aside className={"w-60 shrink-0 bg-gradient-to-b from-[#0B5D4E] via-[#0E7A63] to-[#083F3A] text-emerald-50 flex flex-col overflow-hidden fixed lg:static inset-y-0 left-0 z-40 transition-transform duration-200 lg:translate-x-0 shadow-xl lg:shadow-none " + (open ? "translate-x-0" : "-translate-x-full")}>
        <div className="px-5 py-4 border-b border-white/15 flex items-center justify-between">
          <div>
            <div className="font-extrabold text-lg leading-tight text-white">Amri Ayurveda</div>
            <div className="text-xs text-emerald-200">CRM - Pure Ayurveda</div>
          </div>
          <button className="lg:hidden text-emerald-100 hover:text-white" onClick={() => setOpen(false)} aria-label="Close menu">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg>
          </button>
        </div>
        <nav className="flex-1 p-3 space-y-1 overflow-y-auto overscroll-contain">
          {visible.map((n) => {
            const active = pathname.startsWith(n.href);
            return (
              <Link key={n.href} href={n.href} onClick={() => setOpen(false)}
                className={"flex items-center gap-3 rounded-xl px-3 py-2 text-[13px] font-medium transition relative " + (active ? "bg-white text-emerald-900 font-semibold shadow-md" : "text-emerald-50/85 hover:bg-white/10 hover:text-white")}>
                {active && <span className="absolute left-0 top-1/2 -translate-y-1/2 h-6 w-1 rounded-r bg-amber-400" />}
                <span className="text-base leading-none">{n.icon}</span>{n.label}
              </Link>
            );
          })}
        </nav>
        <div className="border-t border-white/15 p-3">
          <div className="flex items-center gap-3 px-2 mb-2">
            <div className="h-9 w-9 rounded-full bg-white text-emerald-800 grid place-items-center font-bold">{(user.name || "U").slice(0, 1).toUpperCase()}</div>
            <div className="min-w-0"><div className="text-[13px] font-semibold text-white truncate">{user.name}</div><div className="text-[11px] text-emerald-200">{user.role}</div></div>
          </div>
          <button className="w-full rounded-lg bg-white/10 hover:bg-red-500/25 text-red-100 hover:text-white px-3 py-2 text-[13px] font-medium transition" onClick={signOut}>Sign Out</button>
        </div>
      </aside>

      <main className="flex-1 overflow-auto min-w-0 overscroll-contain flex flex-col">
        {/* Navy top header: hamburger (mobile), global search, user chip */}
        <header className="sticky top-0 z-20 bg-gradient-to-r from-[#0A2547] via-[#0F3468] to-[#0A2547] text-white shadow-md">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 sm:px-4 py-2.5">
            <button onClick={() => setOpen(true)} aria-label="Open menu" className="lg:hidden text-white shrink-0">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M3 6h18M3 12h18M3 18h18" /></svg>
            </button>
            <span className="lg:hidden font-bold text-[13px] shrink-0">Amri Ayurveda CRM</span>
            <GlobalSearch className="order-3 w-full sm:order-none sm:w-auto sm:flex-1 sm:max-w-xl" />
            <div className="ml-auto flex items-center gap-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="h-8 w-8 rounded-full bg-emerald-500 text-white grid place-items-center text-[13px] font-bold">{(user.name || "U").slice(0, 1).toUpperCase()}</div>
                <div className="min-w-0 hidden sm:block">
                  <div className="text-[13px] font-semibold leading-tight truncate max-w-[160px]">{user.name}</div>
                  <div className="text-[11px] leading-tight text-sky-200">{user.role}</div>
                </div>
              </div>
              <button className="rounded-lg bg-white/10 hover:bg-red-500/30 px-3 py-1.5 text-[13px] font-medium transition" onClick={signOut}>Sign Out</button>
            </div>
          </div>
        </header>
        {/* Dense base type for page content (12-14px), scoped to this wrapper */}
        <div className="text-[13px] leading-normal flex-1 min-w-0">
          {children}
        </div>
      </main>
    </div>
  );
}
