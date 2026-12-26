import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission, ok, bad, audit } from "@/lib/apiHelpers";
import { logStatusActivityBulk } from "@/lib/statusActivity";
import { maybeSendMetaPurchaseBulk, META_CAPI_DELIVERED_STATUSES } from "@/lib/metaCapi";
import { syncStockForOrders } from "@/lib/inventory";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const g = requirePermission(req, "orders.changeStatus");
  if (g instanceof Response) return g;
  const { ids, status } = await req.json().catch(() => ({}));
  if (!Array.isArray(ids) || ids.length === 0) return bad("ids[] required");
  if (!status) return bad("status required");
  const beforeRows = await prisma.order.findMany({ where: { id: { in: ids.map(Number) }, isDeleted: false }, select: { id: true, orderStatus: true, leadOwnerId: true, dealerId: true } });
  const r = await prisma.order.updateMany({ where: { id: { in: ids.map(Number) }, isDeleted: false }, data: { orderStatus: status } });
  const histRows = beforeRows
    .filter((o) => o.orderStatus !== status)
    .map((o) => ({ orderId: o.id, status, remark: "Bulk status change: " + o.orderStatus + " \u2192 " + status, addedById: g.user.id, addedByName: g.user.name }));
  if (histRows.length) await prisma.orderHistory.createMany({ data: histRows });
  // Phase 4-A: clean status-activity log (per-order previous->new; never blocks the update).
  await logStatusActivityBulk(beforeRows.map((o) => ({ orderId: o.id, previousStatus: o.orderStatus, newStatus: status, source: "bulk" as const, changedById: g.user.id, changedByName: g.user.name, leadOwnerId: o.leadOwnerId, dealerId: o.dealerId })));
  await audit(g.user.id, "order.bulkStatus", "order", ids.join(","), { status, before: { perOrder: beforeRows.map((o) => ({ id: o.id, orderStatus: o.orderStatus })) } });
  // Meta CAPI: bulk Delivered / GPO Delivered -> Purchase per order (deduped).
  if (META_CAPI_DELIVERED_STATUSES.includes(status)) {
    await maybeSendMetaPurchaseBulk(beforeRows.map((o) => o.id)).catch(() => {});
  }
  await syncStockForOrders(beforeRows.map((o) => o.id), { id: g.user.id, name: g.user.name });
  return ok({ updated: r.count });
}