"use client";
import { useEffect, useState } from "react";
import { api } from "@/lib/apiClient";
import type { Order } from "@/types";

function parseTags(v: any): string[] {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") try { return JSON.parse(v); } catch { return []; }
  return [];
}

interface Props {
  order: Order | null;
  statuses: string[];
  sources: { id: number; name: string }[];
  onClose: () => void;
  onSaved: () => void;
}

const SRC_CHIP: Record<string, string> = {
  "Orders": "bg-green-100 text-green-700",
  "WhatsApp": "bg-emerald-100 text-emerald-700",
  "Abandoned Cart": "bg-amber-100 text-amber-700",
  "Discount Lead": "bg-purple-100 text-purple-700",
};

export function OrderDrawer({ order, statuses, sources, onClose, onSaved }: Props) {
  const isEdit = !!order;
  const [form, setForm] = useState<any>({
    customerName: "", contactNumber: "", productName: "Max X7", quantity: 1, price: 999,
    address: "", city: "", pincode: "", source: "Calling", paymentStatus: "Pending", orderStatus: "New", remark: "",
  });
  const [states, setStates] = useState<{ id: number; name: string }[]>([]);
  const [districts, setDistricts] = useState<{ id: number; name: string }[]>([]);
  const [districtText, setDistrictText] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [hist, setHist] = useState<any[]>([]);
  const [pinMsg, setPinMsg] = useState("");
  const [err, setErr] = useState(""); const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get("/api/masters/states").then((d) => setStates(d.states)).catch(() => {});
    if (order) {
      setForm({
        customerName: order.customerName, contactNumber: order.contactNumber, email: order.email ?? "",
        productName: order.productName, quantity: order.quantity, price: Number(order.price),
        address: order.address, city: order.city, stateId: order.stateId ?? "", districtId: order.districtId ?? "",
        pincode: order.pincode, source: order.source, paymentStatus: order.paymentStatus, orderStatus: order.orderStatus, remark: order.remark ?? "",
      });
      setTags(parseTags(order.sourceTags).length ? parseTags(order.sourceTags) : (order.source ? [order.source] : []));
      setDistrictText(order.district?.name || "");
      api.get("/api/orders/" + order.id).then((d) => {
        setHist(d.order?.history ?? []);
        const t = parseTags(d.order?.sourceTags);
        if (t.length) setTags(t);
      }).catch(() => {});
    }
  }, [order]);

  useEffect(() => { if (form.stateId) api.get("/api/masters/states/" + form.stateId + "/districts").then((d) => setDistricts(d.districts)).catch(() => setDistricts([])); }, [form.stateId]);
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));

  async function onPincode(v: string) {
    set("pincode", v); setPinMsg("");
    const pin = v.replace(/\D/g, "");
    if (pin.length !== 6) return;
    setPinMsg("Pincode check ho raha hai...");
    try {
      const d = await api.get("/api/pincode/" + pin);
      if (d.found) {
        // City = district (same as OrderForm), place is only a fallback.
        const city = d.district || d.place || "";
        if (city) set("city", city);
        if (d.district) setDistrictText(d.district);
        const st = states.find((s) => s.name.toLowerCase() === String(d.state || "").toLowerCase());
        if (st) {
          set("stateId", String(st.id));
          if (d.district) {
            const dr = await api.get("/api/masters/states/" + st.id + "/districts").catch(() => ({ districts: [] }));
            const dist = (dr.districts || []).find((x: any) => String(x.name).toLowerCase() === String(d.district).toLowerCase());
            if (dist) set("districtId", String(dist.id));
          }
        }
        setPinMsg("Pincode mil gaya: " + [city, d.district, d.state].filter(Boolean).join(", "));
      } else {
        setPinMsg("Pincode directory me nahi mila — city/state manually bharein");
      }
    } catch {
      setPinMsg("Pincode check nahi ho paya — city/state manually bharein");
    }
  }

  async function save() {
    setErr(""); setSaving(true);
    try {
      let resolvedDistrictId: any = form.districtId;
      if (districtText.trim() && form.stateId) {
        try {
          const dr = await api.post("/api/masters/districts/resolve", { stateId: Number(form.stateId), name: districtText.trim() });
          resolvedDistrictId = dr.district.id;
        } catch (e: any) { setErr(e.message || "Could not save district"); setSaving(false); return; }
      } else if (!districtText.trim()) {
        resolvedDistrictId = "";
      }
      const payload = { ...form, districtId: resolvedDistrictId };
      if (isEdit) await api.put("/api/orders/" + order!.id, payload);
      else { const r = await api.post("/api/orders", payload); if (r.duplicateWarning) alert("Warning: " + r.duplicateWarning); }
      onSaved();
    } catch (e: any) { setErr(e.message); } finally { setSaving(false); }
  }

  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="relative w-full max-w-md bg-white h-full shadow-xl overflow-auto">
        <div className="px-5 py-4 border-b flex items-center justify-between sticky top-0 bg-white z-10">
          <h2 className="font-bold text-gray-900">{isEdit ? ("Edit " + order!.orderCode) : "New Order"}</h2>
          <button className="text-gray-400 hover:text-gray-700" onClick={onClose}>X</button>
        </div>
        <div className="p-5 space-y-3">
          {tags.length > 0 && (
            <div>
              <label className="label">Sources</label>
              <div className="flex flex-wrap gap-1">
                {tags.map((t) => <span key={t} className={"badge text-[11px] " + (SRC_CHIP[t] ?? "bg-gray-100 text-gray-700")}>{t}</span>)}
              </div>
            </div>
          )}
          <F label="Customer Name"><input className="input" value={form.customerName} onChange={(e) => set("customerName", e.target.value)} /></F>
          <F label="Contact Number"><input className="input" value={form.contactNumber} onChange={(e) => set("contactNumber", e.target.value)} placeholder="10 digits" /></F>
          <div className="grid grid-cols-2 gap-3">
            <F label="Product"><input className="input" value={form.productName} onChange={(e) => set("productName", e.target.value)} /></F>
            <F label="Qty"><input className="input" type="number" value={form.quantity} onChange={(e) => set("quantity", e.target.value)} /></F>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <F label="Price"><input className="input" type="number" value={form.price} onChange={(e) => set("price", e.target.value)} /></F>
            <F label="Payment"><select className="input" value={form.paymentStatus} onChange={(e) => set("paymentStatus", e.target.value)}><option>Pending</option><option>Completed</option></select></F>
          </div>
          <F label="Address"><textarea className="input" rows={2} value={form.address} onChange={(e) => set("address", e.target.value)} /></F>
          <div className="grid grid-cols-2 gap-3">
            <F label="City"><input className="input" value={form.city} onChange={(e) => set("city", e.target.value)} /></F>
            <div>
              <label className="label">Pincode</label>
              <input className="input" value={form.pincode} onChange={(e) => onPincode(e.target.value)} placeholder="6 digits" />
              {pinMsg && <p className={"text-[10px] mt-0.5 " + (pinMsg.includes("nahi") ? "text-red-600" : pinMsg.includes("check ho raha") ? "text-gray-400" : "text-emerald-600")}>{pinMsg}</p>}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <F label="State"><select className="input" value={form.stateId} onChange={(e) => { set("stateId", e.target.value); set("districtId", ""); setDistrictText(""); }}><option value="">-</option>{states.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></F>
            <F label="District"><input className="input" list="district-options-drawer" placeholder="Type district name" value={districtText} onChange={(e) => { setDistrictText(e.target.value); set("districtId", ""); }} /><datalist id="district-options-drawer">{districts.map((d) => <option key={d.id} value={d.name} />)}</datalist></F>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <F label="Source"><select className="input" value={form.source} onChange={(e) => set("source", e.target.value)}>{sources.map((s) => <option key={s.id} value={s.name}>{s.name}</option>)}</select></F>
            <F label="Status"><select className="input" value={form.orderStatus} onChange={(e) => set("orderStatus", e.target.value)}>{statuses.map((s) => <option key={s} value={s}>{s}</option>)}</select></F>
          </div>
          <F label="Remark"><textarea className="input" rows={2} value={form.remark} onChange={(e) => set("remark", e.target.value)} /></F>
          {err && <p className="text-sm text-red-600">{err}</p>}
          <div className="flex gap-2 pt-2">
            <button className="btn btn-ghost flex-1" onClick={onClose}>Cancel</button>
            <button className="btn btn-primary flex-1" disabled={saving} onClick={save}>{saving ? "Saving..." : "Save"}</button>
          </div>

          {isEdit && (
            <IndiaPostPanel
              orderId={order!.id}
              orderCode={order!.orderCode}
              receiver={{
                name: form.customerName || order!.customerName,
                address: form.address || order!.address,
                city: form.city || order!.city,
                pincode: form.pincode || order!.pincode,
                mobile: form.contactNumber || order!.contactNumber,
              }}
              suggestedCod={Math.max(0, (Number(order!.totalAmount ?? order!.price) || 0) - (Number(order!.onlinePaid) || 0))}
            />
          )}

          {isEdit && (
            <div className="pt-3 border-t">
              <label className="label">Lead Timeline</label>
              <div className="border rounded-lg divide-y max-h-64 overflow-auto bg-gray-50">
                {hist.length === 0 && <p className="text-xs text-gray-400 p-3">No timeline yet</p>}
                {hist.map((h: any) => (
                  <div key={h.id} className="p-2 text-xs">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium text-gray-800">{h.status}</span>
                      <span className="text-gray-400 shrink-0">{new Date(h.createdAt).toLocaleString("en-IN")}</span>
                    </div>
                    {h.remark && <p className="text-gray-600 mt-0.5 break-words">{h.remark}</p>}
                    {(h.addedBy?.name || h.addedByName) && <p className="text-[10px] text-gray-400 mt-0.5">by {h.addedBy?.name || h.addedByName}</p>}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
function F({ label, children }: { label: string; children: React.ReactNode }) {
  return <div><label className="label">{label}</label>{children}</div>;
}
function IndiaPostPanel({ orderId, orderCode, receiver, suggestedCod }: {
  orderId: number;
  orderCode: string;
  receiver: { name: string; address: string; city: string; pincode: string; mobile: string };
  suggestedCod: number;
}) {
  const [booking, setBooking] = useState<any>(null);
  const [sender, setSender] = useState<any>(null);
  const [loaded, setLoaded] = useState(false);
  const [form, setForm] = useState({ service: "Speed Post", weightGrams: 500, lengthCm: 20, breadthCm: 15, heightCm: 10, codAmount: suggestedCod });
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  useEffect(() => {
    api.get("/api/india-post/bookings?orderId=" + orderId)
      .then((d) => setBooking(d.booking))
      .catch(() => {})
      .finally(() => setLoaded(true));
    api.get("/api/india-post/settings").then((d) => {
      if (d.config) {
        setSender(d.config);
        setForm((f) => ({ ...f, service: d.config.defaultService, weightGrams: d.config.defaultWeightGrams, lengthCm: d.config.defaultLengthCm, breadthCm: d.config.defaultBreadthCm, heightCm: d.config.defaultHeightCm }));
      }
    }).catch(() => {});
  }, [orderId]);
  async function book(mode: string) {
    setBusy(mode); setMsg("");
    try {
      const r = await api.post("/api/india-post/bookings", { orderId, mode, ...form });
      setBooking(r.booking);
      setMsg("India Post barcode: " + r.booking.barcode + " (" + r.booking.status + ")");
    } catch (e: any) { setMsg(e.message); } finally { setBusy(""); }
  }
  if (!loaded) return null;
  return (
    <div className="pt-3 border-t">
      <label className="label">India Post</label>
      {booking && booking.status !== "CANCELLED" ? (
        <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-sm">
          <div className="font-mono font-bold">{booking.barcode}</div>
          <div className="text-xs text-gray-600">{booking.service} · {booking.mode} · {booking.status} · {booking.weightGrams}g · {booking.lengthCm}x{booking.breadthCm}x{booking.heightCm}cm{booking.codAmount ? " · COD Rs " + booking.codAmount : ""}</div>
          {booking.note && <p className="text-xs text-gray-500 mt-1">{booking.note}</p>}
          <div className="text-xs mt-2 space-y-0.5">
            <div>Current status: <b>{booking.trackingStatus || booking.status}</b></div>
            {booking.currentLocation && <div>Current location: {booking.currentLocation}</div>}
            {booking.lastTrackingAt && <div className="text-gray-500">Last update: {new Date(booking.lastTrackingAt).toLocaleString("en-IN")}</div>}
          </div>
          {Array.isArray(booking.trackingEvents) && booking.trackingEvents.length > 0 && (
            <div className="mt-2 border border-amber-200 rounded-lg bg-white/70 divide-y max-h-48 overflow-auto">
              {booking.trackingEvents.map((ev: any) => (
                <div key={ev.id} className="px-2 py-1.5 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="font-medium text-gray-800">{ev.status}</span>
                    <span className="text-gray-400 shrink-0">{new Date(ev.eventAt).toLocaleString("en-IN")}</span>
                  </div>
                  {ev.location && <div className="text-gray-500">{ev.location}</div>}
                  {ev.remarks && <div className="text-gray-400">{ev.remarks}</div>}
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2 mt-2">
            {booking.status === "MANUAL_ALLOCATED" && (
              <button className="btn btn-primary px-2 py-1 text-xs" disabled={!!busy} onClick={async () => {
                setBusy("manual-booked"); setMsg("");
                try { const r = await api.patch ? await api.patch("/api/india-post/bookings", { orderId, action: "manual-booked" }) : null; if (r) { setBooking(r.booking); setMsg("Manual booking complete, order GPO Done"); } }
                catch (e: any) { setMsg(e.message); } finally { setBusy(""); }
              }}>{busy === "manual-booked" ? "..." : "Manual Booking Ho Gayi (GPO Done)"}</button>
            )}
            <button className="btn btn-ghost px-2 py-1 text-xs" disabled={!!busy} onClick={async () => {
              setBusy("track"); setMsg("");
              try {
                const r = await api.patch("/api/india-post/bookings", { orderId, action: "track" });
                if (r.booking) setBooking(r.booking);
                setMsg(r.warning || ("Tracking refresh ho gaya" + (r.newEvents ? " (" + r.newEvents + " new event" + (r.newEvents === 1 ? "" : "s") + ")" : " (koi naya event nahi)")));
              }
              catch (e: any) { setMsg(e.message); } finally { setBusy(""); }
            }}>{busy === "track" ? "..." : "Track Refresh"}</button>
            <button className="btn btn-ghost px-2 py-1 text-xs" disabled={!!busy} onClick={() => {
              const okPrint = openIndiaPostLabel(booking, sender, receiver, orderCode);
              if (!okPrint) setMsg("Label window open nahi hua — browser popup allow karein");
            }}>Label Print</button>
          </div>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <select className="input" value={form.service} onChange={(e) => setForm({ ...form, service: e.target.value })}>
              <option>Speed Post</option><option>Business Parcel</option>
            </select>
            <input className="input" type="number" title="Weight (grams)" value={form.weightGrams} onChange={(e) => setForm({ ...form, weightGrams: Number(e.target.value) })} />
            <input className="input" type="number" title="COD amount (Rs)" placeholder="COD Rs" value={form.codAmount || ""} onChange={(e) => setForm({ ...form, codAmount: Number(e.target.value) })} />
            <div className="flex gap-1">
              <input className="input px-1" type="number" title="Length cm" value={form.lengthCm} onChange={(e) => setForm({ ...form, lengthCm: Number(e.target.value) })} />
              <input className="input px-1" type="number" title="Breadth cm" value={form.breadthCm} onChange={(e) => setForm({ ...form, breadthCm: Number(e.target.value) })} />
              <input className="input px-1" type="number" title="Height cm" value={form.heightCm} onChange={(e) => setForm({ ...form, heightCm: Number(e.target.value) })} />
            </div>
          </div>
          <div className="flex gap-2">
            <button className="btn btn-primary flex-1" disabled={!!busy} onClick={() => book("manual")}>{busy === "manual" ? "Booking..." : "Book India Post (Manual Barcode)"}</button>
            <button className="btn btn-ghost" disabled={!!busy} onClick={() => book("api")}>{busy === "api" ? "..." : "API Booking"}</button>
          </div>
          <p className="text-[11px] text-gray-400">Weight grams me, size cm me (L x B x H). API booking contract activation ke baad chalegi; manual barcode abhi milega.</p>
        </div>
      )}
      {msg && <p className="text-xs mt-2 text-brand-dark">{msg}</p>}
    </div>
  );
}

// ---- Printable India Post label (Code39 SVG barcode, no dependency) ----
// Code39: each character is 9 elements (5 bars, 4 spaces), 3 of them wide.
// Pattern string below: 1 = wide element, 0 = narrow, starting with a bar.
const CODE39: Record<string, string> = {
  "0": "000110100", "1": "100100001", "2": "001100001", "3": "101100000", "4": "000110001",
  "5": "100110000", "6": "001110000", "7": "000100101", "8": "100100100", "9": "001100100",
  A: "100001001", B: "001001001", C: "101001000", D: "000011001", E: "100011000",
  F: "001011000", G: "000001101", H: "100001100", I: "001001100", J: "000011100",
  K: "100000011", L: "001000011", M: "101000010", N: "000010011", O: "100010010",
  P: "001010010", Q: "000000111", R: "100000110", S: "001000110", T: "000010110",
  U: "110000001", V: "011000001", W: "111000000", X: "010010001", Y: "110010000",
  Z: "011010000", "-": "010000101", ".": "110000100", " ": "011000100", "*": "010010100",
  $: "010101000", "/": "010100010", "+": "010001010", "%": "000101010",
};

function code39Svg(value: string): string {
  const text = "*" + value.toUpperCase().split("").filter((c) => CODE39[c]).join("") + "*";
  const narrow = 2, wide = 5, height = 64;
  let x = 0;
  const rects: string[] = [];
  for (const ch of text) {
    const pattern = CODE39[ch];
    for (let i = 0; i < pattern.length; i++) {
      const w = pattern[i] === "1" ? wide : narrow;
      if (i % 2 === 0) rects.push(`<rect x="${x}" y="0" width="${w}" height="${height}" fill="#000"/>`);
      x += w;
    }
    x += narrow; // inter-character gap
  }
  const width = Math.max(0, x - narrow);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-label="Barcode ${escHtml(value)}">${rects.join("")}</svg>`;
}

function escHtml(v: any): string {
  return String(v ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function openIndiaPostLabel(
  booking: any,
  sender: any,
  receiver: { name: string; address: string; city: string; pincode: string; mobile: string },
  orderCode: string
): boolean {
  const w = window.open("", "_blank", "width=520,height=720");
  if (!w) return false;
  const cod = Number(booking.codAmount) || 0;
  const senderLines = [
    sender?.senderCompany || sender?.senderName || "Amrit Ayurveda",
    sender?.senderName && sender?.senderCompany && sender.senderName !== sender.senderCompany ? sender.senderName : "",
    sender?.senderAddress, sender?.senderAddress2,
    [sender?.senderCity, sender?.senderState, sender?.senderPincode].filter(Boolean).join(", "),
    sender?.senderPhone ? "Phone: " + sender.senderPhone : "",
  ].filter(Boolean);
  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>India Post Label ${escHtml(booking.barcode)}</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;margin:16px;color:#000}
  .label{border:2px solid #000;padding:16px;max-width:460px;margin:0 auto}
  .head{display:flex;justify-content:space-between;align-items:baseline;border-bottom:2px solid #000;padding-bottom:8px}
  .head b{font-size:22px}.head span{font-size:15px;font-weight:bold}
  .barcode{text-align:center;padding:12px 0 4px}
  .barcode svg{max-width:100%;height:auto}
  .bcnum{font-family:"Courier New",monospace;font-size:20px;font-weight:bold;letter-spacing:2px;text-align:center}
  .grid{display:flex;gap:16px;margin-top:12px}
  .box{flex:1;border:1px solid #000;padding:10px;font-size:14px;line-height:1.45}
  .box h3{margin:0 0 6px;font-size:12px;letter-spacing:1px}
  .meta{display:flex;flex-wrap:wrap;gap:8px 20px;margin-top:12px;font-size:15px}
  .cod{font-size:20px;font-weight:bold;border:2px solid #000;padding:6px 12px;margin-top:12px;text-align:center}
  .printbtn{display:block;margin:16px auto;padding:10px 28px;font-size:16px;cursor:pointer}
  @media print{.printbtn{display:none}body{margin:0}}
</style></head><body>
<div class="label">
  <div class="head"><b>INDIA POST</b><span>${escHtml(booking.service || "Speed Post")}</span></div>
  <div class="barcode">${code39Svg(String(booking.barcode || ""))}</div>
  <div class="bcnum">${escHtml(booking.barcode)}</div>
  <div class="grid">
    <div class="box"><h3>FROM (SENDER)</h3>${senderLines.map(escHtml).join("<br>")}</div>
    <div class="box"><h3>TO (RECEIVER)</h3>
      <b>${escHtml(receiver.name)}</b><br>${escHtml(receiver.address)}<br>
      ${escHtml(receiver.city)}${receiver.pincode ? " - " + escHtml(receiver.pincode) : ""}<br>
      Mobile: ${escHtml(receiver.mobile)}
    </div>
  </div>
  <div class="meta">
    <span>Order: <b>${escHtml(orderCode)}</b></span>
    <span>Weight: <b>${escHtml(booking.weightGrams)} g</b></span>
    <span>Size: ${escHtml(booking.lengthCm)}x${escHtml(booking.breadthCm)}x${escHtml(booking.heightCm)} cm</span>
    <span>Service: <b>${escHtml(booking.service || "Speed Post")}</b></span>
  </div>
  <div class="cod">${cod > 0 ? "COD: Rs " + escHtml(cod) : "PREPAID / NO COD"}</div>
</div>
<button class="printbtn" onclick="window.print()">Print Label</button>
</body></html>`;
  w.document.open();
  w.document.write(html);
  w.document.close();
  w.focus();
  return true;
}
