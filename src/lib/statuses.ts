/** Order status lifecycle. Core statuses (locked names) + OFD / GPO Portal / GPO Uploaded. */
export const ORDER_STATUSES = [
  "New","Confirm Pending","Confirmed","In Transit","OFD","Delivered","Callback","Pending",
  "GPO","GPO Pending","GPO Portal","GPO Uploaded","GPO Done","GPO Delivered","Confirm cancel","Cancel pending",
  "Final cancel","Cancelled","Dealer Cancel","Future Delivery","UNA","RTO",
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const PAYMENT_STATUSES = ["Pending","Completed"] as const;

// Terminal/closed statuses for work-queue logic (Action Needed / Overdue / Tomorrow / Due).
// Shared by /api/orders and /api/orders/buckets so the queue list and its count never drift.
// OFD / GPO Portal / GPO Uploaded are shipped-ish, NOT terminal.
// NOTE: "Not Interested" is intentionally kept here for legacy data, even though it is not in ORDER_STATUSES.
export const TERMINAL_STATUSES: string[] = ["Delivered","GPO Delivered","Cancelled","Confirm cancel","Cancel pending","Final cancel","Dealer Cancel","RTO","Not Interested"];

// Status -> workflow bucket mapping. Single source of truth shared by:
//   /api/orders/buckets (counts), /api/agent-stats (per-agent), and orders/page.tsx (UI tabs).
export const REVENUE_STATUSES: string[] = ["Confirmed","In Transit","OFD","Dispatched","Packed","GPO Done","GPO Delivered","Delivered"];

export const BUCKET_MAP: Record<string, string[]> = {
  New: ["New"],
  Calling: ["Calling"],
  Callback: ["Callback"],
  Pending: ["Pending", "Confirm Pending", "GPO Pending", "Pending COD Confirmation"],
  Confirmed: ["Confirmed"],
  Shipped: ["In Transit", "OFD", "Dispatched", "Packed", "GPO", "GPO Portal", "GPO Uploaded"],
  "GPO Done": ["GPO Done"],
  Delivered: ["Delivered", "GPO Delivered"],
  Cancelled: ["Cancelled", "Confirm cancel", "Cancel pending", "Final cancel", "Dealer Cancel", "RTO", "Not Interested"],
};

// Journey-activity rows hidden from Manage Orders unless explicitly filtered by source.
export const ACTIVITY_SOURCES: string[] = ["Discount Lead", "WhatsApp", "Abandoned Cart"];

// ---------------------------------------------------------------------------
// Manage Orders chips (Workstream A). ONE definition set shared by the list
// (/api/orders), the counts (/api/orders/buckets) and export, so a chip count
// always equals the list total when that chip is selected (same base filters).
// This file stays client-safe (no prisma import): the where-builders below are
// pure functions returning plain Prisma `where` fragments; DB lookups needed
// for repeat/new-customer phones take the prisma client as an argument.
// ---------------------------------------------------------------------------

export type ChipDef = { key: string; label: string; color: string };
export const CHIPS: ChipDef[] = [
  { key: "action",          label: "Action needed",    color: "#dc2626" },
  { key: "tomorrow",        label: "Tomorrow",         color: "#d97706" },
  { key: "all",             label: "All",              color: "#1e3a5f" },
  { key: "new",             label: "New",              color: "#2563eb" },
  { key: "callback",        label: "Callback",         color: "#7c3aed" },
  { key: "pending",         label: "Pending",          color: "#d97706" },
  { key: "ofd",             label: "OFD",              color: "#0d9488" },
  { key: "rto",             label: "RTO",              color: "#dc2626" },
  { key: "gpo",             label: "GPO",              color: "#ea580c" },
  { key: "gpo-pending",     label: "GPO Pending",      color: "#ea580c" },
  { key: "confirmed",       label: "Confirmed",        color: "#16a34a" },
  { key: "in-transit",      label: "In Transit",       color: "#0891b2" },
  { key: "gpo-portal",      label: "GPO Portal",       color: "#ea580c" },
  { key: "gpo-uploaded",    label: "GPO Uploaded",     color: "#d97706" },
  { key: "gpo-done",        label: "GPO Done",         color: "#16a34a" },
  { key: "delivered",       label: "Delivered",        color: "#15803d" },
  { key: "future-delivery", label: "Future Delivery",  color: "#7c3aed" },
  { key: "una",             label: "UNA",              color: "#64748b" },
  { key: "cancel-pending",  label: "Cancel pending",   color: "#f97316" },
  { key: "assigned-today",  label: "Assigned Today",   color: "#2563eb" },
  { key: "pool",            label: "Pool",             color: "#0f766e" },
  { key: "worked",          label: "Worked",           color: "#059669" },
  { key: "due",             label: "Due",              color: "#d97706" },
  { key: "overdue",         label: "Overdue",          color: "#dc2626" },
  { key: "future-followups",label: "Future Followups", color: "#7c3aed" },
];
export const CHIP_KEYS: string[] = CHIPS.map((c) => c.key);

// Quick-filter keys accepted in ?quick=a,b,c (Manage Orders filter card).
export const QUICK_FILTERS = [
  "highValue", "prepaid", "cod", "repeat", "newCustomer",
  "urgent", "withRemarks", "withoutRemarks", "followDue", "overdue",
] as const;
// High Value quick filter threshold (Rs). Fixed 999 per spec; the legacy
// ?highValue=1 param still uses the CRM preference threshold.
export const HIGH_VALUE_MIN = 999;

export type IstBounds = {
  day: string; todayStart: Date; todayEnd: Date;
  tomStart: Date; tomEnd: Date; yestStart: Date;
};
export function istBounds(now: Date = new Date()): IstBounds {
  const ist = new Date(now.getTime() + 5.5 * 3600 * 1000);
  const day = ist.toISOString().slice(0, 10);
  const todayStart = new Date(day + "T00:00:00.000+05:30");
  const todayEnd = new Date(day + "T23:59:59.999+05:30");
  return {
    day, todayStart, todayEnd,
    tomStart: new Date(todayStart.getTime() + 86400000),
    tomEnd: new Date(todayEnd.getTime() + 86400000),
    yestStart: new Date(todayStart.getTime() - 86400000),
  };
}

export type ChipCtx = { userId: number; viewAll: boolean; bounds?: IstBounds };

/**
 * Prisma where-fragment for one chip. Definitions:
 *  action          New OR follow-up due/overdue (<= today IST end) on a non-terminal
 *                  status. (New-unassigned is inside "New"; agent scope still applies
 *                  outside this fragment, so an agent only sees their own.)
 *  tomorrow        follow-up tomorrow (IST), non-terminal.
 *  due             follow-up today (IST), non-terminal.
 *  overdue         follow-up before today (IST), non-terminal.
 *  future-followups follow-up after today (IST), non-terminal.
 *  status chips    exact status; pending = Pending + Confirm Pending (no separate
 *                  chip for Confirm Pending), delivered = Delivered + GPO Delivered.
 *  assigned-today  agentAssignDate OR dealerAssignDate today (IST).
 *  pool            unassigned (leadOwnerId null) + active (non-terminal). For a
 *                  non-viewAll agent the outer scope (leadOwnerId = self) makes this
 *                  empty by design — RBAC scope is preserved, pool is an admin view.
 *  worked          status-activity OR history entry today (IST); for non-viewAll
 *                  users only entries BY them, for viewAll any user.
 */
export function chipWhere(key: string, ctx: ChipCtx): Record<string, any> | null {
  const b = ctx.bounds || istBounds();
  const nonTerminal = { orderStatus: { notIn: TERMINAL_STATUSES } };
  const st = (s: string) => ({ orderStatus: s });
  switch (key) {
    case "all": return null;
    case "action":
      return { OR: [st("New"), { followUpDate: { lte: b.todayEnd }, ...nonTerminal }] };
    case "tomorrow":
      return { followUpDate: { gte: b.tomStart, lte: b.tomEnd }, ...nonTerminal };
    case "due":
      return { followUpDate: { gte: b.todayStart, lte: b.todayEnd }, ...nonTerminal };
    case "overdue":
      return { followUpDate: { not: null, lt: b.todayStart }, ...nonTerminal };
    case "future-followups":
      return { followUpDate: { gt: b.todayEnd }, ...nonTerminal };
    case "new": return st("New");
    case "callback": return st("Callback");
    case "pending": return { orderStatus: { in: ["Pending", "Confirm Pending"] } };
    case "ofd": return st("OFD");
    case "rto": return st("RTO");
    case "gpo": return st("GPO");
    case "gpo-pending": return st("GPO Pending");
    case "confirmed": return st("Confirmed");
    case "in-transit": return st("In Transit");
    case "gpo-portal": return st("GPO Portal");
    case "gpo-uploaded": return st("GPO Uploaded");
    case "gpo-done": return st("GPO Done");
    case "delivered": return { orderStatus: { in: ["Delivered", "GPO Delivered"] } };
    case "future-delivery": return st("Future Delivery");
    case "una": return st("UNA");
    case "cancel-pending": return st("Cancel pending");
    case "assigned-today":
      return { OR: [
        { agentAssignDate: { gte: b.todayStart, lte: b.todayEnd } },
        { dealerAssignDate: { gte: b.todayStart, lte: b.todayEnd } },
      ] };
    case "pool":
      return { leadOwnerId: null, ...nonTerminal };
    case "worked": {
      const today = { gte: b.todayStart, lte: b.todayEnd };
      return { OR: [
        { statusActivity: { some: { changedAt: today, ...(ctx.viewAll ? {} : { changedById: ctx.userId }) } } },
        { history: { some: { createdAt: today, ...(ctx.viewAll ? {} : { addedById: ctx.userId }) } } },
      ] };
    }
    default: return null;
  }
}

type ParamBag = { get: (k: string) => string | null };
export type OrderFilterOpts = {
  /** scopeFilter(user) result — RBAC data scope, applied verbatim. */
  scope: Record<string, any>;
  userId: number;
  viewAll: boolean;
  /** CRM preference threshold for legacy ?highValue=1. */
  highValueThreshold?: number;
  /** Phones with >1 (non-activity) order in scope; required when quick has repeat/newCustomer. */
  repeatPhones?: string[] | null;
  /** Buckets counts: build the base where WITHOUT the chip, then AND chipWhere per chip. */
  excludeChip?: boolean;
  bounds?: IstBounds;
};

const csv = (v: string | null): string[] =>
  (v || "").split(",").map((x) => x.trim()).filter(Boolean);

/**
 * Shared Manage-Orders filter builder: /api/orders (list), /api/orders/buckets
 * (chip counts, excludeChip) and /api/orders/export all build `where` here, so
 * list / counts / export can never drift. All legacy params keep working;
 * new params: chip, search, awb, quick, postOffice, shipment, productIn,
 * courier, maxValue, ids. Multi-value params are comma-separated.
 * `search` is the header global search: order id / phone / AWB / barcode / name.
 */
export function buildOrdersWhere(sp: ParamBag, opts: OrderFilterOpts): Record<string, any> {
  const b = opts.bounds || istBounds();
  const where: any = { isDeleted: false };
  Object.assign(where, opts.scope);
  const and: any[] = [];
  const nonTerminal = { orderStatus: { notIn: TERMINAL_STATUSES } };

  // Selected-ids restriction (bulk export / print labels). Scope still applies.
  const ids = csv(sp.get("ids")).map(Number).filter((n) => Number.isInteger(n) && n > 0);
  if (ids.length) where.id = { in: ids };

  // --- simple equality / contains (legacy names preserved) ---
  const eq = (k: string, f: string) => { const v = sp.get(k); if (v) where[f] = v; };
  const num = (k: string, f: string) => { const v = sp.get(k); if (v) where[f] = Number(v); };
  const contains = (k: string, f: string) => { const v = sp.get(k); if (v) where[f] = { contains: v, mode: "insensitive" }; };
  eq("status", "orderStatus"); eq("pincode", "pincode"); eq("product", "productName"); eq("paymentMode", "paymentMode");
  contains("orderId", "orderCode"); contains("city", "city"); contains("customer", "customerName");
  num("districtId", "districtId"); num("dealerId", "dealerId"); num("zm", "zmId");

  // Payment status: single (legacy) or comma-multi.
  { const arr = csv(sp.get("payment")); if (arr.length === 1) where.paymentStatus = arr[0]; else if (arr.length > 1) where.paymentStatus = { in: arr }; }
  // State: single (legacy) or comma-multi.
  { const arr = csv(sp.get("stateId")).map(Number).filter((n) => n > 0);
    if (arr.length === 1) where.stateId = arr[0]; else if (arr.length > 1) where.stateId = { in: arr }; }
  // Status multi.
  { const arr = csv(sp.get("statusIn")); if (arr.length) where.orderStatus = { in: arr }; }
  // Product multi (exact names from data).
  { const arr = csv(sp.get("productIn")); if (arr.length) and.push({ OR: [{ productName: { in: arr } }, { items: { some: { name: { in: arr } } } }] }); }
  // Courier multi; "India Post" is a pseudo-value = has an India Post booking.
  { const arr = csv(sp.get("courier"));
    if (arr.length) {
      const or: any[] = [];
      const names = arr.filter((x) => x !== "India Post");
      if (names.length) or.push({ courierName: { in: names } });
      if (arr.includes("India Post")) or.push({ indiaPostBooking: { isNot: null } });
      if (or.length) and.push({ OR: or });
    } }
  // Shipment multi (Shiprocket): trackingStage OR shippingStatus.
  { const arr = csv(sp.get("shipment"));
    if (arr.length) and.push({ OR: [{ trackingStage: { in: arr } }, { shippingStatus: { in: arr } }] }); }
  // Legacy shipment param: trackingStage only.
  { const arr = csv(sp.get("shipStatus")); if (arr.length) where.trackingStage = { in: arr }; }
  // Post Office multi (India Post): current tracking status OR booking status.
  { const arr = csv(sp.get("postOffice"));
    if (arr.length) and.push({ indiaPostBooking: { is: { OR: [{ trackingStatus: { in: arr } }, { status: { in: arr } }] } } }); }

  // --- search row + header global search ---
  { const v = sp.get("phone"); if (v) and.push({ OR: [{ contactNumber: { contains: v } }, { altMobile: { contains: v } }] }); }
  { const v = (sp.get("awb") || "").trim();
    if (v) and.push({ OR: [
      { awbCode: { contains: v, mode: "insensitive" } },
      { shipmentId: { contains: v, mode: "insensitive" } },
      { shiprocketOrderId: { contains: v, mode: "insensitive" } },
      { indiaPostBooking: { is: { barcode: { contains: v, mode: "insensitive" } } } },
    ] }); }
  { const v = (sp.get("search") || "").trim();
    if (v) {
      const digits = v.replace(/\D/g, "");
      const or: any[] = [
        { orderCode: { contains: v, mode: "insensitive" } },
        { customerName: { contains: v, mode: "insensitive" } },
        { awbCode: { contains: v, mode: "insensitive" } },
        { shipmentId: { contains: v, mode: "insensitive" } },
        { indiaPostBooking: { is: { barcode: { contains: v, mode: "insensitive" } } } },
      ];
      if (digits) or.push({ contactNumber: { contains: digits } }, { altMobile: { contains: digits } });
      if (/^\d+$/.test(v)) or.push({ id: Number(v) });
      and.push({ OR: or });
    } }
  // Source: single or comma-multi; matches source column OR sourceTags JSON.
  { const arr = csv(sp.get("source"));
    if (arr.length) and.push({ OR: arr.flatMap((v) => [{ source: v }, { sourceTags: { contains: '"' + v + '"' } }]) }); }

  // Assigned To (viewAll only, as before; "0" = unassigned).
  if (opts.viewAll) {
    const lo = sp.get("leadOwner");
    if (lo === "0") where.leadOwnerId = null; else if (lo) where.leadOwnerId = Number(lo);
  }

  // --- date ranges (IST) ---
  const range = (fromK: string, toK: string, f: string) => {
    const from = sp.get(fromK), to = sp.get(toK);
    if (from || to) where[f] = { ...(from ? { gte: new Date(from + "T00:00:00.000+05:30") } : {}), ...(to ? { lte: new Date(to + "T23:59:59.999+05:30") } : {}) };
  };
  range("orderFrom", "orderTo", "dateTime");
  range("followFrom", "followTo", "followUpDate");
  range("assignFrom", "assignTo", "agentAssignDate");
  // Status-change date / status filter (OrderStatusActivity relation).
  { const sf = sp.get("statusFrom"), st = sp.get("statusTo"), sStat = sp.get("statusChange");
    if (sf || st || sStat) {
      and.push({ statusActivity: { some: {
        ...((sf || st) ? { changedAt: { ...(sf ? { gte: new Date(sf + "T00:00:00.000+05:30") } : {}), ...(st ? { lte: new Date(st + "T23:59:59.999+05:30") } : {}) } } : {}),
        ...(sStat ? { newStatus: sStat } : {}),
      } } });
    } }

  // --- order value min/max (totalAmount, price fallback when totalAmount null) ---
  { const minV = Number(sp.get("minValue") || 0), maxV = Number(sp.get("maxValue") || 0);
    if (minV > 0 || maxV > 0) {
      const r: any = { ...(minV > 0 ? { gte: minV } : {}), ...(maxV > 0 ? { lte: maxV } : {}) };
      and.push({ OR: [{ totalAmount: r }, { totalAmount: null, price: r }] });
    } }

  // --- legacy quick flags ---
  if (sp.get("cod") === "1") and.push({ onlinePaid: { lte: 0 } });
  if (sp.get("onlinePaidOnly") === "1") and.push({ onlinePaid: { gt: 0 } });
  if (sp.get("highValue") === "1") {
    const t = opts.highValueThreshold || HIGH_VALUE_MIN;
    and.push({ OR: [{ totalAmount: { gte: t } }, { totalAmount: null, price: { gte: t } }] });
  }
  if (sp.get("followDue") === "1") and.push({ followUpDate: { not: null, lte: b.todayEnd }, ...nonTerminal });

  // --- quick filters (multi) ---
  for (const q of csv(sp.get("quick"))) {
    switch (q) {
      case "highValue":
        and.push({ OR: [{ totalAmount: { gte: HIGH_VALUE_MIN } }, { totalAmount: null, price: { gte: HIGH_VALUE_MIN } }] });
        break;
      case "prepaid": and.push({ onlinePaid: { gt: 0 } }); break; // any online payment (part-paid included)
      case "cod": and.push({ onlinePaid: { lte: 0 } }); break;
      case "repeat":
        // repeatPhones resolved by caller (scoped phone counts > 1).
        and.push({ contactNumber: { in: opts.repeatPhones || [] } });
        break;
      case "newCustomer":
        // Phone appears exactly once in scope <=> not a repeat phone.
        if (opts.repeatPhones && opts.repeatPhones.length) and.push({ contactNumber: { notIn: opts.repeatPhones } });
        break;
      case "urgent":
        // Non-terminal AND (follow-up due/overdue OR untouched New from before today).
        and.push({ ...nonTerminal, OR: [
          { followUpDate: { not: null, lte: b.todayEnd } },
          { orderStatus: "New", dateTime: { lt: b.todayStart } },
        ] });
        break;
      case "withRemarks": and.push({ remark: { not: null }, NOT: { remark: "" } }); break;
      case "withoutRemarks": and.push({ OR: [{ remark: null }, { remark: "" }] }); break;
      case "followDue": and.push({ followUpDate: { not: null, lte: b.todayEnd }, ...nonTerminal }); break;
      case "overdue": and.push({ followUpDate: { not: null, lt: b.todayStart }, ...nonTerminal }); break;
    }
  }

  // Hide journey-activity rows unless a source filter explicitly asks for them.
  if (sp.get("hideActivities") === "1" && !sp.get("source")) {
    where.source = { notIn: ACTIVITY_SOURCES };
  }

  // --- chip (or legacy queue preset from dashboard links) ---
  if (!opts.excludeChip) {
    let chip = (sp.get("chip") || "").trim();
    if (!chip) {
      // Legacy ?queue=action|overdue|tomorrow, only when no explicit status filter
      // (preserves the old guard so dashboard links behave as before).
      const q = sp.get("queue");
      if (q && !sp.get("status") && !sp.get("statusIn")) chip = q;
    }
    if (chip && chip !== "all") {
      const frag = chipWhere(chip, { userId: opts.userId, viewAll: opts.viewAll, bounds: b });
      if (frag) and.push(frag);
    }
  }

  if (and.length) where.AND = and;
  return where;
}

/** True when the request needs repeat-phone resolution before buildOrdersWhere. */
export function needsRepeatPhones(sp: ParamBag): boolean {
  const q = csv(sp.get("quick"));
  return q.includes("repeat") || q.includes("newCustomer");
}

/**
 * Phones (in the caller's RBAC scope) with more than one non-activity order.
 * Same basis as the list's sameCount/Repeat badge. `prisma` passed in so this
 * module stays client-safe.
 */
export async function resolveRepeatPhones(prisma: any, scope: Record<string, any>): Promise<string[]> {
  const grouped = await prisma.order.groupBy({
    by: ["contactNumber"],
    where: { isDeleted: false, source: { notIn: ACTIVITY_SOURCES }, ...scope },
    _count: { _all: true },
    having: { contactNumber: { _count: { gt: 1 } } },
  });
  return grouped.map((g: any) => g.contactNumber).filter(Boolean);
}
