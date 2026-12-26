// SERVER-ONLY bundled pincode directory fallback.
//
// Why this exists: the /api/pincode route used to read ONLY the Prisma
// `Pincode` table. That table is filled by prisma/seedPincodes.ts
// (`npm run db:seed-pincodes`), which is NOT part of `vercel-build`
// (vercel-build runs prisma/seed.ts only), so in production the table is
// empty and every lookup returned { found: false }.
//
// Fix: bundle the same dataset (prisma/data/pincodes.json, ~19,300 rows)
// into the server build and fall back to it when the DB has no row.
// Only import this from server code (API routes) — never from a client
// component, or the 1.8MB JSON would ship to the browser.
import rows from "../../prisma/data/pincodes.json";

export type PincodeInfo = { place: string; district: string; state: string };
type Row = { pincode: string; place: string; district: string; state: string };

// Lazy singleton: the Map is built on first lookup, not at import time.
let index: Map<string, PincodeInfo> | null = null;

function getIndex(): Map<string, PincodeInfo> {
  if (!index) {
    index = new Map();
    for (const r of rows as unknown as Row[]) {
      if (r && r.pincode && !index.has(String(r.pincode))) {
        index.set(String(r.pincode), {
          place: r.place || "",
          district: r.district || "",
          state: r.state || "",
        });
      }
    }
  }
  return index;
}

export function lookupBundledPincode(pin: string): PincodeInfo | null {
  const clean = String(pin || "").replace(/\D/g, "");
  if (clean.length !== 6) return null;
  return getIndex().get(clean) ?? null;
}
