"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api } from "@/lib/apiClient";
import { useAuth } from "@/store/auth";
import { useRouter } from "next/navigation";

// अधूरे ऑर्डर — abandoned-cart orders (original CRM section, ported 26 Dec 2026).
// Rows come from ingest with source "Abandoned Cart" and are hidden from
// Manage Orders; this view lists them for follow-up calling.
export default function AbandonedPage() {
  const { user } = useAuth();
  const router = useRouter();
  const isAdmin = user?.role === "SUPER_ADMIN" || user?.role === "MANAGER";
  useEffect(() => { if (user && !isAdmin) router.replace("/orders"); }, [user, isAdmin, router]);
  const [orders, setOrders] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    if (!isAdmin) return;
    api.get("/api/orders?source=" + encodeURIComponent("Abandoned Cart") + "&limit=200")
      .then((d) => { setOrders(d.orders || []); setTotal(d.total ?? (d.orders || []).length); })
      .catch((e: any) => setMsg(e.message));
  }, [isAdmin]);
  if (!isAdmin) return <div className="p-6 text-sm text-gray-500">Adhure order sirf Super Admin/Admin/Manager ke liye hain.</div>;
  return (
    <div className="p-6">
      <h1 className="text-xl font-bold text-gray-900">अधूरे ऑर्डर (Abandoned)</h1>
      <p className="text-sm text-gray-500 mb-4">Cart chhodne wale customers — follow-up call ke liye. Total: {total}</p>
      {msg && <div className="mb-3 text-sm rounded-lg bg-red-50 text-red-700 px-3 py-2">{msg}</div>}
      <div className="card overflow-auto">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-500 text-left"><tr>
            <th className="px-3 py-2">Date</th><th className="px-3 py-2">Customer</th><th className="px-3 py-2">Phone</th>
            <th className="px-3 py-2">Product</th><th className="px-3 py-2">Amount</th><th className="px-3 py-2">City / Pincode</th>
            <th className="px-3 py-2">Status</th><th className="px-3 py-2 text-right">Action</th>
          </tr></thead>
          <tbody>
            {orders.length === 0 && <tr><td className="px-3 py-3 text-gray-400" colSpan={8}>Abhi koi adhura order nahi hai.</td></tr>}
            {orders.map((o) => (
              <tr key={o.id} className="border-t border-gray-100">
                <td className="px-3 py-2 text-gray-500">{new Date(o.dateTime).toLocaleString("en-IN")}</td>
                <td className="px-3 py-2 font-medium">{o.customerName}</td>
                <td className="px-3 py-2">{o.contactNumber}</td>
                <td className="px-3 py-2">{o.productName}</td>
                <td className="px-3 py-2">Rs {o.totalAmount ?? o.price}</td>
                <td className="px-3 py-2">{o.city} {o.pincode}</td>
                <td className="px-3 py-2"><span className="badge bg-amber-100 text-amber-700">{o.orderStatus}</span></td>
                <td className="px-3 py-2 text-right">
                  <a className="btn btn-ghost px-2 py-1" href={"tel:" + o.contactNumber}>Call</a>
                  <Link className="btn btn-ghost px-2 py-1" href={"/orders?phone=" + encodeURIComponent(o.contactNumber)}>Orders</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
