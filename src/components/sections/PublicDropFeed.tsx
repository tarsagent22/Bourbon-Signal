import SignalTicker from "./SignalTicker";
import type { PublicMarketingDrop } from "@/lib/public-marketing-feed";
import { BOTTLE_PRICING } from "@/data/bottles";

function FeedRow({ drop }: { drop: PublicMarketingDrop }) {
  const type = /shipment|allocation|delivery/.test(drop.eventType) ? "Shipment report"
    : /release/.test(drop.eventType) ? "Release"
    : /board/.test(drop.eventType) ? "Board report"
    : /retailer|store_inventory/.test(drop.eventType) ? "Retailer report" : "Area report";
  const label = (drop.storeCount || 0) > 1 ? drop.storeCount + " store reports" : type;
  const time = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", month: "short", day: "numeric",
    hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(drop.observedAt));
  const price = BOTTLE_PRICING[drop.bottle.toLowerCase().trim()];
  return <article style={{ background: "var(--color-bg-primary)", padding: "18px 20px", border: "1px solid #423629", borderRadius: 16 }}>
    <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 6, color: "#e9bd7c", fontSize: 13, fontWeight: 650 }}>
      <span>{drop.location === drop.state ? drop.state : drop.location + ", " + drop.state}</span>
      <span>{label}</span>
    </div>
    <h3 style={{ margin: "8px 0", fontFamily: "var(--font-playfair)", fontSize: 21, lineHeight: 1.24, overflowWrap: "anywhere" }}>{drop.bottle}</h3>
    <div style={{ display: "flex", flexWrap: "wrap", gap: 10, color: "var(--color-text-secondary)", fontSize: 13 }}>
      <time dateTime={drop.observedAt}>{drop.confirmedAt ? "Confirmed" : "Reported"} {time}</time>
      {price?.msrp ? <span>MSRP ${price.msrp}</span> : null}
      {drop.rarity !== "unknown" && <span style={{ textTransform: "capitalize" }}>{drop.rarity.replaceAll("_", " ")}</span>}
    </div>
  </article>;
}

export default function PublicDropFeed({drops, unavailable}: {drops: PublicMarketingDrop[]; unavailable: boolean}) {
  return <section id="drops" style={{ backgroundColor: "var(--color-bg-warm)", scrollMarginTop: 88, padding: "18px 0 44px" }}>
    <div style={{ maxWidth: 680, margin: "auto", paddingInline: 16 }}>
      <h2 style={{ fontFamily: "var(--font-playfair)", fontSize: 32, marginBottom: 8 }}>The Drop Feed</h2>
      <p style={{ color: "var(--color-text-secondary)", fontSize: 14, marginBottom: 16 }}>Recent reports across the country. Check with the store before you go.</p>
      <div style={{ display: "grid", gap: 12 }}>
        {drops.map(drop => <FeedRow key={drop.id} drop={drop} />)}
      </div>
      {!drops.length && <p role="status">{unavailable ? "The feed is temporarily unavailable. Please check back shortly." : "No public drops to show right now."}</p>}
      <a href="/coverage" style={{ color: "#e9bd7c", display: "inline-block", paddingBlock: 18 }}>Check coverage near me →</a>
      <SignalTicker />
    </div>
  </section>;
}
