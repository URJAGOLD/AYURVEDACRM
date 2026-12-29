import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission, ok, bad, audit } from "@/lib/apiHelpers";
import { can, canAssign, DEALER_ALLOWED_STATUSES } from "@/lib/permissions";
import { logStatusActivity } from "@/lib/statusActivity";
import { maybeSendMetaPurchase, META_CAPI_DELIVERED_STATUSES } from "@/lib/metaCapi";
import { normalizeItems, itemsSummary, replaceOrderItems, syncStockForOrder } from "@/lib/inventory";

export const runtime = "nodejs";

async function loadScoped(id: number, user: any) {
  const order = await prisma.order.findFirst({
    where: { id, isDeleted: false },
    include: {
      state: { select: { name:true } }, district: { select: { name:true } },
      dealer: { select: { id:true, name:true } }, leadOwner: { select: { id:true, name:true } },
      zoneManager: { select: { id:true, name:true } },
      indiaPostBooking: { include: { trackingEvents: { orderBy: { eventAt: "desc" }, take: 30 } } },
      items: { orderBy: { id: "asc" } },
      // addedBy {name} + addedByName snapshot scalar (survives user deletion) for the timeline.
      history: { orderBy: { createdAt: "desc" }, include: { addedBy: { select: { name:true } } } },
    },
  });
  if (!order) return null;
  if (!can(user, "orders.viewAll")) {
    if (user.role === "DEALER") { if (order.dealerId == null || order.dealerId !== (user.dealerId ?? -1)) return "forbidden"; }
    else if (order.leadOwnerId !== user.id) return "forbidden";
  }
  return order;
}

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const g = requirePermission(req, "orders.view");
  if (g instanceof Response) return g;
  const order = await loadScoped(Number(params.id), g.user);
  if (order === null) return bad("Order not found", 404);
  if (order === "forbidden") return bad("Forbidden", 403);
  const statusActivity = await prisma.orderStatusActivity.findMany({
    where: { orderId: Number(params.id) },
    orderBy: { changedAt: "desc" },
    take: 100,
    // changedBy {name} + changedByName snapshot scalar (survives user deletion).
    include: { changedBy: { select: { name: true } } },
  });
  const hist: any[] = (order as any).history || [];
  const createdRow = hist.find((h) => String(h.remark || "").trim() === "Order created");
  const subRow = hist.find((h) => String(h.remark || "").startsWith("Sub Post Office: "));
  const branchRow = hist.find((h) => String(h.remark || "").startsWith("Branch Post Office: "));
  return ok({ order: { ...order, statusActivity,
    createdByName: createdRow?.addedBy?.name || createdRow?.addedByName || null,
    subPostOffice: subRow ? String(subRow.remark).slice("Sub Post Office: ".length).trim() || null : null,
    branchPostOffice: branchRow ? String(branchRow.remark).slice("Branch Post Office: ".length).trim() || null : null,
    lastActivityAt: hist[0]?.createdAt || (order as any).updatedAt } });
}

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const g = requirePermission(req, "orders.edit");
  if (g instanceof Response) return g;
  const id = Number(params.id);
  const current = await loadScoped(id, g.user);
  if (current === null) return bad("Order not found", 404);
  if (current === "forbidden") return bad("Forbidden", 403);
  const b = await req.json().catch(() => ({}));
  if (g.user.role === "DEALER") {
    for (const k of Object.keys(b)) if (!["orderStatus","remark","followUpDate"].includes(k)) delete (b as any)[k];
    if (b.orderStatus && !DEALER_ALLOWED_STATUSES.includes(b.orderStatus)) return bad("Dealer login sirf ye status set kar sakta hai: " + DEALER_ALLOWED_STATUSES.join(", "), 403);
  }
  // Packet items: summary fields derived server-side from catalogue snapshots.
  const items = "items" in b ? await normalizeItems(b.items) : null;
  if (items) { const s = itemsSummary(items); b.productName = s.productName; b.quantity = s.quantity; if (s.packageWeight) b.packageWeight = s.packageWeight; }
  const data: any = {};
  for (const f of ["customerName","email","productName","productSku","address","city","source","reason","remark","paymentStatus","paymentMode"]) if (f in b) data[f] = b[f];
  if ("contactNumber" in b) data.contactNumber = String(b.contactNumber).replace(/\D/g, "");
  if ("quantity" in b) data.quantity = Number(b.quantity) || 1;
  if ("packageWeight" in b) data.packageWeight = (b.packageWeight === "" || b.packageWeight === null) ? null : Number(b.packageWeight);
  if ("price" in b) data.price = Number(b.price) || 0;
  if ("pincode" in b) data.pincode = String(b.pincode).replace(/\D/g, "");
  if ("altMobile" in b) data.altMobile = b.altMobile ? String(b.altMobile).replace(/\D/g, "").slice(-10) : null;
  if ("totalAmount" in b) data.totalAmount = (b.totalAmount === "" || b.totalAmount === null) ? null : Number(b.totalAmount);
  if ("onlinePaid" in b) data.onlinePaid = Number(b.onlinePaid) || 0;
  if ("stateId" in b) data.stateId = b.stateId ? Number(b.stateId) : null;
  if ("districtId" in b) data.districtId = b.districtId ? Number(b.districtId) : null;
  if ("followUpDate" in b) data.followUpDate = b.followUpDate ? new Date(b.followUpDate) : null;
  if ("orderStatus" in b && b.orderStatus !== current.orderStatus) {
    if (!can(g.user, "orders.changeStatus")) return bad("No permission to change status", 403);
    data.orderStatus = b.orderStatus;
  }
  if ("leadOwnerId" in b) {
    if (!canAssign(g.user)) return bad("Only Admin / Super Admin can reassign Lead Owner", 403);
    data.leadOwnerId = b.leadOwnerId ? Number(b.leadOwnerId) : null;
    data.agentAssignDate = b.leadOwnerId ? new Date() : null;
  }
  if ("dealerId" in b) {
    if (!canAssign(g.user)) return bad("Only Admin / Super Admin can assign Dealer", 403);
    data.dealerId = b.dealerId ? Number(b.dealerId) : null;
    data.dealerAssignDate = b.dealerId ? new Date() : null;
  }
  // GPO Done LOCK (server-side): Agent/Dealer/Viewer cannot change status,
  // amount, address or any other field on a GPO Done order. SUPER_ADMIN /
  // MANAGER / ZM (role or this order's zmId) may edit and unlock (change
  // status away from GPO Done).
  // Remark rule (Ravi 27 Dec): on a GPO Done order, remark add/change is
  // allowed ONLY for Super Admin / Admin (MANAGER) — everyone else gets 403,
  // including via this update path.
  const isManagerRole = ["SUPER_ADMIN", "MANAGER", "ZM", "ZONE_MANAGER"].includes(g.user.role) || (current as any).zmId === g.user.id;
  const canRemarkOnGpo = ["SUPER_ADMIN", "MANAGER"].includes(g.user.role);
  if ((current as any).orderStatus === "GPO Done" && !canRemarkOnGpo && "remark" in data &&
      String(data.remark ?? "") !== String((current as any).remark ?? ""))
    return bad("GPO Done order par remark sirf Super Admin / Admin / Manager badal sakte hain.", 403);
  if ((current as any).orderStatus === "GPO Done" && !isManagerRole) {
    const norm = (v: any) => v == null ? "" : v instanceof Date ? v.toISOString().slice(0, 10) : String(v);
    const changed = Object.keys(data).filter((k) =>
      !["agentAssignDate", "dealerAssignDate"].includes(k) && norm((current as any)[k]) !== norm(data[k]));
    if (changed.length) return bad("GPO Done order lock hai — status/amount/address/remark change nahi hoga. Manager/ZM/Super Admin unlock kar sakte hain, remark sirf Super Admin / Admin / Manager badal sakte hain.", 403);
    delete data.agentAssignDate; delete data.dealerAssignDate;
  }
  // Snapshot before-state for rollback support
  const before: Record<string, any> = {};
  const after: Record<string, any> = {};
  for (const k of Object.keys(data)) {
    const cv = (current as any)[k];
    before[k] = cv instanceof Date ? cv.toISOString() : (cv && typeof cv === "object" && "toNumber" in cv ? Number(cv) : cv);
    const nv = data[k];
    after[k] = nv instanceof Date ? nv.toISOString() : nv;
  }
  // Order Timeline diff: what actually changed, with actor name snapshot.
  const cur: any = current;
  const changes: string[] = [];
  const show = (v: any) => (v == null || v === "" ? "(blank)" : String(v).slice(0, 200));
  const diffText = (label: string, key: string) => {
    if (!(key in data)) return;
    const oldV = cur[key] ?? null, newV = data[key] ?? null;
    if (String(oldV ?? "") !== String(newV ?? "")) changes.push(label + ": " + show(oldV) + " \u2192 " + show(newV));
  };
  const diffNum = (label: string, key: string) => {
    if (!(key in data)) return;
    const oldV = cur[key] == null ? null : Number(cur[key]);
    const newV = data[key] == null ? null : Number(data[key]);
    if (oldV !== newV) changes.push(label + ": " + (oldV == null ? "(blank)" : oldV) + " \u2192 " + (newV == null ? "(blank)" : newV));
  };
  if (data.orderStatus) changes.push("Status: " + cur.orderStatus + " \u2192 " + data.orderStatus);
  if (cur.orderStatus === "GPO Done" && data.orderStatus && data.orderStatus !== "GPO Done")
    changes.unshift("\uD83D\uDD13 GPO Done lock khula (unlock) — " + g.user.name + " ne status badla");
  if ("leadOwnerId" in data && data.leadOwnerId !== cur.leadOwnerId) {
    const oldName = cur.leadOwner?.name ?? null;
    const newName = data.leadOwnerId
      ? ((await prisma.user.findUnique({ where: { id: data.leadOwnerId }, select: { name: true } }))?.name ?? ("#" + data.leadOwnerId))
      : null;
    if (!newName) changes.push("\uD83D\uDEAB Lead owner removed" + (oldName ? " (was " + oldName + ")" : ""));
    else if (!oldName) changes.push("\uD83E\uDDD1\u200D\uD83D\uDCBC Assigned \u2192 " + newName);
    else changes.push("\uD83D\uDD01 Reassigned: " + oldName + " \u2192 " + newName);
  }
  if ("dealerId" in data && data.dealerId !== cur.dealerId) {
    const oldName = cur.dealer?.name ?? null;
    const newName = data.dealerId
      ? ((await prisma.dealer.findUnique({ where: { id: data.dealerId }, select: { name: true } }))?.name ?? ("#" + data.dealerId))
      : null;
    changes.push("Dealer: " + show(oldName) + " \u2192 " + show(newName));
  }
  diffText("Remark", "remark");
  diffText("Address", "address");
  diffText("City", "city");
  diffText("Pincode", "pincode");
  if ("stateId" in data && data.stateId !== cur.stateId) {
    const newName = data.stateId
      ? ((await prisma.state.findUnique({ where: { id: data.stateId }, select: { name: true } }))?.name ?? ("#" + data.stateId))
      : null;
    changes.push("State: " + show(cur.state?.name ?? null) + " \u2192 " + show(newName));
  }
  if ("districtId" in data && data.districtId !== cur.districtId) {
    const newName = data.districtId
      ? ((await prisma.district.findUnique({ where: { id: data.districtId }, select: { name: true } }))?.name ?? ("#" + data.districtId))
      : null;
    changes.push("District: " + show(cur.district?.name ?? null) + " \u2192 " + show(newName));
  }
  diffNum("Price", "price");
  diffNum("Total Amount", "totalAmount");
  diffNum("Online Paid", "onlinePaid");
  diffText("Payment Status", "paymentStatus");
  diffText("Payment Mode", "paymentMode");
  diffText("Product", "productName");
  diffNum("Quantity", "quantity");
  diffNum("Weight (g)", "packageWeight");
  diffText("Mobile", "contactNumber");
  const updated = await prisma.order.update({ where: { id }, data });
  if (items) {
    const sig = (arr: any[]) => arr.map((i) => (i.productId || i.name) + "x" + i.qty).sort().join("|");
    const oldItems: any[] = (current as any).items || [];
    if (sig(oldItems) !== sig(items)) {
      await replaceOrderItems(id, items, { id: g.user.id, name: g.user.name });
      changes.push("📦 Packet badla: " + itemsSummary(items).productName);
    } else if (!oldItems.length) {
      await replaceOrderItems(id, items, { id: g.user.id, name: g.user.name });
    }
  }
  // Sub Post Office has no column (only packageWeight was added to schema):
  // persist selection as a history note, derived back in GET above.
  if (typeof b.subPostOffice === "string" && b.subPostOffice.trim()) {
    const prevSub = ((current as any).history || []).find((h: any) => String(h.remark || "").startsWith("Sub Post Office: "));
    const prevName = prevSub ? String(prevSub.remark).slice("Sub Post Office: ".length).trim() : "";
    if (prevName !== b.subPostOffice.trim())
      await prisma.orderHistory.create({ data: { orderId: id, status: (data.orderStatus || cur.orderStatus), remark: "Sub Post Office: " + b.subPostOffice.trim().slice(0, 200), addedById: g.user.id, addedByName: g.user.name } });
  }
  // Branch Post Office (optional BO): same history-note pattern. An empty
  // string is a real change ("- koi nahi -" selected after a BO), so it is
  // persisted too and reads back as null in GET above.
  if (typeof b.branchPostOffice === "string") {
    const prevBranch = ((current as any).history || []).find((h: any) => String(h.remark || "").startsWith("Branch Post Office: "));
    const prevName = prevBranch ? String(prevBranch.remark).slice("Branch Post Office: ".length).trim() : "";
    if (prevName !== b.branchPostOffice.trim())
      await prisma.orderHistory.create({ data: { orderId: id, status: (data.orderStatus || cur.orderStatus), remark: "Branch Post Office: " + b.branchPostOffice.trim().slice(0, 200), addedById: g.user.id, addedByName: g.user.name } });
  }
  if (changes.length) await prisma.orderHistory.create({ data: { orderId: id, status: (data.orderStatus || cur.orderStatus), remark: changes.join("; "), addedById: g.user.id, addedByName: g.user.name } });
  // Phase 4-A: clean status-activity log (additive; never blocks the update).
  if (data.orderStatus) await logStatusActivity({
    orderId: id,
    previousStatus: cur.orderStatus,
    newStatus: data.orderStatus,
    source: "manual",
    changedById: g.user.id,
    changedByName: g.user.name,
    leadOwnerId: ("leadOwnerId" in data ? data.leadOwnerId : cur.leadOwnerId),
    dealerId: ("dealerId" in data ? data.dealerId : cur.dealerId),
  });
  await audit(g.user.id, "order.update", "order", id, { changed: Object.keys(data), before, after });
  // Meta CAPI: Delivered / GPO Delivered -> Purchase (never blocks the update).
  if (data.orderStatus && META_CAPI_DELIVERED_STATUSES.includes(data.orderStatus)) {
    await maybeSendMetaPurchase(id).catch(() => {});
  }
  // Inventory: deduct on booked/dispatched, restore on Cancelled/RTO (idempotent).
  if (data.orderStatus) await syncStockForOrder(id, { id: g.user.id, name: g.user.name });
  return ok({ order: updated });
}

// Append-only actions from the order detail page. Remark never overwrites;
// on a GPO Done order only Super Admin / Admin (MANAGER) may add a remark.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const g = requirePermission(req, "orders.edit");
  if (g instanceof Response) return g;
  const id = Number(params.id);
  const current = await loadScoped(id, g.user);
  if (current === null) return bad("Order not found", 404);
  if (current === "forbidden") return bad("Forbidden", 403);
  const b = await req.json().catch(() => ({}));
  const cur: any = current;
  if (b.action === "add-remark") {
    if (cur.orderStatus === "GPO Done" && !["SUPER_ADMIN", "MANAGER"].includes(g.user.role))
      return bad("GPO Done order par remark sirf Super Admin / Admin / Manager badal sakte hain.", 403);
    const text = String(b.text || "").trim().slice(0, 2000);
    if (!text) return bad("Remark khali hai");
    const ist = new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true });
    const line = "[" + g.user.name + " \u00B7 " + ist + " IST] " + text;
    const remark = cur.remark ? String(cur.remark) + "\n" + line : line;
    await prisma.order.update({ where: { id }, data: { remark } });
    await prisma.orderHistory.create({ data: { orderId: id, status: cur.orderStatus, remark: "\u0930\u093F\u092E\u093E\u0930\u094D\u0915 \u091C\u094B\u0921\u093C\u093E: " + text, addedById: g.user.id, addedByName: g.user.name } });
    await audit(g.user.id, "order.remark.add", "order", id, { text });
    return ok({ remark });
  }
  if (b.action === "label-print") {
    await prisma.orderHistory.create({ data: { orderId: id, status: cur.orderStatus, remark: "\uD83C\uDFF7\uFE0F India Post label print kiya" + (cur.indiaPostBooking?.barcode ? " (" + cur.indiaPostBooking.barcode + ")" : ""), addedById: g.user.id, addedByName: g.user.name } });
    await audit(g.user.id, "order.label.print", "order", id, {});
    return ok({ success: true });
  }
  return bad("Unknown action");
}

export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const g = requirePermission(req, "orders.delete");
  if (g instanceof Response) return g;
  const id = Number(params.id);
  const current = await loadScoped(id, g.user);
  if (current === null) return bad("Order not found", 404);
  if (current === "forbidden") return bad("Forbidden", 403);
  await prisma.order.update({ where: { id }, data: { isDeleted: true } });
  await audit(g.user.id, "order.delete", "order", id, { before: { isDeleted: false }, after: { isDeleted: true }, orderCode: (current as any).orderCode });
  return ok({ success: true });
}