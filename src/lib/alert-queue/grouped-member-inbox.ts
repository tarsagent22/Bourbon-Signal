import { alertQueueDatabaseConfigured, createProductionAlertQueueSqlExecutor } from "./runtime";
import type { SqlExecutor } from "./postgres-repository";

const groupedInboxRows = `channel='onSite' and status='delivered'
  and payload->'memberAlert' @> '{"groupedInbox":true}'::jsonb`;

export async function readGroupedMemberInbox(userId: string, sql?: SqlExecutor) {
  if (!sql && !alertQueueDatabaseConfigured()) return [];
  const result = await (sql || createProductionAlertQueueSqlExecutor()).query(`
    select member_alert from (
      select distinct on (provider_message_id)
        payload->'memberAlert' as member_alert, delivered_at, provider_message_id
      from alert_candidates where user_id=$1 and ${groupedInboxRows}
      order by provider_message_id,id
    ) alerts order by delivered_at desc,provider_message_id limit 100`, [userId]);
  return result.rows.map(row => row.member_alert);
}

export async function readUnqueuedGroupedMemberAlerts(userId: string, sql = createProductionAlertQueueSqlExecutor()) {
  const result = await sql.query(`
    select payload->'memberAlert' as member_alert, array_agg(stable_match_key) as stable_keys
    from alert_candidates candidate
    where user_id=$1 and ${groupedInboxRows} and delivered_at>now()-interval '2 hours'
      and not exists (
        select 1 from alert_push_outbox prior where prior.user_id=$1
          and candidate.stable_match_key=any(coalesce(prior.summary_stable_keys,prior.stable_keys))
      )
    group by provider_message_id, delivered_at, payload->'memberAlert'
    order by delivered_at,provider_message_id limit 100`, [userId]);
  return result.rows.map(row => ({ alert: row.member_alert, stableKeys: row.stable_keys as string[] }));
}

export async function updateGroupedMemberInbox(
  userId: string,
  action: "mark_read" | "mark_all_read" | "archive",
  alertId: string | undefined,
  now: string,
  canReadCommunityAlerts: boolean,
  sql?: SqlExecutor,
) {
  if (!sql && !alertQueueDatabaseConfigured()) return;
  if (action !== "mark_all_read" && !alertId) return;
  await (sql || createProductionAlertQueueSqlExecutor()).query(`
    update alert_candidates set payload=jsonb_set(payload,'{memberAlert}',
      payload->'memberAlert' || jsonb_build_object('readAt',coalesce(payload#>>'{memberAlert,readAt}',$4::text))
      || case when $3='archive' then jsonb_build_object('archivedAt',$4::text) else '{}'::jsonb end)
    where user_id=$1 and ${groupedInboxRows}
      and ($3='mark_all_read' or provider_message_id=$2)
      and ($5::boolean or payload#>>'{memberAlert,sourceType}' is distinct from 'community')
      and ($3='archive' or payload#>>'{memberAlert,readAt}' is null and payload#>>'{memberAlert,archivedAt}' is null)
  `, [userId, `clerk:${userId}:${alertId || ""}`, action, now, canReadCommunityAlerts]);
}
