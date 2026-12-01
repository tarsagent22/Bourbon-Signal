import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import { PGlite } from '@electric-sql/pglite';
const require = createRequire(import.meta.url);
function load(path, overrides = {}) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText,
    { exports, require: name => overrides[name] ?? require(name), Date, Set, Map, console, process, fetch: () => { throw Error('NO NETWORK'); } });
  return exports;
}
const { PostgresPushOutbox, drainPushOutbox } = load('../src/lib/alert-queue/push-outbox.ts', { './runtime': { alertQueueConnectionString: () => { throw Error('NO PRODUCTION DATABASE'); } } });
const { PostgresPushReceiptRepository } = load('../src/lib/push-receipts.ts', { './alert-queue/runtime': { createProductionAlertQueueSqlExecutor: () => { throw Error('NO PRODUCTION DATABASE'); } }, './alert-queue/postgres-repository': {} });
const { sendExpoPushMessages, buildExpoPushMessages } = load('../src/lib/push-devices.ts', { './push-copy.ts': load('../src/lib/push-copy.ts') });
const { readGroupedMemberInbox, updateGroupedMemberInbox, readUnqueuedGroupedMemberAlerts } = load('../src/lib/alert-queue/grouped-member-inbox.ts', {
  './runtime': { alertQueueDatabaseConfigured: () => false },
});
const { CommunitySafetyRepository } = load('../src/lib/community-safety.ts', {
  './alert-queue/runtime': { createProductionAlertQueueSqlExecutor: () => sql },
});
const messages = buildExpoPushMessages(['ExpoPushToken[aaaaaaaaaaaa]'], { id: 'alert', bottleName: 'Bottle', storeLabel: 'Store', matchedArea: 'Area' });
let providerTicketSequence = 0;
const result = (accepted, rejected) => ({ accepted, rejected, tickets: Array.from({length:accepted},()=>({id:`provider-ticket-${++providerTicketSequence}`,token:'ExpoPushToken[aaaaaaaaaaaa]'})), invalidTokens: [] });
let database, sql, repo, receiptRepo;
test.before(async () => {
  database = new PGlite();
  sql = { query: (text, params = []) => database.query(text, params) };
  // The in-memory database guarantees zero shared/public or production writes.
  await database.exec('create table alert_delivery_leases (lease_key text primary key, owner text, expires_at timestamptz)');
  await database.exec('create table alert_candidates (id text primary key,user_id text,channel text,status text,payload jsonb,stable_match_key text,provider_message_id text,delivered_at timestamptz)');
  await database.exec('create table member_push_ownership (resource_hash text primary key,user_id text not null,binding_id text not null,expires_at timestamptz not null,updated_at timestamptz not null)');
  const schema = readFileSync(new URL('../src/lib/alert-queue/push-outbox.sql', import.meta.url), 'utf8');
  await database.exec(schema); await database.exec(schema);
  await database.exec(readFileSync(new URL('../src/lib/community-safety.sql', import.meta.url), 'utf8'));
  repo = new PostgresPushOutbox(sql);
  receiptRepo = new PostgresPushReceiptRepository(sql);
});
test.after(async () => { await database?.close(); });
let id = 0;
async function fixture() {
  const user = `user-${++id}`, owner = `owner-${id}`;
  await sql.query("insert into alert_delivery_leases values ($1,$2,now()+interval '10 minutes')", [`member:${user}`,owner]);
  await repo.enqueue(user,owner,{ alertId: 'alert', stableKeys: ['episode-key'], expiresAt: new Date(Date.now()+60*60_000).toISOString() });
  const state = async () => (await sql.query('select * from alert_push_outbox where user_id=$1',[user])).rows[0];
  let sends = 0, resolutions = 0;
  const run = (send = async () => result(0,1), resolve = async () => ({ devices: ['CURRENT LIVE ONLY'], messages })) => drainPushOutbox(repo,user,owner,{
    resolve: async row => { resolutions++; return resolve(row); },
    send: async (...args) => { sends++; assert.equal(args[0],user); assert.deepEqual(args[1],['CURRENT LIVE ONLY']); return send(...args); },
    durableTickets: result => result.tickets.map(ticket=>({ticketId:ticket.id,tokenHash:'a'.repeat(64),installationHash:'b'.repeat(64),bindingId:'fixture-generation'})),
    now:()=> '2026-09-14T01:00:00.000Z',
  });
  const due = () => sql.query("update alert_push_outbox set next_attempt_at=now()-interval '1 second' where user_id=$1",[user]);
  return {user,owner,state,run,due,get sends(){return sends;},get resolutions(){return resolutions;}};
}
test('known rejection retries on second run without a new inbox or enqueue; accepted does not replay',async()=>{
  const f=await fixture(); await f.run(); assert.equal((await f.state()).status,'pending');
  await f.run(); assert.equal(f.sends,1); await f.due(); await f.run(async()=>result(1,0));
  assert.equal(f.sends,2); assert.equal(f.resolutions,2); assert.equal((await f.state()).status,'accepted');
  await f.run(); assert.equal(f.sends,2);
});
test('network-after-send, zero ownership, and mixed acceptance are terminal unknown/manual',async()=>{
  for(const send of [async()=>{throw Error('network after send');},async()=>result(0,0)]){
    const f=await fixture();await f.run(send);assert.equal((await f.state()).status,'unknown');await f.due();await f.run();assert.equal(f.sends,1);
  }
  const mixed=await fixture();await mixed.run(async()=>result(1,1));const mixedState=await mixed.state();assert.equal(mixedState.status,'unknown');
  const tickets=(await sql.query('select provider_ticket_id,status from alert_push_tickets where outbox_id=$1',[mixedState.id])).rows;
  assert.equal(tickets.length,1,'known accepted tickets from a mixed result must remain durable');
  await sql.query("update alert_push_tickets set next_receipt_at='2026-09-14T00:00:00.000Z' where outbox_id=$1",[mixedState.id]);
  const claimed=await receiptRepo.claimDue('mixed-owner','2026-09-14T01:00:00.000Z',10);assert.equal(claimed.some(ticket=>ticket.outboxId===mixedState.id),true);
  await receiptRepo.resolve('mixed-owner',[{ticketId:tickets[0].provider_ticket_id,status:'delivered',reason:'receipt_ok'}],'2026-09-14T01:00:00.000Z');
  assert.equal((await mixed.state()).status,'unknown','a receipt for the accepted subset cannot erase the ambiguous destination');
  await mixed.due();await mixed.run();assert.equal(mixed.sends,1);
});
test('write-ahead unknown survives crash and duplicate enqueue',async()=>{
  const f=await fixture();const row=(await repo.pending(f.user,f.owner))[0];await repo.begin(f.user,f.owner,row.id);
  await repo.enqueue(f.user,f.owner,{alertId:'alert',stableKeys:['episode-key'],expiresAt:new Date(Date.now()+60_000).toISOString()});
  await f.run();assert.equal(f.sends,0);assert.equal((await f.state()).status,'unknown');
});
test('regrouping never replays an unknown episode under a new alert ID',async()=>{
  const f=await fixture();await f.run(async()=>{throw Error('ambiguous');});
  await repo.enqueue(f.user,f.owner,{alertId:'regrouped',stableKeys:['new-episode','episode-key'],expiresAt:new Date(Date.now()+60_000).toISOString()});
  const rows=(await sql.query('select stable_keys,status from alert_push_outbox where user_id=$1 order by created_at',[f.user])).rows;
  assert.equal(rows.length,2);assert.deepEqual(rows[0].stable_keys,['episode-key']);assert.equal(rows[0].status,'unknown');assert.deepEqual(rows[1].stable_keys,['new-episode']);
});
test('retry budget, expiry, preference/entitlement/freshness denial, lease loss fail closed',async()=>{
  const f=await fixture();for(let i=0;i<4;i++){await f.due();await f.run();}assert.equal(f.sends,3);assert.equal((await f.state()).status,'exhausted');
  const expired=await fixture();await sql.query("update alert_push_outbox set expires_at=now()-interval '1 second' where user_id=$1",[expired.user]);await expired.run();assert.equal(expired.sends,0);assert.equal((await expired.state()).status,'expired');
  const denied=await fixture();await denied.run(undefined,async()=>null);assert.equal(denied.sends,0);assert.equal((await denied.state()).status,'suppressed');
  const lost=await fixture();await sql.query("update alert_delivery_leases set owner='replacement' where lease_key=$1",[`member:${lost.user}`]);await assert.rejects(lost.run());assert.equal(lost.sends,0);
});
test('lost completion write cannot turn provider acceptance into auto retry',async()=>{
  const f=await fixture();await assert.rejects(f.run(async()=>{await sql.query("update alert_delivery_leases set owner='replacement' where lease_key=$1",[`member:${f.user}`]);return result(1,0);}));
  assert.equal((await f.state()).status,'unknown');
});
test('outbox stores identifiers only, not devices, tokens or message payloads',async()=>{
  const f=await fixture();const row=await f.state();assert.deepEqual(row.stable_keys,['episode-key']);assert.doesNotMatch(JSON.stringify(row),/ExpoPushToken|CURRENT LIVE|bottleName/);
});
test('provider acceptance durably records ticket ids and hashed exact-device ownership before accepted',async()=>{
  const f=await fixture();const intent=(await repo.pending(f.user,f.owner))[0];await repo.begin(f.user,f.owner,intent.id);
  await repo.accept(f.user,f.owner,intent.id,[{
    ticketId:'expo-ticket-durable-1',tokenHash:'a'.repeat(64),installationHash:'b'.repeat(64),bindingId:'binding-generation-1',
  }],'2026-09-14T01:00:00.000Z');
  const row=await f.state();assert.equal(row.status,'accepted');assert.equal(row.reason,'provider_accepted_receipt_pending');
  const tickets=(await sql.query('select * from alert_push_tickets where outbox_id=$1',[row.id])).rows;
  assert.equal(tickets.length,1);assert.equal(tickets[0].provider_ticket_id,'expo-ticket-durable-1');assert.equal(tickets[0].status,'pending');
  assert.doesNotMatch(JSON.stringify(tickets),/ExpoPushToken|CURRENT LIVE|bottleName/);
});
test('an incomplete durable-ticket write leaves write-ahead unknown and cannot replay',async()=>{
  const f=await fixture();const intent=(await repo.pending(f.user,f.owner))[0];await repo.begin(f.user,f.owner,intent.id);
  await assert.rejects(repo.accept(f.user,f.owner,intent.id,[],'2026-09-14T01:00:00.000Z'));
  assert.equal((await f.state()).status,'unknown');await f.run();assert.equal(f.sends,0);
});
test('receipt SQL is idempotent and DeviceNotRegistered revokes only the exact owned generation',async()=>{
  const f=await fixture();const intent=(await repo.pending(f.user,f.owner))[0];await repo.begin(f.user,f.owner,intent.id);
  const ticket={ticketId:`receipt-ticket-${id}`,tokenHash:'c'.repeat(64),installationHash:'d'.repeat(64),bindingId:`binding-${id}`};
  await sql.query('insert into member_push_ownership values ($1,$2,$3,$4,$4),($5,$2,$3,$4,$4),($6,$2,$7,$4,$4)',[ticket.tokenHash,f.user,ticket.bindingId,'2026-09-15T00:00:00.000Z',ticket.installationHash,'e'.repeat(64),'other-binding']);
  await repo.accept(f.user,f.owner,intent.id,[ticket],'2026-09-14T00:00:00.000Z');
  await sql.query("update alert_push_tickets set next_receipt_at='2026-09-14T00:00:00.000Z' where provider_ticket_id=$1",[ticket.ticketId]);
  const claimed=await receiptRepo.claimDue('receipt-owner','2026-09-14T01:00:00.000Z',10);assert.equal(claimed.length,1);
  await receiptRepo.resolve('receipt-owner',[{ticketId:ticket.ticketId,status:'rejected',reason:'device_not_registered'}],'2026-09-14T01:00:00.000Z');
  await receiptRepo.resolve('receipt-owner',[{ticketId:ticket.ticketId,status:'delivered',reason:'receipt_ok'}],'2026-09-14T01:01:00.000Z');
  const receipt=(await sql.query('select status,reason from alert_push_tickets where provider_ticket_id=$1',[ticket.ticketId])).rows[0];assert.equal(receipt.status,'rejected');
  assert.equal((await f.state()).status,'rejected');
  const ownership=(await sql.query('select resource_hash,expires_at from member_push_ownership where user_id=$1 order by resource_hash',[f.user])).rows;
  assert.equal(ownership.filter(row=>new Date(row.expires_at).toISOString()==='2026-09-14T01:00:00.000Z').length,2);assert.equal(ownership.length,3);
  const duplicateOutbox=`duplicate-${id}`;
  await sql.query("insert into alert_push_outbox (id,user_id,alert_id,stable_keys,status,expires_at) values ($1,$2,'duplicate',array['duplicate-episode'],'rejected','2026-09-15T00:00:00.000Z')",[duplicateOutbox,f.user]);
  await sql.query("insert into alert_push_tickets (provider_ticket_id,outbox_id,user_id,token_hash,installation_hash,binding_id,status,next_receipt_at,accepted_at,resolved_at,reason) values ($1,$2,$3,$4,$5,$6,'rejected',$7,$7,$7,'device_not_registered')",[`duplicate-ticket-${id}`,duplicateOutbox,f.user,ticket.tokenHash,ticket.installationHash,ticket.bindingId,'2026-09-14T01:00:00.000Z']);
  const health=await receiptRepo.health('2026-09-14T01:02:00.000Z');assert.equal(health.rejected>=2,true);assert.equal(health.invalidDevices,1);
});
test('transport only counts explicit error tickets as known rejection',async()=>{
  for(const data of [undefined,[],[{}],[{status:'unexpected'}]]){
    await assert.rejects(sendExpoPushMessages(messages,async()=>new Response(JSON.stringify({data}),{status:200})));
  }
  assert.equal((await sendExpoPushMessages(messages,async()=>new Response(JSON.stringify({data:[{status:'error',details:{error:'MessageRateExceeded'}}]}),{status:200}))).rejected,1);
  assert.equal((await sendExpoPushMessages(messages,async()=>new Response(JSON.stringify({data:[{status:'ok',id:'ticket-okay'}]}),{status:200}))).accepted,1);
});
test('missing schema fails closed before resolving tokens or sending',async()=>{
  const f=await fixture();
  await sql.query('alter table alert_push_outbox rename to hidden_push_outbox');
  let resolved=false;
  try {await assert.rejects(drainPushOutbox(repo,f.user,f.owner,{resolve:async()=>{resolved=true;return {devices:[],messages};},send:async()=>{throw Error('must not send');}}),error=>error.code==='42P01');assert.equal(resolved,false);}
  finally{await sql.query('alter table hidden_push_outbox rename to alert_push_outbox');}
});

// Execute the actual delivery function with the real PostgreSQL outbox. All Clerk,
// ownership and provider boundaries are local fakes; no live SDK/service is invoked.
const deliverySource = readFileSync(new URL('../src/lib/alert-delivery.ts',import.meta.url),'utf8');
const groupedPolicyCode = ts.transpile(deliverySource.slice(deliverySource.indexOf('function useGroupedRadarPush'), deliverySource.indexOf('function candidateMatchesEmailMode')), {target:ts.ScriptTarget.ES2022});
const deliveryCode = ts.transpile(deliverySource.slice(deliverySource.indexOf('export async function deliverPreferenceAlerts(')).replace('export async','async'),{target:ts.ScriptTarget.ES2022});
const laneSource = readFileSync(new URL('../src/lib/source-lane.ts',import.meta.url),'utf8');
const providerCode = ts.transpile(laneSource.slice(laneSource.indexOf('export async function invokeSourceProvider'),laneSource.indexOf('export class SourceLaneRepository')).replace('export async','async'),{target:ts.ScriptTarget.ES2022});
async function callerFixture() {
  const userId=`caller-${++id}`;
  const prefs={push:{enabled:true},onSite:{enabled:true},email:{enabled:false},sms:{enabled:false},sightings:{enabled:true},rarityTiers:['allocated']};
  const user={id:userId,publicMetadata:{paid:true,notificationPreferences:prefs,areaPreferences:{saved:true},bottleAlertPreferences:{}},privateMetadata:{lifecycleTimeZone:'UTC',alertDelivery:{dedupeIdentityVersion:2,recent:[]},pushDevices:['live-v1']}};
  let sends=0,inboxes=0,reads=0,failAfterInbox=false;
  const candidate={eligibleForDelivery:true,bottle:'Bottle',tier:'allocated',signalAt:new Date().toISOString(),key:'episode',dedupeKey:'group',sourceType:'engine'};
  const queueCandidates=new Map();let queueCandidateId=0;
  const queue={
    acquireLease:async(key,owner,_at,expires)=>{const r=await sql.query(`insert into alert_delivery_leases values ($1,$2,$3) on conflict (lease_key) do update set owner=excluded.owner,expires_at=excluded.expires_at where alert_delivery_leases.expires_at<=now() returning lease_key`,[key,owner,expires]);return !!r.rows.length;},
    releaseLease:async(key,owner)=>{await sql.query('delete from alert_delivery_leases where lease_key=$1 and owner=$2',[key,owner]);},
    registerSnapshot:async()=>{},readRecipientCursor:async()=>0,writeRecipientCursor:async()=>{},recoverStaleClaims:async()=>0,
    reserveBatch:async(input,workerId,claimedAt,claim)=>{
      if(!claim)return [];
      const claimed=[];
      for(const child of input.children){const key=`${input.userId}:${input.channel}:${child.stableMatchKey}`;if(queueCandidates.has(key))continue;
        const row={...input,...child,id:`queue-${++queueCandidateId}`,status:'claimed',claimedBy:workerId,claimedAt};queueCandidates.set(key,row);claimed.push(row);}
      return claimed;
    },
    baseline:async()=>{},
    markBatchDelivered:async(ids,_providerMessageId,deliveredAt,memberAlert)=>{for(const row of queueCandidates.values())if(ids.includes(row.id)){row.status='delivered';row.deliveredAt=deliveredAt;row.memberAlert=memberAlert;}},
    markBatchFailed:async(ids,errorCode,_failedAt,retryAt)=>{for(const row of queueCandidates.values())if(ids.includes(row.id)){row.status=retryAt?'pending':'failed';row.lastErrorCode=errorCode;row.nextAttemptAt=retryAt;}},
  };
  const context={
    process:{env:{}},Date,Set,Map,Math,Number,String,createHash,CommunitySafetyRepository,
    RADAR_GROUPED_PUSH_MIN_WATCHED_AREAS:3,standardBottleName:name=>name,
    ALERT_EMAIL_MAX_FRESHNESS_HOURS:2,freshnessPolicyHours:()=>2,
    candidateMatchesMonitoringScopes:(child,scopes)=>scopes.some(scope=>scope.id===child.area),
    memberAlertLocalDay:timestamp=>timestamp.slice(0,10),
    normalizeMemberAlertRecord:alert=>alert,
    readUnqueuedGroupedMemberAlerts:async()=>[...queueCandidates.values()].filter(row=>row.memberAlert?.groupedInbox)
      .map(row=>({alert:row.memberAlert,stableKeys:[row.stableMatchKey]})),
    // This fixture exercises the existing non-source-lane push path. Preserve
    // the real final provider boundary, while keeping new source I/O isolated.
    pollRuntimeSourceLanes:async()=>{},traceRuntimeSourceCandidates:async()=>{},persistRuntimeSourceDemand:async()=>{},
    runtimeSourceCandidatesStillValid:async candidates=>{assert.ok(candidates.every(c=>!c.sourceLaneId));return true;},
    classifyCompanyMember:()=>({kind:'member'}),
    assertAlertDeliveryAuthorized:()=>{}, readAlertCandidateBatch:async()=>({candidates:[candidate],snapshot:{snapshotId:'test',generatedAt:new Date().toISOString()}}),
    evaluateAlertSnapshotSafety:()=>({safe:true}),loadSiteLocationLookupRecords:async()=>{},
    asString:(v,d='')=>typeof v==='string'?v:d,asNumber:(v,d=0)=>typeof v==='number'?v:d,asBoolean:v=>v===true,
    candidateCanUseOnSite:()=>true,candidatePassesFreshOnSiteGuardrails:c=>Date.now()-Date.parse(c.signalAt)<2*3600000,
    ALERT_DELIVERY_ENABLED:true,ALERT_ONSITE_DELIVERY_ENABLED:true,ALERT_EMAIL_DELIVERY_ENABLED:false,ALERT_SMS_DELIVERY_ENABLED:false,
    MAX_DELIVERY_USERS:10,MAX_RECIPIENT_SCAN_USERS:100,MAX_ONSITE_ALERTS_PER_USER:1,CANDIDATE_POOL_PER_USER:25,MAX_RECENT_DELIVERIES_PER_USER:250,MAX_RECENT_ONSITE_ALERTS_PER_USER:100,
    alertQueueDatabaseConfigured:()=>true,createProductionAlertQueueRepository:()=>queue,createProductionPushOutbox:()=>repo,drainPushOutbox,
    reserveAlertDeliveryBatch:async(repository,input,options)=>({claimed:await repository.reserveBatch(input,options.workerId,options.now,options.mode==='active')}),
    isolatePushChannelFailure:async(_stage,operation,report)=>{try{await operation();return true;}catch(error){report(`push failed: ${error instanceof Error?error.message:String(error)}`);return false;}},
    randomUUID:()=>`worker-${++id}`,getResendClient:()=>null,
    clerkClient:async()=>({users:{getUser:async()=>{reads++;return structuredClone(user);},updateUserMetadata:async(_id,patch)=>{if(failAfterInbox&&inboxes)throw Error('failure after inbox success');if(patch.privateMetadata?.alertInbox)inboxes++;Object.assign(user.privateMetadata,structuredClone(patch.privateMetadata||{}));}}}),
    getUsersPage:async(_c,offset)=>({data:offset?[]:[structuredClone(user)],totalCount:1}),
    getServerEntitlements:async pub=>({tier:pub.paid?'standard':'free',canReceiveSightingsAlerts:true}),
    normalizeNotificationPreferences:v=>v,normalizeAreaPrefs:v=>v,hasSavedAreaPreferences:v=>v?.saved,
    readOwnerBottleRecords:async()=>[],expandCorrectedWatchNames:names=>names,normalizeBottleKey:s=>s.toLowerCase(),
    getBourbonBible:async()=>[],normalizeBottleMutes:()=>({bottles:[],version:0}),createBottleMuteMatcher:()=>()=>false,
    readBottleMutes:async()=>({bottles:[],version:0}),
    normalizeBottleAlertPreferences:v=>({bottleNames:[],bottleKeys:[],...v}),normalizeDeliveryMetadata:v=>v,normalizeAlertInboxMetadata:v=>v||{recent:[]},normalizePendingExpoPushTickets:()=>[],
    normalizeAlertDeliveryTimeZone:()=> 'UTC',alertDeliveryWindowStatus:()=>({open:true,reason:'open',localHour:12}),isWithinMemberAlertDeliveryWindow:()=>true,
    compactClerkAlertDelivery:v=>v,ensureAlertDeliveryIdentityV2:async()=>({migrated:false,sendCurrentPass:true}),
    pushPreferenceProjectionAllowsDelivery:v=>v?.status!=='pending',
    candidatePassesFreshEmailGuardrails:()=>true,candidatePassesFreshSmsGuardrails:()=>true,
    groupCandidatesByLocation:cs=>cs,enumerateUnderlyingAlertChildren:c=>[c],stableUnderlyingAlertKey:c=>c.key,candidateLocationGroupKey:()=> 'location',candidateWithUnderlyingChildren:(candidate,children)=>children.length?candidate:null,
    alertRarityIsSelected:(tier,tiers)=>tiers.includes(tier),candidateMatchesArea:(_c,areas)=>areas.saved,candidateMatchesBottlePrefs:(_c,_mode,bottles)=>!bottles.deny,
    sortCandidatesForMember:()=>0,selectUnseenCandidate:(c,seen,legacy)=>seen.has(c.key)||legacy.has(c.dedupeKey)?null:c,
    candidateStoreLabel:()=> 'Store',candidateToMemberAlert:(_u,c,now)=>({id:`alert-${c.dedupeKey}-${now}`,dedupeKey:c.dedupeKey,underlyingStableKeys:[c.key],bottleName:c.bottle,storeLabel:'Store',matchedArea:'Area',signalAt:c.signalAt,freshnessLimitHours:2}),
    memberAlertPassesFinalFreshness:alert=>Date.now()-Date.parse(alert.signalAt)<alert.freshnessLimitHours*3600000,uniqueStrings:values=>[...new Set(values)],recentDeliverySet:()=>new Set(),recentUnderlyingDeliverySet:()=>new Set(),underlyingStableKeys:c=>[c.key],flattenUnderlyingStableKeys:cs=>cs.map(c=>c.key),firstAlertCreatedMetadata:()=>({activation:{}}),primaryEmailForUser:()=>'',
    ownedPushDevices:async(_u,devices)=>devices,enabledPushTokens:devices=>devices.length?['ExpoPushToken[aaaaaaaaaaaa]']:[],buildExpoPushMessages,
    durablePushTicketBindings:(_devices,tickets)=>tickets.map(ticket=>({ticketId:ticket.id,tokenHash:'a'.repeat(64),installationHash:'b'.repeat(64),bindingId:'caller-generation'})),
    sendOwnedExpoPushMessages:async(_u,devices)=>{sends++;assert.deepEqual(devices,sends===1?['live-v1']:['live-v2']);return sends===1?result(0,1):result(1,0);},
    disablePushTokens:d=>d,
  };
  const ctx=vm.createContext(context);vm.runInContext(providerCode,ctx);vm.runInContext(groupedPolicyCode,ctx);vm.runInContext(deliveryCode,ctx);
  return {user,candidate,context:ctx,run:options=>ctx.deliverPreferenceAlerts({}, {queueMode:'active',...(options||{})}),get sends(){return sends;},get inboxes(){return inboxes;},get reads(){return reads;},set failAfterInbox(v){failAfterInbox=v;},
    due:()=>sql.query("update alert_push_outbox set next_attempt_at=now()-interval '1 second' where user_id=$1",[userId]),
    state:async()=>(await sql.query('select * from alert_push_outbox where user_id=$1',[userId])).rows[0]};
}
test('actual caller: recipient quiet hours suppress inbox, push, email and SMS work',async()=>{
  const f=await callerFixture();
  f.context.alertDeliveryWindowStatus=()=>({open:false,reason:'outside_delivery_hours',localHour:2});
  f.context.isWithinMemberAlertDeliveryWindow=()=>false;
  const result=await f.run();
  assert.equal(result.onSiteAlertsCreated,0);assert.equal(result.pushNotificationsSent,0);assert.equal(result.emailsSent,0);assert.equal(result.smsSent,0);
  assert.equal(result.skippedOutsideDeliveryHours,1);assert.equal(f.inboxes,0);assert.equal(f.sends,0);assert.equal(await f.state(),undefined);
});

test('actual caller: blocked and reported Community children cannot enter the inbox or push outbox',async()=>{
  for(const action of ['block','report']) {
    const f=await callerFixture();
    Object.assign(f.candidate,{sourceType:'community',id:'community:hidden-post',reporterUserId:'blocked-author'});
    const safety=new CommunitySafetyRepository(sql);
    if(action==='block')await safety.block(f.user.id,'blocked-author');
    else await safety.report(f.user.id,'hidden-post','harassment');
    const result=await f.run();
    assert.equal(result.onSiteAlertsCreated,0);assert.equal(f.inboxes,0);assert.equal(f.sends,0);assert.equal(await f.state(),undefined);
  }
});

test('actual caller: an already delivered group leaves room for the next matching group', async () => {
  const f = await callerFixture();
  await f.run();
  const next = { ...f.candidate, key: 'another-episode', dedupeKey: 'another-group' };
  f.user.publicMetadata.notificationPreferences.push.enabled = false;
  f.user.privateMetadata.alertInbox = { recent: [] };
  f.context.readAlertCandidateBatch = async () => ({
    candidates: [f.candidate, next],
    snapshot: { snapshotId: 'test', generatedAt: new Date().toISOString() },
  });
  const second = await f.run();
  assert.equal(second.onSiteAlertsCreated, 1);
  assert.equal(second.queueDuplicatesSkipped, 1);
  assert.equal(f.user.privateMetadata.alertInbox.recent[0].dedupeKey, next.dedupeKey);
});

test('actual caller: inbox succeeds, known rejection, second run sends only push with current devices',async()=>{
  const f=await callerFixture();const first=await f.run();assert.equal(first.onSiteAlertsCreated,1);assert.equal(f.inboxes,1);assert.equal(f.sends,1);
  assert.equal((await f.state()).status,'pending');f.user.privateMetadata.pushDevices=['live-v2'];await f.due();
  const second=await f.run();assert.equal(second.onSiteAlertsCreated,0);assert.equal(second.emailsSent,0);assert.equal(second.smsSent,0);assert.equal(second.pushNotificationsSent,1);
  assert.equal(f.inboxes,1);assert.equal(f.sends,2);assert.equal((await f.state()).status,'accepted');await f.run();assert.equal(f.sends,2);
});
test('actual caller: metadata failure after inbox success and known push rejection recovers only push',async()=>{
  const f=await callerFixture();f.failAfterInbox=true;await assert.rejects(f.run());assert.equal(f.inboxes,1);assert.equal((await f.state()).status,'pending');assert.equal(f.sends,1);
  f.failAfterInbox=false;f.user.privateMetadata.pushDevices=['live-v2'];await f.due();const next=await f.run();assert.equal(next.onSiteAlertsCreated,0);assert.equal(f.inboxes,1);assert.equal(f.sends,2);assert.equal((await f.state()).status,'accepted');
});
test('actual caller: crash between inbox success and push boundary leaves a recoverable intent',async()=>{
  const f=await callerFixture();f.context.drainPushOutbox=async(...args)=>{if(f.inboxes)throw Error('simulated worker exit after inbox');return drainPushOutbox(...args);};
  await assert.rejects(f.run());assert.equal(f.inboxes,1);assert.equal(f.sends,0);assert.equal((await f.state()).status,'pending');
  f.context.drainPushOutbox=drainPushOutbox;const next=await f.run();assert.equal(next.onSiteAlertsCreated,0);assert.equal(f.inboxes,1);assert.equal(f.sends,1);
});
test('actual caller: current area, rarity, bottles, projection and freshness block pending retries',async()=>{
  for(const deny of [f=>f.user.publicMetadata.areaPreferences.saved=false,f=>f.user.publicMetadata.notificationPreferences.rarityTiers=[],f=>f.user.publicMetadata.bottleAlertPreferences.deny=true,f=>f.user.privateMetadata.pushPreferenceProjection={status:'pending'},f=>f.candidate.signalAt=new Date(Date.now()-3*3600000).toISOString()]){
    const f=await callerFixture();await f.run();await f.due();deny(f);await f.run();assert.equal(f.sends,1);assert.equal((await f.state()).status,'suppressed');
  }
});
test('actual caller: free, disabled push, dry run, baseline and shadow never drain pending sends',async()=>{
  for(const [change,options] of [[f=>f.user.publicMetadata.paid=false,{}],[f=>f.user.publicMetadata.notificationPreferences.push.enabled=false,{}],[()=>{},{dryRun:true}],[()=>{},{baselineOnSiteOnly:true}],[()=>{},{baselineEmailOnly:true}],[()=>{},{baselineSmsOnly:true}],[()=>{},{queueMode:'shadow'}]]){
    const f=await callerFixture();await f.run();await f.due();change(f);
    // These runs must not enter the live outbox at all.
    f.context.createProductionPushOutbox=()=>{throw Error('unexpected live outbox');};
    if(options.baselineOnSiteOnly)f.context.flattenUnderlyingStableKeys=()=>[];
    await f.run(options);assert.equal(f.sends,1);
  }
});

test('one grouped outbox batch holds 20 minutes, dedupes episodes, and allows only two sends per member day', async () => {
  const f = await fixture();
  const day = '2026-12-01';
  const enqueue = (keys, summaryDay = day) => repo.enqueueSummary(f.user, f.owner, {
    alertId: 'summary-anchor', stableKeys: keys, expiresAt: new Date(Date.now() + 3_600_000).toISOString(), summaryDay,
  });
  const batches = async () => (await sql.query(
    'select * from alert_push_outbox where user_id=$1 and summary_day is not null order by created_at,id', [f.user],
  )).rows;
  await enqueue(['first', 'episode-key']);
  await enqueue(['first', 'second']);
  const [draft] = await batches();
  assert.deepEqual(draft.summary_stable_keys, ['first', 'second']);
  assert.equal(new Date(draft.next_attempt_at) - new Date(draft.created_at), 20 * 60_000);
  assert.ok((await repo.pending(f.user, f.owner)).every(row => !row.summaryDay));
  await sql.query("update alert_push_outbox set next_attempt_at=now() where id=$1", [draft.id]);
  assert.ok((await repo.pending(f.user, f.owner, false)).every(row => !row.summaryDay));
  await repo.begin(f.user, f.owner, draft.id);
  await enqueue(['third']);
  const second = (await batches()).find(row => row.attempt_count === 0);
  await sql.query("update alert_push_outbox set next_attempt_at=now() where id=$1", [second.id]);
  await repo.begin(f.user, f.owner, second.id);
  await enqueue(['fourth']);
  assert.equal((await batches()).length, 2);
  await enqueue(['fourth'], '2026-12-02');
  assert.equal((await batches()).length, 3);
});

test('actual caller: broad watches write all matches into Radar and send one distinct-release summary', async () => {
  const f = await callerFixture();
  const scopes = ['a', 'b', 'c'].map(id => ({ id }));
  f.user.publicMetadata.areaPreferences.monitoringScopes = scopes;
  const candidates = [
    { ...f.candidate, key: 'a', dedupeKey: 'a', area: 'a' },
    { ...f.candidate, key: 'b', dedupeKey: 'b', area: 'b' },
    { ...f.candidate, key: 'c', dedupeKey: 'c', area: 'b', bottle: 'Another Bottle' },
    { ...f.candidate, key: 'd', dedupeKey: 'd', area: 'c', bottle: 'Expired Before Send' },
  ];
  f.context.readAlertCandidateBatch = async () => ({candidates,snapshot:{snapshotId:'test',generatedAt:new Date().toISOString()}});
  const sent = [];
  f.context.sendOwnedExpoPushMessages = async (_userId, _devices, messages) => { sent.push(...messages); return result(1, 0); };
  const first = await f.run();
  assert.equal(first.onSiteAlertsCreated, 4);
  assert.equal(f.inboxes, 0, 'large batches persist in the durable inbox');
  assert.equal(sent.length, 0);
  assert.equal((await f.state()).summary_stable_keys.length, 4);
  candidates.pop();
  await f.due();
  await f.run();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].title, '2 bottle releases detected in 2 watched areas');
  assert.equal(sent[0].data.summary, true);
});

test('actual caller: an opted-in followed release can send immediately while routine matches wait', async () => {
  const f = await callerFixture();
  f.user.publicMetadata.areaPreferences.monitoringScopes = ['a', 'b', 'c'].map(id => ({ id }));
  f.user.publicMetadata.notificationPreferences.push.instantFollowedBottles = true;
  f.user.publicMetadata.bottleAlertPreferences.bottleNames = ['Bottle'];
  const candidates = [
    { ...f.candidate, key: 'followed', dedupeKey: 'followed', area: 'a' },
    { ...f.candidate, key: 'routine', dedupeKey: 'routine', area: 'b', bottle: 'Bottle Extra' },
  ];
  f.context.readAlertCandidateBatch = async () => ({candidates,snapshot:{snapshotId:'test',generatedAt:new Date().toISOString()}});
  const sent = [];
  f.context.sendOwnedExpoPushMessages = async (_userId, _devices, messages) => { sent.push(...messages); return result(1, 0); };
  await f.run();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].data.summary, undefined);
  assert.deepEqual(Array.from(sent[0].bottleNames), ['Bottle']);
  const rows = (await sql.query('select summary_stable_keys from alert_push_outbox where user_id=$1 and summary_day is not null',[f.user.id])).rows;
  assert.deepEqual(rows[0].summary_stable_keys, ['routine']);
});

test('durable Radar inbox dedupes group rows, isolates accounts and persists read and archive state', async () => {
  const f = await fixture();
  const now = new Date().toISOString();
  const stored = async (user, alert, key, sourceType = 'engine') => {
    const payload = { memberAlert: { id: alert, groupedInbox: true, sourceType, readAt: null, archivedAt: null } };
    await sql.query(`insert into alert_candidates values ($1,$2,'onSite','delivered',$3::jsonb,$4,$5,$6)`,
      [`${user}:${key}`, user, JSON.stringify(payload), key, `clerk:${user}:${alert}`, now]);
  };
  await stored(f.user, 'group-one', 'first');
  await stored(f.user, 'group-one', 'second');
  await stored(f.user, 'group-community', 'third', 'community');
  await stored('another-member', 'group-one', 'first');
  assert.equal((await readGroupedMemberInbox(f.user, sql)).length, 2);
  assert.equal((await readUnqueuedGroupedMemberAlerts(f.user, sql)).find(row => row.alert.id === 'group-one').stableKeys.length, 2);
  await repo.enqueueSummary(f.user, f.owner, { alertId: 'group-one', stableKeys: ['first', 'second'], expiresAt: new Date(Date.now()+3_600_000).toISOString(), summaryDay: now.slice(0,10) });
  assert.deepEqual(Array.from(await readUnqueuedGroupedMemberAlerts(f.user, sql), row => row.alert.id), ['group-community']);
  await updateGroupedMemberInbox(f.user, 'mark_all_read', undefined, now, false, sql);
  await updateGroupedMemberInbox(f.user, 'archive', 'group-one', now, false, sql);
  const inbox = await readGroupedMemberInbox(f.user, sql);
  assert.equal(inbox.find(alert => alert.id === 'group-one').readAt, now);
  assert.equal(inbox.find(alert => alert.id === 'group-one').archivedAt, now);
  assert.equal(inbox.find(alert => alert.id === 'group-community').readAt, null);
  assert.equal((await readGroupedMemberInbox('another-member', sql))[0].readAt, null);
});
