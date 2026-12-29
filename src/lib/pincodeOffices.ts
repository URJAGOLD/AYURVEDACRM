// Multi-office pincode logic (29 Dec 2026 fix).
//
// Problem: the bundled dataset (prisma/data/pincodes.json) has exactly ONE
// office per pincode, so 123303 auto-filled "Bisowa BO" (a non-delivery
// Branch Office) as the Sub Post Office. In reality one pincode has many
// offices: one main SO/HO plus several BOs, sometimes across two districts
// (123303: Nahar SO in Rewari, its BOs mostly Mahendragarh side).
//
// Route chosen: server-side lookup to api.postalpincode.in (public India
// Post pincode directory mirror; returns every office with BranchType +
// DeliveryStatus + District/State), with the bundled dataset as fallback
// when the API is unreachable or has no record, so order entry never breaks.

export type PostOfficeInfo = {
  place: string; // display name with suffix, e.g. "Nahar SO", "Bisowa BO"
  name: string; // bare name, e.g. "Nahar"
  type: "HO" | "SO" | "BO" | "OTHER";
  delivery: boolean;
  district: string;
  state: string;
};

const SUFFIX: Record<string, PostOfficeInfo["type"]> = {
  "Head Post Office": "HO",
  "Sub Post Office": "SO",
  "Branch Post Office": "BO",
};

function withSuffix(name: string, type: PostOfficeInfo["type"]): string {
  const clean = String(name || "").trim();
  if (!clean) return "";
  if (type === "OTHER") return clean;
  // Already carries a suffix ("Nahar SO", "Ajmer Road S.O", "Bisowa B.O")?
  if (/\b(S\.?O|H\.?O|B\.?O)\.?$/i.test(clean)) return clean.replace(/\b([SHB])\.O\.?$/i, "$1O");
  return clean + " " + type;
}

// Raw api.postalpincode.in PostOffice[] -> normalized offices.
export function normalizePostalApiOffices(raw: any[]): PostOfficeInfo[] {
  const out: PostOfficeInfo[] = [];
  for (const o of raw || []) {
    if (!o || !o.Name) continue;
    const type = SUFFIX[String(o.BranchType || "")] || "OTHER";
    const place = withSuffix(String(o.Name), type);
    if (out.some((x) => x.place.toLowerCase() === place.toLowerCase())) continue;
    out.push({
      place,
      name: String(o.Name).trim(),
      type,
      delivery: String(o.DeliveryStatus || "").toLowerCase() === "delivery",
      district: String(o.District || "").trim(),
      state: String(o.State || "").trim(),
    });
  }
  return out;
}

// Bundled-dataset rows ({place, district, state}, place already suffixed).
export function normalizeBundledOffices(
  rows: { place: string; district: string; state: string }[]
): PostOfficeInfo[] {
  return (rows || []).filter((r) => r && r.place).map((r) => {
    const m = String(r.place).trim().match(/\b([SHB])\.?O\.?$/i);
    const type = (m ? (m[1].toUpperCase() + "O") : "OTHER") as PostOfficeInfo["type"];
    return {
      place: withSuffix(r.place, type),
      name: String(r.place).trim().replace(/\s*\b[SHB]\.?O\.?$/i, ""),
      type,
      // Bundled dataset has no delivery flag; assume delivery so the
      // fallback still yields a main office instead of a blank form.
      delivery: true,
      district: r.district || "",
      state: r.state || "",
    };
  });
}

// Main (Sub/Head) office: delivery HO > delivery SO > HO > SO.
// A BO is NEVER the main office and a non-delivery office is never preferred
// over a delivery one. If a pin has no SO/HO in the directory (or the API is
// down and the bundled fallback only knows a BO, e.g. 123303 -> Bisowa BO),
// main is null: Sub Post Office stays blank and the BO appears only in the
// Branch dropdown — never mislabelled as the Sub Post Office.
export function selectMainOffice(offices: PostOfficeInfo[]): PostOfficeInfo | null {
  const rank = (o: PostOfficeInfo) =>
    o.type === "HO" && o.delivery ? 0
    : o.type === "SO" && o.delivery ? 1
    : o.type === "HO" ? 2
    : o.type === "SO" ? 3
    : 99;
  const sorted = [...offices].sort((a, b) => rank(a) - rank(b) || a.place.localeCompare(b.place));
  const best = sorted[0];
  return best && rank(best) < 99 ? best : null;
}

export type PincodeResult = {
  found: boolean;
  place: string;
  subPostOffice: string;
  subOffices: PostOfficeInfo[];
  branchOffices: PostOfficeInfo[];
  offices: PostOfficeInfo[];
  district: string;
  state: string;
  city: string;
  source: "postal-api" | "bundled";
};

export function buildPincodeResult(
  offices: PostOfficeInfo[],
  source: PincodeResult["source"]
): PincodeResult {
  const main = selectMainOffice(offices);
  const branchOffices = offices
    .filter((o) => o.type === "BO")
    .sort((a, b) => a.place.localeCompare(b.place));
  const subOffices = offices
    .filter((o) => o.type === "HO" || o.type === "SO")
    .sort((a, b) => a.place.localeCompare(b.place));
  const district = main?.district || offices[0]?.district || "";
  const state = main?.state || offices[0]?.state || "";
  return {
    found: offices.length > 0,
    place: main?.place || "",
    subPostOffice: main?.place || "",
    subOffices,
    branchOffices,
    offices,
    district,
    state,
    city: district,
    source,
  };
}

// Server-side fetch of every office for a pin. Returns [] on any failure
// (network, timeout, "No records found") so the caller can fall back.
export async function fetchPostalApiOffices(pin: string): Promise<PostOfficeInfo[]> {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4000);
    const res = await fetch("https://api.postalpincode.in/pincode/" + pin, {
      signal: ctrl.signal,
      // Pincode directory changes rarely; cache a day on Vercel.
      next: { revalidate: 86400 },
    } as any).finally(() => clearTimeout(timer));
    if (!res.ok) return [];
    const data = await res.json().catch(() => null);
    const first = Array.isArray(data) ? data[0] : null;
    if (!first || first.Status !== "Success" || !Array.isArray(first.PostOffice)) return [];
    return normalizePostalApiOffices(first.PostOffice);
  } catch {
    return [];
  }
}
