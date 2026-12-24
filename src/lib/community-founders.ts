import type { MemberSighting } from "./sightings.ts";
import type { LeaderBadgeQuery } from "./community-leader-badges.ts";

// Posts can predate an upgrade or retain a number after a refund or reassignment.
// Look up only the authors on this page, without changing their stored posts.
export async function communityFounderNumbers(query: LeaderBadgeQuery, posts: MemberSighting[]) {
  const users = [...new Set(posts.flatMap(p => p.reporterUserId ? [p.reporterUserId] : []))];
  if (!users.length) return new Map<string, number>();
  const rows = await query.query(
    `SELECT r.user_id, r.founder_number
       FROM founder_spot_reservations r
      WHERE r.status = 'assigned' AND r.user_id = ANY($1::text[])
        AND (
          (r.source_type = 'direct' AND r.source_id = 'direct:' || r.user_id)
          OR (r.source_type = 'direct' AND EXISTS (
            SELECT 1 FROM direct_founder_checkout_reservations d
            WHERE r.source_id = 'direct-checkout:' || d.attempt_id AND d.user_id = r.user_id
              AND d.founder_number = r.founder_number AND d.status = 'paid'
              AND (d.dispute_status IS NULL OR d.dispute_status = 'won')
          ))
          OR (r.source_type = 'gift' AND EXISTS (
            SELECT 1 FROM gift_orders g WHERE g.id = r.gift_order_id
              AND g.gift_plan = 'founder_lifetime_gift' AND g.redeemed_by_user_id = r.user_id
              AND g.payment_status = 'funded' AND g.refunded_at IS NULL AND g.disputed_at IS NULL
              AND g.redeemed_at IS NOT NULL AND (g.access_expires_at IS NULL OR g.access_expires_at > NOW())
          ))
        )`, [users],
  ).catch(() => {
    // The feed stays available without unverified Founder labels.
    console.warn("Founder badge lookup unavailable");
    return [];
  }) as Array<{ user_id: string; founder_number: number }>;
  return new Map(rows.map(row => [row.user_id, row.founder_number]));
}

export function withCurrentFounder(post: MemberSighting, founders: ReadonlyMap<string, number>): MemberSighting {
  const number = post.reporterUserId && founders.get(post.reporterUserId);
  const prior = post.reporterPublicIdentity;
  if (!number) return prior?.kind === "founder" ? { ...post, reporterPublicIdentity: undefined } : post;
  return {
    ...post,
    reporterPublicIdentity: { kind: "founder", number, label: `Founder #${number}`, displayName: prior?.displayName },
  };
}
