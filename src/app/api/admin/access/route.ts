import { coverageDatabase } from '@/lib/owner-workspace';
import { auth, clerkClient } from '@clerk/nextjs/server';
import { verifiedPrimaryClerkEmail } from '@/lib/owner-auth';
import { isAdminEmail } from '../../../../../shared/admin-access';
export async function GET() {
  const { userId } = await auth();
  if (!userId) return Response.json({ allowed: false }, { status: 401 });
  const user = await (await clerkClient()).users.getUser(userId);
  const allowed = isAdminEmail(verifiedPrimaryClerkEmail(user));
  let office = false;
  if (allowed) {
    try {
      const rows = await coverageDatabase().query("SELECT singleton FROM executive_office WHERE singleton AND owner_id=$1", [userId]);
      office = rows.length === 1;
    } catch { /* The existing admin workspace is independent of office availability. */ }
  }
  return Response.json({ allowed, office }, { headers: { 'Cache-Control': 'private, no-store' } });
}
