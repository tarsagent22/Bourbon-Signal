import { NextRequest, NextResponse } from "next/server";
import { auth, clerkClient } from "@clerk/nextjs/server";
import Stripe from "stripe";
import { GIFT_PLANS, validateGiftStripePrice } from "@/lib/gifts";
import { readPurchaserGift, validGiftPost } from "@/lib/gift-purchaser";
import { createGiftRepository } from "@/lib/gift-repository";
import { currentGiftRedemptionKeyVersion } from "@/lib/gift-tokens";
import { resolveGiftDeliveryMode } from "@/lib/gift-delivery-policy";
import { reconcileAllFounderReservationAuthority } from "@/lib/founder-reservations";
import { hasActiveGiftMembership } from "@/lib/membership-trial";
import { isFounderMembershipMetadata } from "@/lib/founder-allocation";
import { CHECKOUT_ENABLED } from "@/lib/site-mode";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "private, no-store" };
const plan = GIFT_PLANS.founder_lifetime_gift;

function error(message = "Gift checkout is temporarily unavailable. Please try again.", status = 503) {
  return NextResponse.json({ error: message }, { status, headers });
}

export async function POST(request: NextRequest) {
  const { userId } = await auth();
  if (!validGiftPost(request)) return error("Invalid gift request.", 400);
  const body = await request.json().catch(() => null);
  const orderId = typeof body?.orderId === "string" ? body.orderId.trim() : "";
  if (!/^gift_[0-9a-f-]{36}$/i.test(orderId)) return error("Invalid gift order.", 400);
  const origin = process.env.NODE_ENV === "production" ? "https://www.bourbonsignal.com" : request.nextUrl.origin;
  const statusUrl = `${origin}/gift/status?order=${encodeURIComponent(orderId)}`;
  const repository = createGiftRepository();
  let claimed: Awaited<ReturnType<typeof repository.claimFounderCheckout>> = null;
  let created: Stripe.Checkout.Session | undefined;
  const secret = process.env.STRIPE_SECRET_KEY?.trim();
  if (!CHECKOUT_ENABLED || !secret || !process.env.STRIPE_WEBHOOK_SECRET?.trim()
    || resolveGiftDeliveryMode(true) !== "live") return error();
  const stripe = new Stripe(secret);
  try {
    currentGiftRedemptionKeyVersion();
    let order = await readPurchaserGift(repository, request, userId, orderId);
    if (!order) return error("Gift order not found.", 404);
    const purchaserId = order.purchaserUserId;
    if (order.giftPlan !== plan.id || order.giftTier !== plan.tier) return error("Only lifetime gifts are available.", 410);
    if (order.paymentStatus === "funded") return NextResponse.json({ url: statusUrl }, { headers });
    if (order.refundedAt || order.disputedAt || order.riskFlag || order.purchaserEmail === order.recipientEmail) {
      return error("This order cannot be reopened. Contact support for help.", 409);
    }
    if (order.stripeCheckoutSessionId) {
      const session = await stripe.checkout.sessions.retrieve(order.stripeCheckoutSessionId);
      if (session.status === "complete") return NextResponse.json({ url: statusUrl }, { headers });
      if (session.status === "open" && session.url && order.founderNumber) {
        return NextResponse.json({ url: session.url }, { headers });
      }
      if (session.status !== "expired") return error();
      order = await repository.restartExpiredCheckout(orderId, purchaserId, session.id);
    } else if (["expired", "failed"].includes(order.paymentStatus)) {
      order = await repository.restartTerminatedCheckout(orderId, purchaserId);
    }
    if (!order || order.paymentStatus !== "pending") return error("Check this gift’s status before trying again.", 409);

    if (purchaserId.startsWith("guest:") && !await repository.beginGuestCheckout(orderId)) {
      return error("Please wait 15 seconds before trying again.", 429);
    }
    const price = await stripe.prices.retrieve(plan.priceId, { expand: ["product"] });
    if (validateGiftStripePrice(price, plan)) return error();
    const client = await clerkClient();
    const { users, availability } = await reconcileAllFounderReservationAuthority(client);
    if (!availability.remaining) return error("All Founder spots are currently taken.", 409);
    const recipientEmail = order.recipientEmail;
    const recipient = users.find(user => user.emailAddresses?.some(email =>
      email.emailAddress.trim().toLowerCase() === recipientEmail));
    const purchaserEmail = order.purchaserEmail;
    if (recipient && (recipient.id === purchaserId
      || recipient.emailAddresses?.some(email => email.emailAddress.trim().toLowerCase() === purchaserEmail)
      || isFounderMembershipMetadata(recipient.publicMetadata)
      || hasActiveGiftMembership(recipient.publicMetadata || {}))) {
      return error("Choose a different recipient. This gift can’t be used by that account.", 409);
    }

    claimed = await repository.claimFounderCheckout(orderId, purchaserId, recipient?.id);
    if (!claimed) return error("We can’t reserve this gift. Check for an open checkout or contact support for help.", 409);
    const metadata = {
      purchase_type: "gift", referral_eligible: "false", gift_order_id: orderId, gift_plan: plan.id,
      purchaser_user_id: purchaserId, gift_checkout_attempt: String(claimed.order.checkoutAttempt),
    };
    created = await stripe.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      expires_at: Math.floor(Date.now() / 1000) + 35 * 60,
      customer_email: order.purchaserEmail,
      client_reference_id: purchaserId,
      line_items: [{ price: plan.priceId, quantity: 1 }],
      success_url: statusUrl + "&return=1",
      cancel_url: statusUrl + "&canceled=1",
      metadata,
      payment_intent_data: { metadata },
    }, { idempotencyKey: `gift-checkout-${orderId}-${claimed.order.checkoutAttempt}` });
    if (!created.url || !await repository.attachCheckout(orderId, purchaserId, claimed.claimToken, created.id)) {
      throw new Error("Could not attach checkout");
    }
    return NextResponse.json({ url: created.url }, { headers });
  } catch {
    if (claimed) {
      const purchaserId = claimed.order.purchaserUserId;
      // Never release a number while an attached session could still be paid.
      if (created && !await stripe.checkout.sessions.expire(created.id).catch(() => null)) return error();
      await repository.releaseCheckoutClaim(orderId, purchaserId, claimed.claimToken).catch(() => undefined);
    }
    return error();
  }
}
