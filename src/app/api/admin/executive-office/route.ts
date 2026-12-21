import { requireOwnerApiAccess } from "@/lib/owner-auth";
import { coverageDatabase } from "@/lib/owner-workspace";
import { isOfficeKey, validOfficeView, validSetting } from "../../../../../shared/executive-office";

export const dynamic = "force-dynamic";
function reply(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "private, no-store", Vary: "Authorization, Cookie" } });
}
function unavailable() { return reply({ error: "Office unavailable" }, 503); }

function present(row: Record<string, unknown> | undefined) {
  if (!row) return reply({ error: "Office unavailable" }, 403);
  const queued = row.pending as Record<string, { value: string }>;
  const requested = Object.fromEntries(Object.entries(queued).map(([k, c]) => [k, c.value]));
  const result = {
    summary: row.summary, policy: { ...(row.policy as object), ...requested },
    pending: Object.keys(requested), revision: Number(row.revision),
  };
  return validOfficeView(result) ? reply(result) : unavailable();
}

// Checking the verified primary address is necessary but not sufficient.
// Only the Clerk account originally paired with the private runner can match.
export async function GET() {
  try {
    const access = await requireOwnerApiAccess();
    if (access.error) return reply({error:"Owner only"}, access.error.status);
    const rows = await coverageDatabase().query(
      "SELECT summary, policy, pending, revision FROM executive_office WHERE singleton AND owner_id=$1",
      [access.userId],
    );
    return present(rows[0]);
  } catch { return unavailable(); }
}

export async function PATCH(request: Request) {
  try {
    const access = await requireOwnerApiAccess();
    if (access.error) return reply({error:"Owner only"}, access.error.status);
    if (!/^Bearer \S+$/i.test(request.headers.get("Authorization") || "") ||
        request.headers.get("Origin") || request.headers.get("Cookie") ||
        request.headers.get("content-type")?.split(";")[0] !== "application/json") {
      return reply({error:"Mobile sign-in required"}, 403);
    }
    const raw = await request.text();
    const input = raw.length <= 512 ? await Promise.resolve().then(()=>JSON.parse(raw)).catch(()=>null) : null;
    if (!input || !isOfficeKey(input.key) || !validSetting(input.key,input.value) ||
        !Number.isSafeInteger(input.revision) || input.revision < 0 || Object.keys(input).length !== 3) {
      return reply({error:"Invalid setting"},400);
    }
    const rows = await coverageDatabase().query(
      `UPDATE executive_office SET revision=revision+1,
        pending=pending || jsonb_build_object($2::text,
          jsonb_build_object('value',$3::text,'updated',floor(extract(epoch FROM clock_timestamp())*1000)::bigint))
       WHERE singleton AND owner_id=$1 AND revision=$4
       RETURNING summary, policy, pending, revision`,
      [access.userId,input.key,input.value,input.revision],
    );
    return rows.length ? present(rows[0]) : reply({error:"Refresh the office before changing settings."},409);
  } catch { return unavailable(); }
}
