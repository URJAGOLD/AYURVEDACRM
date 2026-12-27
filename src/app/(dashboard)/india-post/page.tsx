"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/apiClient";
import { useAuth } from "@/store/auth";
import { useRouter } from "next/navigation";

const WEBHOOK_URL = "https://crm.rohtakhospital.shop/api/india-post/webhook";
const STATUS_FILTERS = [
  "", "MANUAL_ALLOCATED", "MANUAL_BOOKED", "API_BOOKED", "API_FAILED", "CANCELLED",
  "Delivered", "Out for Delivery", "In Transit", "RTO", "GPO Done",
];

export default function IndiaPostPage() {
  const { user } = useAuth();
  const router = useRouter();
  const isAdmin = user?.role === "SUPER_ADMIN" || user?.role === "MANAGER";
  useEffect(() => { if (user && !isAdmin) router.replace("/orders"); }, [user, isAdmin, router]);
  const [config, setConfig] = useState<any>(null);
  const [stats, setStats] = useState<any>(null);
  const [apiStatus, setApiStatus] = useState<any>(null);
  const [bookings, setBookings] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [msg, setMsg] = useState("");
  const [saving, setSaving] = useState(false);

  async function loadBookings(q: string, status: string) {
    const params = new URLSearchParams();
    if (q.trim()) params.set("q", q.trim());
    if (status) params.set("status", status);
    const qs = params.toString();
    const b = await api.get("/api/india-post/bookings" + (qs ? "?" + qs : ""));
    setBookings(b.bookings || []);
    if (b.api) setApiStatus(b.api);
  }

  async function load() {
    try {
      const d = await api.get("/api/india-post/settings");
      setConfig(d.config); setStats(d.stats); setApiStatus(d.api);
      await loadBookings("", "");
    } catch (e: any) { setMsg(e.message); }
  }
  useEffect(() => { if (isAdmin) load(); }, [isAdmin]);
  // Server-side search/filter (debounced); client filter below keeps the
  // table instant while typing.
  useEffect(() => {
    if (!config) return;
    const t = setTimeout(() => { loadBookings(search, statusFilter).catch((e: any) => setMsg(e.message)); }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, statusFilter]);

  const q = search.trim().toLowerCase();
  const visibleBookings = bookings.filter((b) => {
    if (statusFilter && !(b.status === statusFilter || String(b.trackingStatus || "").toLowerCase().includes(statusFilter.toLowerCase()) || b.order?.orderStatus === statusFilter)) return false;
    if (!q) return true;
    return [b.barcode, b.order?.orderCode, String(b.orderId || ""), b.order?.customerName, b.order?.contactNumber]
      .some((v) => String(v || "").toLowerCase().includes(q));
  });
  const set = (k: string, v: any) => setConfig((c: any) => ({ ...c, [k]: v }));

  async function save() {
    setSaving(true); setMsg("");
    try {
      const d = await api.put("/api/india-post/settings", config);
      setConfig(d.config); setStats(d.stats); setApiStatus(d.api);
      setMsg("India Post settings save ho gayi");
    } catch (e: any) { setMsg(e.message); } finally { setSaving(false); }
  }

  if (!isAdmin) return <div className="p-6 text-sm text-gray-500">India Post section sirf Super Admin/Admin/Manager ke liye hai.</div>;
  if (!config) return <div className="p-6 text-sm text-gray-500">{msg || "Loading India Post..."}</div>;
  const canSettings = isAdmin;

  return (
    <div className="p-6 space-y-5">
      <div>
        <h1 className="text-xl font-bold text-gray-900">India Post</h1>
        <p className="text-sm text-gray-500">Speed Post / Business Parcel booking, barcode series aur defaults — original CRM jaisa.</p>
      </div>
      {msg && <div className="text-sm rounded-lg bg-brand-light text-brand-dark px-3 py-2">{msg}</div>}

      <div className={"rounded-xl border p-4 text-sm " + (apiStatus?.ready ? "bg-green-50 border-green-200 text-green-800" : "bg-amber-50 border-amber-200 text-amber-800")}>
        <b>{apiStatus?.ready ? "API booking chalu hai" : "Contract activation pending"}</b>
        <p className="mt-1">{config.activationNote}</p>
        <p className="mt-1 text-xs">
          API mode: <b>{apiStatus?.mode === "direct" ? "Direct (app.indiapost.gov.in)" : apiStatus?.mode === "gateway" ? "Gateway" : "Not configured"}</b>
          {" · "}Direct credentials {apiStatus?.directConfigured ? "set hain" : "set nahi hain (INDIA_POST_CUSTOMER_ID + INDIA_POST_PASSWORD)"}
          {" · "}Gateway key {apiStatus?.gatewayConfigured ? "set hai" : "set nahi hai (INDIA_POST_GATEWAY_KEY)"}
          {" · "}Account settings {apiStatus?.accountConfigured ? "complete hain" : "adhuri hain (Bulk Customer ID / Contract ID / Drop-off Office ID)"}
          {" · "}API {apiStatus?.enabled ? "enabled hai" : "enabled nahi hai (INDIA_POST_API_ENABLED)"}
          {" · "}Webhook secret {apiStatus?.webhookSecretSet ? "set hai" : "set nahi hai (INDIA_POST_WEBHOOK_SECRET)"}
          {" · "}Manual barcode booking abhi available hai — order kholkar India Post panel se book karein.
        </p>
        <div className="mt-3 rounded-lg bg-white/70 border border-gray-200 p-3">
          <div className="text-xs font-semibold">Tracking Webhook URL (India Post ko dein)</div>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <code className="text-xs break-all bg-gray-100 rounded px-2 py-1">{WEBHOOK_URL}</code>
            <button type="button" className="btn btn-ghost px-2 py-1 text-xs" onClick={() => { navigator.clipboard?.writeText(WEBHOOK_URL); setMsg("Webhook URL copy ho gaya"); }}>Copy URL</button>
          </div>
          <p className="mt-1 text-xs">
            Pehle Vercel env me <b>INDIA_POST_WEBHOOK_SECRET</b> set karein (long random value), phir India Post ko ye URL + wahi secret dein
            (secret x-webhook-secret header ya ?secret= me bhejna hai). Secret yahan kabhi show nahi hota.
            {apiStatus?.webhookSecretSet ? " Secret abhi set hai." : " Secret abhi set nahi hai — bina secret ke webhook open hai, jald set karein."}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[["Total barcodes", stats?.total ?? "-"], ["Used", stats?.used ?? "-"], ["Remaining", stats?.remaining ?? "-"], ["Next barcode", stats?.nextBarcode ?? "-"]].map(([label, value]) => (
          <div key={label} className="card p-4">
            <div className="text-xs text-gray-500">{label}</div>
            <div className="text-lg font-bold text-gray-900 break-all">{value}</div>
          </div>
        ))}
      </div>

      <div className="card p-5 space-y-4">
        <h2 className="font-bold text-gray-900">Barcode Series & Defaults</h2>
        <div className="grid md:grid-cols-3 gap-3">
          <F label="Barcode start"><input className="input" disabled={!canSettings} value={config.barcodeStart} onChange={(e) => set("barcodeStart", e.target.value.toUpperCase())} /></F>
          <F label="Barcode end"><input className="input" disabled={!canSettings} value={config.barcodeEnd} onChange={(e) => set("barcodeEnd", e.target.value.toUpperCase())} /></F>
          <F label="Next barcode"><input className="input" disabled={!canSettings} value={config.nextBarcode} onChange={(e) => set("nextBarcode", e.target.value.toUpperCase())} /></F>
          <F label="Pehle se used (offset)"><input className="input" type="number" disabled={!canSettings} value={config.usedOffset} onChange={(e) => set("usedOffset", Number(e.target.value))} /></F>
          <F label="Default service">
            <select className="input" disabled={!canSettings} value={config.defaultService} onChange={(e) => set("defaultService", e.target.value)}>
              <option>Speed Post</option><option>Business Parcel</option>
            </select>
          </F>
          <label className="flex items-center gap-2 text-sm pt-6"><input type="checkbox" disabled={!canSettings} checked={!!config.enabled} onChange={(e) => set("enabled", e.target.checked)} /> India Post enabled</label>
          <F label="Default weight (grams)"><input className="input" type="number" disabled={!canSettings} value={config.defaultWeightGrams} onChange={(e) => set("defaultWeightGrams", Number(e.target.value))} /></F>
          <F label="Length (cm)"><input className="input" type="number" disabled={!canSettings} value={config.defaultLengthCm} onChange={(e) => set("defaultLengthCm", Number(e.target.value))} /></F>
          <F label="Breadth (cm)"><input className="input" type="number" disabled={!canSettings} value={config.defaultBreadthCm} onChange={(e) => set("defaultBreadthCm", Number(e.target.value))} /></F>
          <F label="Height (cm)"><input className="input" type="number" disabled={!canSettings} value={config.defaultHeightCm} onChange={(e) => set("defaultHeightCm", Number(e.target.value))} /></F>
          <label className="flex items-center gap-2 text-sm pt-6"><input type="checkbox" disabled={!canSettings} checked={!!config.codEnabled} onChange={(e) => set("codEnabled", e.target.checked)} /> COD allowed</label>
        </div>

        <h2 className="font-bold text-gray-900 pt-2">Account Details</h2>
        <div className="grid md:grid-cols-4 gap-3">
          <F label="Bulk Customer ID"><input className="input" disabled={!canSettings} value={config.bulkCustomerId || ""} onChange={(e) => set("bulkCustomerId", e.target.value)} /></F>
          <F label="Contract ID"><input className="input" disabled={!canSettings} value={config.contractId || ""} onChange={(e) => set("contractId", e.target.value)} /></F>
          <F label="Drop-off Office ID"><input className="input" disabled={!canSettings} value={config.dropoffOfficeId || ""} onChange={(e) => set("dropoffOfficeId", e.target.value)} /></F>
          <F label="Drop-off Pincode"><input className="input" disabled={!canSettings} value={config.dropoffPincode || ""} onChange={(e) => set("dropoffPincode", e.target.value)} /></F>
        </div>
        <h2 className="font-bold text-gray-900 pt-2">Sender Details</h2>
        <div className="grid md:grid-cols-3 gap-3">
          <F label="Sender name"><input className="input" disabled={!canSettings} value={config.senderName} onChange={(e) => set("senderName", e.target.value)} /></F>
          <F label="Sender company"><input className="input" disabled={!canSettings} value={config.senderCompany || ""} onChange={(e) => set("senderCompany", e.target.value)} /></F>
          <F label="Sender phone"><input className="input" disabled={!canSettings} value={config.senderPhone} onChange={(e) => set("senderPhone", e.target.value)} /></F>
          <F label="Sender email"><input className="input" disabled={!canSettings} value={config.senderEmail} onChange={(e) => set("senderEmail", e.target.value)} /></F>
          <div className="md:col-span-3"><F label="Sender address"><textarea className="input" rows={2} disabled={!canSettings} value={config.senderAddress} onChange={(e) => set("senderAddress", e.target.value)} /></F></div>
          <div className="md:col-span-3"><F label="Sender address line 2 (optional)"><input className="input" disabled={!canSettings} value={config.senderAddress2 || ""} onChange={(e) => set("senderAddress2", e.target.value)} /></F></div>
          <F label="City"><input className="input" disabled={!canSettings} value={config.senderCity} onChange={(e) => set("senderCity", e.target.value)} /></F>
          <F label="State"><input className="input" disabled={!canSettings} value={config.senderState} onChange={(e) => set("senderState", e.target.value)} /></F>
          <F label="Pincode"><input className="input" disabled={!canSettings} value={config.senderPincode} onChange={(e) => set("senderPincode", e.target.value)} /></F>
        </div>
        <F label="Activation note"><textarea className="input" rows={2} disabled={!canSettings} value={config.activationNote} onChange={(e) => set("activationNote", e.target.value)} /></F>
        {canSettings && <button className="btn btn-primary" disabled={saving} onClick={save}>{saving ? "Saving..." : "Save India Post Settings"}</button>}
      </div>

      <div className="card overflow-auto">
        <div className="px-4 py-3 flex flex-wrap items-center gap-3">
          <div className="font-bold text-gray-900">India Post Bookings</div>
          <input
            className="input max-w-xs"
            placeholder="Search barcode / mobile / order id / name"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select className="input max-w-[220px]" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            {STATUS_FILTERS.map((s) => (
              <option key={s || "all"} value={s}>{s || "All statuses"}</option>
            ))}
          </select>
          <span className="text-xs text-gray-400">{visibleBookings.length} booking{visibleBookings.length === 1 ? "" : "s"}</span>
        </div>
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-500 text-left"><tr>
            <th className="px-3 py-2">Barcode</th><th className="px-3 py-2">Order</th><th className="px-3 py-2">Customer / Mobile</th>
            <th className="px-3 py-2">Booking Status</th><th className="px-3 py-2">Tracking Status</th>
            <th className="px-3 py-2">Current Location</th><th className="px-3 py-2">Last Update</th>
          </tr></thead>
          <tbody>
            {visibleBookings.length === 0 && (
              <tr><td className="px-3 py-3 text-gray-400" colSpan={7}>
                {search || statusFilter
                  ? "Is search/filter me koi booking nahi mili."
                  : "Abhi koi India Post booking nahi hai. Order kholkar India Post panel se pehli booking karein."}
              </td></tr>
            )}
            {visibleBookings.map((b) => (
              <tr key={b.id} className="border-t border-gray-100">
                <td className="px-3 py-2 font-mono font-medium">{b.barcode}</td>
                <td className="px-3 py-2">{b.order?.orderCode}<div className="text-[11px] text-gray-400">{b.order?.orderStatus}</div></td>
                <td className="px-3 py-2">
                  {b.order?.customerName}
                  <div className="text-[11px] text-gray-400">{b.order?.contactNumber} · {b.order?.city} {b.order?.pincode}</div>
                </td>
                <td className="px-3 py-2">
                  <span className="badge bg-brand-light text-brand-dark">{b.status}</span>
                  <div className="text-[11px] text-gray-400 mt-0.5">{b.service} · {b.mode}</div>
                </td>
                <td className="px-3 py-2">{b.trackingStatus || <span className="text-gray-400">—</span>}</td>
                <td className="px-3 py-2">{b.currentLocation || <span className="text-gray-400">—</span>}</td>
                <td className="px-3 py-2 text-gray-500">
                  {b.lastTrackingAt
                    ? new Date(b.lastTrackingAt).toLocaleString("en-IN")
                    : <span title="Booking date">{new Date(b.createdAt).toLocaleString("en-IN")}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
function F({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><label className="label">{label}</label>{children}</div>;
}
