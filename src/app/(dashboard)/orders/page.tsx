"use client";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import CourierSelectModal from "@/components/orders/CourierSelectModal";
import ShipmentModal from "@/components/orders/ShipmentModal";
import BookingResultModal from "@/components/orders/BookingResultModal";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/apiClient";
import { useAuth } from "@/store/auth";
import type { Order } from "@/types";
import { SmartImport } from "@/components/orders/SmartImport";
import { CHIPS, CHIP_KEYS, ORDER_STATUSES } from "@/lib/statuses";
import { DEFAULT_PREFERENCES, DEFAULT_STATUSES } from "@/lib/crmDefaults";

const SRC_CLR: Record<string, string> = { Meta: "#3b82f6", Instagram: "#ec4899", Facebook: "#1d4ed8", WhatsApp: "#22c55e", Google: "#f97316", YouTube: "#ef4444", Website: "#8b5cf6", "Landing Page": "#8b5cf6", Calling: "#f59e0b", Direct: "#14b8a6", Manual: "#94a3b8", COD: "#22c55e" };
const srcBg = (s: string | null) => SRC_CLR[s || ""] || "#64748b";
const FALLBACK_STATUS_CLR: Record<string, string> = Object.fromEntries(DEFAULT_STATUSES.map((s) => [s.name, s.color]));

type Filters = {
  orderId: string; phone: string; awb: string; search: string;
  quick: string; postOffice: string; shipment: string; statusIn: string; source: string;
  payment: string; stateId: string; districtId: string; courier: string; productIn: string;
  leadOwner: string; zm: string; minValue: string; maxValue: string;
  orderFrom: string; orderTo: string; followFrom: string; followTo: string;
  assignFrom: string; assignTo: string; statusFrom: string; statusTo: string; statusChange: string;
  customer: string; city: string; pincode: string;
};
const EMPTY: Filters = {
  orderId: "", phone: "", awb: "", search: "", quick: "", postOffice: "", shipment: "",
  statusIn: "", source: "", payment: "", stateId: "", districtId: "", courier: "", productIn: "",
  leadOwner: "", zm: "", minValue: "", maxValue: "", orderFrom: "", orderTo: "",
  followFrom: "", followTo: "", assignFrom: "", assignTo: "", statusFrom: "", statusTo: "",
  statusChange: "", customer: "", city: "", pincode: "",
};

const QUICK_OPTS: { value: string; label: string }[] = [
  { value: "highValue", label: "High Value (Rs 999+)" },
  { value: "prepaid", label: "Prepaid / Online paid" },
  { value: "cod", label: "COD (online 0)" },
  { value: "repeat", label: "Repeat customer" },
  { value: "newCustomer", label: "New Customers" },
  { value: "urgent", label: "Urgent" },
  { value: "withRemarks", label: "With Remarks" },
  { value: "withoutRemarks", label: "Without Remarks" },
  { value: "followDue", label: "Follow-up Due" },
  { value: "overdue", label: "Overdue" },
];

const d = (s?: string | null) => (s ? new Date(s).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }) : "-");
const dt = (s?: string | null) => (s ? new Date(s).toLocaleString("en-IN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" }) : "-");
const istYmd = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
const addDaysYmd = (ymd: string, n: number) => { const t = new Date(ymd + "T12:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
function relTime(s?: string | null): string {
  if (!s) return "-";
  const diff = Date.now() - +new Date(s);
  if (diff < 60_000) return "abhi";
  const m = Math.floor(diff / 60_000);
  if (m < 60) return m + " min pehle";
  const h = Math.floor(m / 60);
  if (h < 24) return h + " ghante pehle";
  const dd = Math.floor(h / 24);
  return dd + (dd === 1 ? " din pehle" : " din pehle");
}
const initials = (name?: string | null) => (name || "?").trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
const escHtml = (v: any) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// Code39 barcode SVG (same approach as OrderDrawer India Post label).
const CODE39: Record<string, string> = {
  "0": "000110100", "1": "100100001", "2": "001100001", "3": "101100000", "4": "000110001",
  "5": "100110000", "6": "001110000", "7": "000100101", "8": "100100100", "9": "001100100",
  A: "100001001", B: "001001001", C: "101001000", D: "000011001", E: "100011000",
  F: "001011000", G: "000001101", H: "100001100", I: "001001100", J: "000011100",
  K: "100000011", L: "001000011", M: "101000010", N: "000010011", O: "100010010",
  P: "001010010", Q: "000000111", R: "100000110", S: "001000110", T: "000010110",
  U: "110000001", V: "011000001", W: "111000000", X: "010010001", Y: "110010000",
  Z: "011010000", "-": "010000101", ".": "110000100", " ": "011000100", "*": "010010100",
};
function code39Svg(value: string): string {
  const text = "*" + value.toUpperCase().split("").filter((c) => CODE39[c]).join("") + "*";
  const narrow = 2, wide = 5, height = 56;
  let x = 0; const rects: string[] = [];
  for (const ch of text) {
    const pattern = CODE39[ch];
    for (let i = 0; i < pattern.length; i++) {
      const w = pattern[i] === "1" ? wide : narrow;
      if (i % 2 === 0) rects.push(`<rect x="${x}" y="0" width="${w}" height="${height}" fill="#000"/>`);
      x += w;
    }
    x += narrow;
  }
  const width = Math.max(0, x - narrow);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${rects.join("")}</svg>`;
}

type Opt = { value: string; label: string; color?: string };
function MultiSelect({ label, options, value, onChange, emptyText }: {
  label: string; options: Opt[]; value: string; onChange: (csv: string) => void; emptyText?: string;
}) {
  const [open, setOpen] = useState(false);
  const sel = value ? value.split(",").filter(Boolean) : [];
  const toggle = (v: string) => onChange((sel.includes(v) ? sel.filter((x) => x !== v) : [...sel, v]).join(","));
  return (
    <div className="relative">
      <label className="label">{label}</label>
      <button type="button" onClick={() => setOpen((s) => !s)} className="input flex items-center justify-between text-left">
        <span className={sel.length ? "text-gray-900 truncate" : "text-gray-400"}>{sel.length ? sel.length + " selected" : "All"}</span>
        <span className="text-gray-400 shrink-0">&#9662;</span>
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div className="absolute left-0 z-30 mt-1 w-64 max-h-72 overflow-auto rounded-xl border border-gray-200 bg-white shadow-lg p-2">
            <div className="flex items-center justify-between px-1 pb-1 mb-1 border-b border-gray-100">
              <span className="text-xs font-semibold text-gray-500">{label}</span>
              <button type="button" onClick={() => onChange("")} className="text-xs text-rose-600 hover:underline">Clear</button>
            </div>
            {options.length === 0 && <div className="text-xs text-gray-400 px-1 py-2">{emptyText || "Koi option nahi"}</div>}
            {options.map((o) => (
              <label key={o.value} className="flex items-center gap-2 px-1 py-1 text-sm rounded hover:bg-gray-50 cursor-pointer">
                <input type="checkbox" checked={sel.includes(o.value)} onChange={() => toggle(o.value)} className="rounded" />
                {o.color && <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: o.color }} />}
                <span className="truncate">{o.label}</span>
              </label>
            ))}
            <button type="button" onClick={() => setOpen(false)} className="mt-1 w-full text-xs font-semibold text-white bg-emerald-600 rounded-lg py-1">Done</button>
          </div>
        </>
      )}
    </div>
  );
}

export default function OrdersPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-gray-400">Loading orders...</div>}>
      <OrdersInner />
    </Suspense>
  );
}

function OrdersInner() {
  const { can } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const searchParams = useSearchParams();
  const urlSearch = searchParams.get("search") || "";
  const urlChip = searchParams.get("chip") || "";
  const urlQueue = searchParams.get("queue") || "";
  const urlLeadOwner = searchParams.get("leadOwner") || "";

  const [form, setForm] = useState<Filters>(EMPTY);
  const [applied, setApplied] = useState<Filters>(EMPTY);
  const [chip, setChip] = useState<string>("action");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState("10");
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [showFilters, setShowFilters] = useState(true);
  const [showMore, setShowMore] = useState(false);
  const [statuses, setStatuses] = useState<string[]>([...ORDER_STATUSES]);
  const [statusColors, setStatusColors] = useState<Record<string, string>>(FALLBACK_STATUS_CLR);
  const [sourceNames, setSourceNames] = useState<string[]>([]);
  const [shipStatusList, setShipStatusList] = useState<string[]>([]);
  const [states, setStates] = useState<{ id: number; name: string }[]>([]);
  const [districts, setDistricts] = useState<{ id: number; name: string }[]>([]);
  const [users, setUsers] = useState<{ id: number; name: string }[]>([]);
  const [importing, setImporting] = useState(false);
  const [msg, setMsg] = useState("");
  const [sel, setSel] = useState<number[]>([]);
  const [hydrated, setHydrated] = useState(false);
  const [bStatus, setBStatus] = useState("");
  const [bAgent, setBAgent] = useState("");
  const [bookOrder, setBookOrder] = useState<Order | null>(null);
  const [shipOrder, setShipOrder] = useState<Order | null>(null);
  const [bookResult, setBookResult] = useState<any>(null);
  const [assignPreview, setAssignPreview] = useState<any>(null);
  const [assignBusy, setAssignBusy] = useState(false);
  const [dispatchMsg, setDispatchMsg] = useState("");
  const [dispatchBusy, setDispatchBusy] = useState(false);
  const [jumpPage, setJumpPage] = useState("");
  const [selAllLoading, setSelAllLoading] = useState(false);
  const [printBusy, setPrintBusy] = useState(false);
  const viewAll = can("orders.viewAll");
  const canBulkStatus = can("orders.changeStatus");
  const canBulkAssign = can("orders.assignAgent");
  const canDelete = can("orders.delete");

  useEffect(() => {
    api.get("/api/masters/statuses").then((r) => {
      const apiList: string[] = r.statuses || [];
      const merged = [...apiList, ...ORDER_STATUSES.filter((s) => !apiList.includes(s))];
      setStatuses(merged.length ? merged : [...ORDER_STATUSES]);
      if (r.colors) setStatusColors({ ...FALLBACK_STATUS_CLR, ...r.colors });
    }).catch(() => {});
    api.get("/api/masters/states").then((r) => setStates(r.states)).catch(() => {});
    api.get("/api/orders/sources").then((r) => setSourceNames(r.sources || [])).catch(() => {});
    api.get("/api/orders/ship-statuses").then((r) => setShipStatusList(r.statuses || [])).catch(() => {});
    if (viewAll || canBulkAssign) api.get("/api/users").then((r) => setUsers(r.users || [])).catch(() => {});
  }, [viewAll, canBulkAssign]);

  useEffect(() => {
    if (form.stateId) api.get("/api/masters/states/" + form.stateId + "/districts").then((r) => setDistricts(r.districts || [])).catch(() => setDistricts([]));
    else setDistricts([]);
  }, [form.stateId]);

  const { data: crmData, isFetched: crmFetched } = useQuery({ queryKey: ["crm-settings"], queryFn: () => api.get("/api/settings/crm"), staleTime: 300000, refetchOnWindowFocus: false });
  const prefs = crmData?.preferences || DEFAULT_PREFERENCES;

  const writeUrl = (nextChip: string, search: string) => {
    try {
      const p = new URLSearchParams();
      p.set("chip", nextChip);
      if (search) p.set("search", search);
      window.history.replaceState(null, "", window.location.pathname + "?" + p.toString());
    } catch {}
  };

  // Landing: URL (?chip / ?search / legacy ?queue) > session restore > default queue pref.
  const didLand = useRef(false);
  useEffect(() => {
    if (didLand.current) return;
    const hasUrl = !!(urlSearch || urlChip || urlQueue || urlLeadOwner);
    if (!hasUrl && !crmFetched) return;
    didLand.current = true;
    try {
      if (hasUrl) {
        const c = CHIP_KEYS.includes(urlChip) ? urlChip
          : CHIP_KEYS.includes(urlQueue) ? urlQueue
          : (urlSearch || urlLeadOwner) ? "all" : "action";
        const f: Filters = { ...EMPTY, search: urlSearch, leadOwner: urlLeadOwner };
        setForm(f); setApplied(f); setChip(c); setPage(1);
      } else {
        const s = JSON.parse(sessionStorage.getItem("ph_orders_state") || "null");
        if (s && s.applied) {
          setForm({ ...EMPTY, ...s.applied }); setApplied({ ...EMPTY, ...s.applied });
          setChip(CHIP_KEYS.includes(s.chip) ? s.chip : "action");
          setPage(s.page || 1); setLimit(s.limit || "10");
          if (typeof s.autoRefresh === "boolean") setAutoRefresh(s.autoRefresh);
        } else {
          const dq = prefs.defaultQueue === "all" ? "all" : (CHIP_KEYS.includes(prefs.defaultQueue) ? prefs.defaultQueue : "action");
          setChip(dq);
        }
      }
    } catch {}
    setHydrated(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [crmFetched]);

  // Header global search / external navigation while already on this page.
  const prevUrl = useRef({ search: urlSearch, chip: urlChip });
  useEffect(() => {
    if (!hydrated) return;
    const prev = prevUrl.current;
    if (urlSearch !== prev.search) {
      const c = CHIP_KEYS.includes(urlChip) ? urlChip : "all";
      setForm((f) => ({ ...f, search: urlSearch }));
      setApplied((f) => ({ ...f, search: urlSearch }));
      setChip(c); setPage(1);
    } else if (urlChip && urlChip !== prev.chip && CHIP_KEYS.includes(urlChip)) {
      setChip(urlChip); setPage(1);
    }
    prevUrl.current = { search: urlSearch, chip: urlChip };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlSearch, urlChip, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    try { sessionStorage.setItem("ph_orders_state", JSON.stringify({ applied, chip, page, limit, autoRefresh })); } catch {}
  }, [applied, chip, page, limit, autoRefresh, hydrated]);

  const buildQs = (f: Filters, withChip: boolean, extra?: Record<string, string>) => {
    const p = new URLSearchParams();
    Object.entries(f).forEach(([k, v]) => {
      if (!v) return;
      if (k === "phone") { const dig = String(v).replace(/\D/g, ""); if (dig) p.set(k, dig); return; }
      p.set(k, v);
    });
    if (withChip && chip !== "all") p.set("chip", chip);
    p.set("hideActivities", "1");
    if (extra) Object.entries(extra).forEach(([k, v]) => p.set(k, v));
    return p.toString();
  };
  const qs = useMemo(() => buildQs(applied, true, { page: String(page), limit }), [applied, chip, page, limit]); // eslint-disable-line react-hooks/exhaustive-deps
  const qsBase = useMemo(() => buildQs(applied, false), [applied]); // eslint-disable-line react-hooks/exhaustive-deps
  const qsChip = useMemo(() => buildQs(applied, true), [applied, chip]); // eslint-disable-line react-hooks/exhaustive-deps

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["orders", qs], queryFn: () => api.get("/api/orders?" + qs),
    placeholderData: (prev: any) => prev, enabled: hydrated,
    refetchInterval: autoRefresh ? 30000 : false,
  });
  const orders: Order[] = data?.orders ?? [];
  const total: number = data?.total ?? 0;
  const { data: bucketData, refetch: refetchBuckets } = useQuery({
    queryKey: ["order-buckets", qsBase], queryFn: () => api.get("/api/orders/buckets?" + qsBase),
    placeholderData: (p: any) => p, enabled: hydrated,
    refetchInterval: autoRefresh ? 30000 : false,
  });
  const chipCount = (key: string): number => {
    if (bucketData?.chips && bucketData.chips[key] != null) return bucketData.chips[key];
    if (key === "all") return bucketData?.total ?? total;
    if (key === "action") return bucketData?.actionRequired ?? 0;
    if (key === "tomorrow") return bucketData?.tomorrow ?? 0;
    if (key === "overdue") return bucketData?.overdue ?? 0;
    return 0;
  };
  const refreshAll = () => { refetch(); refetchBuckets(); };

  const sf = (k: keyof Filters, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const apply = () => { setApplied(form); setPage(1); writeUrl(chip, form.search); };
  const clearAll = () => {
    setForm(EMPTY); setApplied(EMPTY); setChip("all"); setDistricts([]); setPage(1); setSel([]);
    writeUrl("all", "");
    try { sessionStorage.removeItem("ph_orders_state"); } catch {}
  };
  const pickChip = (key: string) => {
    setChip(key); setPage(1);
    // Chip + status-multi together confuse; chip click clears status multi.
    setForm((f) => ({ ...f, statusIn: "" }));
    setApplied((f) => ({ ...f, statusIn: "" }));
    writeUrl(key, applied.search);
  };
  const onSearchKey = (e: React.KeyboardEvent) => { if (e.key === "Enter") apply(); };

  const allOnPage = orders.map((o) => o.id);
  const allSelected = orders.length > 0 && allOnPage.every((id) => sel.includes(id));
  const toggle = (id: number) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const toggleAll = () => setSel((s) => (allSelected ? s.filter((id) => !allOnPage.includes(id)) : Array.from(new Set([...s, ...allOnPage]))));
  const clearSel = () => setSel([]);
  async function selectAllMatching() {
    setSelAllLoading(true);
    try { const r = await api.get("/api/orders?idsOnly=1&" + qsChip); setSel(r.ids || []); }
    catch (e: any) { setMsg("Select all: " + e.message); }
    finally { setSelAllLoading(false); }
  }

  async function quickStatus(o: Order, status: string) {
    try { await api.put("/api/orders/" + o.id, { orderStatus: status }); refreshAll(); }
    catch (e: any) { setMsg("Status: " + e.message); }
  }
  async function bulkStatus() {
    if (!bStatus || sel.length === 0) return;
    setMsg("Updating status of " + sel.length + " orders...");
    try { const r = await api.post("/api/orders/bulk-status", { ids: sel, status: bStatus }); setMsg("Status updated for " + r.updated + " orders"); clearSel(); setBStatus(""); refreshAll(); }
    catch (e: any) { setMsg("Bulk status: " + e.message); }
  }
  async function openAssignFlow() {
    if (sel.length === 0) return;
    setAssignBusy(true); setMsg("");
    try { const p = await api.post("/api/orders/assign-preview", { ids: sel }); setAssignPreview(p); }
    catch (e: any) { setMsg("Assign check: " + e.message); }
    finally { setAssignBusy(false); }
  }
  async function confirmAssign() {
    setAssignPreview(null);
    setMsg("Assigning " + sel.length + " orders...");
    try { const r = await api.post("/api/orders/bulk-assign", { ids: sel, agentId: bAgent === "0" ? null : Number(bAgent) }); setMsg("Assigned " + r.updated + " orders" + (bAgent === "0" ? " (unassigned)" : "")); clearSel(); setBAgent(""); refreshAll(); }
    catch (e: any) { setMsg("Bulk assign: " + e.message); }
  }
  async function bulkDelete() {
    if (sel.length === 0) return;
    if (!window.confirm(sel.length + " selected orders delete karein? List se hat jayenge.")) return;
    setMsg("Deleting " + sel.length + " orders...");
    try { const r = await api.post("/api/orders/bulk-delete", { ids: sel }); setMsg("Deleted " + r.deleted + " orders"); clearSel(); refreshAll(); }
    catch (e: any) { setMsg("Bulk delete: " + e.message); }
  }
  async function delOne(o: Order) {
    if (!window.confirm("Delete order " + o.orderCode + "?")) return;
    try { await api.del("/api/orders/" + o.id); setMsg("Deleted " + o.orderCode); refreshAll(); }
    catch (e: any) { setMsg("Delete: " + e.message); }
  }
  async function book(o: Order, courierId?: number) {
    setMsg("");
    try { const r = await api.post("/api/shiprocket/book", { orderId: o.id, courierId }); setBookOrder(null); setBookResult({ ok: true, awb: r.awb, courier: r.courier, shipmentId: r.shipmentId, warning: r.warning, orderId: o.id, order: o }); qc.invalidateQueries({ queryKey: ["orders"] }); }
    catch (e: any) { setBookOrder(null); setBookResult({ ok: false, errorMsg: e.message, orderId: o.id, order: o }); }
  }
  async function trackOne(o: Order) {
    const oo: any = o;
    try {
      if (o.awbCode) { await api.get("/api/shiprocket/track?orderId=" + o.id); setMsg("Tracked: " + o.orderCode); }
      else if (oo.indiaPostBooking) {
        const r = await api.patch("/api/india-post/bookings", { orderId: o.id, action: "track" });
        setMsg(r.warning || ("India Post tracking refresh: " + o.orderCode + (r.newEvents ? " (" + r.newEvents + " new event)" : " (koi naya event nahi)")));
      }
      qc.invalidateQueries({ queryKey: ["orders"] });
    } catch (e: any) { setMsg("Track failed: " + e.message); }
  }
  async function labelOne(o: Order) {
    try { const r = await api.post("/api/shiprocket/label", { orderId: o.id }); if (r.labelUrl) { window.open(r.labelUrl, "_blank"); qc.invalidateQueries({ queryKey: ["orders"] }); setMsg("Label ready: " + o.orderCode); } else setMsg("No label URL for " + o.orderCode); }
    catch (e: any) { setMsg("Label failed: " + e.message); }
  }
  async function bulkDispatch(action: "book" | "label" | "pickup") {
    if (sel.length === 0) return;
    const label = action === "book" ? "Book Auto" : action === "label" ? "Get Labels" : "Request Pickup";
    if (!window.confirm(label + " for " + sel.length + " selected order(s)?")) return;
    setDispatchBusy(true); setDispatchMsg("");
    try {
      const r = await api.post("/api/shiprocket/bulk-dispatch", { action, orderIds: sel });
      qc.invalidateQueries({ queryKey: ["orders"] });
      const lines = r.results.map((x: any) => x.orderCode + ": " + (x.ok ? "✓ " + x.msg : "✗ " + x.msg)).join("\n");
      setDispatchMsg(label + " - " + r.success + "/" + r.total + " OK\n" + lines);
    } catch (e: any) { setDispatchMsg(label + " failed: " + e.message); }
    finally { setDispatchBusy(false); }
  }

  // Print labels (India Post booking label, else courier AWB block) in a print window.
  async function printLabels(rows: any[]) {
    if (!rows.length) return;
    let sender: any = null;
    try { const s = await api.get("/api/india-post/settings"); sender = s.config || null; } catch {}
    const senderLines = [
      sender?.senderCompany || sender?.senderName || "",
      sender?.senderName && sender?.senderCompany && sender.senderName !== sender.senderCompany ? sender.senderName : "",
      sender?.senderAddress, sender?.senderAddress2,
      [sender?.senderCity, sender?.senderState, sender?.senderPincode].filter(Boolean).join(", "),
      sender?.senderPhone ? "Phone: " + sender.senderPhone : "",
    ].filter(Boolean);
    const skipped: string[] = [];
    const blocks = rows.map((o: any) => {
      const ip = o.indiaPostBooking;
      const totalAmt = o.totalAmount != null ? Number(o.totalAmount) : Number(o.price) * (Number(o.quantity) || 1);
      const bal = Math.max(0, +(totalAmt - (Number(o.onlinePaid) || 0)).toFixed(2));
      if (!ip && !o.awbCode) { skipped.push(o.orderCode); return ""; }
      const code = ip ? ip.barcode : o.awbCode;
      const cod = ip ? (Number(ip.codAmount) || 0) : bal;
      return `<div class="label">
        <div class="head"><b>${ip ? "INDIA POST" : escHtml(o.courierName || "COURIER")}</b><span>${escHtml(ip ? (ip.service || "Speed Post") : "AWB")}</span></div>
        <div class="barcode">${code39Svg(String(code || ""))}</div>
        <div class="bcnum">${escHtml(code)}</div>
        <div class="grid">
          <div class="box"><h3>FROM (SENDER)</h3>${senderLines.length ? senderLines.map(escHtml).join("<br>") : "—"}</div>
          <div class="box"><h3>TO (RECEIVER)</h3><b>${escHtml(o.customerName)}</b><br>${escHtml(o.address)}<br>${escHtml(o.city)}${o.state?.name ? ", " + escHtml(o.state.name) : ""}${o.pincode ? " - " + escHtml(o.pincode) : ""}<br>Mobile: ${escHtml(o.contactNumber)}</div>
        </div>
        <div class="meta"><span>Order: <b>${escHtml(o.orderCode)}</b></span><span>${escHtml(o.productName)} x ${escHtml(o.quantity)}</span>${ip ? `<span>Weight: <b>${escHtml(ip.weightGrams)} g</b></span><span>Size: ${escHtml(ip.lengthCm)}x${escHtml(ip.breadthCm)}x${escHtml(ip.heightCm)} cm</span>` : ""}</div>
        <div class="cod">${cod > 0 ? "COD: Rs " + escHtml(cod) : "PREPAID / NO COD"}</div>
      </div>`;
    }).filter(Boolean);
    if (!blocks.length) { setMsg("Selected orders me koi India Post booking / AWB nahi hai — label print nahi hoga. Pehle book karein."); return; }
    const w = window.open("", "_blank", "width=560,height=760");
    if (!w) { setMsg("Label window open nahi hua — browser popup allow karein"); return; }
    w.document.open();
    w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>Labels (${blocks.length})</title><style>
      body{font-family:Arial,Helvetica,sans-serif;margin:16px;color:#000}
      .label{border:2px solid #000;padding:16px;max-width:460px;margin:0 auto 18px;page-break-after:always}
      .head{display:flex;justify-content:space-between;align-items:baseline;border-bottom:2px solid #000;padding-bottom:8px}
      .head b{font-size:22px}.head span{font-size:15px;font-weight:bold}
      .barcode{text-align:center;padding:12px 0 4px}.barcode svg{max-width:100%;height:auto}
      .bcnum{font-family:"Courier New",monospace;font-size:20px;font-weight:bold;letter-spacing:2px;text-align:center}
      .grid{display:flex;gap:16px;margin-top:12px}.box{flex:1;border:1px solid #000;padding:10px;font-size:14px;line-height:1.45}
      .box h3{margin:0 0 6px;font-size:12px;letter-spacing:1px}
      .meta{display:flex;flex-wrap:wrap;gap:8px 20px;margin-top:12px;font-size:15px}
      .cod{font-size:20px;font-weight:bold;border:2px solid #000;padding:6px 12px;margin-top:12px;text-align:center}
      .skip{max-width:460px;margin:0 auto 12px;font-size:13px;color:#b91c1c}
      .printbtn{display:block;margin:16px auto;padding:10px 28px;font-size:16px;cursor:pointer}
      @media print{.printbtn{display:none}body{margin:0}}
    </style></head><body>
    ${skipped.length ? `<div class="skip">Bina booking/AWB, label skip: ${skipped.map(escHtml).join(", ")}</div>` : ""}
    ${blocks.join("")}
    <button class="printbtn" onclick="window.print()">Print Labels</button>
    </body></html>`);
    w.document.close(); w.focus();
    if (skipped.length) setMsg(blocks.length + " label ready, " + skipped.length + " skip (booking/AWB nahi): " + skipped.join(", "));
  }
  async function printSelectedLabels() {
    if (!sel.length) return;
    setPrintBusy(true);
    try {
      const r = await api.get("/api/orders?ids=" + sel.join(",") + "&limit=500");
      await printLabels(r.orders || []);
    } catch (e: any) { setMsg("Print labels: " + e.message); }
    finally { setPrintBusy(false); }
  }

  // Date presets (IST)
  const todayStr = istYmd(new Date());
  const dateOptions: { key: string; label: string; from: string; to: string }[] = [
    { key: "all", label: "All Time", from: "", to: "" },
    { key: "today", label: "Today", from: todayStr, to: todayStr },
    { key: "yesterday", label: "Yesterday", from: addDaysYmd(todayStr, -1), to: addDaysYmd(todayStr, -1) },
    { key: "7d", label: "Last 7 Days", from: addDaysYmd(todayStr, -6), to: todayStr },
    { key: "30d", label: "Last 30 Days", from: addDaysYmd(todayStr, -29), to: todayStr },
    { key: "tm", label: "This Month", from: todayStr.slice(0, 8) + "01", to: todayStr },
    { key: "lm", label: "Last Month", from: addDaysYmd(todayStr.slice(0, 8) + "01", -1).slice(0, 8) + "01", to: addDaysYmd(todayStr.slice(0, 8) + "01", -1) },
    { key: "custom", label: "Custom range", from: form.orderFrom, to: form.orderTo },
  ];
  const matchedPreset = dateOptions.slice(0, 7).find((o) => o.from === form.orderFrom && o.to === form.orderTo);
  const dateKey = matchedPreset ? matchedPreset.key : "custom";
  const applyDateKey = (k: string) => {
    if (k === "custom") return;
    const o = dateOptions.find((x) => x.key === k);
    if (o) setForm((f) => ({ ...f, orderFrom: o.from, orderTo: o.to }));
  };

  const opts = bucketData?.options || {};
  const toOpts = (arr: string[] | undefined): Opt[] => Array.from(new Set(arr || [])).sort().map((v) => ({ value: v, label: v }));
  const sourceOpts = toOpts([...sourceNames, ...(opts.sources || [])]);
  const shipmentOpts = toOpts([...shipStatusList, ...(opts.shipment || [])]);
  const statusOpts: Opt[] = statuses.map((s) => ({ value: s, label: s, color: statusColors[s] || "#94a3b8" }));

  // Active filter badges (applied = jo sach me filter kar raha hai)
  const clrApplied = (...keys: (keyof Filters)[]) => {
    const patch: any = {}; keys.forEach((k) => (patch[k] = ""));
    setForm((f) => ({ ...f, ...patch })); setApplied((f) => ({ ...f, ...patch })); setPage(1);
  };
  const A = applied;
  const badges: { label: string; onX: () => void }[] = [];
  if (A.search) badges.push({ label: "Search: " + A.search, onX: () => { clrApplied("search"); writeUrl(chip, ""); } });
  if (A.orderId) badges.push({ label: "Order ID: " + A.orderId, onX: () => clrApplied("orderId") });
  if (A.phone) badges.push({ label: "Phone: " + A.phone, onX: () => clrApplied("phone") });
  if (A.awb) badges.push({ label: "AWB: " + A.awb, onX: () => clrApplied("awb") });
  if (A.quick) A.quick.split(",").forEach((q) => badges.push({ label: QUICK_OPTS.find((x) => x.value === q)?.label || q, onX: () => { const next = A.quick.split(",").filter((x) => x !== q).join(","); setForm((f) => ({ ...f, quick: next })); setApplied((f) => ({ ...f, quick: next })); setPage(1); } }));
  if (A.statusIn) badges.push({ label: "Status: " + A.statusIn.split(",").join(", "), onX: () => clrApplied("statusIn") });
  if (A.source) badges.push({ label: "Source: " + A.source.split(",").join(", "), onX: () => clrApplied("source") });
  if (A.payment) badges.push({ label: "Payment: " + A.payment, onX: () => clrApplied("payment") });
  if (A.stateId) badges.push({ label: "State: " + (states.find((s) => String(s.id) === A.stateId)?.name || A.stateId), onX: () => clrApplied("stateId", "districtId") });
  if (A.districtId) badges.push({ label: "District: " + (districts.find((s) => String(s.id) === A.districtId)?.name || A.districtId), onX: () => clrApplied("districtId") });
  if (A.courier) badges.push({ label: "Courier: " + A.courier.split(",").join(", "), onX: () => clrApplied("courier") });
  if (A.productIn) badges.push({ label: "Product: " + A.productIn.split(",").join(", "), onX: () => clrApplied("productIn") });
  if (A.postOffice) badges.push({ label: "Post Office: " + A.postOffice.split(",").join(", "), onX: () => clrApplied("postOffice") });
  if (A.shipment) badges.push({ label: "Shipment: " + A.shipment.split(",").join(", "), onX: () => clrApplied("shipment") });
  if (A.leadOwner) badges.push({ label: "Assigned: " + (A.leadOwner === "0" ? "Unassigned" : users.find((u) => String(u.id) === A.leadOwner)?.name || "#" + A.leadOwner), onX: () => clrApplied("leadOwner") });
  if (A.minValue || A.maxValue) badges.push({ label: "Value: Rs " + (A.minValue || "0") + "–" + (A.maxValue || "∞"), onX: () => clrApplied("minValue", "maxValue") });
  if (A.orderFrom || A.orderTo) badges.push({ label: "Date: " + (A.orderFrom || "..") + " → " + (A.orderTo || ".."), onX: () => clrApplied("orderFrom", "orderTo") });
  if (A.followFrom || A.followTo) badges.push({ label: "Follow-up: " + (A.followFrom || "..") + " → " + (A.followTo || ".."), onX: () => clrApplied("followFrom", "followTo") });
  if (A.assignFrom || A.assignTo) badges.push({ label: "Assigned date: " + (A.assignFrom || "..") + " → " + (A.assignTo || ".."), onX: () => clrApplied("assignFrom", "assignTo") });
  if (A.statusFrom || A.statusTo || A.statusChange) badges.push({ label: "Status-change: " + (A.statusChange ? A.statusChange + " " : "") + (A.statusFrom || "..") + " → " + (A.statusTo || ".."), onX: () => clrApplied("statusFrom", "statusTo", "statusChange") });
  if (A.customer) badges.push({ label: "Customer: " + A.customer, onX: () => clrApplied("customer") });
  if (A.city) badges.push({ label: "City: " + A.city, onX: () => clrApplied("city") });
  if (A.pincode) badges.push({ label: "Pincode: " + A.pincode, onX: () => clrApplied("pincode") });

  const chipLabel = CHIPS.find((c) => c.key === chip)?.label || chip;
  const showingFrom = total === 0 ? 0 : (page - 1) * Number(limit) + 1;
  const showingTo = Math.min(total, page * Number(limit));

  return (
    <div className="p-4 md:p-6 text-[13px]">
      {/* Header */}
      <div className="flex items-start justify-between mb-3 flex-wrap gap-3">
        <div>
          <h1 className="text-xl font-bold text-gray-900">Manage Orders</h1>
          <p className="text-sm text-gray-500">Sab orders ek jagah — chip chuno, filter lagao, kaam karo · <b className="text-gray-700">{total}</b> orders{chip !== "all" ? " · " + chipLabel : ""}{isFetching ? " · refresh ho raha hai…" : ""}</p>
        </div>
        <div className="flex gap-2 flex-wrap items-center">
          <label className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm cursor-pointer" title="Har 30 second me list + counts refresh">
            <button type="button" role="switch" aria-checked={autoRefresh} onClick={() => setAutoRefresh((s) => !s)}
              className={"relative h-5 w-9 rounded-full transition " + (autoRefresh ? "bg-emerald-500" : "bg-gray-300")}>
              <span className={"absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all " + (autoRefresh ? "left-[18px]" : "left-0.5")} />
            </button>
            <span onClick={() => setAutoRefresh((s) => !s)}>Auto-refresh (30s)</span>
          </label>
          <button className="btn btn-ghost" onClick={refreshAll}>&#8635; Refresh</button>
          <button className="btn btn-ghost" onClick={() => setShowFilters((s) => !s)}>{showFilters ? "Hide Filters" : "Filters"}</button>
          {can("orders.export") && <button className="btn btn-ghost" onClick={() => api.download("/api/orders/export?" + qsChip, "orders.xlsx")}>Export</button>}
          {can("orders.import") && <button className="btn btn-ghost" onClick={() => setImporting(true)}>Bulk Upload</button>}
          {can("orders.create") && <button className="btn btn-primary" onClick={() => router.push("/orders/new")}>+ New Order</button>}
        </div>
      </div>
      {msg && <div className="mb-3 text-sm rounded-lg bg-brand-light text-brand-dark px-3 py-2 flex justify-between gap-2"><span>{msg}</span><button type="button" className="text-gray-400 hover:text-gray-700" onClick={() => setMsg("")}>&#10005;</button></div>}

      {/* Status chips with live counts */}
      <div className="card p-3 mb-3">
        <div className="flex flex-wrap gap-1.5">
          {CHIPS.map((c) => {
            const on = chip === c.key;
            return (
              <button key={c.key} type="button" onClick={() => pickChip(c.key)}
                className="px-2.5 py-1 rounded-full text-xs font-semibold border whitespace-nowrap transition"
                style={on
                  ? { background: c.color, borderColor: c.color, color: "#fff" }
                  : { background: c.color + "14", borderColor: c.color + "55", color: c.color }}>
                {c.label} <span className="ml-0.5 font-extrabold">{chipCount(c.key)}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Search row */}
      <div className="card p-3 mb-3">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-3 items-end">
          <div><label className="label">Order ID</label><input className="input" value={form.orderId} onChange={(e) => sf("orderId", e.target.value)} onKeyDown={onSearchKey} placeholder="Order ID likho" /></div>
          <div><label className="label">Phone</label><input className="input" value={form.phone} onChange={(e) => sf("phone", e.target.value)} onKeyDown={onSearchKey} placeholder="Mobile number" inputMode="tel" /></div>
          <div><label className="label">AWB / Tracking</label><input className="input" value={form.awb} onChange={(e) => sf("awb", e.target.value)} onKeyDown={onSearchKey} placeholder="AWB ya India Post barcode" /></div>
          <div><label className="label">General search</label><input className="input" value={form.search} onChange={(e) => sf("search", e.target.value)} onKeyDown={onSearchKey} placeholder="Naam / ID / phone / AWB" /></div>
          <button className="btn btn-primary" onClick={apply}>&#128269; Search</button>
        </div>
      </div>

      {/* Filter card */}
      {showFilters && (
        <div className="card p-4 mb-3">
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
            <div>
              <label className="label">Date</label>
              <select className="input" value={dateKey} onChange={(e) => applyDateKey(e.target.value)}>
                {dateOptions.map((o) => <option key={o.key} value={o.key}>{o.label}</option>)}
              </select>
            </div>
            {dateKey === "custom" && (<>
              <div><label className="label">Date from</label><input type="date" className="input" value={form.orderFrom} onChange={(e) => sf("orderFrom", e.target.value)} /></div>
              <div><label className="label">Date to</label><input type="date" className="input" value={form.orderTo} onChange={(e) => sf("orderTo", e.target.value)} /></div>
            </>)}
            <MultiSelect label="Quick Filters" options={QUICK_OPTS} value={form.quick} onChange={(v) => sf("quick", v)} />
            <MultiSelect label="Post Office (India Post)" options={toOpts(opts.postOffice)} value={form.postOffice} onChange={(v) => sf("postOffice", v)} emptyText="India Post booking data nahi hai" />
            <MultiSelect label="Shipment (Shiprocket)" options={shipmentOpts} value={form.shipment} onChange={(v) => sf("shipment", v)} emptyText="Shipment status nahi hai" />
            <MultiSelect label="Status" options={statusOpts} value={form.statusIn} onChange={(v) => sf("statusIn", v)} />
            <MultiSelect label="Source" options={sourceOpts} value={form.source} onChange={(v) => sf("source", v)} />
            <div><label className="label">Payment</label>
              <select className="input" value={form.payment} onChange={(e) => sf("payment", e.target.value)}>
                <option value="">All</option><option value="Pending">Pending</option><option value="Completed">Completed</option>
              </select></div>
            <div><label className="label">State</label>
              <select className="input" value={form.stateId} onChange={(e) => { sf("stateId", e.target.value); sf("districtId", ""); }}>
                <option value="">All</option>{states.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select></div>
            <div><label className="label">District</label>
              <select className="input" value={form.districtId} onChange={(e) => sf("districtId", e.target.value)} disabled={!form.stateId}>
                <option value="">All</option>{districts.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select></div>
            <MultiSelect label="Courier" options={toOpts(opts.couriers)} value={form.courier} onChange={(v) => sf("courier", v)} emptyText="Courier data nahi hai" />
            <MultiSelect label="Product" options={toOpts(opts.products)} value={form.productIn} onChange={(v) => sf("productIn", v)} emptyText="Product data nahi hai" />
            {viewAll && (<div><label className="label">Assigned To</label>
              <select className="input" value={form.leadOwner} onChange={(e) => sf("leadOwner", e.target.value)}>
                <option value="">All</option><option value="0">Unassigned (Pool)</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select></div>)}
            <div><label className="label">Order Value min (Rs)</label><input type="number" min={0} className="input" value={form.minValue} onChange={(e) => sf("minValue", e.target.value)} placeholder="0" /></div>
            <div><label className="label">Order Value max (Rs)</label><input type="number" min={0} className="input" value={form.maxValue} onChange={(e) => sf("maxValue", e.target.value)} placeholder="∞" /></div>
            <div><label className="label">Customer</label><input className="input" value={form.customer} onChange={(e) => sf("customer", e.target.value)} onKeyDown={onSearchKey} /></div>
            <div><label className="label">City</label><input className="input" value={form.city} onChange={(e) => sf("city", e.target.value)} onKeyDown={onSearchKey} /></div>
            <div><label className="label">Pincode</label><input className="input" value={form.pincode} onChange={(e) => sf("pincode", e.target.value)} onKeyDown={onSearchKey} /></div>
          </div>

          <button type="button" className="mt-3 text-xs font-semibold text-brand-dark hover:underline" onClick={() => setShowMore((s) => !s)}>
            {showMore ? "▾ Kam filters" : "▸ Aur filters (follow-up / assign date / status-change / ZM)"}
          </button>
          {showMore && (
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3 mt-2">
              <div><label className="label">Follow-up from</label><input type="date" className="input" value={form.followFrom} onChange={(e) => sf("followFrom", e.target.value)} /></div>
              <div><label className="label">Follow-up to</label><input type="date" className="input" value={form.followTo} onChange={(e) => sf("followTo", e.target.value)} /></div>
              <div><label className="label">Assigned from</label><input type="date" className="input" value={form.assignFrom} onChange={(e) => sf("assignFrom", e.target.value)} /></div>
              <div><label className="label">Assigned to</label><input type="date" className="input" value={form.assignTo} onChange={(e) => sf("assignTo", e.target.value)} /></div>
              <div><label className="label" style={{ color: "#0ea5e9" }}>Status changed from</label><input type="date" className="input" value={form.statusFrom} onChange={(e) => sf("statusFrom", e.target.value)} /></div>
              <div><label className="label" style={{ color: "#0ea5e9" }}>Status changed to</label><input type="date" className="input" value={form.statusTo} onChange={(e) => sf("statusTo", e.target.value)} /></div>
              <div><label className="label" style={{ color: "#0ea5e9" }}>Status changed = (kaun-sa)</label>
                <select className="input" value={form.statusChange} onChange={(e) => sf("statusChange", e.target.value)}>
                  <option value="">Any status</option>{statuses.map((s) => <option key={s} value={s}>{s}</option>)}
                </select></div>
              {viewAll && users.length > 0 && (<div><label className="label">ZM</label>
                <select className="input" value={form.zm} onChange={(e) => sf("zm", e.target.value)}>
                  <option value="">All</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select></div>)}
              <div className="flex items-end"><button className="btn btn-ghost" style={{ color: "#0369a1" }} onClick={() => setForm((f) => ({ ...f, statusFrom: todayStr, statusTo: todayStr }))}>Aaj jin par kaam hua</button></div>
            </div>
          )}

          <div className="flex items-center gap-2 mt-3 flex-wrap">
            <button className="btn btn-primary" onClick={apply}>Apply Filters</button>
            <button className="btn btn-ghost" onClick={clearAll}>Clear All</button>
            <span className="text-sm font-semibold text-brand-dark">{total} results</span>
            {data?.statusActivitySummary && data.statusActivitySummary.length > 0 && (
              <span className="flex flex-wrap gap-1.5 items-center">
                <span className="text-[11px] font-semibold text-sky-700">Status-change activity:</span>
                {data.statusActivitySummary.map((x: any) => (
                  <span key={x.status} className="inline-flex items-center gap-1 rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[11px]">
                    <span className="font-medium text-gray-700">{x.status}</span><span className="font-bold text-sky-700">{x.count}</span>
                  </span>
                ))}
              </span>
            )}
          </div>
        </div>
      )}

      {badges.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <span className="text-xs font-semibold text-gray-400 mr-1">Active</span>
          {badges.map((b, i) => (
            <span key={i} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-gray-100 text-gray-700 border border-gray-200">
              {b.label}
              <button type="button" onClick={b.onX} className="text-gray-400 hover:text-rose-600 font-bold leading-none">&times;</button>
            </span>
          ))}
          <button type="button" onClick={clearAll} className="text-xs text-rose-600 hover:underline ml-1 font-semibold">Clear all</button>
        </div>
      )}

      {/* Bulk bar */}
      {sel.length > 0 && (
        <div className="card p-3 mb-3 flex items-center gap-2 flex-wrap bg-brand-light border-brand">
          <span className="text-sm font-semibold text-brand-dark">{sel.length} selected</span>
          {allSelected && total > sel.length && (
            <button className="text-sm text-brand-dark underline" disabled={selAllLoading} onClick={selectAllMatching}>
              {selAllLoading ? "Selecting..." : ("Select all " + total + " matching")}
            </button>
          )}
          {total > 0 && sel.length === total && <span className="text-xs text-brand-dark font-medium">All {total} selected</span>}
          <button className="btn btn-ghost px-2 py-1 text-xs" disabled={printBusy} onClick={printSelectedLabels}>{printBusy ? "..." : "🖨 Print labels"}</button>
          {can("orders.export") && <button className="btn btn-ghost px-2 py-1 text-xs" onClick={() => api.download("/api/orders/export?ids=" + sel.join(","), "orders-selected.xlsx")}>Export Excel selected</button>}
          {canBulkAssign && users.length > 0 && (
            <div className="flex items-center gap-1">
              <select className="input w-40 py-1" value={bAgent} onChange={(e) => setBAgent(e.target.value)} aria-label="Bulk Assign">
                <option value="">Bulk Assign...</option><option value="0">Unassign</option>{users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
              <button className="btn btn-primary px-2 py-1 text-xs" disabled={!bAgent || assignBusy} onClick={openAssignFlow}>{assignBusy ? "Checking..." : "Assign"}</button>
            </div>
          )}
          {canBulkStatus && (
            <div className="flex items-center gap-1">
              <select className="input w-40 py-1" value={bStatus} onChange={(e) => setBStatus(e.target.value)} aria-label="Bulk Status">
                <option value="">Bulk Status...</option>{statuses.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <button className="btn btn-primary px-2 py-1 text-xs" disabled={!bStatus} onClick={bulkStatus}>Apply</button>
            </div>
          )}
          {can("shiprocket.book") && <>
            <button className="btn btn-primary px-2 py-1 text-xs" disabled={dispatchBusy} onClick={() => bulkDispatch("book")}>&#128230; Book Auto</button>
            <button className="btn btn-ghost px-2 py-1 text-xs" disabled={dispatchBusy} onClick={() => bulkDispatch("label")}>&#127991; Get Labels</button>
            <button className="btn btn-ghost px-2 py-1 text-xs" disabled={dispatchBusy} onClick={() => bulkDispatch("pickup")}>&#128652; Request Pickup</button>
          </>}
          {canDelete && <button className="btn btn-danger px-2 py-1 text-xs" onClick={bulkDelete}>Delete selected</button>}
          <button className="btn btn-ghost px-2 py-1 text-xs ml-auto" onClick={clearSel}>Clear selection</button>
        </div>
      )}
      {dispatchMsg && (
        <div className="mb-2 rounded-lg bg-indigo-50 border border-indigo-200 px-3 py-2 text-xs text-indigo-800 whitespace-pre-wrap flex items-start justify-between gap-2">
          <span>{dispatchMsg}</span>
          <button type="button" className="text-gray-400 hover:text-gray-700 shrink-0" onClick={() => setDispatchMsg("")}>&#10005;</button>
        </div>
      )}

      {/* Table */}
      <div className="card overflow-auto max-h-[72vh]">
        <table className="min-w-[1520px] w-full text-[13px]">
          <thead>
            <tr className="text-left text-gray-500">
              <th className="px-3 py-2 sticky top-0 left-0 z-20 bg-gray-50 border-b border-gray-200"><input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Select all on page" /></th>
              {["Order ID", "Date", "Customer", "Product", "Amount", "Status", "Assigned", "Follow-up", "Last Activity", "Source", "Remark", "Actions"].map((c) => (
                <th key={c} className="px-3 py-2 whitespace-nowrap sticky top-0 z-10 bg-gray-50 border-b border-gray-200 font-semibold">{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(isLoading || !hydrated) && <tr><td colSpan={13} className="px-3 py-8 text-center text-gray-400">Loading...</td></tr>}
            {hydrated && !isLoading && orders.length === 0 && <tr><td colSpan={13} className="px-3 py-8 text-center text-gray-400">Koi order nahi mila — filter badal ke dekho</td></tr>}
            {orders.map((o, rowIdx) => {
              const oo: any = o;
              const totalAmt = (o.totalAmount != null && o.totalAmount !== "") ? Number(o.totalAmount) : Number(o.price) * (Number(o.quantity) || 1);
              const online = Number(o.onlinePaid) || 0;
              const bal = +(totalAmt - online).toFixed(2);
              const phone10 = (o.contactNumber || "").replace(/\D/g, "").slice(-10);
              const ip = oo.indiaPostBooking;
              const subStatus = ip
                ? [ip.trackingStatus || ip.status, ip.currentLocation].filter(Boolean).join(" · ")
                : [oo.trackingStage || o.shippingStatus, oo.rtoStatus || oo.ndrStatus].filter(Boolean).join(" · ");
              const trackCode = ip?.barcode || o.awbCode;
              const followYmd = o.followUpDate ? istYmd(new Date(o.followUpDate)) : "";
              const followCls = !followYmd ? "text-gray-400" : followYmd < todayStr ? "text-red-600 font-bold" : followYmd === todayStr ? "text-amber-600 font-bold" : "text-gray-700";
              const rowBg = sel.includes(o.id) ? "bg-brand-light/40" : rowIdx % 2 === 1 ? "bg-slate-50" : "bg-white";
              const stColor = statusColors[o.orderStatus] || "#64748b";
              return (
                <tr key={o.id} className={"border-t border-gray-100 hover:bg-blue-50/60 " + rowBg} style={{ borderLeft: "3px solid " + stColor }}>
                  <td className={"px-3 py-2 sticky left-0 z-[5] " + rowBg}><input type="checkbox" checked={sel.includes(o.id)} onChange={() => toggle(o.id)} aria-label={"Select " + o.orderCode} /></td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {can("orders.edit")
                      ? <button className="text-blue-700 font-bold hover:text-blue-900 hover:underline" onClick={() => router.push("/orders/" + o.id)}>{o.orderCode}</button>
                      : <span className="font-bold text-gray-900">{o.orderCode}</span>}
                    {bal > 0 && <span className="ml-1 badge bg-red-100 text-red-700 text-[10px] px-1.5" title={"Balance baaki hai: Rs " + bal}>baaki ₹{bal}</span>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap text-gray-600">{dt(o.dateTime)}</td>
                  <td className="px-3 py-2 min-w-[190px]">
                    <div className="font-semibold text-gray-900">{o.customerName}
                      {((oo.sameCount ?? 1) >= prefs.repeatMinOrders) && <span className="ml-1 badge bg-purple-100 text-purple-700 font-bold text-[10px] px-1.5">Repeat x{oo.sameCount}</span>}
                      {((oo.sameCount ?? 1) >= prefs.vipMinOrders || (oo.custSpent ?? 0) >= prefs.vipMinSpent) && <span className="ml-1 badge text-white font-bold text-[10px] px-1.5" style={{ background: "#f59e0b" }}>VIP</span>}
                      {(totalAmt >= prefs.highValueThreshold) && <span className="ml-1 badge text-white font-bold text-[10px] px-1.5" style={{ background: "#8b5cf6" }}>High Value</span>}
                      {oo.custRisk && <span className="ml-1 badge text-white font-bold text-[10px] px-1.5" style={{ background: "#ef4444" }}>COD Risk</span>}
                    </div>
                    <div className="flex items-center gap-1.5 text-gray-600">
                      <a className="text-sky-600 font-medium hover:underline" href={"tel:+91" + phone10}>{o.contactNumber}</a>
                      <a href={"tel:+91" + phone10} title="Call karo" aria-label="Call" className="text-gray-400 hover:text-emerald-600">📞</a>
                      <a href={"https://wa.me/91" + phone10} target="_blank" rel="noreferrer" title="WhatsApp karo" aria-label="WhatsApp" className="text-gray-400 hover:text-emerald-600">💬</a>
                    </div>
                    <div className="text-xs text-gray-400">{[o.city, o.state?.name, o.pincode].filter(Boolean).join(", ") || "-"}</div>
                  </td>
                  <td className="px-3 py-2 min-w-[130px]">
                    <span className="text-orange-700 font-medium">{o.productName || "-"}</span>
                    <span className="text-gray-400"> × {o.quantity}</span>
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <span className="font-bold text-gray-900">₹{totalAmt}</span>{" "}
                    {online > 0 && bal <= 0
                      ? <span className="badge bg-emerald-100 text-emerald-700 text-[10px] px-1.5">Prepaid</span>
                      : online > 0
                        ? <span className="badge bg-teal-100 text-teal-700 text-[10px] px-1.5">Part-paid ₹{online}</span>
                        : <span className="badge bg-amber-100 text-amber-700 text-[10px] px-1.5">COD</span>}
                    {o.paymentStatus && <div className="text-[11px] text-gray-400">{o.paymentStatus}{o.paymentMode ? " · " + o.paymentMode : ""}</div>}
                  </td>
                  <td className="px-3 py-2 min-w-[150px]">
                    {can("orders.changeStatus") ? (
                      <select aria-label="Status badlo" className="rounded-full px-2 py-1 text-xs font-bold text-white cursor-pointer focus:outline-none max-w-[150px]"
                        style={{ background: stColor }} value={o.orderStatus} onChange={(e) => quickStatus(o, e.target.value)}>
                        {!statuses.includes(o.orderStatus) && <option value={o.orderStatus}>{o.orderStatus}</option>}
                        {statuses.map((s) => <option key={s} value={s} className="bg-white text-gray-900">{s}</option>)}
                      </select>
                    ) : <span className="badge text-white text-xs px-2 py-1" style={{ background: stColor }}>{o.orderStatus}</span>}
                    {subStatus && <div className="text-[11px] text-gray-500 mt-0.5 max-w-[180px] truncate" title={subStatus}>{ip ? "📮 " : "🚚 "}{subStatus}</div>}
                    {trackCode && <div className="text-[11px] text-gray-400 font-mono">{trackCode}{o.courierName && !ip ? " · " + o.courierName : ""}</div>}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {o.leadOwner?.name ? (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-indigo-100 text-indigo-700 text-[10px] font-extrabold">{initials(o.leadOwner.name)}</span>
                        <span className="font-medium text-gray-800">{o.leadOwner.name}</span>
                      </span>
                    ) : <span className="text-gray-400">Unassigned</span>}
                    {o.dealer?.name && <div className="text-[11px] text-gray-400">Dealer: {o.dealer.name}</div>}
                    {o.zoneManager?.name && <div className="text-[11px] text-gray-400">ZM: {o.zoneManager.name}</div>}
                  </td>
                  <td className={"px-3 py-2 whitespace-nowrap " + followCls}>{o.followUpDate ? d(o.followUpDate) : "-"}</td>
                  <td className="px-3 py-2 whitespace-nowrap text-gray-500" title={oo.lastActivityAt ? dt(oo.lastActivityAt) : ""}>{relTime(oo.lastActivityAt)}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    {(() => {
                      const tags = typeof o.sourceTags === "string" ? (() => { try { return JSON.parse(o.sourceTags as any); } catch { return []; } })() : (o.sourceTags || []);
                      return Array.isArray(tags) && tags.length
                        ? <span className="flex flex-wrap gap-1">{tags.map((t: string) => <span key={t} className="badge text-white text-[10px] px-1.5" style={{ background: srcBg(t) }}>{t}</span>)}</span>
                        : <span className="badge text-white text-[10px] px-1.5" style={{ background: srcBg(o.source) }}>{o.source || "-"}</span>;
                    })()}
                  </td>
                  <td className="px-3 py-2 max-w-[180px] truncate text-gray-600" title={o.remark ?? ""}>{o.remark || "-"}</td>
                  <td className="px-3 py-2 whitespace-nowrap">
                    <div className="flex gap-1">
                      <a className="btn btn-ghost px-2 py-1 text-xs" href={"https://wa.me/91" + phone10} target="_blank" rel="noreferrer" title="WhatsApp">WA</a>
                      {can("orders.edit") && <button className="btn btn-ghost px-2 py-1 text-xs" onClick={() => router.push("/orders/" + o.id)}>Edit</button>}
                      <a className="btn btn-ghost px-2 py-1 text-xs" href={"/crm/invoice/" + o.id} target="_blank" rel="noreferrer" title="Invoice">Inv</a>
                      {(o.awbCode || ip) && <button className="btn btn-ghost px-2 py-1 text-xs" onClick={() => trackOne(o)} title="Tracking refresh">Track</button>}
                      {ip
                        ? <button className="btn btn-ghost px-2 py-1 text-xs" onClick={() => printLabels([oo])} title="India Post label print">📮 Label</button>
                        : o.awbCode && can("shiprocket.label") && <button className="btn btn-ghost px-2 py-1 text-xs" onClick={() => labelOne(o)} title="Courier label">Label</button>}
                      {can("shiprocket.book") && !o.awbCode && <button className="btn btn-primary px-2 py-1 text-xs" onClick={() => setBookOrder(o)}>&#128230; Book</button>}
                      {o.awbCode && can("shiprocket.track") && <button className="btn btn-ghost px-2 py-1 text-xs" onClick={() => setShipOrder(o)} title="Shipment details">&#128640;</button>}
                      {canDelete && <button className="btn btn-danger px-2 py-1 text-xs" onClick={() => delOne(o)}>Del</button>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="h-20 md:hidden" />
      {/* Pagination */}
      <div className="fixed bottom-0 left-0 right-0 z-40 bg-white border-t border-gray-200 shadow-[0_-2px_10px_rgba(0,0,0,0.08)] md:shadow-none md:static md:border-0 md:bg-transparent mt-0 md:mt-3 px-3 py-2 md:py-0 pb-[calc(0.5rem+env(safe-area-inset-bottom))] md:pb-0">
        <div className="flex items-center justify-between gap-2 text-sm flex-wrap">
          <span className="text-gray-600 whitespace-nowrap">Showing <b>{showingFrom}</b> to <b>{showingTo}</b> of <b>{total}</b></span>
          <div className="flex items-center gap-2 flex-wrap">
            <label className="inline-flex items-center gap-1 text-xs text-gray-500">Rows
              <select className="input w-20 py-1" value={limit} onChange={(e) => { setLimit(e.target.value); setPage(1); }}>
                <option value="10">10</option><option value="20">20</option><option value="50">50</option><option value="100">100</option>
              </select>
            </label>
            <button className="btn btn-ghost min-w-[4rem]" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page">&#8592; Prev</button>
            <span className="font-semibold text-gray-700 whitespace-nowrap">Page {data?.page ?? page} / {data?.totalPages ?? 1}</span>
            <form className="hidden md:flex items-center gap-1" onSubmit={(e) => { e.preventDefault(); const n = Number(jumpPage); const tp = data?.totalPages ?? 1; if (n >= 1 && n <= tp) { setPage(n); setJumpPage(""); } }}>
              <input type="number" min={1} max={data?.totalPages ?? 1} value={jumpPage} onChange={(e) => setJumpPage(e.target.value)} placeholder="Go to" className="input w-[4.5rem] text-xs py-1 px-2" />
              <button type="submit" className="btn btn-ghost text-xs py-1 px-2">Go</button>
            </form>
            <button className="btn btn-ghost min-w-[4rem]" disabled={page >= (data?.totalPages ?? 1)} onClick={() => setPage((p) => p + 1)} aria-label="Next page">Next &#8594;</button>
          </div>
        </div>
      </div>

      {importing && <SmartImport onClose={() => setImporting(false)} onDone={(m) => { setMsg(m); setImporting(false); refreshAll(); }} />}
      {bookOrder && <CourierSelectModal order={bookOrder} onClose={() => setBookOrder(null)} onConfirm={(courierId) => book(bookOrder, courierId)} />}
      {shipOrder && <ShipmentModal order={shipOrder} onClose={() => setShipOrder(null)} onRebook={(o) => { setShipOrder(null); setBookOrder(o); }} onAfter={() => refetch()} />}
      {bookResult && <BookingResultModal result={bookResult} onClose={() => setBookResult(null)} onRetry={() => { const o = bookResult.order; setBookResult(null); setBookOrder(o); }} onOpenOrder={() => { const id = bookResult.orderId; setBookResult(null); router.push("/orders/" + id); }} />}

      {assignPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => setAssignPreview(null)}>
          <div className="bg-white rounded-2xl shadow-xl max-w-md w-full p-5" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-lg font-bold text-gray-900 mb-1">{bAgent && bAgent !== "0" ? "Assign / Reassign Confirmation" : "Unassign Confirmation"}</h3>
            <p className="text-sm text-gray-500 mb-3">{bAgent && bAgent !== "0" ? ("Assigned To → " + (users.find((u) => String(u.id) === bAgent)?.name || ("#" + bAgent))) : "Remove assigned user from selected orders"}</p>
            <div className="grid grid-cols-3 gap-2 mb-3 text-center">
              <div className="rounded-xl bg-slate-50 p-3"><div className="text-2xl font-extrabold text-slate-800">{assignPreview.total}</div><div className="text-[11px] text-slate-500">Selected</div></div>
              <div className="rounded-xl bg-amber-50 p-3"><div className="text-2xl font-extrabold text-amber-700">{assignPreview.assigned}</div><div className="text-[11px] text-amber-600">Already Assigned</div></div>
              <div className="rounded-xl bg-emerald-50 p-3"><div className="text-2xl font-extrabold text-emerald-700">{assignPreview.unassigned}</div><div className="text-[11px] text-emerald-600">Unassigned</div></div>
            </div>
            {assignPreview.single && assignPreview.single.assigned && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 mb-3 text-sm">
                <div className="font-semibold text-amber-800">Order {assignPreview.single.orderCode} already assigned</div>
                <div className="text-amber-700">To: <b>{assignPreview.single.ownerName}</b></div>
                {assignPreview.single.assignDate && <div className="text-amber-700">On: {dt(assignPreview.single.assignDate)}</div>}
                <div className="mt-1 text-amber-800 font-medium">Reassign anyway?</div>
              </div>
            )}
            {!assignPreview.single && assignPreview.assigned > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-2 mb-3 max-h-40 overflow-auto text-xs">
                <div className="font-semibold text-amber-800 mb-1">{assignPreview.assigned} already assigned (will be reassigned):</div>
                {assignPreview.sample.map((s: any) => (<div key={s.id} className="flex justify-between text-amber-700"><span>{s.orderCode}</span><span>{s.ownerName}</span></div>))}
                {assignPreview.assigned > assignPreview.sample.length && <div className="text-amber-600 mt-1">+ {assignPreview.assigned - assignPreview.sample.length} more...</div>}
              </div>
            )}
            <div className="flex gap-2 justify-end">
              <button className="btn btn-ghost" onClick={() => setAssignPreview(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={confirmAssign}>{(assignPreview.assigned > 0 && bAgent && bAgent !== "0") ? "Reassign" : "Proceed"}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
