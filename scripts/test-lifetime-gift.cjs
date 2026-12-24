const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { PGlite } = require("@electric-sql/pglite");
const { moduleFrom } = require("./astra-security-test-helpers.cjs");

test("Founder gift email keeps the number and redemption link in HTML and plain text", async () => {
  const { render, toPlainText } = require("@react-email/render");
  const { GiftDeliveryEmail } = require("tsx/cjs/api").require("../src/components/emails/GiftDeliveryEmail.tsx", __filename);
  const redemptionUrl = "https://example.org/redeem/fixture";
  const html = await render(GiftDeliveryEmail({
    recipientName: "Recipient", purchaserName: "Sender", planLabel: "Founder lifetime gift",
    message: null, redemptionUrl, annual: false, founderNumber: 25,
  }));
  for (const output of [html, toPlainText(html)]) {
    assert.match(output, /lifetime access/);
    assert.match(output, /Founder\s+#25/);
    assert.ok(output.includes(redemptionUrl));
    assert.doesNotMatch(output, /glass/i);
  }
});

test("website gift checkout, payment, delivery, redemption and refund use the same Founder spot", async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(readFileSync("src/lib/gift-schema.sql", "utf8"));
  await db.exec(readFileSync("src/lib/founder-shipping-schema.sql", "utf8"));
  await db.exec(readFileSync("src/lib/referral-schema.sql", "utf8"));
  const sql = {
    query: async (text, params) => (await db.query(text, params)).rows,
    transaction: callback => db.transaction(async tx => {
      const results = [];
      for (const args of callback({ query: (...args) => args })) {
        results.push((await tx.query(...args)).rows);
      }
      return results;
    }),
  };

  let userId = "buyer";
  const { communityFounderNumbers, withCurrentFounder } = moduleFrom("src/lib/community-founders.ts");
  const oldPost = { reporterUserId: "friend", reporterPublicIdentity: { kind: "member", number: 212, displayName: "Scout" } };
  const founderNumbers = () => communityFounderNumbers(sql, [oldPost, { reporterUserId: "buyer" }, { reporterUserId: "founder" }]);
  const refreshed = async post => withCurrentFounder(post, await founderNumbers());
  const users = Object.fromEntries(["buyer", "friend", "other", "founder"].map(id => [id, {
    id, primaryEmailAddressId: id, emailAddresses: [{ id, emailAddress: id + "@example.org", verification: { status: "verified" } }],
    publicMetadata: {}, privateMetadata: {},
  }]));
  const client = { users: {
    getUser: async id => users[id],
    getUserList: async () => ({ data: Object.values(users), totalCount: 4 }),
    updateUserMetadata: async (id, changes) => Object.assign(users[id].publicMetadata, changes.publicMetadata),
  } };
  const sessions = [];
  let active = false;
  const stripe = {
    prices: { retrieve: async id => ({ id, active: true, livemode: true, currency: "usd", unit_amount: 5000, product: { active } }) },
    checkout: { sessions: {
      create: async input => {
        const session = { ...input, id: "cs_" + sessions.length, url: "https://checkout.invalid", status: "open" };
        sessions.push(session);
        return session;
      },
      retrieve: async id => sessions.find(s => s.id === id),
      listLineItems: async id => ({ data: sessions.find(s => s.id === id).line_items.map(i => ({ price: { id: i.price }, quantity: i.quantity })) }),
    } },
    paymentIntents: { retrieve: async id => ({ latest_charge: id.replace("pi_", "ch_") }) },
    charges: { retrieve: async id => ({ id }) },
  };
  const emails = [];
  const env = { NODE_ENV: "production", GIFT_REDEMPTION_HASH_SECRET: "g".repeat(40), RESEND_API_KEY: "fixture", DATABASE_URL: "fixture" };
  const stubs = {
    "server-only": {},
    "next/server": { NextResponse: { json: (body, options) => ({
      ...body, status: options?.status || 200,
      cookies: { set(name, value, attributes) { cookie = { name, value, attributes }; } },
    }) } },
    "@clerk/nextjs/server": { auth: async () => ({ userId }), clerkClient: async () => client },
    stripe: class Stripe { constructor() { return stripe; } },
    "@/lib/neon-runtime": { createRuntimeNeonClient: () => sql },
    "@neondatabase/serverless": { neon: () => sql }, "@/lib/referral-repository": {},
    "@/lib/referral-service": {}, "@/lib/growth-events": { mergeGrowthMilestoneMetadata: () => ({}) },
    "@/components/emails/GiftDeliveryEmail": { GiftDeliveryEmail: props => props },
    "@/lib/email-alerts": { getResendClient: () => ({ emails: {
      send: async email => { emails.push(email); return { data: { id: "msg_1" } }; },
    } }) },
  };
  const load = name => moduleFrom("src/" + name + ".ts", stubs, new Map(), env);
  for (const name of ["entitlements", "membership-trial", "site-mode", "gifts", "gift-tokens", "gift-delivery-policy",
    "gift-repository", "founder-allocation", "founder-reservations", "stripe-plans", "server-entitlements",
    "direct-founder-revocation", "membership-server", "gift-activation", "founder-shipping", "founder-shipping-repository"]) {
    stubs["@/lib/" + name] = load("lib/" + name);
  }
  stubs["@/lib/gift-purchaser"] = load("lib/gift-purchaser");
  const repo = stubs["@/lib/gift-repository"].createGiftRepository();
  const shipping = load("app/api/member/shipping/route");
  const saveAndReadAddress = async () => {
    const address = { recipientName: "Test Member", addressLine1: "123 Test St", city: "Charlotte",
      stateCode: "NC", postalCode: "28202", countryCode: "US", phone: "7045550187" };
    assert.equal((await shipping.POST({ json: async () => address })).status, 200);
    assert.equal((await shipping.GET()).record.recipientName, address.recipientName);
  };
  const { handleGiftStripeEvent } = load("lib/gift-stripe-webhook");
  const { runGiftDelivery } = load("lib/gift-delivery");
  let cookie;
  let origin = "https://www.bourbonsignal.com";
  const request = (body, orderId) => ({
    json: async () => body, nextUrl: new URL("https://www.bourbonsignal.com/api/gifts/status?order=" + orderId),
    cookies: { get: key => key === cookie?.name ? cookie : undefined },
    headers: new Headers({ origin, "content-type": "application/json", "x-vercel-forwarded-for": "192.0.2.1" }),
  });
  const status = id => load("app/api/gifts/status/route").GET(request(null, id));
  const post = name => {
    const route = load("app/api/gifts/" + name + "/route");
    return body => route.POST(request(body));
  };
  const order = post("orders"), checkout = post("checkout"), redeem = post("redeem");
  const input = { purchaserRequestId: "unique_id_for_order", plan: "founder_lifetime_gift",
    recipientName: "Friend", recipientEmail: "friend@example.org", message: "Enjoy!", deliveryMode: "now" };
  assert.equal((await order({ ...input, plan: "barrel_annual_gift" })).status, 400);
  assert.equal((await order({ ...input, recipientEmail: "Buyer@example.org" })).status, 400);
  const legacy = await repo.createPending({
    purchaserRequestId: "legacy", purchaserUserId: userId, purchaserEmail: "buyer@example.org",
    order: { ...input, plan: "barrel_annual_gift" },
  });
  assert.equal((await checkout({ orderId: legacy.id })).status, 410);
  const { orderId } = await order(input);
  assert.ok(orderId);
  assert.equal((await order(input)).orderId, orderId);
  assert.equal((await order({ ...input, message: "Changed" })).status, 409);
  userId = "other";
  assert.equal((await checkout({ orderId })).status, 404);
  userId = "buyer";
  assert.equal((await checkout({ orderId })).status, 503);
  assert.equal((await repo.founderAvailability()).claimed, 0);
  active = true;
  users.founder.publicMetadata = { tier: "bottled-in-bond", founderNumber: 100 };
  const existing = await order({ ...input, recipientEmail: "founder@example.org", purchaserRequestId: "existing_founder_id" });
  assert.equal((await checkout(existing)).status, 409);
  assert.equal(sessions.length, 0);
  assert.equal((await checkout({ orderId })).url, "https://checkout.invalid");
  assert.equal((await checkout({ orderId })).url, "https://checkout.invalid");
  assert.equal(sessions.length, 1);
  const duplicate = await order({ ...input, purchaserRequestId: "unique_id_for_order2" });
  assert.equal((await checkout(duplicate)).status, 409);
  const [session] = sessions;
  assert.equal(session.mode, "payment");
  assert.equal(session.line_items[0].price, stubs["@/lib/gifts"].GIFT_PLANS.founder_lifetime_gift.priceId);
  assert.equal(session.metadata.referral_eligible, "false");
  assert.equal((await repo.claimDueDeliveries()).length, 0);
  const event = (type, object, id = type) => handleGiftStripeEvent(stripe, { type, id, data: { object } });
  await event("payment_intent.payment_failed", { metadata: session.metadata });
  assert.equal((await repo.founderAvailability()).claimed, 2);
  await event("checkout.session.expired", session);
  assert.equal((await repo.founderAvailability()).claimed, 1);
  assert.equal((await checkout({ orderId })).status, 200);
  const paid = { ...sessions[1], payment_intent: "pi_1", payment_status: "paid", currency: "usd", amount_total: 5000 };
  await assert.rejects(event("checkout.session.completed", { ...paid, amount_total: 1 }), /does not match/);
  assert.equal(await event("checkout.session.completed", paid), true);
  await event("checkout.session.completed", paid);
  assert.equal((await repo.readById(orderId)).paymentStatus, "funded");
  await runGiftDelivery({ requestLive: true });
  await runGiftDelivery({ requestLive: true });
  assert.equal(emails.length, 1);
  assert.equal(emails[0].to[0], input.recipientEmail);
  assert.equal(emails[0].react.message, input.message);
  const token = emails[0].react.redemptionUrl.split("/").at(-1);
  assert.equal((await redeem({ token })).status, 409);
  userId = "other";
  assert.equal((await redeem({ token })).status, 409);
  userId = "friend";
  const result = await redeem({ token });
  const upgraded = await refreshed(oldPost);
  assert.equal(upgraded.reporterPublicIdentity.kind, "founder");
  assert.equal(upgraded.reporterPublicIdentity.number, 1);
  assert.equal(upgraded.reporterPublicIdentity.displayName, "Scout");
  assert.equal((await founderNumbers()).get("founder"), 100);
  assert.equal((await founderNumbers()).has("buyer"), false);
  assert.equal(result.status, 200);
  assert.equal(result.founderNumber, 1);
  assert.equal(result.accessExpiresAt, null);
  assert.equal((await redeem({ token })).founderNumber, 1);
  assert.equal(users.buyer.publicMetadata.tier, undefined);
  const metadata = users.friend.publicMetadata;
  assert.equal(metadata.founderGlassIncluded, false);
  await saveAndReadAddress();
  const tier = () => stubs["@/lib/server-entitlements"].resolveServerEffectiveMembershipTier(metadata);
  assert.equal(await tier(), "bottled-in-bond");
  assert.equal(stubs["@/lib/membership-trial"].hasActiveGiftMembership(metadata), true);
  const charge = { object: "charge", id: "ch_1", metadata: paid.metadata, payment_intent: "pi_1" };
  stripe.charges.retrieve = async id => id === charge.id ? charge : { id };
  await event("charge.dispute.created", { object: "dispute", charge: charge.id });
  assert.equal((await refreshed(upgraded)).reporterPublicIdentity, undefined);
  assert.equal(await tier(), "free");
  await event("charge.dispute.closed", { object: "dispute", charge: charge.id, status: "won" });
  assert.equal((await refreshed(oldPost)).reporterPublicIdentity.number, 1);
  assert.equal(await tier(), "bottled-in-bond");
  assert.equal(metadata.founderNumber, 1);
  await event("charge.refunded", { object: "charge", id: "ch_1", amount: 5000, amount_refunded: 5000, refunded: true, metadata: paid.metadata });
  assert.equal(await tier(), "free");
  assert.equal(metadata.founderNumber, null);
  assert.equal((await refreshed(upgraded)).reporterPublicIdentity, undefined);
  assert.equal(await refreshed(oldPost), oldPost);
  assert.equal((await redeem({ token })).status, 409);
  assert.equal((await repo.founderAvailability()).claimed, 2);

  userId = "buyer";
  // Preserve the database's sub-millisecond timestamp and reject a stale reconciliation.
  await db.query("UPDATE gift_orders SET adverse_reconciled_at = NULL, updated_at = '2026-12-14 12:00:00.123456+00' WHERE id = $1", [orderId]);
  const [stale] = await repo.listUnreconciledAdverse();
  await db.query("UPDATE gift_orders SET updated_at = updated_at + interval '1 microsecond' WHERE id = $1", [orderId]);
  assert.equal(await repo.markAdverseReconciled(orderId, stale.updatedAt), false);
  const current = await repo.readForAdverseReconciliation(orderId);
  assert.equal(await repo.markAdverseReconciled(orderId, current.updatedAt), true);
  // A refund removes the badge but the number is retained, so a new gift cannot be redeemed.
  assert.equal((await checkout(duplicate)).status, 409);
  const scheduled = await order({ ...input, recipientEmail: "other@example.org", purchaserRequestId: "scheduled_order_id",
    deliveryMode: "scheduled", scheduledLocalDateTime: new Date(Date.now() + 86400000).toISOString().slice(0,16), deliveryTimezone: "UTC" });
  assert.equal((await checkout(scheduled)).status, 200);
  await event("checkout.session.completed", { ...paid, ...sessions[2], payment_intent: "pi_2" }, "evt_scheduled");
  assert.equal((await repo.readById(scheduled.orderId)).paymentStatus, "funded");
  assert.equal((await repo.claimDueDeliveries()).length, 0);
  await db.query("UPDATE gift_orders SET scheduled_delivery_at = NOW() WHERE id = $1", [scheduled.orderId]);
  await runGiftDelivery({ requestLive: true });
  assert.equal(emails.length, 2);
  assert.equal(emails[1].to[0], "other@example.org");

  // A guest has no Clerk identity. The private cookie follows the Stripe return.
  assert.equal(cookie, undefined);
  userId = null;
  const guest = { ...input, purchaserName: "Taylor", purchaserEmail: " Taylor@example.org ",
    recipientEmail: "new@example.org", purchaserUserId: "buyer" };
  assert.equal((await order(input)).status, 400);
  assert.equal((await order({ ...guest, purchaserEmail: "wrong" })).status, 400);
  assert.equal((await order({ ...guest, purchaserEmail: "NEW@example.org" })).status, 400);
  origin = "https://unrelated.example.org";
  assert.equal((await order(guest)).status, 400);
  origin = "https://www.bourbonsignal.com";
  const gift = await order(guest);
  assert.equal(gift.status, 201);
  const browser = cookie;
  assert.equal(browser.name, "__Host-bs-gift");
  assert.equal(browser.attributes.httpOnly, true);
  assert.equal(browser.attributes.secure, true);
  assert.equal(browser.attributes.sameSite, "lax");
  assert.equal(browser.attributes.path, "/");
  const stored = await repo.readById(gift.orderId);
  assert.match(stored.purchaserUserId, /^guest:[0-9a-f]{64}$/);
  assert.equal(stored.purchaserEmail, "taylor@example.org");
  assert.equal((await order(guest)).orderId, gift.orderId);
  assert.equal((await order({ ...guest, purchaserEmail: "changed@example.org" })).status, 409);
  assert.equal((await status(orderId)).status, 404);
  assert.equal((await checkout({ orderId })).status, 404);
  cookie = undefined;
  assert.equal((await status(gift.orderId)).status, 404);
  assert.equal((await checkout(gift)).status, 404);
  const differentBrowser = await order(guest);
  assert.notEqual(differentBrowser.orderId, gift.orderId);
  assert.equal((await checkout(gift)).status, 404);
  assert.equal((await status(gift.orderId)).status, 404);
  cookie = browser;
  assert.equal((await checkout(gift)).url, "https://checkout.invalid");
  const guestSession = sessions.at(-1);
  const starts = await db.query("SELECT id FROM gift_order_events WHERE gift_order_id = $1 AND event_type = 'guest_checkout_started'", [gift.orderId]);
  assert.equal(starts.rows.length, 1);
  await db.transaction(async tx => {
    const isolated = new stubs["@/lib/gift-repository"].GiftRepository({
      query: async (q, args) => (await tx.query(q, args)).rows,
    });
    assert.equal(await isolated.beginGuestCheckout(differentBrowser.orderId), true);
    assert.equal(await isolated.beginGuestCheckout(differentBrowser.orderId), false);
  });
  assert.equal(guestSession.customer_email, stored.purchaserEmail);
  assert.equal(guestSession.metadata.purchaser_user_id, stored.purchaserUserId);
  assert.equal(guestSession.client_reference_id, stored.purchaserUserId);
  assert.ok(!JSON.stringify([stored, guestSession]).includes(cookie.value));
  assert.ok(guestSession.cancel_url.endsWith(gift.orderId + "&canceled=1"));
  assert.equal((await status(gift.orderId)).paymentStatus, "checkout_open");
  userId = "buyer";
  assert.equal((await checkout(gift)).url, guestSession.url);
  assert.equal(sessions.length, 4);
  userId = null;
  assert.equal((await repo.claimDueDeliveries()).length, 0);
  await event("checkout.session.completed", { ...paid, ...guestSession, payment_intent: "pi_guest" }, "evt_guest");
  assert.equal((await status(gift.orderId)).paymentStatus, "funded");
  assert.equal((await checkout(gift)).url, guestSession.success_url.replace("&return=1", ""));
  await runGiftDelivery({ requestLive: true });
  assert.equal(emails.length, 3);
  assert.equal(emails.at(-1).to[0], guest.recipientEmail);
  const guestToken = emails.at(-1).react.redemptionUrl.split("/").at(-1);
  assert.equal((await redeem({ token: guestToken })).status, 401);
  userId = "buyer";
  assert.equal((await redeem({ token: guestToken })).status, 409);
  users.new = { id: "new", primaryEmailAddressId: "new", publicMetadata: {}, privateMetadata: {},
    emailAddresses: [{ id: "new", emailAddress: guest.recipientEmail, verification: { status: "unverified" } }] };
  userId = "new";
  assert.equal((await redeem({ token: guestToken })).status, 409);
  users.new.emailAddresses[0].verification.status = "verified";
  assert.equal((await redeem({ token: guestToken })).status, 200);
  assert.ok((await status(gift.orderId)).redeemedAt);
  // New cookies from the same source share a limit. An idempotent retry still works.
  userId = null;
  for (let i = 0; i < 6; i++) {
    cookie = undefined;
    assert.equal((await order(guest)).status, 201);
  }
  cookie = undefined;
  assert.equal((await order(guest)).status, 429);
  cookie = browser;
  assert.equal((await order(guest)).orderId, gift.orderId);
  cookie = undefined;
  userId = "buyer";

  // Direct checkout and gift activation both retain numbers without creating glass orders.
  const { activateMembership } = stubs["@/lib/membership-server"];
  const lifetime = { tier: "bottled-in-bond", plan: "bib_lifetime" };
  const attempt = await repo.reserveDirectFounder("buyer", "founder_new");
  assert.equal((await founderNumbers()).has("buyer"), false);
  await repo.attachDirectFounderCheckout("buyer", attempt.attemptId, "cs_direct");
  const direct = { ...lifetime, founderCheckoutAttemptId: attempt.attemptId, checkoutSessionId: "cs_direct" };
  await activateMembership("buyer", direct);
  await activateMembership("buyer", direct);
  assert.equal(users.buyer.publicMetadata.founderNumber, attempt.founderNumber);
  assert.equal((await founderNumbers()).get("buyer"), attempt.founderNumber);
  await saveAndReadAddress();
  userId = "founder";
  await activateMembership("founder", lifetime);
  await saveAndReadAddress();
  const orders = await stubs["@/lib/founder-shipping-repository"].listFounderShippingForOwner();
  assert.equal(orders.length, 1);
  assert.equal(orders[0].founderNumber, 100, "only the original Founder appears in glass fulfillment");
});
