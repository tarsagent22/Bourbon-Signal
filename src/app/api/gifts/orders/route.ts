import { NextRequest, NextResponse } from "next/server";
import { auth, clerkClient } from "@clerk/nextjs/server";
import { guestPurchaser, validGiftPost } from "@/lib/gift-purchaser";
import { normalizeGiftOrderInput, validEmail } from "@/lib/gifts";
import { createGiftRepository } from "@/lib/gift-repository";

export const dynamic = "force-dynamic";
const PRIVATE_HEADERS = { "Cache-Control": "private, no-store" };

function verifiedPrimaryEmail(user: Awaited<ReturnType<Awaited<ReturnType<typeof clerkClient>>["users"]["getUser"]>>) {
  const primary = user.emailAddresses.find((email) => email.id === user.primaryEmailAddressId);
  return primary?.verification?.status === "verified" ? primary.emailAddress.trim().toLowerCase() : "";
}

export async function POST(request: NextRequest) {
  if (!validGiftPost(request)) return NextResponse.json({ error: "Invalid gift request." }, { status: 400, headers: PRIVATE_HEADERS });
  const { userId } = await auth();
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const normalized = normalizeGiftOrderInput(body || {});
  if (!normalized.ok) return NextResponse.json({ error: normalized.error }, { status: 400, headers: PRIVATE_HEADERS });
  if (normalized.value.plan !== "founder_lifetime_gift") {
    return NextResponse.json({ error: "Only lifetime memberships can be gifted." }, { status: 400, headers: PRIVATE_HEADERS });
  }
  const purchaserRequestId = typeof body.purchaserRequestId === "string" ? body.purchaserRequestId.trim() : "";
  if (!/^[a-zA-Z0-9_-]{16,100}$/.test(purchaserRequestId)) return NextResponse.json({ error: "Invalid checkout request." }, { status: 400, headers: PRIVATE_HEADERS });
  const gift = normalized.value;
  const user = userId ? await (await clerkClient()).users.getUser(userId) : null;
  const purchaserEmail = user ? verifiedPrimaryEmail(user)
    : typeof body.purchaserEmail === "string" ? body.purchaserEmail.trim().toLowerCase() : "";
  if (user && !purchaserEmail) return NextResponse.json({ error: "A verified primary email is required." }, { status: 409, headers: PRIVATE_HEADERS });
  if (!validEmail(purchaserEmail)) return NextResponse.json({ error: "Enter your email address." }, { status: 400, headers: PRIVATE_HEADERS });
  if (purchaserEmail === gift.recipientEmail || user?.emailAddresses.some(email => email.emailAddress.trim().toLowerCase() === gift.recipientEmail)) {
    return NextResponse.json({ error: "Use someone else’s email for your gift." }, { status: 400, headers: PRIVATE_HEADERS });
  }
  const guest = userId ? null : guestPurchaser(request);
  const order = await createGiftRepository().createPending({
    purchaserRequestId, purchaserUserId: userId || guest!.id, purchaserEmail,
    guestBudgetKey: guest?.budgetKey, order: gift,
  });
  if (!order) return NextResponse.json({ error: "Too many gift requests. Please try again later." }, { status: 429, headers: PRIVATE_HEADERS });
  if (order.purchaserEmail !== purchaserEmail || order.giftPlan !== gift.plan || order.recipientEmail !== gift.recipientEmail || order.recipientName !== gift.recipientName
    || order.purchaserName !== gift.purchaserName || order.message !== gift.message || order.deliveryMode !== gift.deliveryMode
    || (order.scheduledDeliveryAt && new Date(order.scheduledDeliveryAt).toISOString()) !== gift.scheduledDeliveryAt) {
    return NextResponse.json({ error: "These details changed. Please start a new gift." }, { status: 409, headers: PRIVATE_HEADERS });
  }
  const response = NextResponse.json({ orderId: order.id }, { status: 201, headers: PRIVATE_HEADERS });
  guest?.remember(response);
  return response;
}
