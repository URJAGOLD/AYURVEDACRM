import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import { encryptSecret, decryptSecret, isEncryptionReady } from "@/lib/crypto";

/**
 * Meta Conversions API (ported from original crm.amritayurveda.shop, 26 Dec 2026).
 * Original behaviour: order status -> Delivered / GPO Delivered sends a
 * Purchase event (action_source website, event_id crm-order-{id}-delivered).
 * NOTE: in this CRM "GPO Done" means booked/dispatched, NOT delivered, so it
 * does not send. Settings live in Setting key "meta.capi"; the access token
 * is stored AES-256-GCM encrypted (APP_ENCRYPTION_KEY) and never returned to
 * the client. Env fallback: META_PIXEL_ID / META_CAPI_ACCESS_TOKEN /
 * META_TEST_EVENT_CODE. Dataset: 'Rohtak Hospital Website' (main ad account
 * Amrit wellness only). Token is never logged.
 */
export const META_CAPI_SETTINGS_KEY = "meta.capi";
export const META_CAPI_DELIVERED_STATUSES = ["Delivered", "GPO Delivered"];

export interface MetaCapiStored {
  pixelId: string;
  accessTokenEnc: string; // encrypted, "" = not set in DB
  testEventCode: string;
  enabled: boolean;
}
export interface MetaCapiResolved {
  pixelId: string;
  accessToken: string;
  testEventCode: string;
  enabled: boolean;
  tokenSource: "db" | "env" | "none";
  pixelSource: "db" | "env" | "none";
}

const EMPTY: MetaCapiStored = { pixelId: "", accessTokenEnc: "", testEventCode: "", enabled: false };

export async function getMetaCapiStored(): Promise<MetaCapiStored> {
  try {
    const row = await prisma.setting.findUnique({ where: { key: META_CAPI_SETTINGS_KEY } });
    if (!row?.value) return { ...EMPTY };
    const v = JSON.parse(row.value);
    return {
      pixelId: typeof v.pixelId === "string" ? v.pixelId : "",
      accessTokenEnc: typeof v.accessTokenEnc === "string" ? v.accessTokenEnc : "",
      testEventCode: typeof v.testEventCode === "string" ? v.testEventCode : "",
      enabled: v.enabled === true,
    };
  } catch {
    return { ...EMPTY };
  }
}

export async function saveMetaCapiStored(cfg: MetaCapiStored, userId?: number) {
  await prisma.setting.upsert({
    where: { key: META_CAPI_SETTINGS_KEY },
    create: { key: META_CAPI_SETTINGS_KEY, value: JSON.stringify(cfg), updatedById: userId },
    update: { value: JSON.stringify(cfg), updatedById: userId },
  });
}

export async function resolveMetaCapi(): Promise<MetaCapiResolved> {
  const stored = await getMetaCapiStored();
  let dbToken = "";
  if (stored.accessTokenEnc) {
    try { dbToken = decryptSecret(stored.accessTokenEnc); } catch { dbToken = ""; }
  }
  const envToken = process.env.META_CAPI_ACCESS_TOKEN || "";
  const envPixel = process.env.META_PIXEL_ID || "";
  return {
    pixelId: stored.pixelId || envPixel,
    accessToken: dbToken || envToken,
    testEventCode: stored.testEventCode || process.env.META_TEST_EVENT_CODE || "",
    enabled: stored.enabled,
    tokenSource: dbToken ? "db" : envToken ? "env" : "none",
    pixelSource: stored.pixelId ? "db" : envPixel ? "env" : "none",
  };
}

/** Client-safe view: token is write-only, only its set/source state is shown. */
export async function metaCapiPublicView() {
  const r = await resolveMetaCapi();
  return {
    pixelId: r.pixelId,
    testEventCode: r.testEventCode,
    enabled: r.enabled,
    tokenSet: !!r.accessToken,
    tokenSource: r.tokenSource,
    pixelSource: r.pixelSource,
    encryptionReady: isEncryptionReady(),
    ready: !!(r.pixelId && r.accessToken),
  };
}

export function encryptMetaToken(plain: string): string {
  if (!isEncryptionReady()) throw new Error("Server encryption key (APP_ENCRYPTION_KEY) set nahi hai — token save nahi hoga. Env me META_CAPI_ACCESS_TOKEN lagayein ya pehle APP_ENCRYPTION_KEY set karein.");
  return encryptSecret(plain);
}

function sha256(value: string): string {
  return crypto.createHash("sha256").update(value.trim().toLowerCase()).digest("hex");
}

async function postCapiEvent(
  cfg: MetaCapiResolved,
  eventName: string,
  event: { eventId: string; value: number; userData: Record<string, any>; customData: Record<string, unknown>; eventSourceUrl?: string },
): Promise<{ ok: boolean; status: number; message: string }> {
  const body: Record<string, unknown> = {
    data: [{
      event_name: eventName,
      event_time: Math.floor(Date.now() / 1000),
      event_id: event.eventId,
      action_source: "website",
      event_source_url: event.eventSourceUrl || "https://rohtakhospital.shop/",
      user_data: event.userData,
      custom_data: { currency: "INR", value: event.value, ...event.customData },
    }],
  };
  if (cfg.testEventCode) body.test_event_code = cfg.testEventCode;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(`https://graph.facebook.com/v21.0/${encodeURIComponent(cfg.pixelId)}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.accessToken}` },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = (await res.text().catch(() => "")).slice(0, 500);
    const safe = cfg.accessToken ? text.split(cfg.accessToken).join("<redacted>") : text;
    return { ok: res.ok, status: res.status, message: safe };
  } finally {
    clearTimeout(timer);
  }
}

function buildUserData(order: any): Record<string, any> {
  const userData: Record<string, any> = {};
  // Website attribution captured at order time (unhashed, per Meta spec).
  if (order.metaFbp) userData.fbp = String(order.metaFbp);
  if (order.metaFbc) userData.fbc = String(order.metaFbc);
  if (order.clientIp) userData.client_ip_address = String(order.clientIp);
  if (order.clientUserAgent) userData.client_user_agent = String(order.clientUserAgent);
  const phone = String(order.contactNumber || "").replace(/\D/g, "").slice(-10);
  if (phone.length === 10) userData.ph = [sha256("91" + phone)];
  if (order.email) userData.em = [sha256(String(order.email))];
  const name = String(order.customerName || "").trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (name[0]) userData.fn = [sha256(name[0])];
  if (name.length > 1) userData.ln = [sha256(name[name.length - 1])];
  if (order.city) userData.ct = [sha256(String(order.city).replace(/\s+/g, ""))];
  const stateName = order.state?.name;
  if (stateName) userData.st = [sha256(String(stateName).replace(/\s+/g, ""))];
  const zip = String(order.pincode || "").replace(/\D/g, "");
  if (zip) userData.zp = [sha256(zip)];
  userData.country = [sha256("in")];
  if (order.id) userData.external_id = [sha256(`crm-order-${order.id}`)];
  return userData;
}

/**
 * Meta rejects events with too little customer info (subcode 2804050).
 * A payload is sendable only with at least one strong identifier:
 * hashed phone, hashed email, fbp or fbc. Name/city/zip/country alone
 * are not enough, so such orders are skipped (marked FAILED, retryable)
 * instead of burning a doomed API call.
 */
function hasSufficientUserData(userData: Record<string, any>): boolean {
  return !!(userData.ph || userData.em || userData.fbp || userData.fbc);
}

export type MetaCapiSendResult =
  | { state: "sent" | "already_sent" | "not_delivered" }
  | { state: "disabled" | "not_configured" | "failed"; message: string };

/**
 * Send Purchase for one order if it is Delivered/GPO Delivered.
 * Never throws. Dedupe: atomic claim on metaCapiSentAt/metaCapiStatus so the
 * same order is sent at most once (retries allowed after FAILED /
 * NOT_CONFIGURED / DISABLED once settings are fixed).
 */
export async function maybeSendMetaPurchase(orderId: number): Promise<MetaCapiSendResult> {
  try {
    const order: any = await prisma.order.findUnique({
      where: { id: orderId },
      include: { state: { select: { name: true } } },
    });
    if (!order || order.isDeleted) return { state: "not_delivered" };
    if (!META_CAPI_DELIVERED_STATUSES.includes(order.orderStatus)) return { state: "not_delivered" };
    if (order.metaCapiSentAt || order.metaCapiStatus === "SENT") return { state: "already_sent" };

    const cfg = await resolveMetaCapi();
    if (!cfg.enabled) {
      await prisma.order.update({ where: { id: orderId }, data: { metaCapiStatus: "DISABLED", metaCapiError: null } }).catch(() => {});
      return { state: "disabled", message: "Meta Conversions API disabled hai (settings me enable karein)" };
    }
    if (!cfg.pixelId || !cfg.accessToken) {
      await prisma.order.update({ where: { id: orderId }, data: { metaCapiStatus: "NOT_CONFIGURED", metaCapiError: "Pixel ID / Access Token set nahi hai" } }).catch(() => {});
      return { state: "not_configured", message: "Pixel ID / Access Token set nahi hai — Purchase nahi gaya" };
    }

    const userData = buildUserData(order);
    if (!hasSufficientUserData(userData)) {
      const message = "Customer info kam hai (phone/email/fbp/fbc nahi) — Meta Purchase reject kar deta, isliye nahi bheja";
      await prisma.order.update({ where: { id: orderId }, data: { metaCapiStatus: "FAILED", metaCapiError: message } }).catch(() => {});
      return { state: "failed", message };
    }

    // Atomic claim: only one caller moves the order to SENDING.
    const claim = await prisma.order.updateMany({
      where: {
        id: orderId,
        metaCapiSentAt: null,
        OR: [
          { metaCapiStatus: null },
          { metaCapiStatus: { in: ["FAILED", "NOT_CONFIGURED", "DISABLED"] } },
        ],
      },
      data: { metaCapiStatus: "SENDING", metaCapiError: null },
    });
    if (claim.count === 0) return { state: "already_sent" };

    const value = Number(order.totalAmount ?? (Number(order.price || 0) * Number(order.quantity || 1))) || 0;
    try {
      const r = await postCapiEvent(cfg, "Purchase", {
        eventId: `crm-order-${order.id}-delivered`,
        value,
        eventSourceUrl: order.landingUrl || (order.source === "Website" ? "https://rohtakhospital.shop/" : undefined),
        userData,
        customData: {
          order_id: String(order.id),
          content_name: order.productName || undefined,
          content_ids: order.productSku ? [String(order.productSku)] : undefined,
          content_type: "product",
          num_items: Number(order.quantity || 1),
        },
      });
      if (!r.ok) throw new Error(`Meta CAPI ${r.status}: ${r.message}`);
      await prisma.order.update({ where: { id: orderId }, data: { metaCapiStatus: "SENT", metaCapiSentAt: new Date(), metaCapiError: null } });
      return { state: "sent" };
    } catch (e: any) {
      const message = String(e?.message || e).slice(0, 500);
      await prisma.order.update({ where: { id: orderId }, data: { metaCapiStatus: "FAILED", metaCapiError: message } }).catch(() => {});
      return { state: "failed", message };
    }
  } catch (e: any) {
    return { state: "failed", message: String(e?.message || e).slice(0, 500) };
  }
}

/** Fire for many orders; never throws, never blocks the caller's success. */
export async function maybeSendMetaPurchaseBulk(orderIds: number[]): Promise<void> {
  await Promise.allSettled(orderIds.map((id) => maybeSendMetaPurchase(id)));
}

export async function sendMetaTestPurchase(
  ctx?: { clientIp?: string; clientUserAgent?: string },
): Promise<{ ok: boolean; message: string }> {
  const cfg = await resolveMetaCapi();
  if (!cfg.pixelId || !cfg.accessToken) {
    return { ok: false, message: "Pixel ID / Access Token set nahi hai — pehle settings save karein, phir test karein." };
  }
  // Full test user_data: Meta rejects thin payloads (subcode 2804050
  // "Insufficient customer information parameters"), so the test event
  // carries the same fields a real website order would. All values are
  // clearly-marked test data, hashed per Meta spec.
  const nowMs = Date.now();
  const userData: Record<string, any> = {
    em: [sha256("crm.test@rohtakhospital.shop")],
    ph: [sha256("919876543210")],
    fn: [sha256("crm")],
    ln: [sha256("test")],
    ct: [sha256("rohtak")],
    st: [sha256("haryana")],
    zp: [sha256("124001")],
    country: [sha256("in")],
    external_id: [sha256("crm-test")],
    fbp: `fb.1.${nowMs}.1234567890`,
    fbc: `fb.1.${nowMs}.crmtestclick`,
    client_user_agent:
      ctx?.clientUserAgent ||
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  };
  const ip = String(ctx?.clientIp || "").trim();
  // Only send a public IP; private/loopback addresses can fail validation.
  if (ip && !/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::1|fc|fd|fe80)/i.test(ip)) {
    userData.client_ip_address = ip;
  }
  try {
    const r = await postCapiEvent(cfg, "Purchase", {
      eventId: `crm-test-${nowMs}`,
      value: 1,
      eventSourceUrl: "https://rohtakhospital.shop/",
      userData,
      customData: { order_id: "crm-test", content_name: "CRM Test Purchase", content_ids: ["crm-test"], content_type: "product", num_items: 1 },
    });
    if (!r.ok) return { ok: false, message: `Meta ne test Purchase reject kiya (${r.status}): ${r.message}` };
    return {
      ok: true,
      message: cfg.testEventCode
        ? "Test Purchase Meta ko gaya — Events Manager > Test Events me 'Processed' dikhna chahiye."
        : "Test Purchase Meta ko gaya (bina test code ke, live event). Events Manager me check karein.",
    };
  } catch (e: any) {
    return { ok: false, message: "Test Purchase fail: " + String(e?.message || e).slice(0, 300) };
  }
}

/**
 * Server-side Lead for a fresh website order (28 Dec 2026): browser pixel
 * Lead did not reach Events Manager for the first real order, so the CRM
 * now sends Lead via CAPI at order creation. Browser Lead uses the same
 * event_id (crm-order-{id}-lead) so Meta dedupes the pair. Never throws;
 * does not touch metaCapiStatus/metaCapiSentAt (those track Purchase).
 */
export async function sendMetaLead(orderId: number): Promise<{ ok: boolean; message: string }> {
  try {
    const cfg = await resolveMetaCapi();
    if (!cfg.enabled) return { ok: false, message: "Meta CAPI disabled" };
    if (!cfg.pixelId || !cfg.accessToken) return { ok: false, message: "Pixel ID / Access Token set nahi hai" };
    const order: any = await prisma.order.findUnique({
      where: { id: orderId },
      include: { state: { select: { name: true } } },
    });
    if (!order) return { ok: false, message: "Order nahi mila" };
    const userData = buildUserData(order);
    if (!hasSufficientUserData(userData)) return { ok: false, message: "Customer info kam hai — Lead nahi bheja" };
    const value = Number(order.totalAmount ?? 0) || 0;
    const r = await postCapiEvent(cfg, "Lead", {
      eventId: `crm-order-${order.id}-lead`,
      value,
      eventSourceUrl: order.landingUrl || "https://rohtakhospital.shop/",
      userData,
      customData: {
        order_id: String(order.id),
        content_name: order.productName || "Sutra Gold+",
        content_ids: ["sutra-gold-plus"],
        content_type: "product",
        num_items: Number(order.quantity || 1),
      },
    });
    if (!r.ok) return { ok: false, message: `Meta CAPI Lead ${r.status}: ${r.message}` };
    return { ok: true, message: "Lead CAPI gaya" };
  } catch (e: any) {
    return { ok: false, message: String(e?.message || e).slice(0, 500) };
  }
}
