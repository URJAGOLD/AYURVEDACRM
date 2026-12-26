import { prisma } from "@/lib/prisma";

// Product Inventory + packet items + stock deduction (26 Dec 2026).
// Stock deducts ONCE per order when it first reaches a booked/dispatched
// status, restores on Cancelled/RTO. Order.stockDeductedAt is the idempotency
// flag (atomic claim via updateMany). Insufficient stock never blocks orders:
// stock may go negative and the low-stock badge surfaces it.

export const STOCK_DEDUCT_STATUSES = ["GPO Done", "GPO Delivered", "In Transit", "OFD", "Delivered", "Dispatched", "Out For Delivery"];
export const STOCK_RESTORE_STATUSES = ["Cancelled", "Confirm cancel", "Final cancel", "Dealer Cancel", "RTO"];

export interface PacketItem {
  productId: number | null;
  name: string;
  qty: number;
  weightGrams: number;
  price: number;
}

/** Validate + snapshot client-sent items against the catalogue (DB values win). */
export async function normalizeItems(raw: any): Promise<PacketItem[] | null> {
  if (!Array.isArray(raw)) return null;
  const cleaned = raw
    .map((i: any) => ({
      productId: i?.productId ? Number(i.productId) : null,
      name: String(i?.name || "").trim().slice(0, 200),
      qty: Math.max(1, Math.min(999, Math.floor(Number(i?.qty) || 1))),
      weightGrams: Math.max(0, Math.floor(Number(i?.weightGrams) || 0)),
      price: Math.max(0, Number(i?.price) || 0),
    }))
    .filter((i) => i.name || i.productId);
  if (!cleaned.length) return null;
  const ids = Array.from(new Set(cleaned.map((i) => i.productId).filter(Boolean))) as number[];
  const products = ids.length
    ? await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, weightGrams: true, price: true } })
    : [];
  const byId = new Map(products.map((p) => [p.id, p]));
  const merged = new Map<string, PacketItem>();
  for (const i of cleaned) {
    const p = i.productId ? byId.get(i.productId) : undefined;
    const item: PacketItem = p
      ? { productId: p.id, name: p.name, qty: i.qty, weightGrams: p.weightGrams, price: p.price }
      : { productId: null, name: i.name, qty: i.qty, weightGrams: i.weightGrams, price: i.price };
    if (!item.name) continue;
    const key = item.productId ? "p" + item.productId : "c" + item.name.toLowerCase();
    const prev = merged.get(key);
    if (prev) prev.qty += item.qty;
    else merged.set(key, item);
  }
  const items = Array.from(merged.values());
  return items.length ? items : null;
}

export function itemsSummary(items: PacketItem[]) {
  return {
    productName: items.map((i) => (i.qty > 1 ? i.qty + " " + i.name : i.name)).join(", "),
    quantity: items.reduce((s, i) => s + i.qty, 0),
    packageWeight: items.reduce((s, i) => s + i.qty * i.weightGrams, 0),
  };
}

async function moveStock(tx: any, order: { id: number; orderCode: string }, items: PacketItem[], sign: 1 | -1, reason: string, actor: { id?: number | null; name?: string | null }) {
  for (const i of items) {
    if (!i.productId) continue;
    await tx.product.update({ where: { id: i.productId }, data: { stock: { increment: sign * i.qty } } });
    await tx.stockMovement.create({
      data: { productId: i.productId, change: sign * i.qty, reason, orderId: order.id, actorId: actor.id ?? null, actorName: actor.name ?? null },
    });
  }
}

/**
 * Replace an order's packet items and keep Order.productName/quantity/
 * packageWeight in sync. If stock was already deducted, old items are
 * restored and new items deducted in the same transaction.
 * Returns the summary text (for timeline diffs).
 */
export async function replaceOrderItems(orderId: number, items: PacketItem[], actor: { id?: number | null; name?: string | null }) {
  const summary = itemsSummary(items);
  await prisma.$transaction(async (tx) => {
    const order = await tx.order.findUnique({ where: { id: orderId }, select: { id: true, orderCode: true, stockDeductedAt: true } });
    if (!order) return;
    if (order.stockDeductedAt) {
      const old = await tx.orderItem.findMany({ where: { orderId } });
      await moveStock(tx, order, old as PacketItem[], 1, "Packet badla — purana stock wapas (Order " + order.orderCode + ")", actor);
    }
    await tx.orderItem.deleteMany({ where: { orderId } });
    await tx.orderItem.createMany({ data: items.map((i) => ({ orderId, productId: i.productId, name: i.name, qty: i.qty, weightGrams: i.weightGrams, price: i.price })) });
    await tx.order.update({ where: { id: orderId }, data: { productName: summary.productName, quantity: summary.quantity, packageWeight: summary.packageWeight || null } });
    if (order.stockDeductedAt) {
      await moveStock(tx, order, items, -1, "Packet badla — naya stock kata (Order " + order.orderCode + ")", actor);
    }
  });
  return summary;
}

/**
 * Idempotent stock sync for an order's CURRENT status. Safe to call after
 * every status/booking change; never throws into the order flow.
 */
export async function syncStockForOrder(orderId: number, actor: { id?: number | null; name?: string | null } = {}) {
  try {
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: { id: true, orderCode: true, orderStatus: true, stockDeductedAt: true, productName: true, quantity: true, items: true },
    });
    if (!order) return;
    let items = order.items as unknown as PacketItem[];
    // Legacy/imported orders have no items: link exact productName match once.
    if (!items.length && STOCK_DEDUCT_STATUSES.includes(order.orderStatus)) {
      const p = await prisma.product.findFirst({ where: { name: order.productName }, select: { id: true, name: true, weightGrams: true, price: true } });
      if (p) {
        const item = { productId: p.id, name: p.name, qty: order.quantity || 1, weightGrams: p.weightGrams, price: p.price };
        await prisma.orderItem.create({ data: { orderId, ...item } }).catch(() => {});
        items = [item];
      }
    }
    if (!items.length) return;
    if (STOCK_DEDUCT_STATUSES.includes(order.orderStatus) && !order.stockDeductedAt) {
      const claim = await prisma.order.updateMany({ where: { id: orderId, stockDeductedAt: null }, data: { stockDeductedAt: new Date() } });
      if (claim.count === 1) {
        await prisma.$transaction(async (tx) => {
          await moveStock(tx, order, items, -1, "Order " + order.orderCode + " booked/dispatched (" + order.orderStatus + ") — stock kata", { id: actor.id ?? null, name: actor.name ?? "System" });
        });
        await prisma.orderHistory.create({
          data: { orderId, status: order.orderStatus, remark: "📦 Stock kata: " + itemsSummary(items).productName, addedById: actor.id ?? null, addedByName: actor.name ?? "System" },
        }).catch(() => {});
      }
    } else if (STOCK_RESTORE_STATUSES.includes(order.orderStatus) && order.stockDeductedAt) {
      const claim = await prisma.order.updateMany({ where: { id: orderId, stockDeductedAt: { not: null } }, data: { stockDeductedAt: null } });
      if (claim.count === 1) {
        await prisma.$transaction(async (tx) => {
          await moveStock(tx, order, items, 1, "Order " + order.orderCode + " " + order.orderStatus + " — stock wapas", { id: actor.id ?? null, name: actor.name ?? "System" });
        });
        await prisma.orderHistory.create({
          data: { orderId, status: order.orderStatus, remark: "📦 Stock wapas: " + itemsSummary(items).productName, addedById: actor.id ?? null, addedByName: actor.name ?? "System" },
        }).catch(() => {});
      }
    }
  } catch (e) {
    console.error("[inventory] stock sync failed", orderId, (e as Error).message);
  }
}

export async function syncStockForOrders(orderIds: number[], actor: { id?: number | null; name?: string | null } = {}) {
  for (const id of orderIds) await syncStockForOrder(id, actor);
}
