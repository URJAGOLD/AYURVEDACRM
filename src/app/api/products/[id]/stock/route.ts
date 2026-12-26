import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission, ok, bad, audit } from "@/lib/apiHelpers";

export const runtime = "nodejs";

// Stock adjust (+/-) with reason; movement logged with actor name.
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const g = requirePermission(req, "inventory.manage");
  if (g instanceof Response) return g;
  const id = Number(params.id);
  const b = await req.json().catch(() => ({}));
  const change = Math.floor(Number(b.change) || 0);
  if (!change) return bad("Stock change 0 nahi ho sakta (+ ya - quantity bharein)");
  const reason = String(b.reason || "").trim().slice(0, 300) || (change > 0 ? "Stock add kiya" : "Stock kam kiya");
  const current = await prisma.product.findUnique({ where: { id } });
  if (!current) return bad("Product nahi mila", 404);
  const product = await prisma.product.update({ where: { id }, data: { stock: { increment: change } } });
  const movement = await prisma.stockMovement.create({
    data: { productId: id, change, reason, actorId: g.user.id, actorName: g.user.name },
  });
  await audit(g.user.id, "product.stock.adjust", "product", id, { change, reason, stock: product.stock });
  return ok({ product, movement });
}
