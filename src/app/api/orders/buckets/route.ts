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
//
// Resilience (28 Dec 2026 chip-count bug): status chips are derived from ONE
// groupBy on the base where instead of 25 parallel count queries, the
// non-status chips run isolated (allSettled) and every filter-option query is
// fail-safe. Before this, any single failing/timing-out query rejected the
// whole response and the UI silently fell back to All=<list total> and 0 for
// every other chip (Pending showed 0 while the Pending list had 1 order).
const STATUS_CHIP_STATUSES: Record<string, string[]> = {
  new: ["New"],
  callback: ["Callback"],
  pending: ["Pending", "Confirm Pending"],
  ofd: ["OFD"],
  rto: ["RTO"],
  gpo: ["GPO"],
  "gpo-pending": ["GPO Pending"],
  confirmed: ["Confirmed"],
  "in-transit": ["In Transit"],
  "gpo-portal": ["GPO Portal"],
  "gpo-uploaded": ["GPO Uploaded"],
  "gpo-done": ["GPO Done"],
  delivered: ["Delivered", "GPO Delivered"],
  "future-delivery": ["Future Delivery"],
  una: ["UNA"],
  "cancel-pending": ["Cancel pending"],
};
// Chips that are not pure orderStatus filters — counted via chipWhere.
const SPECIAL_CHIPS = [
  "action", "tomorrow", "assigned-today", "pool",
  "worked", "due", "overdue", "future-followups",
];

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

  // --- status counts from one groupBy on the shared base where ---
  const grouped = await prisma.order.groupBy({ by: ["orderStatus"], where: base, _count: { _all: true } });
  const byStatus: Record<string, number> = {};
  let total = 0;
  for (const row of grouped) { const c = row._count._all; byStatus[row.orderStatus || "Unknown"] = c; total += c; }

  const chips: Record<string, number> = {};
  for (const c of CHIPS) chips[c.key] = 0;
  chips["all"] = total;
  for (const [key, statuses] of Object.entries(STATUS_CHIP_STATUSES)) {
    chips[key] = statuses.reduce((s, st) => s + (byStatus[st] || 0), 0);
  }

  // --- non-status chips: isolated counts, one failure never kills the rest ---
  const specialResults = await Promise.allSettled(SPECIAL_CHIPS.map(async (key) => {
    const frag = chipWhere(key, { userId: user.id, viewAll, bounds });
    const where = frag ? { ...base, AND: [...(base.AND || []), frag] } : base;
    return [key, await prisma.order.count({ where })] as const;
  }));
  specialResults.forEach((r, i) => {
    if (r.status === "fulfilled") chips[r.value[0]] = r.value[1];
    else console.error("orders/buckets chip count failed:", SPECIAL_CHIPS[i], r.reason);
  });

  // --- legacy bucket payload (unchanged semantics, same base) ---
  const buckets: Record<string, number> = {};
  let mapped = 0;
  for (const [bucket, statuses] of Object.entries(BUCKET_MAP)) {
    const c = statuses.reduce((s, st) => s + (byStatus[st] || 0), 0);
    buckets[bucket] = c; mapped += c;
  }
  if (total - mapped > 0) buckets["Other"] = total - mapped;
  const newCount = buckets["New"] || 0;

  // --- filter option lists from data (scoped, distinct, fail-safe) ---
  const scopedWhere: any = { isDeleted: false, ...scope };
  const distinct = async (field: string, extra: any = {}): Promise<string[]> => {
    try {
      const rows = await prisma.order.findMany({
        where: { ...scopedWhere, [field]: { not: null }, ...extra },
        select: { [field]: true } as any, distinct: [field] as any, take: 500,
      });
      return rows.map((r: any) => r[field]).filter((v: any) => v && String(v).trim()).map(String).sort();
    } catch (e) {
      console.error("orders/buckets options failed:", field, e);
      return [];
    }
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
      }).then((r) => r.map((x) => x.trackingStatus as string).filter(Boolean)).catch(() => [] as string[]),
      prisma.indiaPostBooking.findMany({
        where: { order: scopedWhere },
        select: { status: true }, distinct: ["status"], take: 50,
      }).then((r) => r.map((x) => x.status).filter(Boolean)).catch(() => [] as string[]),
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
