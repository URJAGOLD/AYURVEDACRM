"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/apiClient";
import { useAuth } from "@/store/auth";

export default function IndiaPostPage() {
  const { can } = useAuth();
  const [config, setConfig] = useState<any>(null);
  const [stats, setStats] = useState<any>(null);
  const [apiStatus, setApiStatus] = useState<any>(null);
  const [bookings, setBookings] = useState<any[]>([]);
  const [msg, setMsg] = useState("");
  const [saving, setSaving] = useState(false);

  async function load() {
    try {
      const d = await api.get("/api/india-post/settings");
      setConfig(d.config); setStats(d.stats); setApiStatus(d.api);
      const b = await api.get("/api/india-post/bookings");
      setBookings(b.bookings || []);
    } catch (e: any) { setMsg(e.message); }
  }
  useEffect(() => { load(); }, []);
  const set = (k: string, v: any) => setConfig((c: any) => ({ ...c, [k]: v }));

  async function save() {
    setSaving(true); setMsg("");
    try {
      const d = await api.put("/api/india-post/settings", config);
      setConfig(d.config); setStats(d.stats); setApiStatus(d.api);
      setMsg("India Post settings save ho gayi");
    } catch (e: any) { setMsg(e.message); } finally { setSaving(false); }
  }

  if (!config) return <div className="p-6 text-sm text-gray-500">{msg || "Loading India Post..."}</div>;
  const canSettings = can("indiapost.settings");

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
          Gateway key env me {apiStatus?.hasGatewayKey ? "set hai" : "set nahi hai (INDIA_POST_GATEWAY_KEY)"} · Account settings {apiStatus?.accountConfigured ? "complete hain" : "adhuri hain (Bulk Customer ID / Contract ID / Drop-off Office ID)"}
          {" · "}API {apiStatus?.enabled ? "enabled hai" : "enabled nahi hai (INDIA_POST_API_ENABLED)"}
          {" · "}Manual barcode booking abhi available hai — order kholkar India Post panel se book karein.
        </p>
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
        <div className="px-4 py-3 font-bold text-gray-900">Recent India Post Bookings</div>
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-500 text-left"><tr>
            <th className="px-3 py-2">Barcode</th><th className="px-3 py-2">Order</th><th className="px-3 py-2">Customer</th>
            <th className="px-3 py-2">Service</th><th className="px-3 py-2">Mode</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Date</th>
          </tr></thead>
          <tbody>
            {bookings.length === 0 && <tr><td className="px-3 py-3 text-gray-400" colSpan={7}>Abhi koi India Post booking nahi hai. Order kholkar India Post panel se pehli booking karein.</td></tr>}
            {bookings.map((b) => (
              <tr key={b.id} className="border-t border-gray-100">
                <td className="px-3 py-2 font-mono font-medium">{b.barcode}</td>
                <td className="px-3 py-2">{b.order?.orderCode}</td>
                <td className="px-3 py-2">{b.order?.customerName} · {b.order?.city} {b.order?.pincode}</td>
                <td className="px-3 py-2">{b.service}</td>
                <td className="px-3 py-2">{b.mode}</td>
                <td className="px-3 py-2"><span className="badge bg-brand-light text-brand-dark">{b.status}</span></td>
                <td className="px-3 py-2 text-gray-500">{new Date(b.createdAt).toLocaleString("en-IN")}</td>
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
