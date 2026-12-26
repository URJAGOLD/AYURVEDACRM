import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission, ok, bad, audit } from "@/lib/apiHelpers";
import { can, canAssign, DEALER_ALLOWED_STATUSES } from "@/lib/permissions";
import { logStatusActivity } from "@/lib/statusActivity";
import { maybeSendMetaPurchase, META_CAPI_DELIVERED_STATUSES } from "@/lib/metaCapi";

export const runtime = "nodejs";

async function loadScoped(id: number, user: any) {
  const order = await prisma.order.findFirst({
    where: { id, isDeleted: false },
    include: {
      state: { select: { name:true } }, district: { select: { name:true } },
      dealer: { select: { id:true, name:true } }, leadOwner: { select: { id:true, name:true } },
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
  return ok({ order: { ...order, statusActivity } });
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
  const data: any = {};
  for (const f of ["customerName","email","productName","productSku","address","city","source","reason","remark","paymentStatus","paymentMode"]) if (f in b) data[f] = b[f];
  if ("contactNumber" in b) data.contactNumber = String(b.contactNumber).replace(/\D/g, "");
  if ("quantity" in b) data.quantity = Number(b.quantity) || 1;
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
  diffText("Mobile", "contactNumber");
  const updated = await prisma.order.update({ where: { id }, data });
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
  return ok({ order: updated });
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