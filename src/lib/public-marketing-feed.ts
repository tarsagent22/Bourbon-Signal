import {
  dropDisplayTime,
  compareDropFeedNewestFirst,
} from "./drop-feed-policy";
export type PublicMarketingDrop = {
  id: string;
  bottle: string;
  state: string;
  observedAt: string;
  location: string;
  rarity: string;
  eventType: string;
  confirmedAt?: string;
  storeCount?: number;
};
export function publicMarketingDrops(payload: unknown): PublicMarketingDrop[] {
  const p = payload as { drops?: Array<Record<string, unknown>> };
  // Group only identical, premise-bound observations within the original
  // public preview. Store IDs and the private identity key never leave here.
  const groups = new Map<string, { row: PublicMarketingDrop; stores: Set<string> }>();
  const rows: PublicMarketingDrop[] = [];
  (Array.isArray(p?.drops) ? p.drops : [])
    .slice()
    .sort(compareDropFeedNewestFirst)
    .slice(0, 7)
    .forEach((d, index) => {
      const text = (keys: string[]) =>
        keys.map((k) => d[k]).find((v) => typeof v === "string" && v.trim()) as
          | string
          | undefined;
      const bottle = text([
        "canonical_name",
        "canonicalName",
        "bottle_name",
        "bottleName",
        "bourbonName",
        "raw_name",
        "rawName",
      ]);
      const state = text(["state", "state_code"]);
      const observedAt =
        dropDisplayTime(d) || text(["observed_at", "detected_at"]);
      const confirmed = text(["last_confirmed_at", "lastConfirmedAt"]);
      const confirmedAt =
        confirmed &&
        observedAt &&
        Date.parse(confirmed) === Date.parse(observedAt)
          ? confirmed
          : undefined;
      if (
        !bottle ||
        !state ||
        !/^[A-Z]{2}(?:-[A-Z]+)?$/.test(state) ||
        !observedAt ||
        !Number.isFinite(Date.parse(observedAt))
      )
        return;
      // Only public state/city/county labels; never addresses, members, contacts or evidence.
      const row: PublicMarketingDrop = {
        id: `public-${index}`,
        bottle: bottle.replace(/\s*\(limited quantities may be available in store\)\s*$/i, "").slice(0, 180),
        state: state.slice(0, 24),
        observedAt:
          observedAt && Number.isFinite(Date.parse(observedAt))
            ? observedAt
            : "",
        location: (
          text(["store_city", "city", "store_county"]) || state
        ).slice(0, 100),
        ...(confirmedAt ? { confirmedAt } : {}),
        rarity: [
          "unicorn",
          "highly_allocated",
          "allocated",
          "limited",
          "core",
        ].includes(String(d.rarity_tier))
          ? String(d.rarity_tier)
          : "unknown",
        eventType:
          typeof d.event_type === "string"
            ? d.event_type.slice(0, 80)
            : "unknown",
      };
      const id = text(["canonical_id", "canonicalId"]);
      const city = text(["store_city", "city"]);
      const store = text(["store_id", "storeId"]);
      const source = text(["source", "sourceRuntimeId"]);
      if (d.exact_store === true && id && city && source && store && confirmedAt && row.eventType !== "unknown") {
        const key = JSON.stringify([id, bottle, d.raw_name, d.size, d.size_ml, d.proof, d.age, d.vintage,
          d.batch, d.barrel_id, d.pick_id, d.release_id, source, city.toLowerCase(), state, row.eventType, confirmedAt]);
        const group = groups.get(key);
        if (group) {
          group.stores.add(store);
          group.row.storeCount = group.stores.size;
          return;
        }
        groups.set(key, { row, stores: new Set([store]) });
      }
      rows.push(row);
    });
  return rows;
}
export async function readPublicMarketingFeed() {
  try {
    // Deliberately anonymous. Never forward the requesting owner's/session's cookies.
    const r = await fetch("https://www.bourbonsignal.com/api/drops?limit=7", {
      next: { revalidate: 60 },
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(12000),
    });
    if (!r.ok) return { drops: [], unavailable: true };
    return { drops: publicMarketingDrops(await r.json()), unavailable: false };
  } catch {
    return { drops: [], unavailable: true };
  }
}
