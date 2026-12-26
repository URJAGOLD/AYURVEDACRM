import { prisma } from "@/lib/prisma";

/**
 * India Post — ported from the original crm.amritayurveda.shop CRM (26 Dec 2026).
 *
 * Two booking modes, same as the original:
 *  - manual: CRM allocates the next barcode from the configured series and
 *    records the booking; the parcel itself is booked at the post office /
 *    India Post portal by hand (manual fallback while contract activation /
 *    firewall whitelist approval is pending).
 *  - api: process-articles via the Static-IP Gateway (same as original).
 *    Only attempted when INDIA_POST_GATEWAY_KEY is set, account settings are
 *    complete AND INDIA_POST_API_ENABLED=true. Without that, the API route returns an
 *    honest "activation pending" error — a booking is never faked.
 * Secrets live in environment variables only, never in code or settings.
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
// EY674555658IN, Speed Post 500g 20x15x10. All editable in the UI.
export const DEFAULT_INDIA_POST_CONFIG: IndiaPostConfig = {
  enabled: true,
  defaultService: "Speed Post",
  barcodeStart: "EY674555587IN",
  barcodeEnd: "EY674565575IN",
  nextBarcode: "EY674555658IN",
  usedOffset: 7,
  bulkCustomerId: "",
  contractId: "",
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
    return { ...DEFAULT_INDIA_POST_CONFIG, ...(v && typeof v === "object" ? v : {}) };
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

// ---- API integration (Static-IP Gateway, same as original CRM) ----
// Original CRM never held India Post credentials directly: it calls
// gateway.amritayurveda.shop with x-gateway-key (INDIA_POST_GATEWAY_KEY).
// Account ids (bulkCustomerId/contractId/dropoffOfficeId) live in settings.
export function indiaPostApiStatus(cfg?: IndiaPostConfig) {
  const hasGatewayKey = !!process.env.INDIA_POST_GATEWAY_KEY;
  const enabled = process.env.INDIA_POST_API_ENABLED === "true";
  const accountConfigured = !!(cfg && cfg.bulkCustomerId && cfg.contractId && cfg.dropoffOfficeId);
  return {
    hasCredentials: hasGatewayKey,
    hasGatewayKey,
    accountConfigured,
    enabled,
    ready: hasGatewayKey && enabled && accountConfigured,
    baseUrl: process.env.INDIA_POST_GATEWAY_URL || "https://gateway.amritayurveda.shop",
    contractIdSet: !!(cfg && cfg.contractId),
  };
}

async function gateway(path: string, init?: RequestInit): Promise<any> {
  const st = indiaPostApiStatus();
  const res = await fetch(st.baseUrl + path, {
    ...init,
    headers: { "Content-Type": "application/json", "x-gateway-key": process.env.INDIA_POST_GATEWAY_KEY || "", ...(init?.headers || {}) },
    signal: AbortSignal.timeout(65000),
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error("India Post gateway failed (" + res.status + "): " + JSON.stringify(data).slice(0, 300));
  return data;
}

/** Book one article via gateway process-articles-file. Throws on failure. */
export async function indiaPostApiBook(cfg: IndiaPostConfig, article: Record<string, any>): Promise<any> {
  const data = await gateway("/process-articles-file/" + encodeURIComponent(cfg.bulkCustomerId), {
    method: "POST",
    body: JSON.stringify({ articles: [article] }),
  });
  const valid = data?.valid_articles?.[0];
  if (!valid || valid.barcode_no !== article.barcode_no) {
    const errs = data?.error_articles?.[0]?.errors;
    throw new Error("India Post booking rejected: " + JSON.stringify(errs || data).slice(0, 300));
  }
  return valid;
}

export async function indiaPostTrack(barcode: string): Promise<any> {
  const data = await gateway("/v1/tracking/bulk", {
    method: "POST",
    body: JSON.stringify({ bulk: [barcode] }),
  });
  return data?.data?.[0] || data;
}
