import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission, ok } from "@/lib/apiHelpers";
import { scopeFilter } from "@/lib/permissions";

export const runtime = "nodejs";

// GLOBAL SEARCH (header, Ctrl+K). Matches order id/code, phone, AWB,
// India Post barcode and customer name. Same auth + agent data scope as
// the orders list: without orders.viewAll an agent only finds own orders,
// a dealer login only their dealer's orders. Top 8, newest first.
export async function GET(req: NextRequest) {
  const g = requirePermission(req, "orders.view");
  if (g instanceof Response) return g;
  const { user } = g;

  const q = (req.nextUrl.searchParams.get("q") || "").trim();
  if (q.length < 2) return ok({ results: [] });

  const digits = q.replace(/\D/g, "");
  const numericId = /^\d+$/.test(q) ? Number(q) : null;

  const or: any[] = [
    { orderCode: { contains: q, mode: "insensitive" } },
    { customerName: { contains: q, mode: "insensitive" } },
    { contactNumber: { contains: q } },
    { altMobile: { contains: q } },
    { awbCode: { contains: q, mode: "insensitive" } },
    { indiaPostBooking: { is: { barcode: { contains: q, mode: "insensitive" } } } },
  ];
  if (digits.length >= 4 && digits !== q) {
    or.push({ contactNumber: { contains: digits } }, { altMobile: { contains: digits } });
  }
  if (numericId !== null) or.push({ id: numericId });

  const orders = await prisma.order.findMany({
    where: { isDeleted: false, ...scopeFilter(user), OR: or },
    orderBy: { dateTime: "desc" },
    take: 8,
    select: {
      id: true,
      orderCode: true,
      customerName: true,
      contactNumber: true,
      orderStatus: true,
      awbCode: true,
      indiaPostBooking: { select: { barcode: true } },
    },
  });

  const qLower = q.toLowerCase();
  return ok({
    results: orders.map((o) => ({
      id: o.id,
      orderCode: o.orderCode,
      name: o.customerName,
      phone: o.contactNumber,
      status: o.orderStatus,
      awb: o.awbCode,
      barcode: o.indiaPostBooking?.barcode ?? null,
      exact: o.orderCode.toLowerCase() === qLower || (numericId !== null && o.id === numericId),
    })),
  });
}
