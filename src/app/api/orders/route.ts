import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission, ok, bad, audit } from "@/lib/apiHelpers";
import { can, scopeFilter, isAdminOrManager } from "@/lib/permissions";
import { buildOrderCode } from "@/lib/excel";
import {
  REVENUE_STATUSES, ACTIVITY_SOURCES,
  buildOrdersWhere, needsRepeatPhones, resolveRepeatPhones,
} from "@/lib/statuses";
import { getCrmSettings } from "@/lib/settings";
import { normalizeItems, itemsSummary, replaceOrderItems, syncStockForOrder } from "@/lib/inventory";

export const runtime = "nodejs";

// LIST + FILTER. Token-based (no userid in URL). DATA SCOPING: without orders.viewAll,
// the user only sees orders where leadOwnerId = their own id (dealer: own dealerId).
// All filter/chip/search logic lives in buildOrdersWhere (@/lib/statuses), shared
// with /api/orders/buckets (counts) and /api/orders/export — no drift.
// ?idsOnly=1 returns just matching ids (select-all-matching, same filters).
export async function GET(req: NextRequest) {
  const g = requirePermission(req, "orders.view");
  if (g instanceof Response) return g;
  const { user } = g;
  const sp = req.nextUrl.searchParams;
  // Adhure order (Abandoned Cart) sirf Super Admin/Admin/Manager (Ravi 27 Dec).
  if (!isAdminOrManager(user) && (sp.get("source") || "").split(",").map((v) => v.trim()).includes("Abandoned Cart"))
    return bad("Adhure order sirf Super Admin/Admin/Manager ke liye hain", 403);
  const page = Math.max(1, Number(sp.get("page") || 1));
  const limit = Math.min(50000, Math.max(1, Number(sp.get("limit") || 10)));
  const scope = scopeFilter(user);
  const viewAll = can(user, "orders.viewAll");
  const { preferences } = await getCrmSettings();
  const repeatPhones = needsRepeatPhones(sp) ? await resolveRepeatPhones(prisma, scope) : null;
  const where = buildOrdersWhere(sp, {
    scope, userId: user.id, viewAll,
    highValueThreshold: preferences.highValueThreshold, repeatPhones,
  });

  if (sp.get("idsOnly") === "1") {
    const rows = await prisma.order.findMany({ where, select: { id: true }, orderBy: { id: "desc" } });
    return ok({ ids: rows.map((r) => r.id), total: rows.length });
  }

  const [orders, total] = await Promise.all([
    prisma.order.findMany({ where, skip: (page - 1) * limit, take: limit, orderBy: { id: "desc" },
      include: {
        state: { select: { name: true } }, district: { select: { name: true } },
        dealer: { select: { name: true } }, leadOwner: { select: { id: true, name: true } },
        zoneManager: { select: { name: true } },
        indiaPostBooking: { select: {
          barcode: true, status: true, mode: true, service: true, codAmount: true,
          weightGrams: true, lengthCm: true, breadthCm: true, heightCm: true,
          trackingStatus: true, currentLocation: true, lastTrackingAt: true,
          trackingEvents: { orderBy: { eventAt: "desc" }, take: 1, select: { status: true, location: true, eventAt: true } },
        } },
      } }),
    prisma.order.count({ where }),
  ]);

  // Repeat / VIP / COD-risk badges from scoped phone history (unchanged basis).
  const phones = Array.from(new Set(orders.map((o) => o.contactNumber).filter(Boolean)));
  if (phones.length) {
    const histScope: any = { isDeleted: false, contactNumber: { in: phones } };
    Object.assign(histScope, scope);
    const hist = await prisma.order.findMany({ where: histScope, select: { contactNumber: true, orderStatus: true, price: true, quantity: true, totalAmount: true, source: true } });
    const CONF = REVENUE_STATUSES; const RISK = ["Cancelled", "Confirm cancel", "Cancel pending", "Final cancel", "Dealer Cancel", "RTO"]; const cmap: Record<string, { count: number; spent: number; risk: boolean }> = {};
    hist.forEach((h: any) => { const k = h.contactNumber; if (!k) return; if (ACTIVITY_SOURCES.includes(h.source)) return; if (!cmap[k]) cmap[k] = { count: 0, spent: 0, risk: false }; cmap[k].count += 1; const amt = h.totalAmount != null ? Number(h.totalAmount) : Number(h.price) * (h.quantity || 1); if (CONF.includes(h.orderStatus)) cmap[k].spent += amt; if (RISK.includes(h.orderStatus)) cmap[k].risk = true; });
    orders.forEach((o: any) => { const m = cmap[o.contactNumber]; o.sameCount = m ? m.count : 1; o.custSpent = m ? Math.round(m.spent) : 0; o.custRisk = m ? m.risk : false; });
  }

  // Last activity per order: max(status-activity, history), updatedAt fallback.
  const pageIds = orders.map((o) => o.id);
  if (pageIds.length) {
    const [sa, hi] = await Promise.all([
      prisma.orderStatusActivity.groupBy({ by: ["orderId"], where: { orderId: { in: pageIds } }, _max: { changedAt: true } }),
      prisma.orderHistory.groupBy({ by: ["orderId"], where: { orderId: { in: pageIds } }, _max: { createdAt: true } }),
    ]);
    const lastMap: Record<number, number> = {};
    sa.forEach((a: any) => { if (a._max.changedAt) lastMap[a.orderId] = Math.max(lastMap[a.orderId] || 0, +new Date(a._max.changedAt)); });
    hi.forEach((a: any) => { if (a._max.createdAt) lastMap[a.orderId] = Math.max(lastMap[a.orderId] || 0, +new Date(a._max.createdAt)); });
    orders.forEach((o: any) => {
      const t = lastMap[o.id] || (o.updatedAt ? +new Date(o.updatedAt) : 0);
      o.lastActivityAt = t ? new Date(t).toISOString() : null;
    });
  }

  // Status-wise activity count for the selected status-change window (scoped).
  let statusActivitySummary: { status: string; count: number }[] | null = null;
  { const sf2 = sp.get("statusFrom"), st2 = sp.get("statusTo"), sStat = sp.get("statusChange");
    if (sf2 || st2) {
      const saWhere: any = {
        changedAt: { ...(sf2 ? { gte: new Date(sf2 + "T00:00:00.000+05:30") } : {}), ...(st2 ? { lte: new Date(st2 + "T23:59:59.999+05:30") } : {}) },
        order: { isDeleted: false, ...scope },
        ...(sStat ? { newStatus: sStat } : {}),
      };
      const grp = await prisma.orderStatusActivity.groupBy({ by: ["newStatus"], where: saWhere, _count: { _all: true } });
      statusActivitySummary = grp.map((x: any) => ({ status: x.newStatus, count: x._count._all })).sort((a, b) => b.count - a.count);
    }
  }
  return ok({ orders, total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)), statusActivitySummary });
}

export async function POST(req: NextRequest) {
  const g = requirePermission(req, "orders.create");
  if (g instanceof Response) return g;
  const b = await req.json().catch(() => ({}));
  // Packet items from inventory picker: summary fields derived server-side.
  const items = await normalizeItems(b.items);
  if (items) { const s = itemsSummary(items); b.productName = s.productName; b.quantity = s.quantity; if (s.packageWeight) b.packageWeight = s.packageWeight; }
  if (!b.customerName || !b.contactNumber || !b.productName) return bad("customerName, contactNumber, productName required");
  const phone = String(b.contactNumber).replace(/\D/g, "");
  if (!/^\d{10}$/.test(phone)) return bad("contactNumber must be 10 digits");
  const dup = await prisma.order.findFirst({
    where: { contactNumber: phone, isDeleted: false, dateTime: { gte: new Date(Date.now() - 30*864e5) } },
    select: { orderCode: true },
  });
  const maxRow = await prisma.order.aggregate({ _max: { id: true } });
  const nextSeq = (maxRow._max.id || 0) + 1;
  const order = await prisma.order.create({ data: {
    orderCode: buildOrderCode(349317 + nextSeq),
    customerName: b.customerName, contactNumber: phone, email: b.email || null,
    productName: b.productName, productSku: b.productSku || null,
    quantity: Number(b.quantity) || 1, price: Number(b.price) || 0,
    address: b.address || "", city: b.city || "",
    stateId: b.stateId ? Number(b.stateId) : null, districtId: b.districtId ? Number(b.districtId) : null,
    pincode: String(b.pincode || "111111").replace(/\D/g, "") || "111111",
    source: b.source || "Calling", sourceTags: b.source ? JSON.stringify([b.source]) : "[]", orderStatus: b.orderStatus || "New", paymentStatus: b.paymentStatus || "Pending",
    remark: b.remark || null, followUpDate: b.followUpDate ? new Date(b.followUpDate) : null,
    leadOwnerId: b.leadOwnerId ? Number(b.leadOwnerId) : null,
    altMobile: b.altMobile ? String(b.altMobile).replace(/\D/g, "").slice(-10) : null,
    totalAmount: (b.totalAmount === undefined || b.totalAmount === null || b.totalAmount === "") ? null : Number(b.totalAmount),
    onlinePaid: Number(b.onlinePaid) || 0,
    paymentMode: b.paymentMode || null,
    packageWeight: (b.packageWeight === undefined || b.packageWeight === null || b.packageWeight === "") ? null : Number(b.packageWeight),
  }});
  if (items) await replaceOrderItems(order.id, items, { id: g.user.id, name: g.user.name });
  if (b.subPostOffice) await prisma.orderHistory.create({ data: { orderId: order.id, status: order.orderStatus, remark: "Sub Post Office: " + String(b.subPostOffice).slice(0, 200), addedById: g.user.id, addedByName: g.user.name } });
  if (b.branchPostOffice) await prisma.orderHistory.create({ data: { orderId: order.id, status: order.orderStatus, remark: "Branch Post Office: " + String(b.branchPostOffice).slice(0, 200), addedById: g.user.id, addedByName: g.user.name } });
  await prisma.orderHistory.create({ data: { orderId: order.id, status: order.orderStatus, remark: "Order created", addedById: g.user.id, addedByName: g.user.name } });
  await audit(g.user.id, "order.create", "order", order.id);
  await syncStockForOrder(order.id, { id: g.user.id, name: g.user.name });
  return ok({ order, duplicateWarning: dup ? "Phone already used on " + dup.orderCode : null }, 201);
}