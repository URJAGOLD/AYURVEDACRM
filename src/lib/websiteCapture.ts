import { NextRequest, NextResponse } from "next/server";

// Shared guards for public rohtakhospital.shop capture endpoints
// (visitor beacon + partial lead, 27 Dec 2026). Same CORS/honeypot/
// rate-limit pattern as /api/website-order. Data stays in Ravi's CRM —
// the Google Apps Script sheet from the original site is never used.

export const ALLOWED_ORIGINS = new Set([
  "https://rohtakhospital.shop",
  "https://www.rohtakhospital.shop",
]);

export const MAX_BODY_BYTES = 16 * 1024;

export function corsHeaders(req: NextRequest): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  if (!ALLOWED_ORIGINS.has(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export function captureJson(req: NextRequest, data: any, status = 200) {
  return NextResponse.json(data, { status, headers: corsHeaders(req) });
}

export const clean = (v: any, max = 300) =>
  v == null ? "" : String(v).trim().slice(0, max);

// Per-instance in-memory rate limit buckets, keyed by endpoint + IP.
const buckets = new Map<string, number[]>();
export function rateLimited(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  const arr = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  arr.push(now);
  buckets.set(key, arr);
  if (buckets.size > 5000) buckets.clear();
  return arr.length > limit;
}

export function clientIp(req: NextRequest): string {
  return clean((req.headers.get("x-forwarded-for") || "").split(",")[0], 64) || "unknown";
}

export async function readCaptureBody(req: NextRequest): Promise<{ body?: any; error?: NextResponse }> {
  const origin = req.headers.get("origin") || "";
  if (origin && !ALLOWED_ORIGINS.has(origin))
    return { error: captureJson(req, { ok: false, error: "Origin not allowed" }, 403) };
  const len = Number(req.headers.get("content-length") || 0);
  if (len > MAX_BODY_BYTES)
    return { error: captureJson(req, { ok: false, error: "Payload too large" }, 413) };
  const raw = await req.text().catch(() => "");
  if (raw.length > MAX_BODY_BYTES)
    return { error: captureJson(req, { ok: false, error: "Payload too large" }, 413) };
  try {
    return { body: JSON.parse(raw || "{}") };
  } catch {
    return { error: captureJson(req, { ok: false, error: "Invalid JSON" }, 400) };
  }
}

export function pickUtm(b: any): Record<string, string> {
  const utm: Record<string, string> = {};
  for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]) {
    const v = clean(b?.utm?.[k] ?? b?.[k], 200);
    if (v) utm[k] = v;
  }
  return utm;
}
