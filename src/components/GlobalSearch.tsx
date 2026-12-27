"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/apiClient";

interface SearchResult {
  id: number;
  orderCode: string;
  name: string;
  phone: string;
  status: string;
  awb: string | null;
  barcode: string | null;
  exact: boolean;
}

/**
 * Header global search. Ctrl+K / Cmd+K focuses it from anywhere.
 * Typing shows top matches (order id, phone, AWB/barcode, customer).
 * Enter on an exact ID match or choosing a result opens the order detail;
 * plain Enter goes to the orders list filtered by the query.
 * (App root par hai — crm.rohtakhospital.shop — router paths seedhe /orders...)
 */
export default function GlobalSearch({ className = "" }: { className?: string }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const seqRef = useRef(0);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [highlight, setHighlight] = useState(-1);

  // Ctrl+K / Cmd+K focuses the search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        inputRef.current?.focus();
        inputRef.current?.select();
        if (q.trim().length >= 2) setOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [q]);

  // Close on outside click.
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, []);

  // Debounced search; stale responses are dropped via seqRef.
  useEffect(() => {
    const query = q.trim();
    if (query.length < 2) {
      setResults([]);
      setLoading(false);
      setHighlight(-1);
      return;
    }
    setLoading(true);
    const seq = ++seqRef.current;
    const t = setTimeout(async () => {
      try {
        const data = await api.get("/api/search?q=" + encodeURIComponent(query));
        if (seqRef.current !== seq) return;
        setResults(Array.isArray(data?.results) ? data.results : []);
        setHighlight(-1);
        setOpen(true);
      } catch {
        if (seqRef.current === seq) setResults([]);
      } finally {
        if (seqRef.current === seq) setLoading(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  const goToOrder = (r: SearchResult) => {
    setOpen(false);
    router.push("/orders/" + r.id);
  };

  const submit = () => {
    const query = q.trim();
    if (!query) return;
    if (highlight >= 0 && results[highlight]) return goToOrder(results[highlight]);
    const exact = results.find((r) => r.exact);
    if (exact) return goToOrder(exact);
    setOpen(false);
    router.push("/orders?search=" + encodeURIComponent(query));
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setHighlight((h) => Math.min(h + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(h - 1, -1));
    } else if (e.key === "Escape") {
      setOpen(false);
      inputRef.current?.blur();
    }
  };

  const showDropdown = open && q.trim().length >= 2;

  return (
    <div ref={boxRef} className={"relative " + className}>
      <div className="flex items-center gap-2 rounded-lg bg-white/10 border border-white/20 px-3 py-2 focus-within:bg-white focus-within:border-white transition">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className="shrink-0 text-slate-300">
          <circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" />
        </svg>
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true); }}
          onFocus={() => { if (q.trim().length >= 2) setOpen(true); }}
          onKeyDown={onKeyDown}
          placeholder="Search Order ID, Phone, AWB, Customer…"
          aria-label="Search Order ID, Phone, AWB, Customer"
          className="w-full min-w-0 bg-transparent text-[13px] text-white placeholder:text-slate-300 outline-none focus:text-slate-900 focus:placeholder:text-slate-400"
        />
        <kbd className="hidden md:inline-block shrink-0 rounded border border-white/25 bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-slate-200">Ctrl K</kbd>
      </div>

      {showDropdown && (
        <div className="absolute left-0 right-0 top-full mt-2 z-50 overflow-hidden rounded-xl bg-white text-slate-800 shadow-2xl border border-slate-200">
          {loading && results.length === 0 ? (
            <div className="px-4 py-3 text-[13px] text-slate-500">Searching…</div>
          ) : results.length === 0 ? (
            <div className="px-4 py-3 text-[13px] text-slate-500">
              No orders found for “{q.trim()}” — press Enter to search the orders list.
            </div>
          ) : (
            <ul className="max-h-80 overflow-y-auto py-1">
              {results.map((r, i) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onMouseEnter={() => setHighlight(i)}
                    onClick={() => goToOrder(r)}
                    className={"w-full text-left px-4 py-2 flex items-center gap-3 " + (i === highlight ? "bg-emerald-50" : "bg-white")}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13px] font-semibold text-slate-900">
                        {r.orderCode} <span className="font-normal text-slate-600">· {r.name}</span>
                      </span>
                      <span className="block truncate text-[12px] text-slate-500">
                        {r.phone}
                        {r.awb ? " · AWB " + r.awb : ""}
                        {r.barcode ? " · " + r.barcode : ""}
                      </span>
                    </span>
                    <span className="shrink-0 rounded-full bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[11px] font-semibold">{r.status}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
