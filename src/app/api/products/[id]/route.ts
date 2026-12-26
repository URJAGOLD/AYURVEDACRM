import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission, ok, bad, audit } from "@/lib/apiHelpers";

export const runtime = "nodejs";

export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  const g = requirePermission(req, "inventory.manage");
  if (g instanceof Response) return g;
  const id = Number(params.id);
  const current = await prisma.product.findUnique({ where: { id } });
  if (!current) return bad("Product nahi mila", 404);
  const b = await req.json().catch(() => ({}));
  const data: any = {};
  if ("name" in b) {
    const name = String(b.name || "").trim().slice(0, 200);
    if (!name) return bad("Product ka naam khali nahi ho sakta");
    data.name = name;
  }
  if ("sku" in b) {
    const sku = String(b.sku || "").trim().slice(0, 100) || null;
    if (sku && sku !== current.sku) {
      const dup = await prisma.product.findUnique({ where: { sku }, select: { id: true } });
      if (dup) return bad("Ye SKU pehle se hai: " + sku, 409);
    }
    data.sku = sku;
  }
  if ("icon" in b) data.icon = String(b.icon || "").trim().slice(0, 8) || null;
  if ("price" in b) data.price = Math.max(0, Number(b.price) || 0);
  if ("weightGrams" in b) data.weightGrams = Math.max(0, Math.floor(Number(b.weightGrams) || 0));
  if ("lowStockThreshold" in b) data.lowStockThreshold = Math.max(0, Math.floor(Number(b.lowStockThreshold) || 0));
  if ("active" in b) data.active = !!b.active;
  // Direct stock set from the edit form is logged as a movement (difference).
  let stockDiff = 0;
  if ("stock" in b) {
    const target = Math.floor(Number(b.stock) || 0);
    stockDiff = target - current.stock;
    data.stock = target;
  }
  const product = await prisma.product.update({ where: { id }, data });
  if (stockDiff !== 0) {
    await prisma.stockMovement.create({
      data: { productId: id, change: stockDiff, reason: "Stock manually set kiya (" + current.stock + " → " + product.stock + ")", actorId: g.user.id, actorName: g.user.name },
    });
  }
  await audit(g.user.id, "product.update", "product", id, { changed: Object.keys(data) });
  return ok({ product });
}

// Delete: if the product is used in any order, deactivate instead (history
// safe); otherwise hard-delete.
export async function DELETE(req: NextRequest, { params }: { params: { id: string } }) {
  const g = requirePermission(req, "inventory.manage");
  if (g instanceof Response) return g;
  const id = Number(params.id);
  const current = await prisma.product.findUnique({ where: { id } });
  if (!current) return bad("Product nahi mila", 404);
  const used = await prisma.orderItem.count({ where: { productId: id } });
  if (used > 0) {
    const product = await prisma.product.update({ where: { id }, data: { active: false } });
    await audit(g.user.id, "product.deactivate", "product", id, { name: current.name, usedInOrders: used });
    return ok({ product, deactivated: true, message: "Ye product " + used + " order(s) me use hua hai, isliye delete ki jagah inactive kar diya." });
  }
  await prisma.product.delete({ where: { id } });
  await audit(g.user.id, "product.delete", "product", id, { name: current.name });
  return ok({ deleted: true });
}
