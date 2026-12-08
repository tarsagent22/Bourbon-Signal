import assert from "node:assert/strict";
import test from "node:test";
import { createPendingPushNavigation, radarRouteForNotificationData, signalRouteForRequestedAlert } from "./push-navigation";

test("Radar notification taps always open the explicit Matches view", () => {
  assert.deepEqual(radarRouteForNotificationData({ screen: "radar", alertId: "alert_123" }), {
    pathname: "/(app)/(tabs)/radar",
    params: { section: "matches", alert: "alert_123" },
  });
  assert.equal(radarRouteForNotificationData({ screen: "radar" }), null);
  assert.equal(radarRouteForNotificationData({ screen: "radar", alertId: "javascript:bad" }), null);
  assert.equal(radarRouteForNotificationData({ screen: "account", alertId: "alert_123" }), null);
});

test("a grouped notification opens the Matches list without opening its compatibility alert", () => {
  const queue = createPendingPushNavigation();
  queue.receive("os-summary", { screen: "radar", alertId: "summary_anchor", summary: true });
  assert.equal(queue.take(false, true), null);
  assert.deepEqual(queue.take(true, true), {
    pathname: "/(app)/(tabs)/radar",
    params: { section: "matches", request: "os-summary" },
  });
});

test("notification queue preserves the user-bound alert lookup token while deduping OS responses", () => {
  const queue = createPendingPushNavigation();
  queue.receive("os-1", { screen: "radar", alertId: "alert_123" });
  assert.deepEqual(queue.take(true, true), {
    pathname: "/(app)/(tabs)/radar",
    params: { section: "matches", alert: "alert_123", request: "os-1" },
  });
});

test("the authenticated member alert resolves to the exact qualifying Signal", () => {
  assert.deepEqual(signalRouteForRequestedAlert([
    { id: "alert_123", signalId: "trusted_source:signal-9" },
  ], "alert_123"), {
    pathname: "/(app)/signal/[id]",
    params: { id: "trusted_source:signal-9", alertId: "alert_123" },
  });
  assert.equal(signalRouteForRequestedAlert([{ id: "alert_123" }], "alert_123"), null);
  assert.equal(signalRouteForRequestedAlert([{ id: "alert_other", signalId: "trusted_source:signal-9" }], "alert_123"), null);
});

test("failed navigation retains a tap and only successful navigation consumes it", () => {
  const queue = createPendingPushNavigation();
  queue.receive("os-1", { screen: "radar", alertId: "alert_123" });
  assert.equal(queue.take(true, false), null);
  const route = queue.take(true, true);
  assert.deepEqual(queue.take(true, true), route);
  queue.receive("os-2", { screen: "radar", alertId: "alert_456" });
  assert.equal(queue.acknowledge("os-1"), false, "a newer tap must survive an older acknowledgement");
  const latest = queue.take(true, true);
  assert.equal(latest?.pathname, "/(app)/(tabs)/radar");
  assert.equal(latest.params.alert, "alert_456");
  assert.equal(queue.acknowledge("os-2"), true);
  assert.equal(queue.take(true, true), null);
  queue.receive("os-2", { screen: "radar", alertId: "alert_456" });
  assert.equal(queue.take(true, true), null);
});

test("a coverage update opens the authenticated Coverage screen without a member identifier", () => {
  const queue = createPendingPushNavigation();
  queue.receive("os-coverage", { screen: "coverage", userId: "ignored" });
  assert.equal(queue.take(false, true), null);
  assert.deepEqual(queue.take(true, true), {
    pathname: "/(app)/account/coverage",
    params: { updates: "1", request: "os-coverage" },
  });
  assert.equal(queue.acknowledge("os-coverage"), true);
});
