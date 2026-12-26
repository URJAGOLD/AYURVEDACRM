import { prisma } from "@/lib/prisma";
import { ORDER_STATUSES } from "@/lib/statuses";
import { logStatusActivity } from "@/lib/statusActivity";
import { maybeSendMetaPurchase } from "@/lib/metaCapi";
import { syncStockForOrder } from "@/lib/inventory";

/**
 * India Post — ported from the original crm.amritayurveda.shop CRM (26 Dec 2026),
 * direct API client + webhook tracking added the same day.
 *
 * Booking modes:
 *  - manual: CRM allocates the next barcode from the configured series and
 *    records the booking; the parcel itself is booked at the post office /
 *    India Post portal by hand (fallback while contract activation /
 *    firewall whitelist approval is pending).
 *  - api (direct): https://app.indiapost.gov.in with Customer ID + password
 *    from env (INDIA_POST_CUSTOMER_ID / INDIA_POST_PASSWORD). Login token
 *    (15 min) is cached in memory only.
 *  - api (gateway): Static-IP Gateway (INDIA_POST_GATEWAY_URL/KEY), as before.
 * Direct is preferred when its credentials are set, else gateway, else none.
 * API booking/tracking is only attempted when INDIA_POST_API_ENABLED=true,
 * account settings are complete and a mode is configured — otherwise routes
 * return an honest "activation pending" error; success is never faked.
 * Secrets live in environment variables only, never in code or settings.
 * Customer/Contract IDs below are account identifiers, not secrets.
 */

export const INDIA_POST_SETTINGS_KEY = "indiaPost.config";

export interface IndiaPostConfig {
  enabled: boolean;
  defaultService: string; // "Speed Post" | "Business Parcel"
  barcodeStart: string;
  barcodeEnd: string;
  nextBarcode: string;
  usedOffset: number; // barcodes used before this CRM started recording bookings
  bulkCustomerId: string;
  contractId: string;
  dropoffOfficeId: string;
  dropoffPincode: string;
  senderName: string;
  senderCompany: string;
  senderAddress: string;
  senderAddress2: string;
  senderCity: string;
  senderState: string;
  senderPincode: string;
  senderPhone: string;
  senderEmail: string;
  defaultWeightGrams: number;
  defaultLengthCm: number;
  defaultBreadthCm: number;
  defaultHeightCm: number;
  codEnabled: boolean;
  activationNote: string;
}

// Defaults match the series/defaults verified in the original CRM on
// 17 Dec 2026: EY674555587IN–EY674565575IN (1000), 7 used, next
// EY674555658IN, Speed Post 500g 20x15x10. Customer ID 1421244370 /
// Contract ID 41362175 prefilled (identifiers, not secrets). All editable.
export const DEFAULT_INDIA_POST_CONFIG: IndiaPostConfig = {
  enabled: true,
  defaultService: "Speed Post",
  barcodeStart: "EY674555587IN",
  barcodeEnd: "EY674565575IN",
  nextBarcode: "EY674555658IN",
  usedOffset: 7,
  bulkCustomerId: "1421244370",
  contractId: "41362175",
  dropoffOfficeId: "",
  dropoffPincode: "144005",
  senderName: "Amrit Ayurveda",
  senderCompany: "Amrit Ayurveda",
  senderAddress: "",
  senderAddress2: "",
  senderCity: "Jalandhar",
  senderState: "Punjab",
  senderPincode: "144005",
  senderPhone: "",
  senderEmail: "",
  defaultWeightGrams: 500,
  defaultLengthCm: 20,
  defaultBreadthCm: 15,
  defaultHeightCm: 10,
  codEnabled: true,
  activationNote:
    "Contract activation / firewall whitelist approval pending (Nodal Post Office / Billing Office approval). Manual barcode booking is available; API booking will start after approval and INDIA_POST_* env setup.",
};

export async function getIndiaPostConfig(): Promise<IndiaPostConfig> {
  try {
    const row = await prisma.setting.findUnique({ where: { key: INDIA_POST_SETTINGS_KEY } });
    if (!row) return { ...DEFAULT_INDIA_POST_CONFIG };
    const v = JSON.parse(row.value);
    const merged: IndiaPostConfig = {
      ...DEFAULT_INDIA_POST_CONFIG,
      ...(v && typeof v === "object" ? v : {}),
    };
    // Saved empty strings (settings saved before the IDs were known) fall
    // back to the prefilled defaults instead of wiping them out.
    if (!String(merged.bulkCustomerId || "").trim()) merged.bulkCustomerId = DEFAULT_INDIA_POST_CONFIG.bulkCustomerId;
    if (!String(merged.contractId || "").trim()) merged.contractId = DEFAULT_INDIA_POST_CONFIG.contractId;
    return merged;
  } catch {
    return { ...DEFAULT_INDIA_POST_CONFIG };
  }
}

export async function saveIndiaPostConfig(cfg: IndiaPostConfig, userId: number) {
  await prisma.setting.upsert({
    where: { key: INDIA_POST_SETTINGS_KEY },
    create: { key: INDIA_POST_SETTINGS_KEY, value: JSON.stringify(cfg), updatedById: userId },
    update: { value: JSON.stringify(cfg), updatedById: userId },
  });
}

// ---- Barcode (S10 format: 2 letters + 8-digit serial + check digit + IN) ----
const BARCODE_RE = /^([A-Z]{2})(\d{8})(\d)IN$/;

export function barcodeCheckDigit(serial8: string): number {
  const weights = [8, 6, 4, 2, 3, 5, 9, 7];
  const sum = serial8.split("").reduce((a, d, i) => a + Number(d) * weights[i], 0);
  const c = 11 - (sum % 11);
  return c === 10 ? 0 : c === 11 ? 5 : c;
}

export function parseBarcode(bc: string): { prefix: string; serial: number } | null {
  const m = BARCODE_RE.exec(String(bc || "").trim().toUpperCase());
  if (!m) return null;
  if (barcodeCheckDigit(m[2]) !== Number(m[3])) return null;
  return { prefix: m[1], serial: Number(m[2]) };
}

export function formatBarcode(prefix: string, serial: number): string {
  const s = String(serial).padStart(8, "0");
  return prefix + s + barcodeCheckDigit(s) + "IN";
}

export interface BarcodeStats {
  total: number;
  used: number;
  remaining: number;
  nextBarcode: string;
  rangeValid: boolean;
}

export async function barcodeStats(cfg: IndiaPostConfig): Promise<BarcodeStats> {
  const start = parseBarcode(cfg.barcodeStart);
  const end = parseBarcode(cfg.barcodeEnd);
  const next = parseBarcode(cfg.nextBarcode);
  if (!start || !end || start.prefix !== end.prefix || end.serial < start.serial) {
    return { total: 0, used: 0, remaining: 0, nextBarcode: cfg.nextBarcode, rangeValid: false };
  }
  const total = end.serial - start.serial + 1;
  const recorded = await prisma.indiaPostBooking.count({
    where: { status: { not: "CANCELLED" } },
  });
  const used = Math.min(total, Math.max(0, cfg.usedOffset || 0) + recorded);
  return {
    total,
    used,
    remaining: Math.max(0, total - used),
    nextBarcode: next && next.prefix === start.prefix ? cfg.nextBarcode.toUpperCase() : formatBarcode(start.prefix, start.serial + used),
    rangeValid: true,
  };
}

/** Allocate the next barcode and advance the series. Caller creates the booking. */
export async function allocateBarcode(cfg: IndiaPostConfig, userId: number): Promise<string> {
  const stats = await barcodeStats(cfg);
  if (!stats.rangeValid) throw new Error("Barcode series range is invalid. Check India Post settings.");
  if (stats.remaining <= 0) throw new Error("Barcode series finished. Add a new series in India Post settings.");
  const barcode = stats.nextBarcode;
  const parsed = parseBarcode(barcode)!;
  const following = formatBarcode(parsed.prefix, parsed.serial + 1);
  await saveIndiaPostConfig({ ...cfg, nextBarcode: following }, userId);
  return barcode;
}

// ---- API status / mode selection ----
// Env IDs (INDIA_POST_CUSTOMER_ID / INDIA_POST_CONTRACT_ID) override the
// settings IDs for API calls; the password only ever comes from env.
function envCustomerId(cfg?: IndiaPostConfig): string {
  return (process.env.INDIA_POST_CUSTOMER_ID || cfg?.bulkCustomerId || DEFAULT_INDIA_POST_CONFIG.bulkCustomerId).trim();
}
function envContractId(cfg?: IndiaPostConfig): string {
  return (process.env.INDIA_POST_CONTRACT_ID || cfg?.contractId || DEFAULT_INDIA_POST_CONFIG.contractId).trim();
}
function directBase(): string {
  return (process.env.INDIA_POST_API_BASE || "https://app.indiapost.gov.in").replace(/\/+$/, "");
}
function gatewayBase(): string {
  return (process.env.INDIA_POST_GATEWAY_URL || "https://gateway.amritayurveda.shop").replace(/\/+$/, "");
}

export type IndiaPostApiMode = "direct" | "gateway" | "none";

export function indiaPostApiStatus(cfg?: IndiaPostConfig) {
  const directConfigured = !!(envCustomerId(cfg) && process.env.INDIA_POST_PASSWORD);
  const gatewayConfigured = !!process.env.INDIA_POST_GATEWAY_KEY;
  const mode: IndiaPostApiMode = directConfigured ? "direct" : gatewayConfigured ? "gateway" : "none";
  const enabled = process.env.INDIA_POST_API_ENABLED === "true";
  const accountConfigured = !!(envCustomerId(cfg) && envContractId(cfg) && cfg?.dropoffOfficeId);
  return {
    mode,
    directConfigured,
    gatewayConfigured,
    hasCredentials: directConfigured || gatewayConfigured,
    hasGatewayKey: gatewayConfigured,
    accountConfigured,
    dropoffConfigured: !!cfg?.dropoffOfficeId,
    customerIdSet: !!envCustomerId(cfg),
    contractIdSet: !!envContractId(cfg),
    webhookSecretSet: !!process.env.INDIA_POST_WEBHOOK_SECRET,
    enabled,
    ready: enabled && accountConfigured && mode !== "none",
    baseUrl: gatewayBase(), // back-compat: existing UI reads baseUrl as gateway
    gatewayUrl: gatewayBase(),
    apiBase: directBase(),
  };
}

/** Honest, secret-free explanation of why API mode is not ready. */
export function indiaPostNotReadyMessage(cfg?: IndiaPostConfig): string {
  const st = indiaPostApiStatus(cfg);
  const missing: string[] = [];
  if (!st.enabled) missing.push("INDIA_POST_API_ENABLED=true env set nahi hai");
  if (!st.directConfigured && !st.gatewayConfigured)
    missing.push("direct credentials (INDIA_POST_CUSTOMER_ID + INDIA_POST_PASSWORD) ya gateway key (INDIA_POST_GATEWAY_KEY) env set nahi hai");
  if (!st.accountConfigured)
    missing.push("account settings adhuri hain (Bulk Customer ID / Contract ID / Drop-off Office ID)");
  return (
    "India Post API abhi chalu nahi hai: contract activation / firewall whitelist approval pending hai" +
    (missing.length ? " aur " + missing.join(", ") : "") +
    ". Manual barcode booking use karein."
  );
}

function redact(text: string): string {
  let out = text;
  for (const secret of [process.env.INDIA_POST_PASSWORD, process.env.INDIA_POST_GATEWAY_KEY, cachedToken?.token]) {
    if (secret) out = out.split(secret).join("<redacted>");
  }
  return out;
}

// ---- Direct API client (app.indiapost.gov.in) ----
// POST /beextcustomer/v1/access/login {username: CustomerID, password}
// -> Bearer token, valid ~15 minutes. Cached in memory, refreshed early.
let cachedToken: { token: string; expiresAt: number; cacheKey: string } | null = null;
let tokenInFlight: Promise<string> | null = null;

function extractToken(data: any): string {
  const candidates = [
    data?.token, data?.access_token, data?.accessToken, data?.jwt, data?.authorization,
    data?.data?.token, data?.data?.access_token, data?.data?.accessToken, data?.data?.jwt,
    data?.result?.token, data?.result?.access_token,
  ];
  for (const c of candidates) if (typeof c === "string" && c.trim()) return c.trim().replace(/^Bearer\s+/i, "");
  return "";
}

async function directLogin(cfg?: IndiaPostConfig): Promise<string> {
  const customerId = envCustomerId(cfg);
  const password = process.env.INDIA_POST_PASSWORD || "";
  if (!customerId || !password) {
    throw new Error("India Post direct API configured nahi hai: INDIA_POST_CUSTOMER_ID / INDIA_POST_PASSWORD env set karein.");
  }
  const cacheKey = directBase() + "|" + customerId;
  if (cachedToken && cachedToken.cacheKey === cacheKey && cachedToken.expiresAt > Date.now()) {
    return cachedToken.token;
  }
  if (tokenInFlight) return tokenInFlight;
  tokenInFlight = (async () => {
    const res = await fetch(directBase() + "/beextcustomer/v1/access/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: customerId, password }),
      signal: AbortSignal.timeout(30000),
    });
    const data: any = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error("India Post login failed (" + res.status + "): " + redact(JSON.stringify(data)).slice(0, 300));
    }
    const token = extractToken(data);
    if (!token) throw new Error("India Post login response me token nahi mila: " + redact(JSON.stringify(data)).slice(0, 300));
    const rawExpiry = Number(data?.expires_in ?? data?.expiresIn ?? data?.data?.expires_in ?? data?.data?.expiresIn);
    const ttlMs = Number.isFinite(rawExpiry) && rawExpiry > 0 ? rawExpiry * 1000 : 15 * 60 * 1000;
    const bufferMs = ttlMs > 120000 ? 60000 : Math.floor(ttlMs / 2);
    cachedToken = { token, cacheKey, expiresAt: Date.now() + Math.max(10000, ttlMs - bufferMs) };
    return token;
  })();
  try {
    return await tokenInFlight;
  } finally {
    tokenInFlight = null;
  }
}

async function directFetch(path: string, init: RequestInit | undefined, cfg?: IndiaPostConfig, retry = true): Promise<any> {
  const token = await directLogin(cfg);
  const res = await fetch(directBase() + path, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + token,
      ...(init?.headers || {}),
    },
    signal: AbortSignal.timeout(65000),
  });
  if (res.status === 401 && retry) {
    cachedToken = null; // token expired/revoked early — login again once
    return directFetch(path, init, cfg, false);
  }
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error("India Post API failed (" + res.status + "): " + redact(JSON.stringify(data)).slice(0, 300));
  }
  return data;
}

/** GET /beextcustomer/v1/pincode-search?pincode= */
export async function indiaPostPincodeSearch(pincode: string, cfg?: IndiaPostConfig): Promise<any> {
  return directFetch("/beextcustomer/v1/pincode-search?pincode=" + encodeURIComponent(String(pincode).trim()), { method: "GET" }, cfg);
}

/** GET /beextcustomer/v1/speed-post/tariffs?... */
export async function indiaPostTariff(
  params: Record<string, string | number | boolean | undefined>,
  cfg?: IndiaPostConfig
): Promise<any> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") qs.set(k, String(v));
  const q = qs.toString();
  return directFetch("/beextcustomer/v1/speed-post/tariffs" + (q ? "?" + q : ""), { method: "GET" }, cfg);
}

/** POST /beextcustomer/v1/label/create/domestic */
export async function indiaPostLabelCreate(payload: Record<string, any>, cfg?: IndiaPostConfig): Promise<any> {
  return directFetch("/beextcustomer/v1/label/create/domestic", { method: "POST", body: JSON.stringify(payload) }, cfg);
}

/** POST /beextcustomer/v1/tracking/bulk {bulk:[barcode,...]} (direct mode) */
export async function indiaPostDirectTrackBulk(barcodes: string[], cfg?: IndiaPostConfig): Promise<any> {
  return directFetch("/beextcustomer/v1/tracking/bulk", { method: "POST", body: JSON.stringify({ bulk: barcodes }) }, cfg);
}

// ---- Gateway client (Static-IP Gateway, same as original CRM) ----
async function gateway(path: string, init?: RequestInit): Promise<any> {
  const res = await fetch(gatewayBase() + path, {
    ...init,
    headers: { "Content-Type": "application/json", "x-gateway-key": process.env.INDIA_POST_GATEWAY_KEY || "", ...(init?.headers || {}) },
    signal: AbortSignal.timeout(65000),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error("India Post gateway failed (" + res.status + "): " + redact(JSON.stringify(data)).slice(0, 300));
  return data;
}

// process-articles response validation, shared by direct + gateway.
// Strict on purpose: no valid article for our barcode = booking did NOT
// succeed, never report it as booked.
function extractBookedArticle(data: any, barcode: string): any {
  const validList =
    data?.valid_articles || data?.data?.valid_articles || data?.validArticles || data?.data?.validArticles ||
    data?.articles || data?.data?.articles;
  const errorList = data?.error_articles || data?.data?.error_articles || data?.errorArticles;
  if (Array.isArray(validList) && validList.length) {
    const match = validList.find((a: any) => String(a?.barcode_no || a?.barcode || "").toUpperCase() === barcode.toUpperCase());
    if (match) return match;
    throw new Error("India Post booking rejected: valid article barcode match nahi hua: " + redact(JSON.stringify(data)).slice(0, 300));
  }
  if (Array.isArray(errorList) && errorList.length) {
    throw new Error("India Post booking rejected: " + redact(JSON.stringify(errorList[0]?.errors || errorList)).slice(0, 300));
  }
  if (String(data?.barcode_no || data?.barcode || "").toUpperCase() === barcode.toUpperCase()) return data;
  throw new Error("India Post booking response samajh nahi aaya (valid article nahi mila): " + redact(JSON.stringify(data)).slice(0, 300));
}

/**
 * Book one article via process-articles. Dispatches direct vs gateway by
 * indiaPostApiStatus mode. barcode_no in the article is mandatory.
 * Throws on failure — caller records API_FAILED, never a fake booking.
 */
export async function indiaPostApiBook(cfg: IndiaPostConfig, article: Record<string, any>): Promise<any> {
  const st = indiaPostApiStatus(cfg);
  const payload: Record<string, any> = {
    ...article,
    bulk_customer_id: envCustomerId(cfg),
    contract_id: envContractId(cfg),
  };
  if (!payload.barcode_no) throw new Error("India Post booking ke liye barcode_no mandatory hai.");
  if (st.mode === "direct") {
    // POST /beextcustomer/process-articles/<customId> {articles:[...]}
    const data = await directFetch(
      "/beextcustomer/process-articles/" + encodeURIComponent(envCustomerId(cfg)),
      { method: "POST", body: JSON.stringify({ articles: [payload] }) },
      cfg
    );
    return extractBookedArticle(data, String(payload.barcode_no));
  }
  if (st.mode === "gateway") {
    const data = await gateway("/process-articles-file/" + encodeURIComponent(envCustomerId(cfg)), {
      method: "POST",
      body: JSON.stringify({ articles: [payload] }),
    });
    return extractBookedArticle(data, String(payload.barcode_no));
  }
  throw new Error(indiaPostNotReadyMessage(cfg));
}

/** Tracking bulk, dispatching direct vs gateway. Returns raw API payload. */
export async function indiaPostTrackingBulk(barcodes: string[], cfg?: IndiaPostConfig): Promise<any> {
  const st = indiaPostApiStatus(cfg);
  if (st.mode === "direct") return indiaPostDirectTrackBulk(barcodes, cfg);
  if (st.mode === "gateway") {
    return gateway("/v1/tracking/bulk", { method: "POST", body: JSON.stringify({ bulk: barcodes }) });
  }
  throw new Error(indiaPostNotReadyMessage(cfg));
}

/** Track one barcode; returns the parcel object (or raw payload). */
export async function indiaPostTrack(barcode: string, cfg?: IndiaPostConfig): Promise<any> {
  const data = await indiaPostTrackingBulk([barcode], cfg);
  if (Array.isArray(data)) return data[0] || data;
  return data?.data?.[0] || data?.data || data;
}

// =====================================================================
// Tracking events: flexible parsing + status mapping + storage.
// Shared by the webhook route and bookings PATCH action "track".
// =====================================================================

export interface NormalizedTrackingEvent {
  barcode: string;
  status: string;
  location: string | null;
  remarks: string | null;
  eventAt: Date;
  eventAtProvided: boolean;
  raw: any;
}

const str = (v: any): string => (v == null ? "" : String(v).trim());

function pickStr(obj: any, keys: string[]): string {
  if (!obj || typeof obj !== "object") return "";
  for (const k of keys) {
    const v = obj[k];
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
    if (v && typeof v === "object") {
      // e.g. del_status: {del_status: "Delivered", ...} or location: {office: "..."}
      const inner = pickStr(v, [...keys, "name", "office", "city", "description", "value"]);
      if (inner) return inner;
    }
  }
  return "";
}

export function parseIndiaPostEventDate(v: any): { date: Date; provided: boolean } {
  const now = new Date();
  if (v == null || v === "") return { date: now, provided: false };
  if (typeof v === "number" && Number.isFinite(v)) {
    const ms = v > 1e12 ? v : v > 1e9 ? v * 1000 : NaN;
    if (Number.isFinite(ms)) return { date: new Date(ms), provided: true };
    return { date: now, provided: false };
  }
  const s = str(v);
  if (!s) return { date: now, provided: false };
  // DD-MM-YYYY / DD/MM/YYYY [hh:mm[:ss] [AM|PM]] — India Post local time.
  const dmy = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?$/);
  if (dmy) {
    let hh = Number(dmy[4] || 0);
    const ap = (dmy[7] || "").toUpperCase();
    if (ap === "PM" && hh < 12) hh += 12;
    if (ap === "AM" && hh === 12) hh = 0;
    const iso = `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}T${String(hh).padStart(2, "0")}:${dmy[5] || "00"}:${dmy[6] || "00"}+05:30`;
    const t = Date.parse(iso);
    if (Number.isFinite(t)) return { date: new Date(t), provided: true };
  }
  // YYYY-MM-DD[ HH:mm[:ss]] without timezone — treat as IST.
  const ymd = s.match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}:\d{2}(?::\d{2})?))?$/);
  if (ymd) {
    const t = Date.parse(`${ymd[1]}T${ymd[2] || "00:00:00"}+05:30`);
    if (Number.isFinite(t)) return { date: new Date(t), provided: true };
  }
  const t = Date.parse(s);
  if (Number.isFinite(t)) return { date: new Date(t), provided: true };
  return { date: now, provided: false };
}

const BARCODE_KEYS = ["barcode", "barcode_no", "article_number", "consignment", "awb", "awb_code", "article_no", "tracking_id"];
const STATUS_KEYS = ["status", "event", "event_description", "del_status", "current_status", "tracking_status", "shipment_status", "event_type"];
const LOCATION_KEYS = ["location", "office", "current_location", "office_name", "event_location", "place", "city"];
const DATETIME_KEYS = ["event_time", "datetime", "date", "event_date", "time", "timestamp", "created_at", "updated_at"];
const REMARK_KEYS = ["remarks", "remark", "note", "description"];

export function normalizeIndiaPostEvent(raw: any, fallbackBarcode = ""): NormalizedTrackingEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const barcode = (pickStr(raw, BARCODE_KEYS) || fallbackBarcode).toUpperCase().replace(/[\s-]/g, "");
  const status = pickStr(raw, STATUS_KEYS);
  // No status = no event. Never invent an "Update" event for an empty
  // tracking response.
  if (!status) return null;
  const when = parseIndiaPostEventDate(
    DATETIME_KEYS.map((k) => raw[k]).find((v) => v != null && v !== "")
  );
  return {
    barcode,
    status,
    location: pickStr(raw, LOCATION_KEYS) || null,
    remarks: pickStr(raw, REMARK_KEYS) || null,
    eventAt: when.date,
    eventAtProvided: when.provided,
    raw,
  };
}

/**
 * Flatten any of the shapes India Post / gateway may send into events:
 * single object, array, {events:[]}, {data:[parcel,...]} where a parcel
 * carries tracking_details/events, or a parcel with only del_status.
 */
export function extractIndiaPostEvents(payload: any, fallbackBarcode = "", depth = 0): NormalizedTrackingEvent[] {
  if (payload == null || depth > 4) return [];
  if (Array.isArray(payload)) {
    return payload.flatMap((item) => extractIndiaPostEvents(item, fallbackBarcode, depth + 1));
  }
  if (typeof payload !== "object") return [];
  const ownBarcode = pickStr(payload, BARCODE_KEYS).toUpperCase().replace(/[\s-]/g, "") || fallbackBarcode;
  for (const key of ["events", "tracking_events", "tracking_details", "trackingDetails", "history", "scans", "data", "result", "results"]) {
    const v = payload[key];
    if (Array.isArray(v) && v.length) {
      const nested = v.flatMap((item) => extractIndiaPostEvents(item, ownBarcode, depth + 1));
      if (nested.length) return nested;
    } else if (v && typeof v === "object") {
      const nested = extractIndiaPostEvents(v, ownBarcode, depth + 1);
      if (nested.length) return nested;
    }
  }
  const single = normalizeIndiaPostEvent(payload, ownBarcode);
  return single ? [single] : [];
}

export type IndiaPostStatusKind = "delivered" | "out_for_delivery" | "rto" | "transit" | "other";

/**
 * Map a raw India Post status to a CRM order status.
 * Codebase statuses (src/lib/statuses.ts) have Delivered, RTO, GPO Done —
 * but no "Out for Delivery", so that only updates shippingStatus and the
 * order status is kept. Terminal orders are never downgraded.
 */
export function mapIndiaPostStatus(
  rawStatus: string,
  currentOrderStatus: string
): { kind: IndiaPostStatusKind; orderStatus: string | null } {
  const s = rawStatus.toLowerCase();
  const terminal = ["Delivered", "GPO Delivered", "RTO", "Cancelled", "Final cancel", "Dealer Cancel", "Confirm cancel", "Cancel pending"];
  const has = (name: string) => (ORDER_STATUSES as readonly string[]).includes(name);

  if (s.includes("out for delivery") || s.includes("out for del")) {
    return {
      kind: "out_for_delivery",
      orderStatus: has("Out for Delivery") && !terminal.includes(currentOrderStatus) ? "Out for Delivery" : null,
    };
  }
  // RTO before Delivered: "RTO Delivered" / "Returned to sender" is an RTO,
  // not a customer delivery.
  if (s.includes("rto") || s.includes("returned") || s.includes("return to sender") || s.includes("returned to sender")) {
    return {
      kind: "rto",
      orderStatus: has("RTO") && !["Delivered", "GPO Delivered", "RTO"].includes(currentOrderStatus) ? "RTO" : null,
    };
  }
  if ((s.includes("delivered") || s === "delivery done") && !s.includes("undelivered") && !s.includes("not delivered")) {
    return {
      kind: "delivered",
      orderStatus: has("Delivered") && !["Delivered", "GPO Delivered", "RTO"].includes(currentOrderStatus) ? "Delivered" : null,
    };
  }
  if (
    s.includes("booked") || s.includes("in transit") || s.includes("in-transit") || s.includes("transit") ||
    s.includes("received") || s.includes("dispatched") || s.includes("arrived") || s.includes("departed")
  ) {
    return {
      kind: "transit",
      orderStatus: has("GPO Done") && !terminal.includes(currentOrderStatus) && currentOrderStatus !== "GPO Done" ? "GPO Done" : null,
    };
  }
  return { kind: "other", orderStatus: null };
}

export interface ApplyTrackingResult {
  processed: number; // new events stored
  duplicates: number;
  ignored: number; // events whose barcode has no booking
  booking: any | null; // first affected booking, with trackingEvents (latest 20)
  bookings: any[];
  events: any[]; // newly stored tracking event rows
  orderStatusChanged: boolean;
}

/**
 * Store tracking events idempotently (dedupeKey unique), update booking
 * current status/location/lastTrackingAt, map the order status, write the
 * timeline (OrderHistory, only for new events) and OrderStatusActivity on
 * a real order-status change, and fire the Meta CAPI Purchase hook on
 * Delivered. Unknown barcodes are ignored, never an error.
 *
 * timelineMode: "all" (webhook — one entry per new event) or "latest"
 * (API track refresh — one entry for the newest new event, so a first
 * refresh with full history does not flood the timeline).
 */
export async function applyIndiaPostTrackingEvents(
  events: NormalizedTrackingEvent[],
  opts: { source: "webhook" | "api"; actorName: string; timelineMode?: "all" | "latest" | "none" }
): Promise<ApplyTrackingResult> {
  const timelineMode = opts.timelineMode || "all";
  const result: ApplyTrackingResult = {
    processed: 0, duplicates: 0, ignored: 0, booking: null, bookings: [], events: [], orderStatusChanged: false,
  };
  // Group by barcode, preserving first-seen order.
  const groups = new Map<string, NormalizedTrackingEvent[]>();
  for (const ev of events) {
    if (!ev.barcode) { result.ignored++; continue; }
    const list = groups.get(ev.barcode) || [];
    list.push(ev);
    groups.set(ev.barcode, list);
  }

  for (const [barcode, group] of groups) {
    const booking = await prisma.indiaPostBooking.findUnique({
      where: { barcode },
      include: { order: true },
    });
    if (!booking) { result.ignored += group.length; continue; }
    const order = booking.order;
    const originalOrderStatus = order.orderStatus;
    let currentOrderStatus = order.orderStatus;
    const sorted = [...group].sort((a, b) => a.eventAt.getTime() - b.eventAt.getTime());
    const created: { row: any; ev: NormalizedTrackingEvent; mappedOrderStatus: string | null }[] = [];
    let bookingFields: { trackingStatus?: string; currentLocation?: string | null; lastTrackingAt?: Date } = {};
    let shippingStatus: string | null = null;
    let sawDelivered = false;

    for (const ev of sorted) {
      // dedupeKey: barcode|status|location|eventAt ISO. When the payload
      // carried no datetime the ISO segment is empty, so a re-delivered
      // webhook without a timestamp still dedupes instead of re-firing.
      const dedupeKey = [ev.barcode, ev.status, ev.location || "", ev.eventAtProvided ? ev.eventAt.toISOString() : ""].join("|");
      let row: any;
      try {
        row = await prisma.indiaPostTrackingEvent.create({
          data: {
            bookingId: booking.id,
            barcode: ev.barcode,
            status: ev.status,
            location: ev.location,
            remarks: ev.remarks,
            eventAt: ev.eventAt,
            source: opts.source,
            dedupeKey,
            raw: JSON.stringify(ev.raw ?? {}).slice(0, 2000),
          },
        });
      } catch (e: any) {
        if (e?.code === "P2002" || String(e?.message || "").includes("Unique constraint")) {
          result.duplicates++;
          continue;
        }
        throw e;
      }
      const mapped = mapIndiaPostStatus(ev.status, currentOrderStatus);
      if (mapped.kind === "delivered") sawDelivered = true;
      if (mapped.orderStatus) currentOrderStatus = mapped.orderStatus;
      created.push({ row, ev, mappedOrderStatus: mapped.orderStatus });
      result.events.push(row);
      // Current fields only move forward in time (out-of-order events are
      // stored, but do not regress the booking's current status/location).
      const isCurrent = !ev.eventAtProvided || !booking.lastTrackingAt || ev.eventAt.getTime() >= booking.lastTrackingAt.getTime();
      if (isCurrent) {
        bookingFields = {
          trackingStatus: ev.status,
          currentLocation: ev.location || bookingFields.currentLocation || booking.currentLocation,
          lastTrackingAt: ev.eventAtProvided ? ev.eventAt : new Date(),
        };
        shippingStatus = ev.status;
      }
    }
    result.processed += created.length;

    if (created.length) {
      if (Object.keys(bookingFields).length) {
        await prisma.indiaPostBooking.update({ where: { id: booking.id }, data: bookingFields });
      }
      const orderData: any = { courierName: "India Post", awbCode: barcode };
      if (shippingStatus) {
        orderData.shippingStatus = shippingStatus;
        orderData.trackingStage = shippingStatus;
        orderData.lastTrackedAt = bookingFields.lastTrackingAt || new Date();
      }
      if (currentOrderStatus !== originalOrderStatus) orderData.orderStatus = currentOrderStatus;
      await prisma.order.update({ where: { id: order.id }, data: orderData }).catch(() => {});

      // Timeline: new events only (duplicates never reach here).
      const timelineEvents = timelineMode === "all" ? created : timelineMode === "latest" ? created.slice(-1) : [];
      for (const { ev, mappedOrderStatus } of timelineEvents) {
        await prisma.orderHistory.create({
          data: {
            orderId: order.id,
            status: mappedOrderStatus || currentOrderStatus,
            remark: "India Post tracking: " + ev.status + (ev.location ? " @ " + ev.location : ""),
            addedByName: opts.actorName,
          },
        }).catch(() => {});
      }
      if (currentOrderStatus !== originalOrderStatus) {
        result.orderStatusChanged = true;
        await logStatusActivity({
          orderId: order.id,
          previousStatus: originalOrderStatus,
          newStatus: currentOrderStatus,
          source: opts.source === "webhook" ? "webhook" : "api",
          changedById: null,
          changedByName: opts.actorName,
          leadOwnerId: order.leadOwnerId,
          dealerId: order.dealerId,
        });
      }
      // Meta CAPI Purchase on Delivered (deduped inside; no-op otherwise).
      if (sawDelivered || currentOrderStatus === "Delivered" || currentOrderStatus === "GPO Delivered") {
        await maybeSendMetaPurchase(order.id).catch(() => {});
      }
      await syncStockForOrder(order.id, { name: opts.actorName });
    }

    const fresh = await prisma.indiaPostBooking.findUnique({
      where: { id: booking.id },
      include: {
        order: { select: { id: true, orderCode: true, customerName: true, contactNumber: true, address: true, city: true, pincode: true, orderStatus: true } },
        trackingEvents: { orderBy: { eventAt: "desc" }, take: 20 },
      },
    });
    if (fresh) result.bookings.push(fresh);
  }

  result.booking = result.bookings[0] || null;
  return result;
}
