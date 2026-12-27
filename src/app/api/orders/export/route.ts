import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission, bad } from "@/lib/apiHelpers";
import { can, scopeFilter, isAdminOrManager } from "@/lib/permissions";
import { buildExportWorkbook } from "@/lib/excel";
import { parseTags } from "@/lib/dbHelpers";
import { buildOrdersWhere, needsRepeatPhones, resolveRepeatPhones } from "@/lib/statuses";
import { getCrmSettings } from "@/lib/settings";

export const runtime = "nodejs";

// Excel export with the SAME shared filter builder as the list (chip, search,
// quick, postOffice, shipment, ids=selected, ...), RBAC-scoped.
export async function GET(req: NextRequest) {
  const g = requirePermission(req, "orders.export");
  if (g instanceof Response) return g;
  const { user } = g;
  const sp = req.nextUrl.searchParams;
  // Adhure order (Abandoned Cart) sirf Super Admin/Admin/Manager (Ravi 27 Dec).
  if (!isAdminOrManager(user) && (sp.get("source") || "").split(",").map((v) => v.trim()).includes("Abandoned Cart"))
    return bad("Adhure order sirf Super Admin/Admin/Manager ke liye hain", 403);
  const scope = scopeFilter(user);
  const { preferences } = await getCrmSettings();
  const repeatPhones = needsRepeatPhones(sp) ? await resolveRepeatPhones(prisma, scope) : null;
  const where = buildOrdersWhere(sp, {
    scope, userId: user.id, viewAll: can(user, "orders.viewAll"),
    highValueThreshold: preferences.highValueThreshold, repeatPhones,
  });

  const orders = await prisma.order.findMany({ where, take: 50000, orderBy: { id: "desc" },
    include: { state: true, district: true, dealer: true, leadOwner: true, zoneManager: { select: { name: true } },
      indiaPostBooking: { select: { barcode: true, status: true, trackingStatus: true, currentLocation: true } } } });
  const _ids = orders.map((o) => o.id);
  const _lastMap: Record<number, Date> = {};
  if (_ids.length && _ids.length <= 20000) {
    const _la = await prisma.orderStatusActivity.groupBy({ by: ["orderId"], where: { orderId: { in: _ids } }, _max: { changedAt: true } });
    _la.forEach((a: any) => { if (a._max.changedAt) _lastMap[a.orderId] = a._max.changedAt; });
  }
  const rows = orders.map(o => ({
    OrderId:o.orderCode, Date:o.dateTime.toISOString().slice(0,19).replace("T"," "), Customer:o.customerName,
    Contact:o.contactNumber, Product:o.productName, Qty:o.quantity, Price:Number(o.price), Address:o.address,
    City:o.city, State:o.state?.name ?? "", District:o.district?.name ?? "", Pincode:o.pincode, Status:o.orderStatus,
    Payment:o.paymentStatus, Source:o.source, LeadOwner:o.leadOwner?.name ?? "", Dealer:o.dealer?.name ?? "",
    FollowUp:o.followUpDate ? o.followUpDate.toISOString().slice(0,10) : "", AWB:o.awbCode ?? "", Courier:o.courierName ?? "", ShippingStatus:o.shippingStatus ?? "",
    TrackingStage:o.trackingStage ?? "",
    IndiaPostBarcode:o.indiaPostBooking?.barcode ?? "",
    IndiaPostStatus:o.indiaPostBooking?.trackingStatus ?? o.indiaPostBooking?.status ?? "",
    IndiaPostLocation:o.indiaPostBooking?.currentLocation ?? "",
    Total: o.totalAmount != null ? Number(o.totalAmount) : Number(o.price) * (o.quantity || 1),
    OnlinePaid: Number(o.onlinePaid || 0),
    Balance: (o.totalAmount != null ? Number(o.totalAmount) : Number(o.price) * (o.quantity || 1)) - Number(o.onlinePaid || 0),
    PaymentMode: o.paymentMode ?? "", AltMobile: o.altMobile ?? "",
    AgentAssignDate: o.agentAssignDate ? o.agentAssignDate.toISOString().slice(0,10) : "",
    DealerAssignDate: o.dealerAssignDate ? o.dealerAssignDate.toISOString().slice(0,10) : "",
    ZM: o.zoneManager?.name ?? "", Remark: o.remark ?? "", SourceTags: parseTags(o.sourceTags).join(", "),
    LastStatusChange: _lastMap[o.id] ? _lastMap[o.id].toISOString().slice(0,19).replace("T"," ") : "",
  }));
  const buf = await buildExportWorkbook(rows);
  return new NextResponse(buf as any, { status: 200, headers: {
    "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "Content-Disposition": "attachment; filename=\"orders_" + Date.now() + ".xlsx\"",
  }});
}
