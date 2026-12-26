import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requirePermission, ok, bad, audit } from "@/lib/apiHelpers";
import { can, scopeFilter } from "@/lib/permissions";
import {
  getIndiaPostConfig, barcodeStats, allocateBarcode, indiaPostApiStatus, indiaPostApiBook, indiaPostTrack,
} from "@/lib/indiaPost";

export const runtime = "nodejs";

// List bookings (recent first) or one order's booking with ?orderId=
export async function GET(req: NextRequest) {
  const g = requirePermission(req, "indiapost.view");
  if (g instanceof Response) return g;
  const orderId = Number(req.nextUrl.searchParams.get("orderId") || 0);
  if (orderId) {
    const booking = await prisma.indiaPostBooking.findUnique({ where: { orderId } });
    return ok({ booking });
  }
  const bookings = await prisma.indiaPostBooking.findMany({
    orderBy: { id: "desc" }, take: 100,
    include: { order: { select: { id: true, orderCode: true, customerName: true, contactNumber: true, city: true, pincode: true, orderStatus: true } } },
  });
  const config = await getIndiaPostConfig();
  const stats = await barcodeStats(config);
  return ok({ bookings, stats, api: indiaPostApiStatus(config) });
}

// Book an order on India Post.
// mode "manual": allocate next barcode + record (manual fallback).
// mode "api": only when env credentials + INDIA_POST_API_ENABLED=true;
// otherwise honest 409 activation-pending, nothing recorded as booked.
export async function POST(req: NextRequest) {
  const g = requirePermission(req, "indiapost.view");
  if (g instanceof Response) return g;
  if (!can(g.user, "indiapost.book")) return bad("India Post booking ki access nahi hai", 403);
  const b = await req.json().catch(() => ({}));
  const orderId = Number(b.orderId);
  if (!Number.isInteger(orderId) || orderId <= 0) return bad("orderId required");
  const mode = b.mode === "api" ? "api" : "manual";
  const config = await getIndiaPostConfig();
  if (!config.enabled) return bad("India Post section settings me band hai");

  const order = await prisma.order.findFirst({
    where: { id: orderId, isDeleted: false, ...scopeFilter(g.user) },
    include: { indiaPostBooking: true, state: true, district: true },
  });
  if (!order) return bad("Order not found", 404);
  if (order.indiaPostBooking && order.indiaPostBooking.status !== "CANCELLED")
    return bad("Is order ki India Post booking pehle se hai: " + order.indiaPostBooking.barcode, 409);

  const num = (v: any, d: number, min = 1) => { const n = Number(v); return Number.isFinite(n) && n >= min ? n : d; };
  const weightGrams = Math.floor(num(b.weightGrams, config.defaultWeightGrams));
  const lengthCm = Math.floor(num(b.lengthCm, config.defaultLengthCm));
  const breadthCm = Math.floor(num(b.breadthCm, config.defaultBreadthCm));
  const heightCm = Math.floor(num(b.heightCm, config.defaultHeightCm));
  const codAmount = Math.max(0, Number(b.codAmount) || 0);
  const service = ["Speed Post", "Business Parcel"].includes(b.service) ? b.service : config.defaultService;

  if (mode === "api") {
    const st = indiaPostApiStatus(config);
    if (!st.ready) {
      return bad(
        "India Post API booking abhi chalu nahi hai: contract activation / whitelist approval pending hai" +
        (st.hasGatewayKey ? "" : " aur INDIA_POST_GATEWAY_KEY env set nahi hai") +
        (st.accountConfigured ? "" : ", account settings (Bulk Customer ID / Contract ID / Drop-off Office ID) bhi bharni hain") +
        ". Manual barcode booking use karein.",
        409
      );
    }
  }

  let barcode: string;
  try {
    barcode = await allocateBarcode(config, g.user.id);
  } catch (e: any) {
    return bad(e.message || "Barcode allocate nahi hua");
  }

  let status = "MANUAL_ALLOCATED";
  let apiReference: string | null = null;
  let tariff: number | null = null;
  let note: string | null = mode === "manual"
    ? "Manual booking: barcode CRM se allocate hua, parcel post office / India Post portal par book karein."
    : null;

  if (mode === "api") {
    try {
      const result = await indiaPostApiBook(config, {
        bulk_customer_id: config.bulkCustomerId,
        contract_id: config.contractId,
        barcode_no: barcode,
        pickup_or_dropoff: "DROPOFF",
        pickup_dropoff_office_id: config.dropoffOfficeId,
        article_type: service === "Business Parcel" ? "BP" : "SP",
        physical_weight: weightGrams,
        shape_of_article: "NROL",
        length: lengthCm, breadth_diameter: breadthCm, height: heightCm,
        instruction_rts: "RTS",
        sender_name: config.senderName, sender_company: config.senderCompany,
        sender_add_line_1: config.senderAddress, sender_add_line_2: config.senderAddress2,
        sender_city: config.senderCity, sender_state: config.senderState,
        sender_pincode: config.senderPincode, sender_emailid: config.senderEmail || "",
        sender_mobile_no: config.senderPhone,
        receiver_name: order.customerName, receiver_company: "",
        receiver_add_line_1: order.address, receiver_add_line_2: "",
        receiver_city: order.city, receiver_state: order.state?.name || "",
        receiver_pincode: order.pincode, receiver_emailid: order.email || "",
        receiver_mobile_no: order.contactNumber,
        drop_off_pincode: config.dropoffPincode,
        codr_cod: codAmount > 0 ? "COD" : "",
        value_for_codr_cod: codAmount,
        bulk_reference: order.orderCode,
      });
      status = "API_BOOKED";
      apiReference = String(result?.barcode_no || "") || null;
      tariff = Number(result?.calculated_tariff) || null;
      note = "API booking successful.";
    } catch (e: any) {
      status = "API_FAILED";
      note = "API booking fail: " + String(e.message || e).slice(0, 300) + " Barcode allocate ho chuka hai; manual booking karein ya dobara try se pehle settings me next barcode check karein.";
    }
  }

  const booking = order.indiaPostBooking
    ? await prisma.indiaPostBooking.update({
        where: { orderId },
        data: { barcode, service, mode, status, weightGrams, lengthCm, breadthCm, heightCm, codAmount, tariff, apiReference, note, createdById: g.user.id },
      })
    : await prisma.indiaPostBooking.create({
        data: { orderId, barcode, service, mode, status, weightGrams, lengthCm, breadthCm, heightCm, codAmount, tariff, apiReference, note, createdById: g.user.id },
      });

  await prisma.order.update({
    where: { id: orderId },
    data: {
      courierName: "India Post", awbCode: barcode,
      shippingStatus: status === "API_BOOKED" ? "Booked" : status === "API_FAILED" ? "Booking Failed" : "Article Assigned",
      ...(status === "API_BOOKED" ? { bookedAt: new Date() } : {}),
      ...(status === "API_BOOKED" && !["Delivered", "GPO Delivered", "RTO", "Lost"].includes(order.orderStatus)
        ? { orderStatus: "GPO Done" } : {}),
    },
  }).catch(() => {});
  await prisma.orderHistory.create({
    data: {
      orderId, status: order.orderStatus, addedById: g.user.id,
      remark: "India Post " + (mode === "api" ? "API" : "manual") + " booking: " + barcode + " (" + status + ")",
    },
  }).catch(() => {});
  await audit(g.user.id, "indiapost.book", "order", orderId, { barcode, mode, status, service });
  const stats = await barcodeStats(await getIndiaPostConfig());
  return ok({ booking, stats }, status === "API_FAILED" ? 502 : 201);
}

// Manual completion + tracking refresh, matching the original CRM:
// action "manual-booked": parcel booked by hand at post office/portal ->
// status MANUAL_BOOKED, order GPO Done. action "track": gateway tracking.
export async function PATCH(req: NextRequest) {
  const g = requirePermission(req, "indiapost.view");
  if (g instanceof Response) return g;
  if (!can(g.user, "indiapost.book")) return bad("India Post booking ki access nahi hai", 403);
  const b = await req.json().catch(() => ({}));
  const orderId = Number(b.orderId);
  if (!Number.isInteger(orderId) || orderId <= 0) return bad("orderId required");
  const booking = await prisma.indiaPostBooking.findUnique({ where: { orderId }, include: { order: true } });
  if (!booking) return bad("Is order ki India Post booking nahi hai", 404);

  if (b.action === "manual-booked") {
    const tariff = b.tariff != null && Number.isFinite(Number(b.tariff)) ? Number(b.tariff) : booking.tariff;
    const updated = await prisma.indiaPostBooking.update({
      where: { orderId },
      data: { status: "MANUAL_BOOKED", tariff, note: String(b.note || "Manual booking complete (post office / portal). API booking nahi hui.").slice(0, 500) },
    });
    await prisma.order.update({
      where: { id: orderId },
      data: {
        courierName: "India Post", awbCode: booking.barcode, shippingStatus: "Booked", bookedAt: new Date(),
        ...(!["Delivered", "GPO Delivered", "RTO", "Lost"].includes(booking.order.orderStatus) ? { orderStatus: "GPO Done" } : {}),
      },
    }).catch(() => {});
    await audit(g.user.id, "indiapost.manual-booked", "order", orderId, { barcode: booking.barcode, tariff });
    return ok({ booking: updated });
  }

  if (b.action === "track") {
    const config = await getIndiaPostConfig();
    const st = indiaPostApiStatus(config);
    if (!st.hasGatewayKey) return bad("Tracking abhi chalu nahi hai: INDIA_POST_GATEWAY_KEY env set nahi hai / whitelist pending hai.", 409);
    try {
      const parcel: any = await indiaPostTrack(booking.barcode);
      const events = parcel?.tracking_details || parcel?.events || [];
      const latest = Array.isArray(events) && events.length ? events[events.length - 1] : null;
      const trackingStatus = String(
        parcel?.del_status?.del_status || latest?.event_description || latest?.event || booking.trackingStatus || ""
      ) || null;
      const updated = await prisma.indiaPostBooking.update({
        where: { orderId },
        data: { trackingStatus, tariff: Number(parcel?.booking_details?.tariff) || booking.tariff },
      });
      if (trackingStatus) {
        await prisma.order.update({ where: { id: orderId }, data: { shippingStatus: trackingStatus } }).catch(() => {});
      }
      return ok({ booking: updated, events: Array.isArray(events) ? events.slice(-6) : [] });
    } catch (e: any) {
      return bad("Tracking fail: " + String(e.message || e).slice(0, 300), 502);
    }
  }
  return bad("action manual-booked ya track bhejein");
}
