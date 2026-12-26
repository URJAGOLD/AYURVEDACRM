import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission, requireAuth, ok, bad, audit } from "@/lib/apiHelpers";
import { can } from "@/lib/permissions";

export const runtime = "nodejs";

// GET: active catalogue for the order-form packet picker (any logged-in user;
// stock is NOT exposed to agents). ?all=1 (inventory.view) returns every
// product incl. inactive + full stock fields + recent movements.
export async function GET(req: NextRequest) {
  const g = requireAuth(req);
  if (g instanceof Response) return g;
  const all = req.nextUrl.searchParams.get("all") === "1";
  if (all) {
    if (!can(g.user, "inventory.view")) return bad("Forbidden - Inventory sirf Super Admin / inventory.view walo ke liye hai", 403);
    const [products, movements] = await Promise.all([
      prisma.product.findMany({ orderBy: [{ active: "desc" }, { name: "asc" }] }),
      prisma.stockMovement.findMany({
        orderBy: { createdAt: "desc" }, take: 100,
        include: { product: { select: { name: true } } },
      }),
    ]);
    return ok({ products, movements });
  }
  const products = await prisma.product.findMany({
    where: { active: true },
    orderBy: { name: "asc" },
    select: { id: true, name: true, sku: true, icon: true, price: true, weightGrams: true },
  });
  return ok({ products });
}

export async function POST(req: NextRequest) {
  const g = requirePermission(req, "inventory.manage");
  if (g instanceof Response) return g;
  const b = await req.json().catch(() => ({}));
  const name = String(b.name || "").trim().slice(0, 200);
  if (!name) return bad("Product ka naam zaroori hai");
  const sku = String(b.sku || "").trim().slice(0, 100) || null;
  if (sku) {
    const dup = await prisma.product.findUnique({ where: { sku }, select: { id: true } });
    if (dup) return bad("Ye SKU pehle se hai: " + sku, 409);
  }
  const openingStock = Math.floor(Number(b.stock) || 0);
  const product = await prisma.product.create({
    data: {
      name, sku,
      icon: String(b.icon || "").trim().slice(0, 8) || null,
      price: Math.max(0, Number(b.price) || 0),
      weightGrams: Math.max(0, Math.floor(Number(b.weightGrams) || 0)),
      stock: openingStock,
      lowStockThreshold: Math.max(0, Math.floor(Number(b.lowStockThreshold ?? 10) || 0)),
      active: b.active !== false,
    },
  });
  if (openingStock !== 0) {
    await prisma.stockMovement.create({
      data: { productId: product.id, change: openingStock, reason: "Opening stock", actorId: g.user.id, actorName: g.user.name },
    });
  }
  await audit(g.user.id, "product.create", "product", product.id, { name, sku, openingStock });
  return ok({ product }, 201);
}
