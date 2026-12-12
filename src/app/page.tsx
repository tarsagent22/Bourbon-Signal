import { Suspense } from "react";
import Home from "./LegacyHome";
import PublicDropFeed from "@/components/sections/PublicDropFeed";
import { readPublicMarketingFeed } from "@/lib/public-marketing-feed";

export const dynamic = "force-dynamic";

async function LatestReports() {
  const { drops, unavailable } = await readPublicMarketingFeed();
  return <PublicDropFeed drops={drops} unavailable={unavailable} />;
}

export default function Page() {
  return <Home appFunnel>
    <Suspense fallback={<div id="drops" role="status" style={{ minHeight: 660, padding: 36, textAlign: "center" }}>Loading recent reports…</div>}>
      <LatestReports />
    </Suspense>
  </Home>;
}
