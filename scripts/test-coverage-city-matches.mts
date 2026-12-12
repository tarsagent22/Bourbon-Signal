import assert from "node:assert/strict";
import { STATE_LIFECYCLE_CONFIG } from "../src/config/stateLifecycle.ts";
import { searchCoverageTargets } from "../src/lib/coverage-model.ts";

const cities = [
  ["MIAMI", "1 Main St"], ["Miami", "2 Main St"], ["North Miami", "3 Main St"],
  ["Estero", "4 Tamiami Trail"], ["Angier", "5 N Raleigh St"], ["Raleigh", "6 Main St"],
].map(([city, address], i) => ({ state: "IL", type: "store", source: "Store inventory", precision: "store_level", inventoryCapability: "store_level", searchable: true, collectorAttached: true, hasSignals: false, id: "store-" + i, name: "Same Chain", city, address }));
const findCity = (query: string) => searchCoverageTargets({
  lifecycle: STATE_LIFECYCLE_CONFIG, stateRows: [], stores: [], locations: cities, drops: [], stateCode: "IL", query,
});
const miami = findCity("miami");
assert.deepEqual(miami.filter(row => row.kind === "city").map(row => row.label), ["Miami"]);
assert.deepEqual(miami.filter(row => row.kind === "store").map(row => row.address).sort(), ["1 Main St", "2 Main St"]);
assert.deepEqual(findCity("Raleigh").filter(row => row.kind === "store").map(row => row.city), ["Raleigh"]);
assert.equal(findCity("N Raleigh St").find(row => row.kind === "store")?.city, "Angier");
assert.equal(findCity("Tamiami Trail").find(row => row.kind === "store")?.city, "Estero");
