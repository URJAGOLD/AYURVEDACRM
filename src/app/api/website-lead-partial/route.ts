import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { normalizePhone } from "@/lib/smartImport";
import {
  captureJson, clean, clientIp, corsHeaders, pickUtm, rateLimited, readCaptureBody,
} from "@/lib/websiteCapture";

export const runtime = "nodejs";

/**
 * Partial-lead capture for rohtakhospital.shop (27 Dec 2026).
 * Customer form bharna shuru kare aur submit na bhi kare, to jo data
 * bhara hai wo yahan sessionId par upsert hota rehta hai — follow-up
 * call ke liye /website-analytics par dikhta hai. Data Ravi ke apne
 * CRM me rehta hai (original site wali Google Sheet kabhi use nahi hoti).
 * Junk rokne ke liye: mobile 10 digit, ya naam + mobile ke >=6 digit.
 */

const PACK_PRICES: Record<number, number> = { 1: 999, 2: 1499, 3: 1999 };

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req) });
}

export async function POST(req: NextRequest) {
  const { body: b, error } = await readCaptureBody(req);
  if (error) return error;
  if (clean(b.hp_field)) return captureJson(req, { ok: true });

  const ip = clientIp(req);
  if (rateLimited("partial:" + ip, 120, 10 * 60 * 1000))
    return captureJson(req, { ok: false, error: "Too many requests" }, 429);

  const sessionId = clean(b.sessionId, 80);
  if (sessionId.length < 8)
    return captureJson(req, { ok: false, error: "Bad session" }, 400);

  const name = clean(b.name, 120);
  const mobileRaw = clean(b.mobile || b.phone, 20).replace(/\D/g, "");
  const mobile = mobileRaw.length >= 10 ? normalizePhone(mobileRaw) : mobileRaw;
  const address = clean(b.address, 500);
  const pincode = clean(b.pincode, 10).replace(/\D/g, "").slice(0, 6);
  const pack = PACK_PRICES[Number(b.pack)] ? Number(b.pack) : null;
  const coupon = clean(b.coupon, 30).toUpperCase();
  const amount = pack
    ? (coupon === "ROHTAK10" ? Math.round(PACK_PRICES[pack] * 0.9) : PACK_PRICES[pack])
    : null;

  const worthSaving = mobile.length >= 10 || (name.length >= 2 && mobile.length >= 6);
  if (!worthSaving) return captureJson(req, { ok: true, skipped: true });

  const utm = pickUtm(b);
  const data = {
    name: name || null,
    mobile: mobile || null,
    address: address || null,
    pincode: pincode || null,
    pack,
    amount,
    coupon: coupon || null,
    utmJson: Object.keys(utm).length ? JSON.stringify(utm) : null,
    metaFbp: clean(b.fbp, 200) || null,
    metaFbc: clean(b.fbc, 300) || null,
    landingUrl: clean(b.pageUrl, 500) || null,
    clientIp: ip === "unknown" ? null : ip,
  };

  const existing = await prisma.websitePartialLead.findUnique({
    where: { sessionId }, select: { id: true, converted: true },
  }).catch(() => null);

  if (existing) {
    // Order ho chuka hai to converted record ko dobara mat chhedo.
    if (!existing.converted)
      await prisma.websitePartialLead.update({ where: { sessionId }, data });
    return captureJson(req, { ok: true, updated: true });
  }

  await prisma.websitePartialLead.create({ data: { sessionId, ...data } });
  // form_fill event bhi gin lo (analytics ke liye), duplicate-safe.
  const ev = await prisma.websiteVisit.findFirst({
    where: { sessionId, event: "form_fill" }, select: { id: true },
  }).catch(() => null);
  if (!ev) {
    await prisma.websiteVisit.create({
      data: {
        sessionId, event: "form_fill",
        pageUrl: data.landingUrl,
        utmJson: data.utmJson,
        clientIp: data.clientIp,
        userAgent: clean(req.headers.get("user-agent"), 500) || null,
      },
    }).catch(() => null);
  }
  return captureJson(req, { ok: true, created: true });
}
