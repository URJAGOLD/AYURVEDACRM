import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { lookupBundledPincode } from "@/lib/pincodeData";
import { buildOrderCode } from "@/lib/excel";
import { normalizePhone } from "@/lib/smartImport";
import { sendMetaLead } from "@/lib/metaCapi";

export const runtime = "nodejs";

/**
 * Public website order intake for rohtakhospital.shop (27 Dec 2026).
 * COD orders from the static website land directly in the CRM with
 * source "Website", status "New", unassigned (agents pick from New queue).
 * Amount is ALWAYS recomputed server-side from pack + coupon; a client
 * amount that does not match is rejected (website falls back to WhatsApp,
 * so no order is lost). fbp/fbc/IP/user-agent/UTM are stored on the order
 * so the Delivered Purchase Conversions API event matches strongly.
 * Address and pincode are OPTIONAL (27 Dec 2026): name + valid mobile +
 * pack + correct amount is enough; a missing/incomplete address is
 * flagged in the remark for confirmation on call. A pincode that is
 * provided but malformed is still rejected.
 */

const ALLOWED_ORIGINS = new Set([
  "https://rohtakhospital.shop",
  "https://www.rohtakhospital.shop",
]);

// Pack quantity -> COD price (INR). Keep in sync with the website.
const PACK_PRICES: Record<number, number> = { 1: 999, 2: 1499, 3: 1999 };
const COUPON_CODE = "ROHTAK10"; // 10% off COD total
const PRODUCT_NAME = "Sutra Gold+";
const MAX_BODY_BYTES = 16 * 1024;

// Simple in-memory rate limit (per server instance): 5 orders / 10 min / IP.
const hits = new Map<string, number[]>();
function rateLimited(ip: string): boolean {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 10 * 60 * 1000);
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > 5;
}

function corsHeaders(req: NextRequest): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  if (!ALLOWED_ORIGINS.has(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(req: NextRequest, data: any, status = 200) {
  return NextResponse.json(data, { status, headers: corsHeaders(req) });
}

const clean = (v: any, max = 300) => (v == null ? "" : String(v).trim().slice(0, max));

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: corsHeaders(req) });
}

export async function POST(req: NextRequest) {
  const origin = req.headers.get("origin") || "";
  if (origin && !ALLOWED_ORIGINS.has(origin)) return json(req, { ok: false, error: "Origin not allowed" }, 403);

  const len = Number(req.headers.get("content-length") || 0);
  if (len > MAX_BODY_BYTES) return json(req, { ok: false, error: "Payload too large" }, 413);
  const raw = await req.text().catch(() => "");
  if (raw.length > MAX_BODY_BYTES) return json(req, { ok: false, error: "Payload too large" }, 413);
  let b: any;
  try { b = JSON.parse(raw || "{}"); } catch { return json(req, { ok: false, error: "Invalid JSON" }, 400); }

  // Honeypot: real customers never fill this hidden field.
  if (clean(b.hp_field)) return json(req, { ok: true });

  const ip = clean((req.headers.get("x-forwarded-for") || "").split(",")[0], 64) || "unknown";
  if (!b.dryRun && rateLimited(ip)) return json(req, { ok: false, error: "Too many orders, thodi der baad try karein" }, 429);

  const name = clean(b.name, 120);
  const mobile = normalizePhone(clean(b.mobile || b.phone, 20));
  const address = clean(b.address, 500);
  const pincodeRaw = clean(b.pincode, 10);
  const pincode = pincodeRaw.replace(/\D/g, "");
  const pack = Number(b.pack ?? b.quantity);
  const coupon = clean(b.coupon, 30).toUpperCase();
  const couponApplied = b.couponApplied === true || coupon === COUPON_CODE;
  const paymentMode = clean(b.paymentMode, 20).toUpperCase() || "COD";

  if (name.length < 2) return json(req, { ok: false, error: "Naam bharein" }, 400);
  if (!/^[6-9]\d{9}$/.test(mobile)) return json(req, { ok: false, error: "Sahi 10 ankon ka mobile number bharein" }, 400);
  // Address optional; pincode optional too, but if provided it must be valid.
  if (pincodeRaw && !/^\d{6}$/.test(pincode)) return json(req, { ok: false, error: "Sahi 6 ankon ka pincode bharein" }, 400);
  if (!PACK_PRICES[pack]) return json(req, { ok: false, error: "Pack 1, 2 ya 3 hona chahiye" }, 400);
  if (coupon && coupon !== COUPON_CODE) return json(req, { ok: false, error: "Coupon valid nahi hai" }, 400);
  if (paymentMode !== "COD") return json(req, { ok: false, error: "Sirf COD order yahan se hota hai" }, 400);

  const amount = couponApplied ? Math.round(PACK_PRICES[pack] * 0.9) : PACK_PRICES[pack];
  if (b.amount != null && Number(b.amount) !== amount)
    return json(req, { ok: false, error: "Amount match nahi hua", expectedAmount: amount }, 400);

  if (b.dryRun === true) return json(req, { ok: true, dryRun: true, amount, pack, source: "Website" });

  // Double-click / retry guard: same mobile + amount website order in last
  // 10 minutes returns the existing order instead of creating a duplicate.
  const recent = await prisma.order.findFirst({
    where: {
      contactNumber: mobile, source: "Website", isDeleted: false,
      totalAmount: amount, createdAt: { gte: new Date(Date.now() - 10 * 60 * 1000) },
    },
    orderBy: { id: "desc" }, select: { id: true, orderCode: true },
  });
  if (recent) return json(req, { ok: true, duplicate: true, orderId: recent.id, orderCode: recent.orderCode });

  // Pincode -> city/state/district (same intelligence as ingest route).
  // Only when a valid pincode was provided; otherwise city/state stay empty.
  let city = "";
  let stateId: number | null = null;
  let districtId: number | null = null;
  const geo = /^\d{6}$/.test(pincode)
    ? (await prisma.pincode.findUnique({ where: { pincode } }).catch(() => null)) || lookupBundledPincode(pincode)
    : null;
  if (geo) {
    if (geo.district) city = geo.district;
    if (geo.state) {
      const st = await prisma.state.findFirst({ where: { name: { equals: geo.state, mode: "insensitive" } }, select: { id: true } });
      stateId = st?.id ?? null;
    }
    if (geo.district && stateId) {
      const dt = await prisma.district.findFirst({ where: { name: { equals: geo.district, mode: "insensitive" }, stateId }, select: { id: true } });
      districtId = dt?.id ?? null;
    }
  }

  const utm: Record<string, string> = {};
  for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]) {
    const v = clean(b.utm?.[k] ?? b[k], 200);
    if (v) utm[k] = v;
  }
  const landingUrl = clean(b.pageUrl || b.landingUrl, 500) || "https://rohtakhospital.shop/";
  const utmText = Object.entries(utm).map(([k, v]) => `${k}=${v}`).join(", ");
  const addressIncomplete = address.length < 10 || !pincode;
  const remark =
    `Website order (rohtakhospital.shop) | ${pack} pack | COD ₹${amount}` +
    (couponApplied ? ` | Coupon ${COUPON_CODE}` : "") +
    (addressIncomplete ? ` | Address call par confirm karna hai` : "") +
    (utmText ? ` | ${utmText}` : "");

  const maxRow = await prisma.order.aggregate({ _max: { id: true } });
  const order = await prisma.order.create({
    data: {
      orderCode: buildOrderCode(349317 + (maxRow._max.id || 0) + 1),
      customerName: name,
      contactNumber: mobile,
      productName: PRODUCT_NAME,
      quantity: pack,
      price: +(amount / pack).toFixed(2),
      totalAmount: amount,
      address,
      city,
      stateId,
      districtId,
      pincode,
      source: "Website",
      sourceTags: JSON.stringify(["Website"]),
      orderStatus: "New",
      paymentStatus: "Pending",
      paymentMode: "COD",
      remark,
      metaFbp: clean(b.fbp, 200) || null,
      metaFbc: clean(b.fbc, 300) || null,
      clientIp: ip === "unknown" ? null : ip,
      clientUserAgent: clean(req.headers.get("user-agent"), 500) || null,
      landingUrl,
      utmJson: Object.keys(utm).length ? JSON.stringify(utm) : null,
    },
  });
  await prisma.orderHistory.create({
    data: { orderId: order.id, status: "New", remark: "Website se order aaya (rohtakhospital.shop)", addedByName: "Website" },
  });
  // Server-side Meta Lead (CAPI) — browser Lead alone did not reach Events
  // Manager (28 Dec 2026). Same event_id as browser Lead for dedupe.
  // Failure must never fail the order response.
  try {
    const lead = await sendMetaLead(order.id);
    if (!lead.ok) console.error("[website-order] Meta Lead CAPI fail:", lead.message);
  } catch (e) {
    console.error("[website-order] Meta Lead CAPI error:", e);
  }
  return json(req, { ok: true, orderId: order.id, orderCode: order.orderCode, amount }, 201);
}
