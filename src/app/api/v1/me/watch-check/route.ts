import { auth, clerkClient } from "@clerk/nextjs/server";
import { withMemberAlertLease } from "@/lib/alert-queue/member-lease";
import { isServerPaidTier } from "@/lib/server-entitlements";
import { monitoringScopesFromPreferences } from "@/lib/monitoring-scopes";
import { normalizeNotificationPreferences } from "@/lib/notification-preferences";
import { pushPreferenceProjectionAllowsDelivery } from "@/lib/push-devices";
import { ownedPushDevices, sendOwnedExpoPushMessages } from "@/lib/push-ownership";

function reply(status: number, result: string) {
  return Response.json({ result }, { status, headers: { "Cache-Control": "private, no-store", Vary: "Authorization, Cookie" } });
}

// A phone test is an explicit, single-device operation. Keep it out of the
// store alert queue, where it would look like inventory and contaminate metrics.
export async function POST(req: Request) {
  const { userId } = await auth();
  if (!userId) return reply(401, "sign-in");
  const h = req.headers;
  if (!/^Bearer \S+$/i.test(h.get("Authorization") || "") || h.has("Origin") || h.has("Cookie") ||
      h.get("Content-Type")?.split(";")[0] !== "application/json") return reply(403, "mobile");
  const raw = await req.text();
  const body = raw.length <= 512 ? await Promise.resolve().then(() => JSON.parse(raw)).catch(() => null) : null;
  if (!body || !["inbox", "phone", "test"].includes(body.action) ||
      Object.keys(body).some(k => !["action","deviceId"].includes(k)) ||
      (body.action !== "inbox" && (typeof body.deviceId !== "string" || !body.deviceId.trim() || body.deviceId.length > 120))) {
    return reply(400, "invalid");
  }
  try {
    const lease = await withMemberAlertLease(userId, async assertHeld => {
      const client = await clerkClient();
      const user = await client.users.getUser(userId);
      const pub = user.publicMetadata, priv = user.privateMetadata;
      if (!(await isServerPaidTier(pub))) return reply(403, "membership");
      const prefs = normalizeNotificationPreferences(pub.notificationPreferences);
      const areas = monitoringScopesFromPreferences(pub.areaPreferences, pub.monitoringScopes);
      const bottles = (pub.bottleAlertPreferences as { bottleKeys?: unknown })?.bottleKeys;
      const specific = pub.alertMode === "specific_bottles";
      if (!areas.length || (specific && (!Array.isArray(bottles) || !bottles.length))) return reply(409, "watch");
      const phone = body.action !== "inbox";
      if (!phone && !prefs.onSite.enabled) return reply(409, "inbox-disabled");
      const device = phone && prefs.push.enabled && pushPreferenceProjectionAllowsDelivery(priv.pushPreferenceProjection)
        ? (await ownedPushDevices(userId, priv.pushDevices)).find(d => d.enabled && d.deviceId === body.deviceId)
        : null;
      if (phone && !device) return reply(409, "registration");
      const now = new Date().toISOString();
      await assertHeld();
      if (body.action === "test" && device) {
        const previous = typeof priv.watchTestAt === "string" ? Date.parse(priv.watchTestAt) : 0;
        if (Date.now() - previous < 60_000) return reply(429, "cooldown");
        // Reserve before sending. Never automatically retry an ambiguous acceptance.
        await client.users.updateUserMetadata(userId, { privateMetadata: { watchTestAt: now } });
        await assertHeld();
        const sent = await sendOwnedExpoPushMessages(userId, [device], [{
          dedupeKey: "watch-test", to: device.expoPushToken, sound: "default", priority: "high",
          title: "Bourbon Signal test", body: "Test notification", data: { screen: "watch-test" },
        }]);
        return sent.accepted === 1 ? reply(200, "accepted") : reply(503, "unconfirmed");
      }
      const activation = (priv.activation || {}) as Record<string, unknown>;
      await client.users.updateUserMetadata(userId, { privateMetadata: {
        watchDelivery: body.action,
        activation: {
          paid_activation_completed: activation.paid_activation_completed || now,
          watch_confirmed: activation.watch_confirmed || now,
          ...(phone ? { phone_registered: activation.phone_registered || now } : {}),
        },
      } });
      return reply(200, "confirmed");
    }, { requireDurable: true });
    return lease.acquired ? lease.result : reply(409, "busy");
  } catch { return reply(503, "unconfirmed"); }
}
