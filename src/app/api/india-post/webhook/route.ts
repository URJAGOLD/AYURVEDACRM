import { NextRequest, NextResponse } from "next/server";
import { extractIndiaPostEvents, applyIndiaPostTrackingEvents } from "@/lib/indiaPost";

export const runtime = "nodejs";

/**
 * India Post tracking webhook (public endpoint).
 * URL: https://ayurvedacrm.vercel.app/crm/api/india-post/webhook
 *
 * Auth: when INDIA_POST_WEBHOOK_SECRET is set in env, the caller must send
 * it as header "x-webhook-secret" or query "?secret=". The secret value is
 * never returned by this route. When the env var is not set the endpoint
 * accepts posts without a secret (set it in Vercel env, then give India
 * Post the URL + secret).
 *
 * Payload is flexible: a single object, an array, or {events:[...]}.
 * Barcode fields: barcode/barcode_no/article_number/consignment/awb.
 * Status fields: status/event/event_description/del_status.
 * Location fields: location/office/current_location.
 * Datetime fields: event_time/datetime/date. Remarks: remarks.
 *
 * Unknown barcodes are ignored with 200 {ok:true, ignored:true} so India
 * Post does not retry forever. Duplicate events (same dedupeKey) are
 * stored once and never re-fire timeline/status/Meta CAPI effects.
 */
function secretOk(req: NextRequest): boolean {
  const expected = process.env.INDIA_POST_WEBHOOK_SECRET;
  if (!expected) return true;
  const given = req.headers.get("x-webhook-secret") || req.nextUrl.searchParams.get("secret") || "";
  return given === expected;
}

export async function POST(req: NextRequest) {
  if (!secretOk(req)) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  const body = await req.json().catch(() => null);
  if (body == null) {
    return NextResponse.json({ ok: true, ignored: true, reason: "empty_or_invalid_json" });
  }
  const events = extractIndiaPostEvents(body);
  if (!events.length || events.every((e) => !e.barcode)) {
    return NextResponse.json({ ok: true, ignored: true, reason: "no_barcode" });
  }
  try {
    const r = await applyIndiaPostTrackingEvents(events, {
      source: "webhook",
      actorName: "India Post Webhook",
      timelineMode: "all",
    });
    if (r.processed === 0 && r.duplicates === 0) {
      // Every barcode was unknown to the CRM.
      return NextResponse.json({ ok: true, ignored: true });
    }
    return NextResponse.json({
      ok: true,
      processed: r.processed,
      duplicates: r.duplicates,
      ignored: r.ignored,
      orderStatusChanged: r.orderStatusChanged,
    });
  } catch (e: any) {
    // Real storage failure: 500 so India Post retries; dedupeKey makes the
    // retry idempotent for any events that did get stored.
    console.error("[india-post webhook]", String(e?.message || e).slice(0, 300));
    return NextResponse.json({ ok: false, error: "Tracking update store nahi hua, retry karein" }, { status: 500 });
  }
}

// GET — URL verification / health check. No secrets, no config details.
export async function GET() {
  return NextResponse.json({
    ok: true,
    service: "india-post-webhook",
    info: "India Post tracking webhook. Send tracking updates with POST (JSON).",
  });
}
