import assert from "node:assert/strict";
import { publicMarketingDrops } from "../src/lib/public-marketing-feed";

const timestamp = "2026-12-12T10:49:29.469Z";
const report = {
  canonical_id: "expression", canonical_name: "Full Proof 750 mL (limited quantities may be available in store)",
  state: "AZ", store_city: "Phoenix", event_type: "retailer_store_inventory_result",
  observed_at: timestamp, last_confirmed_at: timestamp, source: "retailer",
  exact_store: true, store_id: "private-1", address: "private address", evidence: "private evidence",
};
const pair = (patch = {}) => publicMarketingDrops({ drops: [report, { ...report, store_id: "private-2", ...patch }] });
assert.equal(pair().length, 1);
assert.equal(pair()[0].storeCount, 2);
assert.equal(pair()[0].bottle, "Full Proof 750 mL");
assert.doesNotMatch(JSON.stringify(pair()), /private/);
assert.equal(pair({ store_id: report.store_id })[0].storeCount, 1);
for (const difference of [
  { state: "NC" }, { store_city: "Mesa" }, { source: "other" }, { canonical_id: "other" },
  { event_type: "shipment" }, { last_confirmed_at: "2026-12-11T10:49:29.469Z" },
  { exact_store: false }, { size_ml: 375 }, { proof: 95 }, { age: 12 }, { vintage: 2024 },
  { barrel_id: "single" }, { pick_id: "pick" }, { release_id: "edition" }, { batch: "B" },
]) assert.equal(pair(difference).length, 2, JSON.stringify(difference));
console.log("Redacted public feed grouping passed.");
