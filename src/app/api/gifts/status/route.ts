import { NextRequest, NextResponse } from "next/server";
import { auth } from "@clerk/nextjs/server";
import { readPurchaserGift } from "@/lib/gift-purchaser";
import { createGiftRepository } from "@/lib/gift-repository";

export const dynamic = "force-dynamic";
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };

export async function GET(request: NextRequest) {
  const { userId } = await auth();
  const orderId = request.nextUrl.searchParams.get("order")?.trim() || "";
  const order = /^gift_[0-9a-f-]{36}$/i.test(orderId)
    ? await readPurchaserGift(createGiftRepository(), request, userId, orderId) : null;
  if (!order) return NextResponse.json({ error: "Gift order not found." }, { status: 404, headers: PRIVATE_HEADERS });
  return NextResponse.json({
    id: order.id, plan: order.giftPlan, recipientName: order.recipientName,
    paymentStatus: order.paymentStatus, deliveryStatus: order.deliveryStatus,
    deliveryMode: order.deliveryMode, scheduledDeliveryAt: order.scheduledDeliveryAt,
    redeemedAt: order.redeemedAt, createdAt: order.createdAt,
  }, { headers: PRIVATE_HEADERS });
}
