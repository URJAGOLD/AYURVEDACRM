import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  captureJson, clean, clientIp, corsHeaders, pickUtm, rateLimited, readCaptureBody,
} from "@/lib/websiteCapture";

export const runtime = "nodejs";

/**
 * Visitor beacon for rohtakhospital.shop (27 Dec 2026).
 * Events: pageview (once per session), form_start (pehla input),
 * form_fill (partial data capture hua), submit (order book hua).
 * Feeds the /website-analytics dashboard. Fail-silent on the website.
 */

const EVENTS = new Set(["pageview", "form_start", "form_fill", "submit"]);

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req) });
}

export async function POST(req: NextRequest) {
  const { body: b, error } = await readCaptureBody(req);
  if (error) return error;
  if (clean(b.hp_field)) return captureJson(req, { ok: true });

  const ip = clientIp(req);
  if (rateLimited("visit:" + ip, 60, 10 * 60 * 1000))
    return captureJson(req, { ok: false, error: "Too many requests" }, 429);

  const sessionId = clean(b.sessionId, 80);
  const event = clean(b.event, 30) || "pageview";
  if (sessionId.length < 8 || !EVENTS.has(event))
    return captureJson(req, { ok: false, error: "Bad session/event" }, 400);

  // Same session + event dobara count nahi hoga (refresh/retry safe).
  const existing = await prisma.websiteVisit.findFirst({
    where: { sessionId, event }, select: { id: true },
  }).catch(() => null);
  if (existing) return captureJson(req, { ok: true, duplicate: true });

  const utm = pickUtm(b);
  await prisma.websiteVisit.create({
    data: {
      sessionId,
      event,
      pageUrl: clean(b.pageUrl, 500) || null,
      referrer: clean(b.referrer, 500) || null,
      utmJson: Object.keys(utm).length ? JSON.stringify(utm) : null,
      clientIp: ip === "unknown" ? null : ip,
      userAgent: clean(req.headers.get("user-agent"), 500) || null,
    },
  });
  return captureJson(req, { ok: true });
}
