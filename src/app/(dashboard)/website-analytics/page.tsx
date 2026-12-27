"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/apiClient";
import { useAuth } from "@/store/auth";
import { useRouter } from "next/navigation";

// Website Analytics — rohtakhospital.shop (27 Dec 2026).
// Kitne visitors aaye, kitno ne form bhara (submit kiya ho ya nahi),
// kitno ne order kiya. Partial leads par call/WhatsApp follow-up.
// Sirf Super Admin / Manager.
export default function WebsiteAnalyticsPage() {
  const { user } = useAuth();
  const router = useRouter();
  const isAdmin = user?.role === "SUPER_ADMIN" || user?.role === "MANAGER";
  useEffect(() => { if (user && !isAdmin) router.replace("/orders"); }, [user, isAdmin, router]);
  const [data, setData] = useState<any>(null);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    if (!isAdmin) return;
    api.get("/api/website-analytics").then(setData).catch((e: any) => setMsg(e.message));
  }, [isAdmin]);
  if (!isAdmin) return <div className="p-6 text-sm text-gray-500">Website analytics sirf Super Admin/Admin/Manager ke liye hai.</div>;

  const Card = ({ title, s }: { title: string; s: any }) => (
    <div className="card p-4">
      <div className="font-bold text-gray-900 mb-3">{title}</div>
      {!s ? <div className="text-gray-400">Load ho raha hai…</div> : (
        <div className="grid grid-cols-2 gap-3 text-center">
          <div><div className="text-2xl font-extrabold">{s.visitors}</div><div className="text-xs text-gray-500">Visitors aaye</div></div>
          <div><div className="text-2xl font-extrabold">{s.formStart}</div><div className="text-xs text-gray-500">Form bharna shuru kiya</div></div>
          <div><div className="text-2xl font-extrabold">{s.formFill}</div><div className="text-xs text-gray-500">Data bhara (adhura bhi)</div></div>
          <div><div className="text-2xl font-extrabold text-emerald-700">{s.orders}</div><div className="text-xs text-gray-500">Order kiya</div></div>
          <div><div className="text-lg font-bold">{s.formFillPct}%</div><div className="text-xs text-gray-500">Visitor → Data bhara</div></div>
          <div><div className="text-lg font-bold text-emerald-700">{s.conversionPct}%</div><div className="text-xs text-gray-500">Visitor → Order</div></div>
        </div>
      )}
    </div>
  );

  const leads = data?.leads || [];
  return (
    <div className="p-6">
      <h1 className="text-xl font-bold text-gray-900">Website Analytics — rohtakhospital.shop</h1>
      <p className="text-sm text-gray-500 mb-4">Visitors, form bharne wale aur order karne wale. Adhura form bhar ke chhodne wale bhi neeche dikhte hain — unhe call karke order confirm karo.</p>
      {msg && <div className="mb-3 text-sm rounded-lg bg-red-50 text-red-700 px-3 py-2">{msg}</div>}
      <div className="grid md:grid-cols-3 gap-4 mb-6">
        <Card title="Aaj" s={data?.today} />
        <Card title="Pichhle 7 din" s={data?.last7} />
        <Card title="Pichhle 30 din" s={data?.last30} />
      </div>

      <h2 className="font-bold text-gray-900 mb-2">Form bharne wale (partial leads) — {leads.length}</h2>
      <div className="card overflow-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-500 text-left"><tr>
            <th className="px-3 py-2">Samay</th><th className="px-3 py-2">Naam</th><th className="px-3 py-2">Mobile</th>
            <th className="px-3 py-2">Pata / Pincode</th><th className="px-3 py-2">Pack</th><th className="px-3 py-2">Order hua?</th>
            <th className="px-3 py-2 text-right">Follow-up</th>
          </tr></thead>
          <tbody>
            {leads.length === 0 && <tr><td className="px-3 py-3 text-gray-400" colSpan={7}>Abhi koi partial lead nahi hai. Website par form bharte hi yahan dikhega.</td></tr>}
            {leads.map((l: any) => (
              <tr key={l.id} className="border-t border-gray-100">
                <td className="px-3 py-2 text-gray-500 whitespace-nowrap">{new Date(l.updatedAt).toLocaleString("en-IN")}</td>
                <td className="px-3 py-2 font-medium">{l.name || "—"}</td>
                <td className="px-3 py-2">{l.mobile || "—"}</td>
                <td className="px-3 py-2">{l.address || "—"} {l.pincode || ""}</td>
                <td className="px-3 py-2">{l.pack ? `${l.pack} pack · ₹${l.amount ?? ""}` : "—"}</td>
                <td className="px-3 py-2">{l.converted
                  ? <span className="badge bg-emerald-100 text-emerald-700">Order ho gaya ✓</span>
                  : <span className="badge bg-amber-100 text-amber-700">Adhura chhoda</span>}</td>
                <td className="px-3 py-2 text-right whitespace-nowrap">
                  {l.mobile && l.mobile.length >= 10 && <>
                    <a className="btn btn-ghost px-2 py-1" href={"tel:+91" + l.mobile}>Call</a>
                    <a className="btn btn-ghost px-2 py-1" href={"https://wa.me/91" + l.mobile} target="_blank" rel="noreferrer">WhatsApp</a>
                  </>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
