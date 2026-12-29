import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission, ok } from "@/lib/apiHelpers";
import { lookupBundledPincodeOffices } from "@/lib/pincodeData";
import {
  buildPincodeResult,
  fetchPostalApiOffices,
  normalizeBundledOffices,
} from "@/lib/pincodeOffices";

export const runtime = "nodejs";

// Pincode -> main Sub/Head Post Office + all Branch Offices + district/state.
//
// 29 Dec 2026 fix: the old route returned the single bundled office for the
// pin (123303 -> "Bisowa BO", a non-delivery Branch Office) and the form
// showed it as the Sub Post Office. Now we ask the public India Post
// directory (api.postalpincode.in, server-side) for EVERY office on the pin,
// pick the delivery SO/HO as the main office (123303 -> "Nahar SO") and
// return the BOs separately for the optional Branch Post Office dropdown.
// If the API is down or has no record, fall back to the DB Pincode table /
// bundled dataset so order entry never breaks. `city` = district (the
// post-office `place` like "Ajmer Road S.O" is not a city).
export async function GET(req: NextRequest, { params }: { params: { pin: string } }) {
  const g = requirePermission(req, "orders.view");
  if (g instanceof Response) return g;
  const pin = String(params.pin || "").replace(/\D/g, "");
  if (pin.length !== 6) return ok({ found: false });

  const apiOffices = await fetchPostalApiOffices(pin);
  if (apiOffices.length) return ok(buildPincodeResult(apiOffices, "postal-api"));

  // Fallback: DB table row (usually empty in prod) + bundled dataset.
  const geo = await prisma.pincode.findUnique({ where: { pincode: pin } }).catch(() => null);
  const bundled = lookupBundledPincodeOffices(pin);
  const rows = geo && !bundled.some((o) => o.place === geo.place)
    ? [{ place: geo.place, district: geo.district, state: geo.state }, ...bundled]
    : bundled;
  if (!rows.length) return ok({ found: false });
  return ok(buildPincodeResult(normalizeBundledOffices(rows), "bundled"));
}
