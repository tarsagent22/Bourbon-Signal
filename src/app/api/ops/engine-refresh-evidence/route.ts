import { list, put } from "@vercel/blob";
import { buildEngineRefreshEvidence } from "@/lib/engine-refresh-evidence";
import { authorizeOpsBearer } from "@/lib/ops-auth";

export const dynamic = "force-dynamic";
export const maxDuration = 20;

const healthUrl = "https://www.bourbonsignal.com/api/ops/health";
const runsUrl = "https://api.github.com/repos/tarsagent22/Bourbon-Signal/actions/workflows/refresh-feed.yml/runs?branch=main&per_page=20";
const headers = { "Cache-Control": "private, no-store" };

async function readJson(url: string, allowedStatuses: number[]) {
  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(5_000),
      headers: { Accept: "application/json", "User-Agent": "BourbonSignalEngineEvidence/1.0" } });
    return allowedStatuses.includes(response.status) ? await response.json() : null;
  } catch {
    return null;
  }
}

export async function GET(request: Request) {
  if (process.env.VERCEL_ENV !== "production"
    || !authorizeOpsBearer(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return Response.json({ error: "Unauthorized" }, { status: 401, headers });
  }

  const [health, runs] = await Promise.all([readJson(healthUrl, [200, 503]), readJson(runsUrl, [200])]);
  const sample = buildEngineRefreshEvidence(Date.now(), health, runs);
  const bucket = sample.sampleBucket.replace(/[:.]/g, "-");
  const pathname = "ops/engine-refresh-evidence/" + bucket + ".json";
  try {
    await put(pathname, JSON.stringify(sample), {
      access: "public", addRandomSuffix: false, allowOverwrite: false,
      contentType: "application/json",
    });
    return Response.json(sample, { headers });
  } catch {
    const prior = await list({ prefix: pathname, limit: 1 }).catch(() => null);
    if (prior?.blobs.some((blob) => blob.pathname === pathname)) {
      return Response.json({ sampleBucket: sample.sampleBucket, recorded: true }, { headers });
    }
    return Response.json({ error: "Engine refresh evidence write failed" }, { status: 503, headers });
  }
}
