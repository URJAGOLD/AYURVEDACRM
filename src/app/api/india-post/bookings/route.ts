import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireAuth, ok, bad, audit } from "@/lib/apiHelpers";
import { can, scopeFilter, isAdminOrManager } from "@/lib/permissions";
import {
  getIndiaPostConfig, barcodeStats, allocateBarcode, indiaPostApiStatus, indiaPostApiBook, indiaPostTrack,
  indiaPostNotReadyMessage, extractIndiaPostEvents, applyIndiaPostTrackingEvents,
} from "@/lib/indiaPost";
import { syncStockForOrder } from "@/lib/inventory";

export const runtime = "nodejs";

const BOOKING_INCLUDE = {
  order: { select: { id: true, orderCode: true, customerName: true, contactNumber: true, address: true, city: true, pincode: true, orderStatus: true, leadOwnerId: true, dealerId: true } },
  trackingEvents: { orderBy: { eventAt: "desc" as const }, take: 20 },
};

// List bookings (recent first, optional ?q= search + ?status= filter)
// or one order's booking with ?orderId=. Tracking events (latest 20) included.
export async function GET(req: NextRequest) {
  const g = requireAuth(req);
  if (g instanceof Response) return g;
  const orderId = Number(req.nextUrl.searchParams.get("orderId") || 0);
  if (orderId) {
    // Per-order booking agent ko bhi dikhegi (apne order par), taaki wo
    // Book with India Post / Track / Label kar sake.
    const booking = await prisma.indiaPostBooking.findUnique({ where: { orderId }, include: BOOKING_INCLUDE });
    if (booking && !isAdminOrManager(g.user) && !can(g.user, "orders.viewAll")) {
      const own = g.user.role === "DEALER" ? booking.order.dealerId === g.user.dealerId : booking.order.leadOwnerId === g.user.id;
      if (!own) return bad("Ye order aapko assign nahi hai", 403);
    }
    return ok({ booking });
  }
  // Puri bookings list = India Post section, sirf Super Admin/Admin/Manager.
  if (!isAdminOrManager(g.user)) return bad("India Post section sirf Super Admin/Admin/Manager ke liye hai", 403);
  const q = (req.nextUrl.searchParams.get("q") || "").trim();
  const status = (req.nextUrl.searchParams.get("status") || "").trim();
  const and: any[] = [];
  if (q) {
    const or: any[] = [
      { barcode: { contains: q, mode: "insensitive" } },
      { order: { is: { customerName: { contains: q, mode: "insensitive" } } } },
      { order: { is: { contactNumber: { contains: q } } } },
      { order: { is: { orderCode: { contains: q, mode: "insensitive" } } } },
    ];
    if (/^\d+$/.test(q)) or.push({ orderId: Number(q) });
    and.push({ OR: or });
  }
  if (status) {
    and.push({
      OR: [
        { status },
        { trackingStatus: { contains: status, mode: "insensitive" } },
        { order: { is: { orderStatus: status } } },
      ],
    });
  }
  const bookings = await prisma.indiaPostBooking.findMany({
    where: and.length ? { AND: and } : undefined,
    orderBy: { id: "desc" }, take: 100,
    include: BOOKING_INCLUDE,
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
  const g = requireAuth(req);
  if (g instanceof Response) return g;
  // Agent order se Book with India Post kar sakta hai (Ravi 27 Dec);
  // section/settings band hai, booking khuli hai.
  if (!(isAdminOrManager(g.user) || g.user.role === "AGENT" || can(g.user, "indiapost.book")))
    return bad("India Post booking ki access nahi hai", 403);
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
      // Direct (INDIA_POST_CUSTOMER_ID + INDIA_POST_PASSWORD) or gateway
      // (INDIA_POST_GATEWAY_KEY), plus enabled + account settings. Honest
      // 409, nothing allocated or recorded as booked.
      return bad(indiaPostNotReadyMessage(config), 409);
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
      apiReference = String(result?.barcode_no || result?.barcode || "") || null;
      tariff = Number(result?.calculated_tariff ?? result?.tariff) || null;
      note = "API booking successful (" + indiaPostApiStatus(config).mode + " mode).";
    } catch (e: any) {
      status = "API_FAILED";
      note = "API booking fail: " + String(e.message || e).slice(0, 300) + " Barcode allocate ho chuka hai; manual booking karein ya dobara try se pehle settings me next barcode check karein.";
    }
  }

  if (order.indiaPostBooking) {
    // Re-booking a cancelled booking with a fresh barcode: old tracking
    // events belong to the old barcode, clear them and reset tracking.
    await prisma.indiaPostTrackingEvent.deleteMany({ where: { bookingId: order.indiaPostBooking.id } }).catch(() => {});
  }
  const bookingRow = order.indiaPostBooking
    ? await prisma.indiaPostBooking.update({
        where: { orderId },
        data: { barcode, service, mode, status, weightGrams, lengthCm, breadthCm, heightCm, codAmount, tariff, apiReference, note, createdById: g.user.id, trackingStatus: null, currentLocation: null, lastTrackingAt: null },
      })
    : await prisma.indiaPostBooking.create({
        data: { orderId, barcode, service, mode, status, weightGrams, lengthCm, breadthCm, heightCm, codAmount, tariff, apiReference, note, createdById: g.user.id },
      });
  const booking = await prisma.indiaPostBooking.findUnique({ where: { id: bookingRow.id }, include: BOOKING_INCLUDE });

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
  await syncStockForOrder(orderId, { id: g.user.id, name: g.user.name });
  const stats = await barcodeStats(await getIndiaPostConfig());
  return ok({ booking, stats }, status === "API_FAILED" ? 502 : 201);
}

// Manual completion + tracking refresh, matching the original CRM:
// action "manual-booked": parcel booked by hand at post office/portal ->
// status MANUAL_BOOKED, order GPO Done. action "track": direct/gateway
// tracking bulk; events are stored (deduped) and mapped like the webhook.
export async function PATCH(req: NextRequest) {
  const g = requireAuth(req);
  if (g instanceof Response) return g;
  // Agent order se Book with India Post kar sakta hai (Ravi 27 Dec);
  // section/settings band hai, booking khuli hai.
  if (!(isAdminOrManager(g.user) || g.user.role === "AGENT" || can(g.user, "indiapost.book")))
    return bad("India Post booking ki access nahi hai", 403);
  const b = await req.json().catch(() => ({}));
  const orderId = Number(b.orderId);
  if (!Number.isInteger(orderId) || orderId <= 0) return bad("orderId required");
  const booking = await prisma.indiaPostBooking.findUnique({ where: { orderId }, include: { order: true } });
  if (!booking) return bad("Is order ki India Post booking nahi hai", 404);
  if (!isAdminOrManager(g.user) && !can(g.user, "orders.viewAll") && booking.order.leadOwnerId !== g.user.id)
    return bad("Ye order aapko assign nahi hai", 403);

  if (b.action === "manual-booked") {
    const tariff = b.tariff != null && Number.isFinite(Number(b.tariff)) ? Number(b.tariff) : booking.tariff;
    await prisma.indiaPostBooking.update({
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
    await syncStockForOrder(orderId, { id: g.user.id, name: g.user.name });
    const updated = await prisma.indiaPostBooking.findUnique({ where: { orderId }, include: BOOKING_INCLUDE });
    return ok({ booking: updated });
  }

  if (b.action === "track") {
    const config = await getIndiaPostConfig();
    const st = indiaPostApiStatus(config);
    if (!st.ready) {
      // Honest pending state for both direct and gateway modes.
      return bad("Tracking abhi chalu nahi hai. " + indiaPostNotReadyMessage(config), 409);
    }
    try {
      const parcel: any = await indiaPostTrack(booking.barcode, config);
      const events = extractIndiaPostEvents(parcel, booking.barcode);
      const tariff = Number(parcel?.booking_details?.tariff ?? parcel?.tariff) || booking.tariff;
      if (tariff !== booking.tariff) {
        await prisma.indiaPostBooking.update({ where: { orderId }, data: { tariff } }).catch(() => {});
      }
      if (!events.length) {
        const current = await prisma.indiaPostBooking.findUnique({ where: { orderId }, include: BOOKING_INCLUDE });
        return ok({
          booking: current,
          events: current?.trackingEvents || [],
          warning: "India Post se is barcode ka koi tracking event nahi mila (booking shayad abhi system me nahi aayi). Kuch der baad dobara Track Refresh karein.",
        });
      }
      // Store + map exactly like the webhook; timeline gets one entry for
      // the newest new event (full history on first refresh would flood it).
      const r = await applyIndiaPostTrackingEvents(events, {
        source: "api",
        actorName: "India Post API",
        timelineMode: "latest",
      });
      const updated = r.booking || (await prisma.indiaPostBooking.findUnique({ where: { orderId }, include: BOOKING_INCLUDE }));
      return ok({
        booking: updated,
        events: updated?.trackingEvents || [],
        newEvents: r.processed,
        duplicates: r.duplicates,
        orderStatusChanged: r.orderStatusChanged,
      });
    } catch (e: any) {
      return bad("Tracking fail: " + String(e.message || e).slice(0, 300), 502);
    }
  }
  return bad("action manual-booked ya track bhejein");
}
