"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { api } from "@/lib/apiClient";
import { useAuth } from "@/store/auth";

const EMPTY = { id: null as number | null, name: "", sku: "", icon: "", price: "", weightGrams: "", stock: "", lowStockThreshold: "10", active: true };

export default function InventoryPage() {
  const { can, user } = useAuth();
  const [products, setProducts] = useState<any[]>([]);
  const [movements, setMovements] = useState<any[]>([]);
  const [search, setSearch] = useState("");
  const [form, setForm] = useState<any>(EMPTY);
  const [showForm, setShowForm] = useState(false);
  const [adjust, setAdjust] = useState<{ id: number; change: string; reason: string } | null>(null);
  const [msg, setMsg] = useState(""); const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api.get("/api/products?all=1");
      setProducts(r.products || []); setMovements(r.movements || []);
    } catch (e: any) { setErr(e.message); }
  }, []);
  useEffect(() => { if (can("inventory.view")) load(); }, [load]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return products;
    return products.filter((p) => (p.name + " " + (p.sku || "")).toLowerCase().includes(q));
  }, [products, search]);
  const lowCount = products.filter((p) => p.active && p.stock <= p.lowStockThreshold).length;

  if (!can("inventory.view")) {
    return <div className="p-6"><div className="card p-6 text-center text-gray-600">🔒 Product Inventory sirf Super Admin ke liye hai. Aapke account ({user?.role}) ko iska access nahi hai.</div></div>;
  }
  const canManage = can("inventory.manage");
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));

  async function saveProduct() {
    setBusy(true); setErr(""); setMsg("");
    const payload = {
      name: form.name, sku: form.sku, icon: form.icon,
      price: Number(form.price) || 0, weightGrams: Number(form.weightGrams) || 0,
      stock: Number(form.stock) || 0, lowStockThreshold: Number(form.lowStockThreshold) || 0,
      active: !!form.active,
    };
    try {
      if (form.id) { await api.put("/api/products/" + form.id, payload); setMsg("Product update ho gaya: " + form.name); }
      else { await api.post("/api/products", payload); setMsg("Product add ho gaya: " + form.name); }
      setForm(EMPTY); setShowForm(false); await load();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  async function toggleActive(p: any) {
    try { await api.put("/api/products/" + p.id, { active: !p.active }); await load(); }
    catch (e: any) { setErr(e.message); }
  }
  async function remove(p: any) {
    if (!window.confirm("'" + p.name + "' delete karein? Agar ye kisi order me use hua hai to delete ki jagah inactive ho jayega.")) return;
    try {
      const r = await api.del("/api/products/" + p.id);
      setMsg(r.message || "Product delete ho gaya: " + p.name); await load();
    } catch (e: any) { setErr(e.message); }
  }
  async function saveAdjust() {
    if (!adjust) return;
    setBusy(true); setErr("");
    try {
      await api.post("/api/products/" + adjust.id + "/stock", { change: Number(adjust.change) || 0, reason: adjust.reason });
      setMsg("Stock adjust ho gaya."); setAdjust(null); await load();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  const fmtIST = (v: any) => v ? new Date(v).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: true }) : "-";

  return (
    <div className="w-full p-3 sm:p-4 xl:p-5 space-y-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">📦 Product Inventory</h1>
          <p className="text-sm text-gray-500">Super Admin catalogue — yahi products order form ke packet picker me dikhte hain. Order booked/dispatched hote hi stock apne aap kat jata hai, Cancel/RTO par wapas.</p>
        </div>
        {canManage && <button onClick={() => { setForm(EMPTY); setShowForm(!showForm); }} className="rounded-lg px-5 py-2.5 text-base font-semibold text-white shadow-sm hover:brightness-110 transition" style={{ background: "linear-gradient(135deg,#22c55e,#16a34a)" }}>{showForm ? "Band karein" : "+ Naya Product"}</button>}
      </div>

      <div className="flex flex-wrap gap-2 items-center">
        <input className="input !px-4 !py-2.5 !text-base w-72" placeholder="🔍 Product / SKU khojein…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <span className="badge bg-slate-100 text-slate-700 text-xs px-2.5 py-1">Kul {products.length} product</span>
        {lowCount > 0 && <span className="badge bg-red-100 text-red-700 text-xs px-2.5 py-1">⚠️ {lowCount} product low stock par</span>}
      </div>
      {msg && <div className="rounded-lg bg-emerald-50 text-emerald-800 px-3 py-2 text-sm font-semibold">{msg}</div>}
      {err && <div className="rounded-lg bg-red-50 text-red-700 px-3 py-2 text-sm">{err}</div>}

      {showForm && canManage && (
        <div className="card p-4">
          <div className="-mx-4 -mt-4 mb-3 px-4 py-3 rounded-t-xl text-white text-lg font-bold shadow-sm" style={{ background: "linear-gradient(135deg,#0E7A63,#0B5D4E)" }}>{form.id ? "Product Edit karein" : "Naya Product jodein"}</div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-2.5">
            <label className="block"><span className="label !text-sm !font-semibold">Naam *</span><input className="input !px-4 !py-3 !text-base w-full" value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Product ka naam" /></label>
            <label className="block"><span className="label !text-sm !font-semibold">SKU</span><input className="input !px-4 !py-3 !text-base w-full" value={form.sku} onChange={(e) => set("sku", e.target.value)} placeholder="Optional" /></label>
            <label className="block"><span className="label !text-sm !font-semibold">Icon (emoji)</span><input className="input !px-4 !py-3 !text-base w-full" value={form.icon} onChange={(e) => set("icon", e.target.value)} placeholder="📦" /></label>
            <label className="block"><span className="label !text-sm !font-semibold">Price (₹)</span><input type="number" className="input !px-4 !py-3 !text-base w-full" value={form.price} onChange={(e) => set("price", e.target.value)} /></label>
            <label className="block"><span className="label !text-sm !font-semibold">Weight (gram)</span><input type="number" className="input !px-4 !py-3 !text-base w-full" value={form.weightGrams} onChange={(e) => set("weightGrams", e.target.value)} placeholder="Packet weight ke liye" /></label>
            <label className="block"><span className="label !text-sm !font-semibold">{form.id ? "Stock (set karein)" : "Opening Stock"}</span><input type="number" className="input !px-4 !py-3 !text-base w-full" value={form.stock} onChange={(e) => set("stock", e.target.value)} /></label>
            <label className="block"><span className="label !text-sm !font-semibold">Low-stock alert (is se kam)</span><input type="number" className="input !px-4 !py-3 !text-base w-full" value={form.lowStockThreshold} onChange={(e) => set("lowStockThreshold", e.target.value)} /></label>
            <label className="flex items-center gap-2 pt-7 text-sm font-semibold text-gray-700"><input type="checkbox" className="h-5 w-5" checked={!!form.active} onChange={(e) => set("active", e.target.checked)} /> Active (picker me dikhe)</label>
          </div>
          <div className="mt-3 flex gap-2">
            <button disabled={busy || !form.name.trim()} onClick={saveProduct} className="rounded-lg px-5 py-2.5 text-base font-semibold text-white shadow-sm hover:brightness-110 transition disabled:opacity-50" style={{ background: "linear-gradient(135deg,#22c55e,#16a34a)" }}>{busy ? "Save ho raha hai..." : "Save Product"}</button>
            <button onClick={() => { setForm(EMPTY); setShowForm(false); }} className="rounded-lg px-4 py-2.5 text-base font-semibold bg-gray-100 text-gray-700 hover:bg-gray-200">Cancel</button>
          </div>
        </div>
      )}

      <div className="card p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead><tr className="bg-slate-800 text-white text-left">
              {["Product", "SKU", "Price", "Weight", "Stock", "Status", "Actions"].map((h) => <th key={h} className="px-3 py-2.5 font-semibold whitespace-nowrap">{h}</th>)}
            </tr></thead>
            <tbody>
              {visible.length === 0 && <tr><td colSpan={7} className="px-3 py-6 text-center text-gray-400">Koi product nahi mila. {canManage ? "“+ Naya Product” se pehla product jodein." : ""}</td></tr>}
              {visible.map((p) => {
                const low = p.active && p.stock <= p.lowStockThreshold;
                return (
                  <tr key={p.id} className={"border-t border-gray-100 " + (!p.active ? "opacity-50" : "")}>
                    <td className="px-3 py-2.5 font-semibold text-gray-900">{p.icon || "📦"} {p.name}</td>
                    <td className="px-3 py-2.5 text-gray-600">{p.sku || "-"}</td>
                    <td className="px-3 py-2.5">₹{Number(p.price) || 0}</td>
                    <td className="px-3 py-2.5">{p.weightGrams ? p.weightGrams + " g" : <span className="text-amber-600 font-semibold">weight bharein</span>}</td>
                    <td className="px-3 py-2.5">
                      <span className={"font-extrabold text-base " + (p.stock <= 0 ? "text-red-600" : low ? "text-amber-600" : "text-emerald-700")}>{p.stock}</span>
                      {low && <span className="ml-2 badge bg-red-100 text-red-700 text-[11px]">Low stock</span>}
                    </td>
                    <td className="px-3 py-2.5">{p.active ? <span className="badge bg-emerald-100 text-emerald-700 text-[11px]">Active</span> : <span className="badge bg-gray-200 text-gray-600 text-[11px]">Inactive</span>}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {canManage && <>
                        <button onClick={() => { setForm({ id: p.id, name: p.name, sku: p.sku || "", icon: p.icon || "", price: String(p.price ?? ""), weightGrams: String(p.weightGrams ?? ""), stock: String(p.stock ?? ""), lowStockThreshold: String(p.lowStockThreshold ?? 10), active: p.active }); setShowForm(true); window.scrollTo({ top: 0, behavior: "smooth" }); }} className="mr-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700">Edit</button>
                        <button onClick={() => setAdjust(adjust?.id === p.id ? null : { id: p.id, change: "", reason: "" })} className="mr-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-600">Stock +/-</button>
                        <button onClick={() => toggleActive(p)} className="mr-1.5 rounded-lg bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-200">{p.active ? "Inactive" : "Active"}</button>
                        <button onClick={() => remove(p)} className="rounded-lg bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-100">Delete</button>
                      </>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {adjust && canManage && (
          <div className="border-t border-amber-200 bg-amber-50 p-3 flex flex-wrap items-end gap-2">
            <label className="block"><span className="label !text-sm !font-semibold">Stock change (+ add / − kam)</span>
              <input type="number" className="input !px-4 !py-2.5 !text-base w-36" value={adjust.change} onChange={(e) => setAdjust({ ...adjust, change: e.target.value })} placeholder="+50 ya -5" /></label>
            <label className="block flex-1 min-w-52"><span className="label !text-sm !font-semibold">Reason</span>
              <input className="input !px-4 !py-2.5 !text-base w-full" value={adjust.reason} onChange={(e) => setAdjust({ ...adjust, reason: e.target.value })} placeholder="Naya stock aaya / damage / counting correction…" /></label>
            <button disabled={busy || !Number(adjust.change)} onClick={saveAdjust} className="rounded-lg px-4 py-2.5 text-sm font-semibold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50">Adjust karein</button>
            <button onClick={() => setAdjust(null)} className="rounded-lg px-4 py-2.5 text-sm font-semibold bg-gray-100 text-gray-700">Cancel</button>
          </div>
        )}
      </div>

      <div className="card p-4">
        <div className="-mx-4 -mt-4 mb-3 px-4 py-3 rounded-t-xl text-white text-lg font-bold shadow-sm" style={{ background: "linear-gradient(135deg,#334155,#64748b)" }}>📜 Stock History (recent)</div>
        {movements.length === 0 && <p className="text-sm text-gray-400">Abhi koi stock movement nahi hai.</p>}
        <div className="max-h-80 overflow-auto space-y-1.5">
          {movements.map((m) => (
            <div key={m.id} className="flex flex-wrap items-center gap-2 text-sm border-b border-gray-50 pb-1.5">
              <span className={"badge text-[11px] px-2 py-0.5 font-bold " + (m.change > 0 ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700")}>{m.change > 0 ? "+" : ""}{m.change}</span>
              <span className="font-semibold text-gray-800">{m.product?.name || "Product"}</span>
              <span className="text-gray-600">{m.reason}</span>
              {m.actorName && <span className="badge bg-violet-100 text-violet-700 text-[11px]">{m.actorName}</span>}
              <span className="ml-auto text-xs text-gray-400">{fmtIST(m.createdAt)}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
