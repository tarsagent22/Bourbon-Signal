import "server-only";
import { createHash, createHmac, randomBytes } from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import type { GiftRepository } from "@/lib/gift-repository";
import { giftRedemptionKeys } from "@/lib/gift-tokens";

const secure = process.env.NODE_ENV === "production";
const guestCookie = secure ? "__Host-bs-gift" : "bs-gift";

export function validGiftPost(request: NextRequest) {
  const origin = request.headers.get("origin");
  return (!origin || origin === request.nextUrl.origin)
    && request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json";
}

function guestToken(request: NextRequest) {
  const value = request.cookies.get(guestCookie)?.value;
  return value && /^[a-f0-9]{64}$/.test(value) ? value : null;
}

// Only the browser gets the secret. A guest email, order ID or Stripe metadata
// is never a credential, and the guest ID is never a Clerk account.
function guestId(token: string) {
  return "guest:" + createHash("sha256").update(token).digest("hex");
}

export function guestPurchaser(request: NextRequest) {
  const token = guestToken(request) || randomBytes(32).toString("hex");
  const ip = request.headers.get("x-vercel-forwarded-for")?.split(",")[0].trim() || "unknown";
  const day = new Date().toISOString().slice(0, 10);
  const budgetKey = createHmac("sha256", giftRedemptionKeys()[0].secret)
    .update(`guest-gift-budget:${day}:${ip}`).digest("hex");
  return {
    id: guestId(token),
    budgetKey,
    remember(response: NextResponse) {
      response.cookies.set(guestCookie, token, {
        httpOnly: true, secure, sameSite: "lax", path: "/", maxAge: 30 * 24 * 60 * 60,
      });
    },
  };
}

export async function readPurchaserGift(
  repository: GiftRepository, request: NextRequest, userId: string | null, orderId: string,
) {
  if (userId) {
    const order = await repository.readForPurchaser(orderId, userId);
    if (order) return order;
  }
  // The buyer may have signed in in a second tab while paying.
  const token = guestToken(request);
  return token ? repository.readForPurchaser(orderId, guestId(token)) : null;
}
