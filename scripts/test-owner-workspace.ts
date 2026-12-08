import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { CoverageRequestRepository } from '../src/lib/coverage-request-repository';
import { inspectCoverageRequestStoreAliasPayload } from '../src/lib/coverage-location-aliases';
import { validatePriceReview } from '../src/lib/collection-price-review';
import { collectionValueForMember } from '../src/lib/collection-value';
import { collectionPricingHealth } from '../src/lib/collection-pricing-health';

async function main(){
const now = new Date('2026-10-05T12:00:00Z');
const reference = { bottleId:'test-bottle', names:['Test Bourbon 750 ml'], msrp:{amount:50,date:'2026-01-01',source:'https://producer.example/750ml',label:'Producer MSRP · 750 ml'}, secondary:{low:1,high:1,date:'2026-10-01',source:'https://sale.example/1',label:'Same release and size, excluding fees',evidenceKind:'completed_sales' as const,observations:[90,100,110,105,95,10000].map((amount,i)=>({amount,date:'2026-10-01',source:`https://sale.example/${i}`}))}};
const original = JSON.stringify(reference);
const reviewed = validatePriceReview(reference,now);
assert.equal(JSON.stringify(reference),original,'review validation does not mutate its caller');
assert.ok(reviewed.secondary!.high < 120,'extreme sale outlier is excluded');
assert.equal(reviewed.secondary!.confidence,'medium');
for(const invalid of [
 {...reference, names:['a','b']},
 {...reference, msrp:{...reference.msrp,date:'2026-02-30'}},
 {...reference, msrp:{...reference.msrp,date:'2027-01-01'}},
 {...reference, msrp:{...reference.msrp,source:'https://secret:password@producer.example'}},
 {...reference, secondary:{...reference.secondary,observations:reference.secondary.observations.slice(0,2)}},
 {...reference, secondary:{...reference.secondary,observations:reference.secondary.observations.map(o=>({...o,source:'https://sale.example/same'}))}},
 {...reference, secondary:{...reference.secondary,observations:reference.secondary.observations.map(o=>({...o,date:'2025-01-01'}))}},
]) assert.throws(()=>validatePriceReview(invalid,now));
const holding={bottleId:'test-bottle',bottleName:'Test Bourbon 750 ml',sealedQuantity:2,openedQuantity:1};
const expired=collectionValueForMember(true,[holding],new Date('2027-02-01'),[{...reviewed,reviewedAt:'2026-10-05'}])!;
assert.equal(expired.secondary.low,null,'secondary expires independently of MSRP');
assert.equal(expired.msrp.total,150);
assert.equal(collectionPricingHealth([reviewed],10,new Date('2027-02-01')).expiredSecondary,1);

const db=new PGlite();
await db.exec(readFileSync('src/lib/coverage-request-schema.sql','utf8'));
await db.exec(readFileSync('src/lib/owner-workspace-schema.sql','utf8'));
const adapter={query:async(text:string,params?:unknown[])=>(await db.query(text,params)).rows,transaction:async(fn:any)=>db.transaction(async(tx:any)=>Promise.all(fn({query:async(text:string,params?:unknown[])=>(await tx.query(text,params)).rows})))};
const repository=new CoverageRequestRepository(adapter);
const target={targetType:'city' as const,stateCode:'NC',areaKey:'raleigh',areaLabel:'Raleigh',storeId:null,storeName:null,storeAddress:null,canonicalTargetKey:'city:NC:raleigh',notificationEnabled:false,baselineCoverageFingerprint:'test-coverage-v1'};
const request=await repository.upsertForUser('user_member',target,now.toISOString());
assert.equal((await repository.listForUser('user_other')).length,0);
const reviewInput = {actorId:'owner',internalNote:'Private investigation note',memberUpdate:'We are reviewing local stores.',priority:'high' as const};
const firstUpdate = await repository.updateStatusForOwner(request.id,'on_radar','owner',now.toISOString(),reviewInput);
assert.deepEqual(firstUpdate?.memberUpdateRecipients,[{requestId:request.id,userId:'user_member'}]);
const review=(await db.query<{internal_note:string;member_update:string}>('SELECT * FROM coverage_request_reviews')).rows[0];
assert.equal(review.internal_note,'Private investigation note');
assert.equal(review.member_update,'We are reviewing local stores.');
assert.equal((await db.query('SELECT * FROM owner_workspace_audit')).rows.length,1);
await assert.rejects(()=>repository.updateStatusForOwner(request.id,'closed','chandlertodd22@gmail.com',now.toISOString(),{actorId:'owner',internalNote:'bad',memberUpdate:'bad',priority:'invalid' as any}));
assert.equal((await repository.listForUser('user_member'))[0].status,'on_radar','note failure rolls back status and queue changes');
assert.equal((await db.query('SELECT * FROM owner_workspace_audit')).rows.length,1,'failed review has no success audit');
const matching = await repository.upsertForUser('user_other',target,now.toISOString());
const unrelated = await repository.upsertForUser('user_third',{...target,baselineCoverageFingerprint:'different'},now.toISOString());
const repeated = await repository.updateStatusForOwner(request.id,'on_radar','owner','2026-10-06T12:00:00Z',{...reviewInput,applyToMatchingRequests:true});
assert.deepEqual(repeated?.memberUpdateRecipients,[{requestId:matching.id,userId:'user_other'}]);
assert.equal(repeated?.matchingRequestsUpdated,1);
const reviewedRows = (await db.query<{request_id:string;internal_note:string;updated_at:Date}>('SELECT request_id,internal_note,updated_at FROM coverage_request_reviews ORDER BY request_id')).rows;
assert.equal(reviewedRows.find(row=>row.request_id===request.id)?.updated_at.toISOString(),now.toISOString());
assert.equal(reviewedRows.find(row=>row.request_id===matching.id)?.internal_note,'');
assert.equal((await repository.listForUser('user_third'))[0].status,'requested');
assert.equal(reviewedRows.some(row=>row.request_id===unrelated.id),false);
const retried = await repository.updateStatusForOwner(request.id,'on_radar','owner','2026-10-07T12:00:00Z',{...reviewInput,applyToMatchingRequests:true});
assert.deepEqual(retried?.memberUpdateRecipients,[]);
const publishedAudits = await db.query<{target_id:string}>(`SELECT audit.target_id FROM owner_workspace_audit audit
  JOIN coverage_request_reviews review ON review.request_id=audit.target_id
  WHERE audit.details->'memberUpdatePublishedAt'=to_jsonb(EXTRACT(EPOCH FROM review.updated_at))`);
assert.deepEqual(publishedAudits.rows.map(row => row.target_id).sort(),[request.id,matching.id].sort());
await db.query('DELETE FROM coverage_requests WHERE id IN ($1,$2)',[request.id,matching.id]);
assert.equal((await db.query('SELECT * FROM coverage_request_reviews')).rows.length,0,'account deletion can cascade request notes');
const typedNavarre = {targetType:'store',stateCode:'FL',manualCity:'Navarre',manualStoreName:'ABC Liqours'};
const alias = inspectCoverageRequestStoreAliasPayload(typedNavarre);
assert.equal(alias.status,'matched');
assert.equal(inspectCoverageRequestStoreAliasPayload({...typedNavarre,manualCity:'Pensacola'}).status,'unmatched');
assert.equal(inspectCoverageRequestStoreAliasPayload({...typedNavarre,manualAddress:'100 Other Avenue'}).status,'conflict');
const legacyTarget = {...target,targetType:'store' as const,stateCode:'FL',areaLabel:'Navarre',areaKey:'navarre',storeName:'ABC Liqours',canonicalTargetKey:'store:FL:manual:navarre:abc-liqours'};
const firstNavarre = await repository.upsertForUser('user_navarre',legacyTarget);
const repeatNavarre = await repository.upsertForUser('user_navarre',{
  ...legacyTarget,storeId:alias.alias.storeId,storeName:'ABC #203 - Navarre',
  canonicalTargetKey:'store:FL:abc-fine-wine-spirits-203',legacyCanonicalTargetKeys:alias.alias.legacyCanonicalTargetKeys,
});
assert.equal(repeatNavarre.id,firstNavarre.id);
assert.equal((await repository.listForUser('user_navarre')).length,1);
await db.close();
console.log('Owner workspace: pricing evidence/outliers/freshness, durable atomic review and account isolation passed.');

}
void main().catch(e=>{console.error(e);process.exitCode=1;});
