import { NextRequest } from "next/server";
import { requireAuth, ok, bad, audit } from "@/lib/apiHelpers";
import { isAdminOrManager } from "@/lib/permissions";
import {
  getIndiaPostConfig, saveIndiaPostConfig, barcodeStats, parseBarcode,
  indiaPostApiStatus, type IndiaPostConfig,
} from "@/lib/indiaPost";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  const g = requireAuth(req);
  if (g instanceof Response) return g;
  const config = await getIndiaPostConfig();
  // Hard role gate (Ravi 27 Dec): pura India Post account/barcode series sirf
  // Super Admin/Admin/Manager ko. Agent ko order booking/label ke liye sirf
  // sender + parcel defaults milte hain, account details nahi.
  if (!isAdminOrManager(g.user)) {
    const { enabled, defaultService, senderName, senderCompany, senderAddress, senderAddress2,
      senderCity, senderState, senderPincode, senderPhone, senderEmail,
      defaultWeightGrams, defaultLengthCm, defaultBreadthCm, defaultHeightCm, codEnabled } = config;
    return ok({
      config: { enabled, defaultService, senderName, senderCompany, senderAddress, senderAddress2,
        senderCity, senderState, senderPincode, senderPhone, senderEmail,
        defaultWeightGrams, defaultLengthCm, defaultBreadthCm, defaultHeightCm, codEnabled },
      stats: null, api: { ready: indiaPostApiStatus(config).ready },
    });
  }
  const stats = await barcodeStats(config);
  return ok({ config, stats, api: indiaPostApiStatus(config) });
}

export async function PUT(req: NextRequest) {
  const g = requireAuth(req);
  if (g instanceof Response) return g;
  if (!isAdminOrManager(g.user)) return bad("India Post settings sirf Super Admin/Admin/Manager badal sakte hain", 403);
  const b = await req.json().catch(() => ({}));
  const current = await getIndiaPostConfig();
  const str = (v: any, d: string) => (typeof v === "string" ? v.trim().slice(0, 300) : d);
  const num = (v: any, d: number, min = 0) => { const n = Number(v); return Number.isFinite(n) && n >= min ? n : d; };
  const cfg: IndiaPostConfig = {
    enabled: typeof b.enabled === "boolean" ? b.enabled : current.enabled,
    defaultService: ["Speed Post", "Business Parcel"].includes(b.defaultService) ? b.defaultService : current.defaultService,
    barcodeStart: str(b.barcodeStart, current.barcodeStart).toUpperCase(),
    barcodeEnd: str(b.barcodeEnd, current.barcodeEnd).toUpperCase(),
    nextBarcode: str(b.nextBarcode, current.nextBarcode).toUpperCase(),
    usedOffset: Math.floor(num(b.usedOffset, current.usedOffset)),
    bulkCustomerId: str(b.bulkCustomerId, current.bulkCustomerId),
    contractId: str(b.contractId, current.contractId),
    dropoffOfficeId: str(b.dropoffOfficeId, current.dropoffOfficeId),
    dropoffPincode: str(b.dropoffPincode, current.dropoffPincode),
    senderName: str(b.senderName, current.senderName),
    senderCompany: str(b.senderCompany, current.senderCompany),
    senderAddress: str(b.senderAddress, current.senderAddress),
    senderAddress2: str(b.senderAddress2, current.senderAddress2),
    senderCity: str(b.senderCity, current.senderCity),
    senderState: str(b.senderState, current.senderState),
    senderPincode: str(b.senderPincode, current.senderPincode),
    senderPhone: str(b.senderPhone, current.senderPhone),
    senderEmail: str(b.senderEmail, current.senderEmail),
    defaultWeightGrams: Math.floor(num(b.defaultWeightGrams, current.defaultWeightGrams, 1)),
    defaultLengthCm: Math.floor(num(b.defaultLengthCm, current.defaultLengthCm, 1)),
    defaultBreadthCm: Math.floor(num(b.defaultBreadthCm, current.defaultBreadthCm, 1)),
    defaultHeightCm: Math.floor(num(b.defaultHeightCm, current.defaultHeightCm, 1)),
    codEnabled: typeof b.codEnabled === "boolean" ? b.codEnabled : current.codEnabled,
    activationNote: str(b.activationNote, current.activationNote),
  };
  for (const [label, bc] of [["Barcode start", cfg.barcodeStart], ["Barcode end", cfg.barcodeEnd], ["Next barcode", cfg.nextBarcode]] as const) {
    if (bc && !parseBarcode(bc)) return bad(label + " invalid hai (format EY123456785IN, sahi check digit ke saath)");
  }
  const start = parseBarcode(cfg.barcodeStart), end = parseBarcode(cfg.barcodeEnd), next = parseBarcode(cfg.nextBarcode);
  if (start && end && (start.prefix !== end.prefix || end.serial < start.serial)) return bad("Barcode range sahi nahi hai (start/end same series, end >= start)");
  if (start && end && next && (next.prefix !== start.prefix || next.serial < start.serial || next.serial > end.serial + 1))
    return bad("Next barcode range ke andar hona chahiye");
  await saveIndiaPostConfig(cfg, g.user.id);
  await audit(g.user.id, "indiapost.settings.update", "setting", "indiaPost.config", {
    barcodeStart: cfg.barcodeStart, barcodeEnd: cfg.barcodeEnd, nextBarcode: cfg.nextBarcode, usedOffset: cfg.usedOffset,
  });
  // Return the merged config so empty Customer/Contract IDs show their
  // prefilled defaults immediately, not only after a reload.
  const merged = await getIndiaPostConfig();
  const stats = await barcodeStats(merged);
  return ok({ config: merged, stats, api: indiaPostApiStatus(merged) });
}
