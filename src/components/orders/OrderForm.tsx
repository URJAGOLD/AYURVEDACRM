"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/apiClient";
import { DEFAULT_CRM } from "@/lib/crmDefaults";
import { REVENUE_STATUSES } from "@/lib/statuses";
import { useAuth } from "@/store/auth";

function parseTags(v: any): string[] {
  if (Array.isArray(v)) return v;
  if (typeof v === "string") try { return JSON.parse(v); } catch { return []; }
  return [];
}
import CourierSelectModal from "@/components/orders/CourierSelectModal";
import ShipmentModal from "@/components/orders/ShipmentModal";
import BookingResultModal from "@/components/orders/BookingResultModal";

const SRC_CHIP: Record<string, string> = {
  "Orders": "bg-green-100 text-green-700", "WhatsApp": "bg-emerald-100 text-emerald-700",
  "Abandoned Cart": "bg-amber-100 text-amber-700", "Discount Lead": "bg-purple-100 text-purple-700",
  "Meta": "bg-blue-100 text-blue-700", "Facebook": "bg-blue-100 text-blue-800", "Instagram": "bg-pink-100 text-pink-700", "Google": "bg-orange-100 text-orange-700", "Website": "bg-indigo-100 text-indigo-700", "YouTube": "bg-red-100 text-red-700", "Calling": "bg-amber-100 text-amber-700",
};

export function OrderForm({ orderId }: { orderId?: string }) {
  const router = useRouter();
  const { can, user } = useAuth();
  const isEdit = !!orderId;
  const [form, setForm] = useState<any>({
    customerName: "", contactNumber: "", altMobile: "", email: "", productName: "Max X7", quantity: 1, price: 999,
    totalAmount: "", onlinePaid: 0, paymentMode: "COD", address: "", city: "", pincode: "", stateId: "", districtId: "",
    source: "Calling", paymentStatus: "Pending", orderStatus: "New", remark: "", leadOwnerId: "", followUpDate: "", dealerId: "", packageWeight: 500, subPostOffice: "", branchPostOffice: "",
  });
  const [statuses, setStatuses] = useState<string[]>([]);
  const [sources, setSources] = useState<{ id: number; name: string }[]>([]);
  const [srcDynamic, setSrcDynamic] = useState<string[]>([]);
  const [states, setStates] = useState<{ id: number; name: string }[]>([]);
  const [districts, setDistricts] = useState<{ id: number; name: string }[]>([]);
  const [districtText, setDistrictText] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [hist, setHist] = useState<any[]>([]);
  const [activity, setActivity] = useState<any[]>([]);
  const [order, setOrder] = useState<any>(null);
  const [assignable, setAssignable] = useState<{ id: number; name: string }[]>([]);
  const [dealers, setDealers] = useState<{ id: number; name: string; city?: string | null; isActive: boolean }[]>([]);
  const canAssign = can("orders.assignAgent");
  const [custHist, setCustHist] = useState<any>(null);
  const [crm, setCrm] = useState<any>(null);
  const [pinMsg, setPinMsg] = useState<{ text: string; kind: "loading" | "ok" | "warn" | "error" } | null>(null);
  const pinReqRef = useRef(0);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState(""); const [saving, setSaving] = useState(false);
  const [showCourier, setShowCourier] = useState(false);
  const [showShip, setShowShip] = useState(false);
  const [srBusy, setSrBusy] = useState(false);
  const [srMsg, setSrMsg] = useState("");
  const [bookResult, setBookResult] = useState<any>(null);
  const [offices, setOffices] = useState<{ place: string; district: string; state: string; type?: string; delivery?: boolean }[]>([]);
  const [subOffices, setSubOffices] = useState<{ place: string; district: string; state: string }[]>([]);
  const [branchOffices, setBranchOffices] = useState<{ place: string; district: string; state: string }[]>([]);
  const [mainOffice, setMainOffice] = useState<{ place: string; district: string; state: string } | null>(null);
  const [newRemark, setNewRemark] = useState(""); const [remarkBusy, setRemarkBusy] = useState(false); const [remarkMsg, setRemarkMsg] = useState("");
  // Product Inventory packet picker ("Packet mein kya-kya gaya?")
  const [products, setProducts] = useState<any[]>([]);
  const [items, setItems] = useState<any[]>([{ productId: null, name: "Max X7", qty: 1, weightGrams: 500, price: 999 }]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerSearch, setPickerSearch] = useState("");
  const [otherText, setOtherText] = useState("");
  const [tlTab, setTlTab] = useState("sab"); const [ipBusy, setIpBusy] = useState(""); const [ipMsg, setIpMsg] = useState("");
  // GPO Done lock: only SUPER_ADMIN / MANAGER / ZM (role or this order's zmId) can edit/unlock.
  const canUnlock = !!user && (["SUPER_ADMIN", "MANAGER", "ZM", "ZONE_MANAGER"].includes((user as any).role) || (!!order && order.zmId != null && order.zmId === (user as any).id));
  const locked = isEdit && order?.orderStatus === "GPO Done" && !canUnlock;
  // Remark rule (Ravi 27 Dec): normal order par remark panel Follow-up Date ke
  // just neeche; GPO Done order par remark sirf Super Admin / Admin (MANAGER)
  // badal sakte hain aur tab panel upar aata hai. Agent ke liye read-only.
  const isGpoDone = isEdit && order?.orderStatus === "GPO Done";
  const canRemarkOnGpo = !!user && ["SUPER_ADMIN", "MANAGER"].includes((user as any).role);
  const remarkAtTop = isGpoDone && canRemarkOnGpo;
  const remarkReadOnly = isGpoDone && !canRemarkOnGpo;
  const srMissing = useMemo(() => { const m: string[] = []; if (!String(form.customerName||"").trim()) m.push("Customer Name"); if (String(form.contactNumber||"").replace(/\D/g,"").length !== 10) m.push("Mobile (10 digits)"); if (String(form.pincode||"").replace(/\D/g,"").length !== 6) m.push("Pincode (6 digits)"); if (!String(form.city||"").trim()) m.push("City"); if (!form.stateId) m.push("State"); return m; }, [form.customerName, form.contactNumber, form.pincode, form.city, form.stateId]);

  useEffect(() => {
    api.get("/api/masters/statuses").then((r) => setStatuses(r.statuses)).catch(() => {});
    api.get("/api/settings/crm").then((r) => setCrm(r)).catch(() => {});
    api.get("/api/masters/sources").then((r) => setSources(r.sources)).catch(() => {});
    api.get("/api/orders/sources").then((r) => setSrcDynamic(r.sources || [])).catch(() => {});
    api.get("/api/masters/states").then((r) => setStates(r.states)).catch(() => {});
    api.get("/api/masters/dealers?all=1").then((r) => setDealers(r.dealers || [])).catch(() => {});
    api.get("/api/products").then((r) => setProducts(r.products || [])).catch(() => {});
    if (can("orders.assignAgent")) api.get("/api/users/assignable").then((r) => setAssignable(r.users || [])).catch(() => {});
    if (orderId) api.get("/api/orders/" + orderId).then((d) => {
      const o = d.order; setOrder(o);
      setForm({
        customerName: o.customerName, contactNumber: o.contactNumber, altMobile: o.altMobile ?? "", email: o.email ?? "",
        productName: o.productName, quantity: o.quantity, price: Number(o.price),
        totalAmount: o.totalAmount != null ? Number(o.totalAmount) : "", onlinePaid: Number(o.onlinePaid) || 0, paymentMode: o.paymentMode || "COD",
        address: o.address, city: o.city, stateId: o.stateId ?? "", districtId: o.districtId ?? "",
        pincode: o.pincode, source: o.source, paymentStatus: o.paymentStatus, orderStatus: o.orderStatus, remark: o.remark ?? "",
        leadOwnerId: o.leadOwnerId ?? "", followUpDate: o.followUpDate ? new Date(o.followUpDate).toISOString().slice(0,10) : "", dealerId: o.dealerId ?? "", packageWeight: o.packageWeight ?? 500, subPostOffice: o.subPostOffice ?? "", branchPostOffice: o.branchPostOffice ?? "",
      });
      setItems((o.items && o.items.length)
        ? o.items.map((i: any) => ({ productId: i.productId ?? null, name: i.name, qty: i.qty, weightGrams: i.weightGrams || 0, price: Number(i.price) || 0 }))
        : [{ productId: null, name: o.productName, qty: o.quantity || 1, weightGrams: o.packageWeight ? Math.round(Number(o.packageWeight) / (o.quantity || 1)) : 0, price: Number(o.price) || 0 }]);
      setTags(parseTags(o.sourceTags).length ? parseTags(o.sourceTags) : (o.source ? [o.source] : []));
      setHist(o.history ?? []);
      setActivity(o.statusActivity ?? []);
      // Show what the saved pincode resolves to, without overwriting saved city/state/district.
      const savedPin = String(o.pincode || "").replace(/\D/g, "");
      if (savedPin.length === 6) lookupPincode(savedPin, false);
    }).catch((e) => setErr(e.message));
  }, [orderId]);

  useEffect(() => { if (form.stateId) api.get("/api/masters/states/" + form.stateId + "/districts").then((r) => setDistricts(r.districts || [])).catch(() => setDistricts([])); }, [form.stateId]);
  useEffect(() => { setDistrictText(order?.district?.name || ""); }, [order]);
  useEffect(() => {
    const ph = String(form.contactNumber || "").replace(/\D/g, "");
    if (ph.length !== 10) { setCustHist(null); return; }
    const t = setTimeout(() => {
      api.get("/api/orders/customer-history?phone=" + ph + (orderId ? "&exclude=" + orderId : "")).then((r) => setCustHist(r)).catch(() => setCustHist(null));
    }, 400);
    return () => clearTimeout(t);
  }, [form.contactNumber, orderId]);
  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));
  // Packet picker helpers: items drive productName summary, Quantity, Weight.
  const itemsQty = items.reduce((s, i) => s + (Number(i.qty) || 0), 0);
  const itemsWeight = items.reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.weightGrams) || 0), 0);
  const itemsSummaryText = items.map((i) => (i.qty > 1 ? i.qty + " " + i.name : i.name)).join(", ");
  function syncItems(next: any[]) {
    setItems(next);
    const q = next.reduce((s, i) => s + (Number(i.qty) || 0), 0);
    const w = next.reduce((s, i) => s + (Number(i.qty) || 0) * (Number(i.weightGrams) || 0), 0);
    setForm((f: any) => ({ ...f, productName: next.map((i) => (i.qty > 1 ? i.qty + " " + i.name : i.name)).join(", "), quantity: q || 1, packageWeight: w }));
  }
  function stepProduct(p: any, delta: number) {
    const idx = items.findIndex((i) => i.productId === p.id);
    if (idx === -1) {
      if (delta > 0) syncItems([...items, { productId: p.id, name: p.name, qty: 1, weightGrams: p.weightGrams || 0, price: Number(p.price) || 0 }]);
      return;
    }
    const next = items.map((i, j) => (j === idx ? { ...i, qty: i.qty + delta } : i)).filter((i) => i.qty > 0);
    syncItems(next);
  }
  function stepItem(idx: number, delta: number) {
    syncItems(items.map((i, j) => (j === idx ? { ...i, qty: i.qty + delta } : i)).filter((i) => i.qty > 0));
  }
  function addOther() {
    const name = otherText.trim();
    if (!name) return;
    const idx = items.findIndex((i) => !i.productId && i.name.toLowerCase() === name.toLowerCase());
    if (idx >= 0) stepItem(idx, 1);
    else syncItems([...items, { productId: null, name, qty: 1, weightGrams: 0, price: 0 }]);
    setOtherText("");
  }
  // Once catalogue loads, link default/legacy custom items to matching products.
  useEffect(() => {
    if (!products.length) return;
    setItems((prev) => {
      let changed = false;
      const next = prev.map((i) => {
        if (i.productId) return i;
        const p = products.find((x) => x.name.toLowerCase() === String(i.name).toLowerCase());
        if (!p) return i;
        changed = true;
        return { ...i, productId: p.id, name: p.name, weightGrams: p.weightGrams || i.weightGrams, price: Number(p.price) || i.price };
      });
      if (changed) {
        const w = next.reduce((s, i) => s + i.qty * (i.weightGrams || 0), 0);
        if (w > 0) setForm((f: any) => ({ ...f, packageWeight: w }));
      }
      return changed ? next : prev;
    });
  }, [products]);
  const prefs = crm?.preferences || DEFAULT_CRM.preferences;
  const fu = crm?.followup || DEFAULT_CRM.followup;

  const qty = Number(form.quantity) || 1;
  const total = form.totalAmount !== "" && form.totalAmount != null ? Number(form.totalAmount) : Number(form.price) * qty;
  const balance = +(total - (Number(form.onlinePaid) || 0)).toFixed(2);
  const RISK_SET = ["Cancelled", "Confirm cancel", "Cancel pending", "Final cancel", "Dealer Cancel", "RTO"];
  const CONF_SET = REVENUE_STATUSES;
  const custOrders: any[] = custHist?.orders || [];
  const custSpent = custOrders.filter((o: any) => CONF_SET.includes(o.orderStatus)).reduce((sum: number, o: any) => sum + (o.totalAmount != null ? Number(o.totalAmount) : Number(o.price) * (o.quantity || 1)), 0);
  const totalCustOrders = (custHist?.count || 0) + 1;
  const isVip = totalCustOrders >= prefs.vipMinOrders || custSpent >= prefs.vipMinSpent;
  const isRisk = custOrders.some((o: any) => RISK_SET.includes(o.orderStatus));
  const isHighValue = total >= prefs.highValueThreshold;
  const stateName = useMemo(() => states.find((s) => String(s.id) === String(form.stateId))?.name || order?.state?.name || "", [states, form.stateId, order]);
  // Phase 4 #2: unified Order Timeline (milestones + clean status transitions + remark notes), newest first.
  const timeline = useMemo(() => {
    if (!isEdit) return [] as any[];
    const ev: any[] = [];
    // Actor name: live user -> snapshot (addedByName/changedByName, survives
    // user deletion) -> Deleted user (id set, user gone, no snapshot) ->
    // Shiprocket / India Post Webhook (webhook rows) -> System.
    const histActor = (h: any) => h.addedBy?.name || h.addedByName
      || (h.addedById ? "Deleted user"
        : /india post/i.test(String(h.status || "")) ? "India Post Webhook"
        : /webhook|auto-track|shiprocket/i.test(String(h.status || "")) ? "Shiprocket"
        : "System");
    const actActor = (a: any) => a.changedBy?.name || a.changedByName
      || (a.changedById ? "Deleted user" : a.source === "webhook" ? "Shiprocket" : "System");
    const catOf = (title: string, sub2: string) => { const s = (title + " " + sub2).toLowerCase();
      if (/india post|shiprocket|awb|label|courier|tracking|shipment|gpo|out for delivery|dispatched/.test(s)) return "courier";
      if (/\bsms\b|whatsapp|message bheja/.test(s)) return "sms";
      if (/call|callback|phone|baat hui/.test(s)) return "call";
      return "agent"; };
    const createdRow = (hist || []).find((h: any) => String(h.remark || "").trim() === "Order created");
    if (order?.dateTime) ev.push({ cat: "agent", actor: createdRow ? histActor(createdRow) : "", ts: new Date(order.dateTime), icon: "\uD83D\uDD25", title: "Order created", sub: [order?.source ? ("Source: " + order.source) : "", createdRow ? ("by " + histActor(createdRow)) : ""].filter(Boolean).join(" \u00B7 "), tone: "slate" });
    if (order?.agentAssignDate) ev.push({ cat: "agent", actor: order?.leadOwner?.name || "", ts: new Date(order.agentAssignDate), icon: "\uD83E\uDDD1\u200D\uD83D\uDCBC", title: "Agent assigned", sub: order?.leadOwner?.name || "", tone: "violet" });
    if (order?.dealerAssignDate) ev.push({ cat: "agent", ts: new Date(order.dealerAssignDate), icon: "\uD83C\uDFEA", title: "Dealer assigned", sub: order?.dealer?.name || "", tone: "amber" });
    if (order?.bookedAt) ev.push({ cat: "courier", ts: new Date(order.bookedAt), icon: "\uD83D\uDCE6", title: "Shipment booked", sub: [order?.courierName, order?.awbCode ? ("AWB " + order.awbCode) : ""].filter(Boolean).join(" \u00B7 "), tone: "red" });
    if (order?.lastTrackedAt && order?.shippingStatus) ev.push({ cat: "courier", actor: "Shiprocket", ts: new Date(order.lastTrackedAt), icon: "\uD83D\uDE9A", title: "Shipping: " + order.shippingStatus, sub: "by Shiprocket", tone: "red" });
    (activity || []).forEach((a: any) => { const t = (a.previousStatus ? a.previousStatus + " \u2192 " : "") + a.newStatus;
      ev.push({ cat: catOf(t, actActor(a)), actor: actActor(a), ts: new Date(a.changedAt), icon: "\uD83D\uDD04", title: t, sub: "by " + actActor(a), tone: "status", badge: a.source }); });
    (order?.indiaPostBooking?.trackingEvents || []).forEach((e: any) => ev.push({ cat: "courier", actor: "India Post", ts: new Date(e.eventAt), icon: "\uD83D\uDCEE", title: "India Post: " + e.status, sub: [e.location, e.remarks].filter(Boolean).join(" \u00B7 "), tone: "amber" }));
    (hist || []).forEach((h: any) => {
      const remark = String(h.remark || "").trim();
      if (remark === "Order created") return; // shown on the milestone above, with actor
      const plainStatus = statuses.includes(h.status); // plain status rows duplicate the activity entry
      if (!remark && plainStatus) return;
      const title = !plainStatus && h.status ? String(h.status) : remark;
      if (!title) return;
      const detail = remark && remark !== title ? remark : "";
      ev.push({ cat: catOf(title, detail), actor: histActor(h), ts: new Date(h.createdAt), icon: "\uD83D\uDCAC", title, sub: ["by " + histActor(h), detail].filter(Boolean).join(" \u00B7 "), tone: "slate" });
    });
    ev.sort((a, b) => b.ts.getTime() - a.ts.getTime());
    return ev;
  }, [order, activity, hist, isEdit, statuses]);
  const districtName = useMemo(() => districts.find((s) => String(s.id) === String(form.districtId))?.name || order?.district?.name || "", [districts, form.districtId, order]);
  const sourceOptions = useMemo(() => {
    const set2 = new Set<string>();
    if (form.source) set2.add(form.source);
    srcDynamic.forEach((s) => set2.add(s));
    sources.forEach((s) => set2.add(s.name));
    if (!set2.size) set2.add("Calling");
    return Array.from(set2);
  }, [form.source, srcDynamic, sources]);

  // City/State/District follow an office (main SO, or the selected BO).
  // city = district (the post-office place like "Ajmer Road S.O" is not a city).
  async function applyOfficeGeo(office: { district?: string; state?: string } | null, req: number) {
    if (!office) return false;
    if (office.district) setForm((f: any) => ({ ...f, city: office.district }));
    // States list may not have loaded yet (fast typing / slow network): fetch it.
    let stateList = states;
    if (!stateList.length) {
      const r = await api.get("/api/masters/states").catch(() => ({ states: [] }));
      if (req !== pinReqRef.current) return false;
      stateList = r.states || [];
      if (stateList.length) setStates(stateList);
    }
    const st = stateList.find((s) => s.name.toLowerCase() === String(office.state || "").toLowerCase());
    if (!st) return false;
    set("stateId", String(st.id));
    if (office.district) {
      const dr = await api.get("/api/masters/states/" + st.id + "/districts").catch(() => ({ districts: [] }));
      if (req !== pinReqRef.current) return false;
      const list = dr.districts || [];
      setDistricts(list);
      const dist = list.find((x: any) => String(x.name).toLowerCase() === String(office.district).toLowerCase());
      // districtText drives save() district resolution — keep it in sync.
      setDistrictText(dist ? dist.name : office.district);
      set("districtId", dist ? String(dist.id) : "");
    }
    return true;
  }

  // autofill=true (user typed the pin): Sub Post Office = main delivery
  // SO/HO (never a BO), Branch list reset to "- koi nahi -", city/state/
  // district follow the SO. autofill=false (edit-load): only fill the
  // dropdowns + hint, never overwrite saved city/state/district; an old
  // order whose saved "Sub Post Office" is actually a BO (pre-fix data,
  // e.g. Bisowa BO) is shown correctly: BO moves to Branch, SO auto-fills.
  async function lookupPincode(pin: string, autofill: boolean) {
    const req = ++pinReqRef.current;
    setPinMsg({ text: "Pincode check ho raha hai...", kind: "loading" });
    try {
      const d = await api.get("/api/pincode/" + pin);
      if (req !== pinReqRef.current) return; // a newer lookup superseded this one
      setOffices(d.offices || []);
      setSubOffices(d.subOffices || []);
      setBranchOffices(d.branchOffices || []);
      if (!d.found) {
        setMainOffice(null);
        setPinMsg({ text: "Pincode " + pin + " directory me nahi mila — city/state manually bharein.", kind: "warn" });
        return;
      }
      const main = (d.offices || []).find((o: any) => o.place === d.subPostOffice)
        || { place: d.subPostOffice || d.place || "", district: d.district || "", state: d.state || "" };
      setMainOffice(main.place ? main : null);
      const info = [main.place, d.district, d.state].filter(Boolean).join(", ");
      if (!autofill) {
        setForm((f: any) => {
          const savedSub = String(f.subPostOffice || "");
          const savedIsBranch = (d.branchOffices || []).some((o: any) => o.place === savedSub);
          if (savedIsBranch && !f.branchPostOffice)
            return { ...f, branchPostOffice: savedSub, subPostOffice: d.subPostOffice || "" };
          return { ...f, subPostOffice: savedSub || d.subPostOffice || "" };
        });
        setPinMsg({ text: "Auto: " + info, kind: "ok" });
        return;
      }
      setForm((f: any) => ({ ...f, subPostOffice: d.subPostOffice || "", branchPostOffice: "" }));
      const geoOk = await applyOfficeGeo(main, req);
      if (req !== pinReqRef.current) return;
      setPinMsg(geoOk
        ? { text: "Auto: " + info, kind: "ok" }
        : { text: "Auto: " + info + " — state list me match nahi hua, state manually select karein.", kind: "warn" });
    } catch (e: any) {
      if (req !== pinReqRef.current) return;
      setPinMsg({ text: "Pincode check fail ho gaya" + (e?.message ? " (" + e.message + ")" : "") + " — city/state manually bharein.", kind: "error" });
    }
  }

  // Branch select: city/district/state follow the BO; "- koi nahi -" -> SO.
  async function onBranchPostOffice(place: string) {
    set("branchPostOffice", place);
    const office = place
      ? branchOffices.find((o) => o.place === place) || offices.find((o) => o.place === place)
      : mainOffice;
    if (office) await applyOfficeGeo(office, pinReqRef.current);
  }

  function onPincode(v: string) {
    set("pincode", v);
    const pin = v.replace(/\D/g, "");
    if (pin.length === 6) lookupPincode(pin, true);
    else if (pin.length > 6) setPinMsg({ text: "Pincode 6 digit ka hona chahiye.", kind: "warn" });
    else { pinReqRef.current++; setPinMsg(null); setOffices([]); setSubOffices([]); setBranchOffices([]); setMainOffice(null); }
  }

  function copyDetails() {
    const R = "\u20B9";
    const lines: string[] = [];
    if (order?.orderCode) lines.push("CRM ID: " + order.orderCode);
    lines.push("Name: " + (form.customerName || "-"));
    lines.push("Mobile: " + (form.contactNumber || "-"));
    if (form.altMobile) lines.push("Alternate Mobile: " + form.altMobile);
    lines.push("Address: " + [form.address, form.city, districtName, stateName, form.pincode ? "Pincode " + form.pincode : ""].filter(Boolean).join(", "));
    lines.push("");
    lines.push("Product: " + (form.productName || "Max X7"));
    lines.push("Quantity: " + qty);
    if (form.packageWeight) lines.push("Weight: " + form.packageWeight + " g");
    if (form.subPostOffice) lines.push("Sub Post Office: " + form.subPostOffice);
    if (form.branchPostOffice) lines.push("Branch Post Office: " + form.branchPostOffice);
    lines.push("Total Amount: " + R + total);
    lines.push("Online Paid: " + R + (Number(form.onlinePaid) || 0));
    lines.push("COD Payable: " + R + balance);
    lines.push("Payment Mode: " + (form.paymentMode || "COD"));
    lines.push("Payment Status: " + (form.paymentStatus || "Pending"));
    const txt = lines.join("\n");
    if (navigator.clipboard) navigator.clipboard.writeText(txt).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); }).catch(() => {});
  }

  function locateMap() {
    const q = encodeURIComponent(((form.address ? form.address + " " : "") + (form.pincode || form.city || "")).trim());
    window.open("https://www.google.com/maps/search/?api=1&query=" + q, "_blank");
  }

  async function reloadOrder() {
    if (!orderId) return;
    try { const d = await api.get("/api/orders/" + orderId); setOrder(d.order); setHist(d.order.history ?? []); setActivity(d.order.statusActivity ?? []); set("orderStatus", d.order.orderStatus); } catch {}
  }
  const fmtIST = (v: any) => v ? new Date(v).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true }) + " IST" : "-";
  async function addRemark() {
    const text = newRemark.trim(); if (!text || !orderId) return;
    setRemarkBusy(true); setRemarkMsg("");
    try { const r = await api.post("/api/orders/" + orderId, { action: "add-remark", text });
      set("remark", r.remark); setNewRemark(""); setRemarkMsg("Remark jud gaya."); await reloadOrder(); set("remark", r.remark);
    } catch (e: any) { setRemarkMsg(e.message || "Remark nahi juda"); } finally { setRemarkBusy(false); }
  }
  async function printIndiaPostLabel() {
    const bk = order?.indiaPostBooking; if (!bk) return;
    const esc = (v: any) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const w = window.open("", "_blank", "width=520,height=640");
    if (!w) { setIpMsg("Label window open nahi hua — browser popup allow karein"); return; }
    w.document.write("<html><head><title>India Post Label " + esc(bk.barcode) + "</title><style>body{font-family:Arial;margin:16px}.l{border:2px solid #000;padding:16px;max-width:460px;margin:auto}h2{margin:0}.bc{font-family:monospace;font-size:26px;font-weight:bold;letter-spacing:3px;text-align:center;padding:14px;border:1px dashed #000;margin:12px 0}@media print{button{display:none}}</style></head><body><div class=l><h2>INDIA POST — " + esc(bk.service || "Speed Post") + "</h2><div class=bc>" + esc(bk.barcode) + "</div><p><b>TO:</b> " + esc(form.customerName) + "<br>" + esc(form.address) + "<br>" + esc([form.city, districtName, stateName].filter(Boolean).join(", ")) + " - " + esc(form.pincode) + "<br>Mobile: " + esc(form.contactNumber) + (form.subPostOffice ? "<br>Sub Post Office: " + esc(form.subPostOffice) : "") + (form.branchPostOffice ? "<br>Branch Post Office: " + esc(form.branchPostOffice) : "") + "</p><p>Order: <b>" + esc(order?.orderCode) + "</b> · Weight: <b>" + esc(bk.weightGrams || form.packageWeight || 500) + " g</b></p><p style='font-size:20px;font-weight:bold;text-align:center;border:2px solid #000;padding:8px'>" + (Number(bk.codAmount) > 0 ? "COD: Rs " + esc(bk.codAmount) : "PREPAID / NO COD") + "</p><button onclick='window.print()'>Print Label</button></div></body></html>");
    w.document.close(); w.focus();
    try { await api.post("/api/orders/" + orderId, { action: "label-print" }); await reloadOrder(); } catch {}
  }
  async function trackIndiaPost() {
    setIpBusy("track"); setIpMsg("");
    try { const r = await api.patch("/api/india-post/bookings", { orderId: Number(orderId), action: "track" });
      setIpMsg(r.warning || "Tracking refresh ho gaya"); await reloadOrder();
    } catch (e: any) { setIpMsg(e.message); } finally { setIpBusy(""); }
  }
  async function bookIndiaPost(mode: string) {
    setIpBusy(mode); setIpMsg("");
    try { const r = await api.post("/api/india-post/bookings", { orderId: Number(orderId), mode, service: "Speed Post", weightGrams: Number(form.packageWeight) || 500, lengthCm: 20, breadthCm: 15, heightCm: 10, codAmount: balance > 0 ? balance : 0 });
      setIpMsg("India Post barcode: " + r.booking.barcode + " (" + r.booking.status + ")"); await reloadOrder();
    } catch (e: any) { setIpMsg(e.message); } finally { setIpBusy(""); }
  }
  async function bookShiprocket(courierId?: number) {
    setSrBusy(true); setSrMsg("");
    try {
      const r = await api.post("/api/shiprocket/book", { orderId: Number(orderId), courierId });
      setBookResult({ ok: true, awb: r.awb, courier: r.courier, shipmentId: r.shipmentId, warning: r.warning, orderId: Number(orderId) });
      await reloadOrder();
    } catch (e: any) { setBookResult({ ok: false, errorMsg: e?.message || "Booking failed", orderId: Number(orderId) }); }
    finally { setSrBusy(false); setShowCourier(false); }
  }
  // ---- Follow-up Date Logic (status-wise) ----
  const FU_REQUIRED = fu.requiredStatuses || [];
  const FU_LABEL: Record<string,string> = { "Callback":"Next Callback Date","Future Delivery":"Future Delivery Date","Pending":"Follow-up Date (max +2 days)","GPO Pending":"Expected Date (max +2 days)","Cancel pending":"Follow-up Date (max +2 days)","Confirm Pending":"Reminder Date (optional)" };
  const needsFollowUp = FU_REQUIRED.includes(form.orderStatus);
  const isOptional = (fu.optionalStatuses || []).includes(form.orderStatus);
  const todayStr = new Date().toISOString().slice(0,10);
  const fuMaxDays = (fu.maxDaysByStatus || {})[form.orderStatus] || 0;
  const maxDateStr = fuMaxDays > 0 ? (() => { const d=new Date(); d.setDate(d.getDate()+fuMaxDays); return d.toISOString().slice(0,10); })() : "";
  const fuLabel = FU_LABEL[form.orderStatus] || "Next Follow-up Date";

  async function save() {
    if (locked) { setErr("GPO Done order lock hai — remark bhi sirf Super Admin / Admin / Manager badal sakte hain."); return; }
    setErr(""); setSaving(true);
    // Follow-up date validation
    if (needsFollowUp && !isOptional && !form.followUpDate) { setErr(fuLabel + " is required for " + form.orderStatus + " status."); setSaving(false); return; }
    if (form.followUpDate && maxDateStr && form.followUpDate > maxDateStr) { setErr(form.orderStatus + " status: " + fuLabel + " cannot be more than " + fuMaxDays + " days from today (max: " + maxDateStr + ")."); setSaving(false); return; }
    if (needsFollowUp && form.followUpDate && form.followUpDate < todayStr) { setErr("Follow-up date cannot be in the past."); setSaving(false); return; }
    let resolvedDistrictId: any = form.districtId;
    if (districtText.trim() && form.stateId) {
      try {
        const dr = await api.post("/api/masters/districts/resolve", { stateId: Number(form.stateId), name: districtText.trim() });
        resolvedDistrictId = dr.district.id;
      } catch (e: any) { setErr(e.message || "Could not save district"); setSaving(false); return; }
    } else if (!districtText.trim()) {
      resolvedDistrictId = "";
    }
    const payload: any = { ...form, items, packageWeight: itemsWeight, quantity: itemsQty || 1, productName: itemsSummaryText || form.productName, districtId: resolvedDistrictId, totalAmount: form.totalAmount === "" ? null : Number(form.totalAmount), onlinePaid: Number(form.onlinePaid) || 0, followUpDate: form.followUpDate || null };
    if (!canAssign) delete payload.leadOwnerId;
    else payload.leadOwnerId = (form.leadOwnerId === "" || form.leadOwnerId == null) ? null : Number(form.leadOwnerId);
    payload.dealerId = (form.dealerId === "" || form.dealerId == null) ? null : Number(form.dealerId);
    try {
      if (isEdit) await api.put("/api/orders/" + orderId, payload);
      else { const r = await api.post("/api/orders", payload); if (r.duplicateWarning) alert("Warning: " + r.duplicateWarning); }
      router.push("/orders");
    } catch (e: any) { setErr(e.message); } finally { setSaving(false); }
  }

  async function del() {
    if (!window.confirm("Delete this order? It will be removed from the list.")) return;
    try { await api.del("/api/orders/" + orderId); router.push("/orders"); } catch (e: any) { setErr(e.message); }
  }

  const remarkPanel = (
        <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
          <div className="text-base font-bold text-emerald-800 mb-1">नया रिमार्क जोड़ें</div>
          {form.remark ? <div className="mb-2 whitespace-pre-wrap rounded-lg bg-white/80 border border-emerald-100 px-3 py-2 text-sm text-gray-700 max-h-32 overflow-auto">{form.remark}</div>
            : <p className="mb-2 text-sm text-gray-500">Abhi koi remark nahi hai.</p>}
          <textarea className="input !px-4 !py-3 !text-base w-full" rows={2} value={newRemark} onChange={(e) => setNewRemark(e.target.value)} placeholder="ग्राहक ने क्या कहा, यहाँ लिखें" />
          <div className="mt-2 flex items-center gap-3 flex-wrap">
            <button type="button" disabled={remarkBusy || !newRemark.trim()} onClick={addRemark} className="rounded-lg px-5 py-2.5 text-base font-semibold text-white shadow-sm hover:brightness-110 transition disabled:opacity-50" style={{background:"linear-gradient(135deg,#10b981,#059669)"}}>{remarkBusy ? "Jud raha hai..." : "रिमार्क जोड़ें"}</button>
            <span className="text-xs text-emerald-700">Purana remark delete/overwrite nahi hoga — naya remark aapke naam aur time ke saath neeche jud jayega.</span>
            {remarkMsg && <span className="text-xs font-semibold text-emerald-800">{remarkMsg}</span>}
          </div>
        </div>
  );

  return (
    <div className="w-full p-3 sm:p-4 xl:p-5">
      <div className="flex items-center justify-between gap-3 flex-wrap mb-3">
        <div className="flex items-center gap-3">
          <button className="rounded-lg px-4 py-2.5 text-base font-semibold text-white shadow-sm hover:shadow-md hover:brightness-110 transition" style={{background:"linear-gradient(135deg,#94a3b8,#64748b)"}} onClick={() => router.push("/orders")}>Back</button>
          <div><h1 className="text-2xl font-bold text-gray-900">{isEdit ? ("Order " + (order?.orderCode || "")) : "New Order"}</h1>
          {isEdit && order?.dateTime && <p className="text-sm text-gray-500">Order Date: {fmtIST(order.dateTime)}</p>}</div>
        </div>
        <div className="flex gap-2 flex-wrap">
          <button className="rounded-lg px-4 py-2.5 text-base font-semibold text-white shadow-sm hover:shadow-md hover:brightness-110 transition" style={{background:"linear-gradient(135deg,#2563EB,#1d4ed8)"}} onClick={copyDetails}>{copied ? "Copied!" : "Copy Details"}</button>
          <button className="rounded-lg px-4 py-2.5 text-base font-semibold text-white shadow-sm hover:shadow-md hover:brightness-110 transition" style={{background:"linear-gradient(135deg,#14b8a6,#0d9488)"}} onClick={locateMap}>Locate on Map</button>
          {isEdit && <a className="rounded-lg px-4 py-2.5 text-base font-semibold text-white shadow-sm hover:shadow-md hover:brightness-110 transition" style={{background:"linear-gradient(135deg,#f59e0b,#d97706)"}} href={"/invoice/" + orderId} target="_blank" rel="noreferrer" title="7-day guarantee card invoice ke saath print hota hai">Guarantee Card</a>}
          {isEdit && <a className="rounded-lg px-4 py-2.5 text-base font-semibold text-white shadow-sm hover:shadow-md hover:brightness-110 transition" style={{background:"linear-gradient(135deg,#8b5cf6,#7c3aed)"}} href={"/invoice/" + orderId} target="_blank" rel="noreferrer">Invoice</a>}
          {isEdit && can("orders.delete") && <button className="rounded-lg px-4 py-2.5 text-base font-semibold text-white shadow-sm hover:shadow-md hover:brightness-110 transition" style={{background:"linear-gradient(135deg,#ef4444,#dc2626)"}} onClick={del}>Delete</button>}
          <button className="rounded-lg px-5 py-2.5 text-base font-semibold text-white shadow-sm hover:shadow-md hover:brightness-110 transition disabled:opacity-60" style={{background:"linear-gradient(135deg,#22c55e,#16a34a)"}} disabled={saving || locked} onClick={save}>{locked ? "Lock hai" : saving ? "Saving..." : "Save"}</button>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap gap-2 items-center">
        {form.source && <span className={"badge text-xs px-2.5 py-1 " + (SRC_CHIP[form.source] ?? "bg-gray-100 text-gray-700")}>{form.source}</span>}
        {total >= 999 && <span className="px-2.5 py-1 rounded-full text-white text-xs font-bold shadow-sm" style={{ background: "linear-gradient(135deg,#8b5cf6,#7c3aed)" }}>High Value</span>}
        {isEdit && order?.orderStatus && <span className="badge bg-slate-100 text-slate-700 text-xs px-2.5 py-1">{order.orderStatus}</span>}
      </div>
      {isEdit && order?.orderStatus === "GPO Done" && (
        <div className="mb-3 rounded-xl border-2 border-amber-400 bg-amber-50 px-4 py-3 text-amber-900">
          <b>🔒 GPO Done — order lock hai.</b> Status / amount / address change nahi hoga. Manager / ZM / Super Admin unlock kar sakte hain.
          {canRemarkOnGpo ? " Remark aap upar wale panel se badal sakte hain." : " Remark bhi sirf Super Admin / Admin / Manager badal sakte hain."}
          {!locked && " Aapke paas unlock ka adhikar hai — status badal kar lock khol sakte hain."}
        </div>
      )}
      {remarkAtTop && remarkPanel}
      {tags.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-1 items-center">
          <span className="text-sm text-gray-500 mr-1">Sources:</span>
          {tags.map((t) => <span key={t} className={"badge text-[11px] " + (SRC_CHIP[t] ?? "bg-gray-100 text-gray-700")}>{t}</span>)}
        </div>
      )}
      {(isVip || isRisk || isHighValue) && (
        <div className="mb-4 flex flex-wrap gap-2 items-center">
          {isVip && <span className="px-2.5 py-1 rounded-full text-white text-xs font-bold shadow-sm" style={{ background: "linear-gradient(135deg,#f59e0b,#d97706)" }}>{"\u2B50"} VIP Customer</span>}
          {isHighValue && <span className="px-2.5 py-1 rounded-full text-white text-xs font-bold shadow-sm" style={{ background: "linear-gradient(135deg,#8b5cf6,#7c3aed)" }}>{"\uD83D\uDC8E"} High Value</span>}
          {isRisk && <span className="px-2.5 py-1 rounded-full text-white text-xs font-bold shadow-sm" style={{ background: "linear-gradient(135deg,#ef4444,#dc2626)" }}>{"\u26A0\uFE0F"} COD Risk</span>}
        </div>
      )}
      {err && <div className="mb-3 text-sm rounded-lg bg-red-50 text-red-700 px-3 py-2">{err}</div>}

      {custHist && totalCustOrders >= prefs.repeatMinOrders && (
        <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="badge bg-amber-200 text-amber-800 text-[11px]">Repeat Customer</span>
            <span className="text-sm font-semibold text-amber-800">{custHist.count} previous order{custHist.count > 1 ? "s" : ""}</span>
            {!isEdit && <span className="text-xs text-red-600 font-medium">- is number ka order pehle se hai, naya mat banaiye; niche se kholiye</span>}
          </div>
          <div className="mt-1 text-xs text-gray-700 flex flex-wrap gap-x-4 gap-y-0.5">
            {custHist.summary?.lastProduct && <span>Last product: {custHist.summary.lastProduct}</span>}
            {custHist.summary?.leadOwnerName && <span>Lead Owner: {custHist.summary.leadOwnerName}</span>}
            {custHist.summary?.totalOnlinePaid > 0 && <span>Online paid (all): Rs {custHist.summary.totalOnlinePaid}</span>}
            {custHist.summary?.lastFollowUp && <span>Last follow-up: {new Date(custHist.summary.lastFollowUp).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</span>}
          </div>
          <div className="mt-1 flex flex-col gap-0.5 max-h-28 overflow-auto">
            {custHist.orders.map((h: any) => (
              <button key={h.id} type="button" onClick={() => router.push("/orders/" + h.id)} className="text-left text-xs text-brand-dark hover:underline">
                {h.orderCode} - {new Date(h.dateTime).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })} - {h.productName} - {h.orderStatus} - Rs {Number(h.totalAmount ?? h.price)}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 2xl:grid-cols-4 gap-3 items-start">
        <div className="lg:col-span-2 2xl:col-span-3 space-y-3 min-w-0">
        <div className="card p-4">
          <div className="-mx-4 -mt-4 mb-3 px-4 py-3 rounded-t-xl text-white text-lg font-bold flex items-center gap-2 shadow-sm" style={{background:"linear-gradient(135deg,#2563EB,#06B6D4)"}}><span>{"\uD83D\uDC64"}</span>Customer & Order</div>
          <fieldset disabled={locked} className={locked ? "opacity-70" : ""}>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-2.5">
            <F label="Customer Name"><input className="input !px-4 !py-3 !text-base" value={form.customerName} onChange={(e) => set("customerName", e.target.value)} /></F>
            <div className="border-l-[3px] pl-2" style={{borderColor:"#3b82f6"}}><label className="label !text-sm !font-semibold !mb-1.5" style={{color:"#3b82f6"}}>Contact Number</label><input className="input !px-4 !py-3 !text-base" value={form.contactNumber} onChange={(e) => set("contactNumber", e.target.value)} placeholder="10 digits" />{String(form.contactNumber || "").replace(/\D/g, "").length >= 10 && <a className="mt-1.5 inline-block rounded-lg bg-emerald-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-emerald-700" href={"tel:+91" + String(form.contactNumber).replace(/\D/g, "").slice(-10)}>📞 Call Now</a>}</div>
            <F label="Alternate Mobile (optional)"><input className="input !px-4 !py-3 !text-base" value={form.altMobile} onChange={(e) => set("altMobile", e.target.value)} placeholder="10 digits" /></F>
            <F label="Email (optional)"><input className="input !px-4 !py-3 !text-base" value={form.email} onChange={(e) => set("email", e.target.value)} /></F>
            <div className="border-l-[3px] pl-2" style={{ borderColor: "#f97316" }}>
              <label className="label !text-sm !font-semibold !mb-1.5" style={{ color: "#f97316" }}>Product</label>
              <button type="button" disabled={locked} onClick={() => setPickerOpen(true)} className="input !px-4 !py-3 !text-base w-full text-left bg-white hover:border-orange-400 transition disabled:opacity-60" title="Packet mein kya-kya gaya, select karein">
                {itemsSummaryText || "Product select karein…"}
              </button>
              <button type="button" disabled={locked} onClick={() => setPickerOpen(true)} className="mt-1.5 inline-block rounded-full bg-orange-100 text-orange-800 px-2.5 py-1 text-xs font-bold hover:bg-orange-200 disabled:opacity-60">
                ⚖ {itemsWeight} g · QTY {itemsQty} · ✎ badlein
              </button>
            </div>
            <F label="Quantity"><input className="input !px-4 !py-3 !text-base bg-gray-50" type="number" value={itemsQty || form.quantity} readOnly title="Packet picker se auto" /></F>
            <F label="Weight (gram)"><input className="input !px-4 !py-3 !text-base bg-gray-50" type="number" value={itemsWeight} readOnly title="Packet picker se auto (qty × product weight)" /></F>
            <div className="md:col-span-2 lg:col-span-3"><F label="Address"><textarea className="input !px-4 !py-2.5 !text-base" rows={2} value={form.address} onChange={(e) => set("address", e.target.value)} /></F></div>
            <div>
              <label className="label !text-sm !font-semibold !mb-1.5" style={{color:"#6366f1"}}>Pincode</label>
              <input className="input !px-4 !py-3 !text-base" value={form.pincode} onChange={(e) => onPincode(e.target.value)} placeholder="6 digits" />
              {pinMsg && <p className={"text-xs mt-1 " + (pinMsg.kind === "ok" ? "text-emerald-600" : pinMsg.kind === "loading" ? "text-gray-500" : pinMsg.kind === "warn" ? "text-amber-600" : "text-red-600")}>{pinMsg.text}</p>}
            </div>
            <F label="Sub Post Office"><select className="input !px-4 !py-3 !text-base" value={form.subPostOffice} onChange={(e) => set("subPostOffice", e.target.value)}>
              <option value="">{subOffices.length ? "Select karein" : "Pincode bharein"}</option>
              {form.subPostOffice && !subOffices.some((o) => o.place === form.subPostOffice) && <option value={form.subPostOffice}>{form.subPostOffice}</option>}
              {subOffices.map((o) => <option key={o.place} value={o.place}>{o.place}</option>)}
            </select></F>
            <F label="Branch Post Office (optional)"><select className="input !px-4 !py-3 !text-base" value={form.branchPostOffice} onChange={(e) => onBranchPostOffice(e.target.value)}>
              <option value="">- koi nahi -</option>
              {form.branchPostOffice && !branchOffices.some((o) => o.place === form.branchPostOffice) && <option value={form.branchPostOffice}>{form.branchPostOffice}</option>}
              {branchOffices.map((o) => <option key={o.place} value={o.place}>{o.place}</option>)}
            </select></F>
            <F label="City"><input className="input !px-4 !py-3 !text-base" value={form.city} onChange={(e) => set("city", e.target.value)} /></F>
            <F label="State"><select className="input !px-4 !py-3 !text-base" value={form.stateId} onChange={(e) => { set("stateId", e.target.value); set("districtId", ""); setDistrictText(""); }}><option value="">-</option>{states.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></F>
            <F label="District"><input className="input !px-4 !py-3 !text-base" list="district-options" placeholder="Type district name" value={districtText} onChange={(e) => { setDistrictText(e.target.value); set("districtId", ""); }} /><datalist id="district-options">{districts.map((dd) => <option key={dd.id} value={dd.name} />)}</datalist></F>
            <F label="Source"><select className="input !px-4 !py-3 !text-base" value={form.source} onChange={(e) => set("source", e.target.value)}>{sourceOptions.map((s) => <option key={s} value={s}>{s}</option>)}</select></F>
            <F label="Status"><select className="input !px-4 !py-3 !text-base" value={form.orderStatus} onChange={(e) => { set("orderStatus", e.target.value); set("followUpDate", ""); }}>{(form.orderStatus && !statuses.includes(form.orderStatus) ? [form.orderStatus, ...statuses] : statuses).map((s) => <option key={s} value={s}>{s}</option>)}</select></F>
            {true && (
              <div className={"md:col-span-2 lg:col-span-3 rounded-xl border-2 p-3 " + (form.orderStatus === "Callback" ? "border-orange-300 bg-orange-50" : form.orderStatus === "Future Delivery" ? "border-blue-300 bg-blue-50" : "border-amber-300 bg-amber-50")}>
                <label className={"block text-sm font-bold mb-1.5 " + (form.orderStatus === "Callback" ? "text-orange-700" : form.orderStatus === "Future Delivery" ? "text-blue-700" : "text-amber-700")}>
                  {isOptional ? "🔔 " : "📅 "}{needsFollowUp ? fuLabel : "Follow-up Date"}{needsFollowUp && !isOptional && <span className="text-red-500 ml-1">*</span>}
                  {maxDateStr && <span className="ml-2 text-xs font-normal text-gray-400">(Today to {maxDateStr})</span>}
                </label>
                <input type="date" className="input w-full !px-4 !py-3 !text-base" value={form.followUpDate} min={todayStr} max={maxDateStr || undefined} onChange={(e) => set("followUpDate", e.target.value)} />
                {form.followUpDate && (
                  <div className="mt-1 flex items-center justify-between">
                    <span className="text-xs text-gray-500">Selected: <b>{new Date(form.followUpDate + "T00:00:00").toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })}</b></span>
                    <button type="button" className="text-xs text-red-500 hover:underline" onClick={() => set("followUpDate", "")}>Clear</button>
                  </div>
                )}
              </div>
            )}
            {isEdit && !remarkAtTop && (
              <div className="md:col-span-2 lg:col-span-3">
                {remarkReadOnly ? (
                  <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4">
                    <div className="text-base font-bold text-emerald-800 mb-1">रिमार्क</div>
                    {form.remark ? <div className="mb-2 whitespace-pre-wrap rounded-lg bg-white/80 border border-emerald-100 px-3 py-2 text-sm text-gray-700 max-h-32 overflow-auto">{form.remark}</div>
                      : <p className="mb-2 text-sm text-gray-500">Abhi koi remark nahi hai.</p>}
                    <p className="text-xs font-semibold text-amber-700">🔒 GPO Done order par remark sirf Super Admin / Admin / Manager badal sakte hain.</p>
                  </div>
                ) : remarkPanel}
              </div>
            )}
            {!isEdit && <div className="md:col-span-2 lg:col-span-3"><F label="Remark"><textarea className="input !px-4 !py-2.5 !text-base" rows={1} value={form.remark} onChange={(e) => set("remark", e.target.value)} /></F></div>}
          </div>
          </fieldset>
        </div>

        {isEdit && (
          <div className="card p-4">
            <div className="-mx-4 -mt-4 mb-3 px-4 py-3 rounded-t-xl text-white text-lg font-bold flex items-center gap-2 shadow-sm" style={{background:"linear-gradient(135deg,#7c3aed,#2563eb)"}}><span>{"\uD83D\uDCDC"}</span>Order Timeline</div>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {([["sab", "Sab"], ["agent", "Agent ka kaam"], ["call", "Call"], ["sms", "SMS"], ["courier", "Courier"]] as const).map(([k, label]) => {
                const n = k === "sab" ? timeline.length : timeline.filter((e: any) => e.cat === k).length;
                return <button key={k} type="button" onClick={() => setTlTab(k)} className={"rounded-full px-3 py-1.5 text-sm font-semibold transition " + (tlTab === k ? "bg-violet-600 text-white shadow-sm" : "bg-gray-100 text-gray-700 hover:bg-gray-200")}>{label} ({n})</button>;
              })}
            </div>
            <div className="max-h-96 overflow-auto pr-1">
              {timeline.length === 0 && <p className="text-xs text-gray-400 p-3">Abhi koi activity nahi. Order create, assign, har status-change aur shipping update yahan ek hi jagah, sabse naya upar dikhega.</p>}
              {timeline.filter((e: any) => tlTab === "sab" || e.cat === tlTab).length === 0 && timeline.length > 0 && <p className="text-xs text-gray-400 p-3">Is tab me abhi kuch nahi hai.</p>}
              {timeline.length > 0 && (() => {
                const DOT: Record<string,string> = { slate:"#94a3b8", violet:"#8b5cf6", amber:"#f59e0b", red:"#ef4444", status:"#0ea5e9" };
                const SRC: Record<string,string> = { manual:"bg-blue-100 text-blue-700", bulk:"bg-purple-100 text-purple-700", webhook:"bg-emerald-100 text-emerald-700" };
                return (
                  <ol className="relative border-l-2 border-gray-200 ml-3 space-y-3 py-1">
                    {timeline.filter((e: any) => tlTab === "sab" || e.cat === tlTab).map((e: any, i: number) => (
                      <li key={i} className="ml-4 relative">
                        <span className="absolute rounded-full ring-2 ring-white" style={{ width:10, height:10, left:-21, top:3, background: DOT[e.tone] || "#94a3b8" }} />
                        <div className="flex justify-between gap-2 items-start">
                          <span className="font-semibold text-xs text-gray-900 break-words">{e.icon} {e.title}</span>
                          <span className="text-[10px] text-gray-400 shrink-0">{fmtIST(e.ts)}</span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-2 flex-wrap">
                          {e.actor && <span className="badge bg-violet-100 text-violet-700 text-[10px]">{e.actor}</span>}
                          {e.badge && <span className={"badge text-[10px] " + (SRC[e.badge] ?? "bg-gray-100 text-gray-700")}>{e.badge}</span>}
                          {e.sub && <span className="text-[11px] text-gray-500 break-words">{e.sub}</span>}
                        </div>
                      </li>
                    ))}
                  </ol>
                );
              })()}
            </div>
          </div>
        )}
        </div>

        <div className="space-y-3">
          {isEdit && order && (
            <div className="card p-4">
              <div className="-mx-4 -mt-4 mb-3 px-4 py-3 rounded-t-xl text-white text-lg font-bold flex items-center gap-2 shadow-sm" style={{background:"linear-gradient(135deg,#334155,#64748b)"}}><span>ℹ️</span>Information</div>
              <div className="space-y-2 text-sm">
                {[["Order Date", fmtIST(order.dateTime)], ["Last Activity", fmtIST(order.lastActivityAt || order.updatedAt)], ["Created By", order.createdByName || "-"], ["Assigned To", order.leadOwner?.name || "Not assigned"], ["Last Updated", fmtIST(order.updatedAt)]].map(([k, v]) => (
                  <div key={k} className="flex justify-between gap-2"><span className="text-gray-500">{k}</span><span className="font-semibold text-gray-800 text-right">{v}</span></div>
                ))}
              </div>
            </div>
          )}
          <div className="card p-4">
            <div className="-mx-4 -mt-4 mb-3 px-4 py-3 rounded-t-xl text-white text-lg font-bold flex items-center gap-2 shadow-sm" style={{background:"linear-gradient(135deg,#22C55E,#16A34A)"}}><span>{"\uD83D\uDCB0"}</span>Payment Information</div>
            <fieldset disabled={locked} className={locked ? "opacity-70" : ""}>
            <div className="space-y-2.5">
              <F label="Unit Price (Rs)"><input className="input !px-4 !py-3 !text-base" type="number" value={form.price} onChange={(e) => set("price", e.target.value)} /></F>
              <F label="Total Amount (Rs)"><input className="input !px-4 !py-3 !text-base" type="number" value={form.totalAmount} onChange={(e) => set("totalAmount", e.target.value)} placeholder={"auto: " + (Number(form.price) * qty)} /></F>
              <F label="Online Payment Received (Rs)"><input className="input !px-4 !py-3 !text-base" type="number" value={form.onlinePaid} onChange={(e) => set("onlinePaid", e.target.value)} /></F>
              <div className="rounded-lg px-3 py-2.5 flex items-center justify-between border-2" style={{background: balance>0?"#fef2f2":"#f0fdf4", borderColor: balance>0?"#fecaca":"#bbf7d0"}}>
                <span className={"text-sm font-bold " + (balance>0?"text-red-700":"text-green-700")}>Balance / COD Collectable</span>
                <span className={"text-2xl font-extrabold " + (balance>0?"text-red-600":"text-green-600")}>Rs {balance}</span>
              </div>
              <F label="Payment Mode"><select className="input !px-4 !py-3 !text-base" value={form.paymentMode} onChange={(e) => set("paymentMode", e.target.value)}><option>COD</option><option>Prepaid</option><option>Partial</option></select></F>
              <F label="Payment Status"><select className="input !px-4 !py-3 !text-base" value={form.paymentStatus} onChange={(e) => set("paymentStatus", e.target.value)}><option>Pending</option><option>Completed</option></select></F>
            </div>
            </fieldset>
          </div>

          {isEdit && order && (() => { const bk = order.indiaPostBooking;
            const labelRow = (hist || []).find((h: any) => /label print/i.test(String(h.remark || "")));
            const row = (k: string, v: any) => v ? <div className="flex justify-between gap-2"><span className="text-gray-500">{k}</span><span className="font-semibold text-gray-800 text-right break-all">{v}</span></div> : null;
            return (
            <div className="card p-4">
              <div className="-mx-4 -mt-4 mb-3 px-4 py-3 rounded-t-xl text-white text-lg font-bold flex items-center gap-2 shadow-sm" style={{background:"linear-gradient(135deg,#f59e0b,#b45309)"}}><span>📮</span>India Post</div>
              {bk ? <div className="space-y-2 text-sm">
                {row("Article No", bk.barcode)}
                {row("Status", bk.trackingStatus || bk.status)}
                {row("Service", bk.service + (bk.weightGrams ? " · " + bk.weightGrams + "g" : ""))}
                {bk.tariff != null && row("Tariff (estimate)", "Rs " + bk.tariff)}
                {row("Booked", fmtIST(bk.createdAt))}
                {bk.currentLocation && <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2"><div className="text-[11px] font-bold tracking-wide text-amber-700">ABHI YAHAN HAI</div><div className="font-semibold text-amber-900">{bk.currentLocation}</div></div>}
                {bk.lastTrackingAt && row("Last Update", fmtIST(bk.lastTrackingAt))}
                {row("Delivery Office", form.branchPostOffice || form.subPostOffice || mainOffice?.place || "")}
                {row("Label Print", labelRow ? ("Print hua · " + fmtIST(labelRow.createdAt) + (labelRow.addedBy?.name || labelRow.addedByName ? " · " + (labelRow.addedBy?.name || labelRow.addedByName) : "")) : "Abhi print nahi hua")}
                <div className="flex flex-wrap gap-2 pt-1">
                  {(user?.role === "SUPER_ADMIN" || user?.role === "MANAGER") && <a href="/india-post" className="rounded-lg bg-amber-100 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-200">Edit</a>}
                  <button type="button" disabled={!!ipBusy} onClick={trackIndiaPost} className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50">{ipBusy === "track" ? "..." : "Track"}</button>
                  <button type="button" onClick={() => { navigator.clipboard?.writeText(bk.barcode); setIpMsg("Article No copied"); }} className="rounded-lg bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-200">Copy</button>
                  <a href="https://www.indiapost.gov.in/" target="_blank" rel="noreferrer" className="rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100">Tracking Link</a>
                  <button type="button" onClick={printIndiaPostLabel} className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900">Label Print</button>
                </div>
              </div> : <div className="space-y-2">
                <p className="text-sm text-gray-500">Is order ki India Post booking abhi nahi hui. Weight upar wale field se jayega ({Number(form.packageWeight) || 500}g), COD Rs {balance > 0 ? balance : 0}.</p>
                <div className="flex gap-2">
                  <button type="button" disabled={!!ipBusy} onClick={() => bookIndiaPost("manual")} className="flex-1 rounded-lg bg-amber-600 px-3 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50">{ipBusy === "manual" ? "Booking..." : "Book India Post (Manual)"}</button>
                  <button type="button" disabled={!!ipBusy} onClick={() => bookIndiaPost("api")} className="rounded-lg bg-gray-100 px-3 py-2 text-sm font-semibold text-gray-700 hover:bg-gray-200 disabled:opacity-50">{ipBusy === "api" ? "..." : "API Booking"}</button>
                </div>
              </div>}
              {ipMsg && <p className="mt-2 text-xs text-gray-700 bg-gray-50 rounded-lg p-2">{ipMsg}</p>}
            </div> ); })()}

          {isEdit && (
            <div className="card p-4">
              <div className="-mx-4 -mt-4 mb-3 px-4 py-3 rounded-t-xl text-white text-lg font-bold flex items-center gap-2 shadow-sm" style={{background:"linear-gradient(135deg,#6366f1,#4338ca)"}}><span>{"\uD83D\uDE9A"}</span>Shiprocket</div>
              {order?.awbCode ? (
                <div className="space-y-2 text-sm">
                  <div className="flex justify-between"><span className="text-gray-500">Courier</span><span className="font-semibold text-gray-800">{order.courierName || "-"}</span></div>
                  <div className="flex justify-between"><span className="text-gray-500">AWB</span><span className="font-mono font-semibold text-gray-800">{order.awbCode}</span></div>
                  <div className="flex justify-between"><span className="text-gray-500">Shipment ID</span><span className="font-mono text-gray-700">{order.shipmentId || "-"}</span></div>
                  <div className="flex justify-between"><span className="text-gray-500">Status</span><span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-700">{order.trackingStage || order.shippingStatus || "Booked"}</span></div>
                  {(order.rtoStatus || order.ndrStatus) && <div className="flex justify-between"><span className="text-gray-500">Flag</span><span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">{order.rtoStatus || order.ndrStatus}</span></div>}
                  {order.expectedDelivery && <div className="flex justify-between"><span className="text-gray-500">Expected</span><span className="text-gray-700">{new Date(order.expectedDelivery).toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" })}</span></div>}
                  {order.lastTrackedAt && <div className="text-[10px] text-gray-400 text-right">Last update: {new Date(order.lastTrackedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</div>}
                  <div className="flex flex-wrap gap-2 pt-1">
                    {can("shiprocket.track") && <button type="button" onClick={() => setShowShip(true)} className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700">Track / Manage</button>}
                    <button type="button" onClick={() => { navigator.clipboard?.writeText(order.awbCode); setSrMsg("AWB copied"); }} className="rounded-lg bg-gray-100 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-200">Copy AWB</button>
                    <a href={"https://shiprocket.co/tracking/" + order.awbCode} target="_blank" rel="noreferrer" className="rounded-lg bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100">Tracking Link</a>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  {srMissing.length > 0 ? (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">
                      <div className="font-semibold">{"\u26A0\uFE0F"} Booking Blocked - missing:</div>
                      <ul className="mt-1 list-disc pl-4">{srMissing.map((x) => <li key={x}>{x}</li>)}</ul>
                      <div className="mt-1">Inhe bharein aur Save karein, phir Book karein.</div>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-xs text-emerald-700">{"\u2705"} Ready to book - saari required fields bhari hui hain.</div>
                  )}
                  {can("shiprocket.book") ? (
                    <button type="button" disabled={srBusy || srMissing.length > 0} onClick={() => setShowCourier(true)} className="w-full rounded-lg bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed">{srBusy ? "Booking..." : "Book with Shiprocket"}</button>
                  ) : <p className="text-xs text-gray-400">Booking permission nahi hai.</p>}
                </div>
              )}
              {srMsg && <div className="mt-2 rounded-lg bg-gray-50 p-2 text-xs text-gray-700">{srMsg}</div>}
            </div>
          )}
          <div className="card p-4">
            <div className="-mx-4 -mt-4 mb-3 px-4 py-3 rounded-t-xl text-white text-lg font-bold flex items-center gap-2 shadow-sm" style={{background:"linear-gradient(135deg,#8B5CF6,#7C3AED)"}}><span>{"\uD83D\uDCBC"}</span>Lead Assignment</div>
            <fieldset disabled={locked} className={locked ? "opacity-70" : ""}>
            {canAssign ? (
              <F label="Lead Owner (assign / change)">
                <select className="input !px-4 !py-3 !text-base" value={form.leadOwnerId} onChange={(e) => set("leadOwnerId", e.target.value)}>
                  <option value="">Not assigned</option>
                  {assignable.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </F>
            ) : (
              <div>
                <label className="label !text-sm !font-semibold !mb-1.5">Lead Owner</label>
                <p className="text-base font-medium text-gray-800 px-1 py-3">{order?.leadOwner?.name || "Not assigned"}</p>
              </div>
            )}
            <div className="mt-3">
              <F label="Dealer (optional)">
                <select className="input !px-4 !py-3 !text-base" value={form.dealerId} onChange={(e) => set("dealerId", e.target.value)}>
                  <option value="">No dealer</option>
                  {dealers.filter((d) => d.isActive || String(d.id) === String(form.dealerId)).map((d) => (
                    <option key={d.id} value={d.id}>{d.name}{d.city ? " (" + d.city + ")" : ""}{!d.isActive ? " (disabled)" : ""}</option>
                  ))}
                </select>
              </F>
            </div>
            {isEdit && order?.dealerAssignDate && <p className="text-[11px] text-gray-400 mt-1">Dealer assigned: {new Date(order.dealerAssignDate).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</p>}
            {isEdit && order?.agentAssignDate && <p className="text-[11px] text-gray-400 mt-1">Assigned: {new Date(order.agentAssignDate).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}</p>}
            </fieldset>
          </div>

          {/* Lead Timeline merged into the unified Order Timeline card (left column). */}
        </div>
      </div>
      {pickerOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={() => setPickerOpen(false)}>
          <div className="bg-white w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col max-h-[92vh]" onClick={(e) => e.stopPropagation()}>
            <div className="px-4 py-3 rounded-t-2xl text-white text-lg font-bold flex items-center justify-between" style={{ background: "linear-gradient(135deg,#f97316,#ea580c)" }}>
              <span>📦 Packet mein kya-kya gaya?</span>
              <button type="button" onClick={() => setPickerOpen(false)} className="rounded-lg bg-white/20 px-2.5 py-1 text-sm font-bold hover:bg-white/30">✕</button>
            </div>
            <div className="p-3 border-b border-gray-100">
              <input className="input !px-4 !py-3 !text-base w-full" placeholder="🔍 Item khojein…" value={pickerSearch} onChange={(e) => setPickerSearch(e.target.value)} />
            </div>
            <div className="overflow-y-auto flex-1 divide-y divide-gray-50">
              {products.filter((p) => !pickerSearch.trim() || p.name.toLowerCase().includes(pickerSearch.trim().toLowerCase())).map((p) => {
                const count = items.find((i) => i.productId === p.id)?.qty || 0;
                return (
                  <div key={p.id} className={"flex items-center gap-3 px-4 py-2.5 " + (count > 0 ? "bg-emerald-50" : "")}>
                    <span className="text-xl">{p.icon || "📦"}</span>
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-gray-900 truncate">{p.name}</div>
                      <div className="text-xs text-gray-500">{p.weightGrams ? p.weightGrams + " g" : "weight set nahi"}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button type="button" disabled={!count} onClick={() => stepProduct(p, -1)} className="h-9 w-9 rounded-lg bg-gray-100 text-lg font-extrabold text-gray-700 hover:bg-gray-200 disabled:opacity-40">−</button>
                      <span className={"w-8 text-center font-extrabold text-base " + (count ? "text-emerald-700" : "text-gray-400")}>{count}</span>
                      <button type="button" onClick={() => stepProduct(p, 1)} className="h-9 w-9 rounded-lg bg-emerald-600 text-lg font-extrabold text-white hover:bg-emerald-700">+</button>
                    </div>
                  </div>
                );
              })}
              {products.length === 0 && <p className="px-4 py-6 text-center text-sm text-gray-400">Inventory me abhi koi product nahi hai — Super Admin pehle Inventory page me product add karo, ya neeche Other me naam likh kar jodein.</p>}
              {items.filter((i) => !i.productId).map((i) => {
                const idx = items.indexOf(i);
                return (
                  <div key={"custom-" + idx} className="flex items-center gap-3 px-4 py-2.5 bg-emerald-50">
                    <span className="text-xl">🧺</span>
                    <div className="flex-1 min-w-0">
                      <div className="font-semibold text-gray-900 truncate">{i.name}</div>
                      <div className="text-xs text-gray-500">Other item{i.weightGrams ? " · " + i.weightGrams + " g" : ""}</div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button type="button" onClick={() => stepItem(idx, -1)} className="h-9 w-9 rounded-lg bg-gray-100 text-lg font-extrabold text-gray-700 hover:bg-gray-200">−</button>
                      <span className="w-8 text-center font-extrabold text-base text-emerald-700">{i.qty}</span>
                      <button type="button" onClick={() => stepItem(idx, 1)} className="h-9 w-9 rounded-lg bg-emerald-600 text-lg font-extrabold text-white hover:bg-emerald-700">+</button>
                    </div>
                  </div>
                );
              })}
            </div>
            <div className="p-3 border-t border-gray-100 space-y-2.5">
              <div className="flex gap-2">
                <span className="self-center text-sm font-semibold text-gray-600">Other:</span>
                <input className="input !px-3 !py-2.5 !text-base flex-1" placeholder="Catalogue me nahi hai to naam likhein" value={otherText} onChange={(e) => setOtherText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addOther(); } }} />
                <button type="button" disabled={!otherText.trim()} onClick={addOther} className="rounded-lg px-4 py-2.5 text-sm font-bold bg-orange-100 text-orange-800 hover:bg-orange-200 disabled:opacity-50">+ jodein</button>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="font-bold text-gray-800">Kul: {itemsQty} cheez · {itemsWeight} g</span>
                <button type="button" onClick={() => setPickerOpen(false)} className="rounded-lg px-6 py-2.5 text-base font-bold text-white shadow-sm hover:brightness-110" style={{ background: "linear-gradient(135deg,#22c55e,#16a34a)" }}>Theek hai ✓</button>
              </div>
            </div>
          </div>
        </div>
      )}
      {showCourier && order && <CourierSelectModal order={order} onClose={() => setShowCourier(false)} onConfirm={(courierId) => bookShiprocket(courierId)} />}
      {showShip && order && <ShipmentModal order={order} onClose={() => setShowShip(false)} onRebook={() => { setShowShip(false); setShowCourier(true); }} onAfter={() => reloadOrder()} />}
      {bookResult && <BookingResultModal result={bookResult} onClose={() => setBookResult(null)} onRetry={() => { setBookResult(null); setShowCourier(true); }} onOpenOrder={() => setBookResult(null)} />}
    </div>
  );
}
const FIELD_ACCENT: Record<string, string> = {"Customer Name":"#22c55e","Alternate Mobile (optional)":"#06b6d4","Email (optional)":"#8b5cf6","Product":"#f97316","Quantity":"#f97316","Address":"#14b8a6","City":"#0ea5e9","State":"#1d4ed8","District":"#7c3aed","Source":"#22c55e","Status":"#f97316","Remark":"#64748b","Unit Price (Rs)":"#16a34a","Total Amount (Rs)":"#16a34a","Online Payment Received (Rs)":"#2563eb","Payment Mode":"#16a34a","Payment Status":"#16a34a","Lead Owner (assign / change)":"#8b5cf6","Weight (gram)":"#f97316","Sub Post Office":"#b45309","Branch Post Office (optional)":"#92400e"};
function F({ label, children }: { label: string; children: React.ReactNode }) {
  const a = FIELD_ACCENT[label];
  return <div className={a ? "border-l-[3px] pl-2" : ""} style={a ? { borderColor: a } : undefined}><label className="label !text-sm !font-semibold !mb-1.5" style={a ? { color: a } : undefined}>{label}</label>{children}</div>;
}