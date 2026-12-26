import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, ok } from "@/lib/apiHelpers";
import { canSeeFreshRecycleAllocation } from "@/lib/permissions";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Agent Ranking (Live Status Board) — RoyalVeda-style, 26 Dec 2026.
// Do alag leaderboard:
//  1. Pipeline  — order us din count hota hai jis din GPO/pipeline me gaya
//                 (earliest pipeline status activity, ya bookedAt, fallback dateTime),
//                 aur abhi bhi pipeline status me hai. Status-wise ginti current status ki hai.
//  2. Delivered — order us din count hota hai jis din deliver hua
//                 (latest Delivered/GPO Delivered activity, fallback updatedAt).
// Rank dono me Total (Online + COD) descending se hoti hai.
// Sirf agent-wise aggregate jata hai — koi customer data nahi.

const PIPELINE_STATUSES = ["GPO Portal", "In Transit", "GPO", "GPO Uploaded", "GPO Done"];
const DELIVERED_STATUSES = ["Delivered", "GPO Delivered"];

function istToday(): string {
  return new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
}
function validDay(s: string | null): s is string {
  return !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + "T00:00:00Z"));
}

type Row = {
  agentId: number | null;
  agent: string;
  counts: Record<string, number>;
  orders: number;
  online: number;
  cod: number;
  total: number;
  average: number;
};

function aggregate(orders: any[], statuses: string[]): { rows: Row[]; kul: any } {
  const byAgent = new Map<string, Row>();
  for (const o of orders) {
    const key = o.leadOwnerId != null ? "u" + o.leadOwnerId : "none";
    let r = byAgent.get(key);
    if (!r) {
      r = {
        agentId: o.leadOwnerId ?? null,
        agent: o.leadOwner?.name || "Unassigned",
        counts: Object.fromEntries(statuses.map((s) => [s, 0])),
        orders: 0, online: 0, cod: 0, total: 0, average: 0,
      };
      byAgent.set(key, r);
    }
    if (r.counts[o.orderStatus] != null) r.counts[o.orderStatus] += 1;
    const total = Number(o.totalAmount ?? (Number(o.price) || 0) * (Number(o.quantity) || 1)) || 0;
    const online = Math.min(Number(o.onlinePaid) || 0, total);
    r.orders += 1;
    r.online += online;
    r.cod += total - online;
    r.total += total;
  }
  const rows = Array.from(byAgent.values())
    .map((r) => ({ ...r, average: r.orders ? Math.round(r.total / r.orders) : 0 }))
    .sort((a, b) => b.total - a.total || b.orders - a.orders || a.agent.localeCompare(b.agent));
  const kul: any = {
    counts: Object.fromEntries(statuses.map((s) => [s, rows.reduce((sum, r) => sum + (r.counts[s] || 0), 0)])),
    orders: rows.reduce((sum, r) => sum + r.orders, 0),
    online: rows.reduce((sum, r) => sum + r.online, 0),
    cod: rows.reduce((sum, r) => sum + r.cod, 0),
    total: rows.reduce((sum, r) => sum + r.total, 0),
  };
  kul.average = kul.orders ? Math.round(kul.total / kul.orders) : 0;
  return { rows, kul };
}

// Fresh/Recycle baant ka suggestion — Pipeline ranking ke band hisaab se:
// Top 3 = 70% Fresh / 30% Recycle, beech wale = 50/50, neeche wale
// (baaki agents ka bottom third) = 30% Fresh / 70% Recycle.
// Kul agent 3 ya kam hon to sab Top band me.
// Ye data SIRF Super Admin / Manager (Admin) ko jata hai — agent ko API
// response me allocation field milta hi nahi (Ravi ka niyam, 26 Dec 2026).
function freshRecycleAllocation(pipelineRows: Row[]) {
  const agents = pipelineRows.filter((r) => r.agentId != null);
  const n = agents.length;
  const bottomCount = n > 3 ? Math.ceil((n - 3) / 3) : 0;
  const rows = agents.map((r, i) => {
    const rank = i + 1;
    const band = n <= 3 || rank <= 3 ? "top" : rank > n - bottomCount ? "bottom" : "middle";
    const freshPercent = band === "top" ? 70 : band === "middle" ? 50 : 30;
    return {
      rank,
      agentId: r.agentId,
      agent: r.agent,
      band,
      bandLabel: band === "top" ? "ऊपर वाले (Top)" : band === "middle" ? "बीच वाले (Middle)" : "नीचे वाले (Bottom)",
      freshPercent,
      recyclePercent: 100 - freshPercent,
      freshPer10: freshPercent / 10,
      recyclePer10: (100 - freshPercent) / 10,
      orders: r.orders,
      total: r.total,
      average: r.average,
    };
  });
  return { basedOn: "pipeline", totalAgents: n, rows };
}

export async function GET(req: NextRequest) {
  const g = requireAuth(req);
  if (g instanceof Response) return g;

  const sp = req.nextUrl.searchParams;
  const today = istToday();
  const from = validDay(sp.get("from")) ? (sp.get("from") as string) : today;
  const to = validDay(sp.get("to")) ? (sp.get("to") as string) : from;
  const start = new Date(from + "T00:00:00.000+05:30");
  const end = new Date(to + "T23:59:59.999+05:30");
  const inRange = (d: Date | null | undefined) => !!d && d >= start && d <= end;

  const select = {
    id: true, orderStatus: true, price: true, quantity: true, totalAmount: true,
    onlinePaid: true, leadOwnerId: true, dateTime: true, bookedAt: true, updatedAt: true,
    leadOwner: { select: { name: true } },
  } as const;

  const [pipelineAll, deliveredAll] = await Promise.all([
    prisma.order.findMany({
      where: { isDeleted: false, orderStatus: { in: PIPELINE_STATUSES } },
      select: {
        ...select,
        statusActivity: {
          where: { newStatus: { in: PIPELINE_STATUSES } },
          orderBy: { changedAt: "asc" }, take: 1, select: { changedAt: true },
        },
      },
    }),
    prisma.order.findMany({
      where: { isDeleted: false, orderStatus: { in: DELIVERED_STATUSES } },
      select: {
        ...select,
        statusActivity: {
          where: { newStatus: { in: DELIVERED_STATUSES } },
          orderBy: { changedAt: "desc" }, take: 1, select: { changedAt: true },
        },
      },
    }),
  ]);

  const pipelineOrders = (pipelineAll as any[]).filter((o) => {
    const act = o.statusActivity?.[0]?.changedAt ? new Date(o.statusActivity[0].changedAt) : null;
    const booked = o.bookedAt ? new Date(o.bookedAt) : null;
    const candidates = [act, booked].filter(Boolean) as Date[];
    const gpoDate = candidates.length
      ? new Date(Math.min(...candidates.map((d) => d.getTime())))
      : new Date(o.dateTime);
    return inRange(gpoDate);
  });

  const deliveredOrders = (deliveredAll as any[]).filter((o) => {
    const act = o.statusActivity?.[0]?.changedAt ? new Date(o.statusActivity[0].changedAt) : null;
    const deliveredDate = act || new Date(o.updatedAt);
    return inRange(deliveredDate);
  });

  const pipeline = aggregate(pipelineOrders, PIPELINE_STATUSES);
  const delivered = aggregate(deliveredOrders, DELIVERED_STATUSES);

  const body: any = {
    from, to,
    pipelineStatuses: PIPELINE_STATUSES,
    deliveredStatuses: DELIVERED_STATUSES,
    pipeline,
    delivered,
  };
  // Server-side gate: allocation sirf Super Admin / Manager (Admin) ko.
  // Agent/Viewer/Dealer ke response me ye field hota hi nahi.
  if (canSeeFreshRecycleAllocation(g.user)) {
    body.allocation = freshRecycleAllocation(pipeline.rows);
  }
  return ok(body);
}
