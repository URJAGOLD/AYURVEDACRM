import { NextRequest } from "next/server";
import { requirePermission, ok, bad, audit } from "@/lib/apiHelpers";
import { sendMetaTestPurchase } from "@/lib/metaCapi";

export const runtime = "nodejs";

// Sends a Rs 1 test Purchase with saved settings (+ test code if set).
export async function POST(req: NextRequest) {
  const g = requirePermission(req, "metaCapi.settings");
  if (g instanceof Response) return g;
  const r = await sendMetaTestPurchase();
  await audit(g.user.id, "metacapi.testPurchase", "setting", "meta.capi", { ok: r.ok });
  if (!r.ok) return bad(r.message, 502);
  return ok({ message: r.message });
}
