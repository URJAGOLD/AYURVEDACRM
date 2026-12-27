import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission, ok, bad } from "@/lib/apiHelpers";
import { can, scopeFilter, isAdminOrManager } from "@/lib/permissions";
import {
  BUCKET_MAP, CHIPS, chipWhere, istBounds,
  buildOrdersWhere, needsRepeatPhones, resolveRepeatPhones,
} from "@/lib/statuses";
import { getCrmSettings } from "@/lib/settings";

export const runtime = "nodejs";

// Chip + bucket counts for Manage Orders. Base where = SAME buildOrdersWhere as
// the list, minus the chip itself (excludeChip), so chips[key] === list total
// when that chip is selected with the same other filters. RBAC scope applies
// to every count. Legacy fields (buckets/byStatus/assigned/worked/untouched/
// overdue/actionRequired/tomorrow/total) keep their old meanings for other
// consumers; `chips` and `options` are the new Manage-Orders payload.
export async function GET(req: NextRequest) {
  const g = requirePermission(req, "orders.view");
  if (g instanceof Response) return g;
  const { user } = g;
  const sp = req.nextUrl.searchParams;
  // Adhure order (Abandoned Cart) sirf Super Admin/Admin/Manager (Ravi 27 Dec).
  if (!isAdminOrManager(user) && (sp.get("source") || "").split(",").map((v) => v.trim()).includes("Abandoned Cart"))
    return bad("Adhure order sirf Super Admin/Admin/Manager ke liye hain", 403);
  const scope = scopeFilter(user);
  const viewAll = can(user, "orders.viewAll");
  const bounds = istBounds();
  const { preferences } = await getCrmSettings();
  const repeatPhones = needsRepeatPhones(sp) ? await resolveRepeatPhones(prisma, scope) : null;
  const base = buildOrdersWhere(sp, {
    scope, userId: user.id, viewAll, bounds, repeatPhones,
    highValueThreshold: preferences.highValueThreshold, excludeChip: true,
  });

  // --- chip counts (shared chipWhere definitions) ---
  const chipCounts = await Promise.all(CHIPS.map(async (c) => {
    const frag = chipWhere(c.key, { userId: user.id, viewAll, bounds });
    const where = frag ? { ...base, AND: [...(base.AND || []), frag] } : base;
    return [c.key, await prisma.order.count({ where })] as const;
  }));
  const chips: Record<string, number> = Object.fromEntries(chipCounts);

  // --- legacy bucket payload (unchanged semantics, now on the shared base) ---
  const grouped = await prisma.order.groupBy({ by: ["orderStatus"], where: base, _count: { _all: true } });
  const byStatus: Record<string, number> = {};
  let total = 0;
  for (const row of grouped) { const c = row._count._all; byStatus[row.orderStatus || "Unknown"] = c; total += c; }
  const buckets: Record<string, number> = {};
  let mapped = 0;
  for (const [bucket, statuses] of Object.entries(BUCKET_MAP)) {
    const c = statuses.reduce((s, st) => s + (byStatus[st] || 0), 0);
    buckets[bucket] = c; mapped += c;
  }
  if (total - mapped > 0) buckets["Other"] = total - mapped;
  const newCount = buckets["New"] || 0;

  // --- filter option lists from data (scoped, distinct) ---
  const scopedWhere: any = { isDeleted: false, ...scope };
  const distinct = async (field: string, extra: any = {}) => {
    const rows = await prisma.order.findMany({
      where: { ...scopedWhere, [field]: { not: null }, ...extra },
      select: { [field]: true } as any, distinct: [field] as any, take: 500,
    });
    return rows.map((r: any) => r[field]).filter((v: any) => v && String(v).trim()).map(String).sort();
  };
  const [products, couriers, shipmentStages, shippingStatuses, ipTracking, ipBookingStatus, sourcesRaw] =
    await Promise.all([
      distinct("productName"),
      distinct("courierName"),
      distinct("trackingStage"),
      distinct("shippingStatus"),
      prisma.indiaPostBooking.findMany({
        where: { trackingStatus: { not: null }, order: scopedWhere },
        select: { trackingStatus: true }, distinct: ["trackingStatus"], take: 200,
      }).then((r) => r.map((x) => x.trackingStatus as string).filter(Boolean)),
      prisma.indiaPostBooking.findMany({
        where: { order: scopedWhere },
        select: { status: true }, distinct: ["status"], take: 50,
      }).then((r) => r.map((x) => x.status).filter(Boolean)),
      distinct("source"),
    ]);
  const inventoryNames = await prisma.product.findMany({ where: { active: true }, select: { name: true }, orderBy: { name: "asc" } }).then((r) => r.map((x) => x.name)).catch(() => [] as string[]);
  const options = {
    products: Array.from(new Set([...inventoryNames, ...products])).sort(),
    // "India Post" pseudo-courier first when bookings exist (builder understands it).
    couriers: [...(ipBookingStatus.length ? ["India Post"] : []), ...couriers.filter((c) => c !== "India Post")],
    shipment: Array.from(new Set([...shipmentStages, ...shippingStatuses])).sort(),
    postOffice: Array.from(new Set([...ipTracking, ...ipBookingStatus])).sort(),
    sources: sourcesRaw,
  };

  return ok({
    chips, options,
    buckets, byStatus,
    assigned: total, worked: total - newCount, untouched: newCount,
    overdue: chips["overdue"] || 0,
    actionRequired: chips["action"] || 0,
    tomorrow: chips["tomorrow"] || 0,
    total,
  });
}
