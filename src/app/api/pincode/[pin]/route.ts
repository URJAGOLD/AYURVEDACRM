import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission, ok } from "@/lib/apiHelpers";
import { lookupBundledPincode, lookupBundledPincodeOffices } from "@/lib/pincodeData";

export const runtime = "nodejs";

// Pincode -> place/district/state. DB table first; if it is empty/missing
// the pin (seedPincodes never runs in vercel-build, so prod table is empty),
// fall back to the bundled dataset in src/lib/pincodeData.ts.
// `city` = district (the post-office `place` like "Ajmer Road S.O" is not a city).
export async function GET(req: NextRequest, { params }: { params: { pin: string } }) {
  const g = requirePermission(req, "orders.view");
  if (g instanceof Response) return g;
  const pin = String(params.pin || "").replace(/\D/g, "");
  if (pin.length !== 6) return ok({ found: false });
  const geo = await prisma.pincode.findUnique({ where: { pincode: pin } }).catch(() => null);
  const hit = geo
    ? { place: geo.place, district: geo.district, state: geo.state }
    : lookupBundledPincode(pin);
  if (!hit) return ok({ found: false });
  const offices = lookupBundledPincodeOffices(pin);
  if (hit.place && !offices.some((o) => o.place === hit.place)) offices.unshift(hit);
  return ok({ found: true, place: hit.place, district: hit.district, state: hit.state, city: hit.district, offices });
}
