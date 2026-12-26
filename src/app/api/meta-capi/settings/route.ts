import { NextRequest } from "next/server";
import { requirePermission, ok, bad, audit } from "@/lib/apiHelpers";
import {
  getMetaCapiStored, saveMetaCapiStored, metaCapiPublicView, encryptMetaToken,
  type MetaCapiStored,
} from "@/lib/metaCapi";

export const runtime = "nodejs";

// Token is write-only: GET never returns it, only tokenSet/source state.
export async function GET(req: NextRequest) {
  const g = requirePermission(req, "metaCapi.settings");
  if (g instanceof Response) return g;
  return ok({ settings: await metaCapiPublicView() });
}

export async function PUT(req: NextRequest) {
  const g = requirePermission(req, "metaCapi.settings");
  if (g instanceof Response) return g;
  const b = await req.json().catch(() => ({}));
  const current = await getMetaCapiStored();
  const str = (v: any, d: string) => (typeof v === "string" ? v.trim().slice(0, 300) : d);
  const cfg: MetaCapiStored = {
    pixelId: str(b.pixelId, current.pixelId).replace(/\D/g, ""),
    accessTokenEnc: current.accessTokenEnc,
    testEventCode: str(b.testEventCode, current.testEventCode),
    enabled: typeof b.enabled === "boolean" ? b.enabled : current.enabled,
  };
  if (b.pixelId !== undefined && String(b.pixelId).trim() && !cfg.pixelId) {
    return bad("Pixel / Dataset ID sirf numbers hona chahiye");
  }
  // Blank token field = keep existing. Explicit clearToken removes DB token.
  if (typeof b.accessToken === "string" && b.accessToken.trim()) {
    try {
      cfg.accessTokenEnc = encryptMetaToken(b.accessToken.trim());
    } catch (e: any) {
      return bad(String(e?.message || e), 500);
    }
  } else if (b.clearToken === true) {
    cfg.accessTokenEnc = "";
  }
  await saveMetaCapiStored(cfg, g.user.id);
  await audit(g.user.id, "metacapi.settings.update", "setting", "meta.capi", {
    pixelId: cfg.pixelId, enabled: cfg.enabled,
    tokenUpdated: typeof b.accessToken === "string" && !!b.accessToken.trim(),
    tokenCleared: b.clearToken === true,
    hasTestEventCode: !!cfg.testEventCode,
  });
  return ok({ settings: await metaCapiPublicView() });
}
