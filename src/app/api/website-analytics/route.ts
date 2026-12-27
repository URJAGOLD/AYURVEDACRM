import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getAuthUser } from "@/lib/auth";

export const runtime = "nodejs";

/**
 * Website analytics (rohtakhospital.shop, 27 Dec 2026):
 * kitne visitors aaye, kitno ne form bhara, kitno ne order kiya.
 * Sirf Super Admin / Manager (adhure order wali hi gate).
 */

function istDayStart(daysAgo = 0): Date {
  const now = new Date();
  const ist = new Date(now.getTime() + 5.5 * 60 * 60 * 1000);
  ist.setUTCHours(0, 0, 0, 0);
  ist.setUTCDate(ist.getUTCDate() - daysAgo);
  return new Date(ist.getTime() - 5.5 * 60 * 60 * 1000);
}

async function statsSince(since: Date) {
  const [visitors, formStart, formFill, orders] = await Promise.all([
    prisma.websiteVisit.groupBy({ by: ["sessionId"], where: { event: "pageview", createdAt: { gte: since } } }),
    prisma.websiteVisit.groupBy({ by: ["sessionId"], where: { event: "form_start", createdAt: { gte: since } } }),
    prisma.websitePartialLead.count({ where: { createdAt: { gte: since } } }),
    prisma.order.count({ where: { source: "Website", isDeleted: false, createdAt: { gte: since } } }),
  ]);
  const v = visitors.length;
  return {
    visitors: v,
    formStart: formStart.length,
    formFill,
    orders,
    formFillPct: v ? Math.round((formFill / v) * 1000) / 10 : 0,
    conversionPct: v ? Math.round((orders / v) * 1000) / 10 : 0,
  };
}

export async function GET(req: NextRequest) {
  const user = getAuthUser(req);
  if (!user) return NextResponse.json({ ok: false, error: "Login karein" }, { status: 401 });
  if (user.role !== "SUPER_ADMIN" && user.role !== "MANAGER")
    return NextResponse.json({ ok: false, error: "Sirf Super Admin/Admin/Manager ke liye hai" }, { status: 403 });

  const [today, last7, last30, leads] = await Promise.all([
    statsSince(istDayStart(0)),
    statsSince(istDayStart(6)),
    statsSince(istDayStart(29)),
    prisma.websitePartialLead.findMany({
      orderBy: { updatedAt: "desc" },
      take: 200,
      select: {
        id: true, name: true, mobile: true, address: true, pincode: true,
        pack: true, amount: true, coupon: true, converted: true,
        orderId: true, createdAt: true, updatedAt: true, utmJson: true,
      },
    }),
  ]);

  return NextResponse.json({ ok: true, today, last7, last30, leads });
}
