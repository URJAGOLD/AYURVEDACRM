"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/apiClient";

export default function MetaCapiPage() {
  const [s, setS] = useState<any>(null);
  const [token, setToken] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  async function load() {
    try {
      const d = await api.get("/api/meta-capi/settings");
      setS(d.settings);
    } catch (e: any) { setErr(e.message); }
  }
  useEffect(() => { load(); }, []);
  const set = (k: string, v: any) => setS((c: any) => ({ ...c, [k]: v }));

  async function save() {
    setSaving(true); setMsg(""); setErr("");
    try {
      const d = await api.put("/api/meta-capi/settings", {
        pixelId: s.pixelId, testEventCode: s.testEventCode, enabled: !!s.enabled,
        accessToken: token.trim() || undefined,
      });
      setS(d.settings); setToken("");
      setMsg("Meta Conversions API settings save ho gayi");
    } catch (e: any) { setErr(e.message); } finally { setSaving(false); }
  }

  async function testPurchase() {
    setTesting(true); setMsg(""); setErr("");
    try {
      const d = await api.post("/api/meta-capi/test");
      setMsg(d.message || "Test Purchase gaya");
    } catch (e: any) { setErr(e.message); } finally { setTesting(false); }
  }

  if (!s) return <div className="p-6 text-sm text-gray-500">{err || "Loading Meta Conversions API..."}</div>;

  return (
    <div className="p-6 space-y-5 max-w-3xl">
      <div>
        <Link href="/orders" className="inline-block rounded-lg bg-slate-900 text-white text-sm font-semibold px-4 py-2 mb-4">← Back to Manage Orders</Link>
        <h1 className="text-xl font-bold text-gray-900">Meta Conversions API</h1>
        <p className="text-sm text-gray-500">
          Order <b>Delivered / GPO Delivered</b> hone par Meta ko Purchase event jayega — dataset
          &lsquo;Rohtak Hospital Website&rsquo; (sirf main ad account Amrit wellness se juda hai).
        </p>
      </div>

      {msg && <div className="text-sm rounded-lg bg-green-50 border border-green-200 text-green-800 px-3 py-2">{msg}</div>}
      {err && <div className="text-sm rounded-lg bg-red-50 border border-red-200 text-red-700 px-3 py-2">{err}</div>}

      <div className={"rounded-xl border p-4 text-sm " + (s.ready && s.enabled ? "bg-green-50 border-green-200 text-green-800" : "bg-amber-50 border-amber-200 text-amber-800")}>
        <b>{s.ready && s.enabled ? "Purchase bhejna chalu hai" : s.ready ? "Settings ready hain, lekin enable nahi hai" : "Setup adhura hai"}</b>
        <p className="mt-1 text-xs">
          Pixel ID {s.pixelId ? "set hai" : "set nahi hai"} · Access Token {s.tokenSet ? `set hai (${s.tokenSource === "env" ? "env se" : "CRM settings se"})` : "set nahi hai"}
          {" · "}Test Event Code {s.testEventCode ? "set hai" : "set nahi hai (optional)"}
          {!s.encryptionReady && " · ⚠️ Server encryption key (APP_ENCRYPTION_KEY) set nahi hai — token yahan save nahi hoga, env me META_CAPI_ACCESS_TOKEN lagayein."}
        </p>
      </div>

      <div className="card p-5 space-y-4">
        <h2 className="font-bold text-gray-900">Settings</h2>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Pixel / Dataset ID</label>
          <input className="input w-full text-base py-3" inputMode="numeric" placeholder="Events Manager wala Dataset ID"
            value={s.pixelId || ""} onChange={(e) => set("pixelId", e.target.value.replace(/\D/g, ""))} />
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Conversions API Access Token</label>
          <input className="input w-full text-base py-3" type="password" autoComplete="new-password"
            placeholder={s.tokenSet ? "Token set hai — badalna hai to naya token yahan dalo, warna khaali chhodo" : "Events Manager se generate kiya token yahan dalo"}
            value={token} onChange={(e) => setToken(e.target.value)} />
          <p className="text-xs text-gray-500 mt-1">Token encrypted save hota hai aur kabhi wapas screen par nahi dikhta.</p>
        </div>
        <div>
          <label className="block text-sm font-medium text-gray-700 mb-1">Test Event Code (optional)</label>
          <input className="input w-full text-base py-3" placeholder="TEST12345 (Events Manager > Test Events se)"
            value={s.testEventCode || ""} onChange={(e) => set("testEventCode", e.target.value.trim())} />
          <p className="text-xs text-gray-500 mt-1">Test code laga hoga to events Test Events me dikhenge. Live chalane se pehle ise hata dena.</p>
        </div>
        <label className="flex items-center gap-3 text-sm font-medium text-gray-800">
          <input type="checkbox" className="h-5 w-5" checked={!!s.enabled} onChange={(e) => set("enabled", e.target.checked)} />
          Delivered par Purchase bhejo
        </label>
        <div className="flex flex-wrap gap-3 pt-1">
          <button onClick={save} disabled={saving} className="rounded-lg bg-blue-600 text-white font-semibold px-6 py-3 disabled:opacity-50">
            {saving ? "Save ho raha hai..." : "Save"}
          </button>
          <button onClick={testPurchase} disabled={testing} className="rounded-lg bg-slate-900 text-white font-semibold px-6 py-3 disabled:opacity-50">
            {testing ? "Test ja raha hai..." : "Test Purchase"}
          </button>
        </div>
      </div>

      <div className="card p-5 text-sm text-gray-600 space-y-1">
        <h2 className="font-bold text-gray-900">Chalu kaise karein</h2>
        <p>1. Meta Events Manager me &lsquo;Rohtak Hospital Website&rsquo; dataset kholo, Settings se Conversions API access token generate karo.</p>
        <p>2. Dataset ID aur token upar bhar ke Save karo, phir Test Purchase dabao.</p>
        <p>3. Test Events me Purchase &lsquo;Processed&rsquo; dikhe to Test Event Code hatao, enable tick karke dobara Save karo.</p>
      </div>
    </div>
  );
}
