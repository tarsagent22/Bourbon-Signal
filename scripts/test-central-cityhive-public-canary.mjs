import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import * as classificationModule from '../src/lib/drop-classification.ts';
import * as evidenceModule from '../src/lib/public-drop-evidence.ts';
import * as coverageModule from '../src/lib/coverage-model.ts';
import * as contractModule from '../src/lib/site-engine-contract.ts';
import * as knownStoresModule from '../src/lib/coverage-known-stores.ts';
import * as receiptModule from '../src/lib/nationwide-pilot-receipt.ts';
import * as harness from '../apps/mobile/src/astra-test-harness.ts';
import {isCentralCityHiveInventory} from '../engine/src/central-cityhive-policy.mjs';
import {isCentralCityHiveCanaryOnSiteSignal} from '../engine/src/central-cityhive-policy.mjs';
import {isDelawareEcwidCanaryPreview} from '../engine/src/delaware-ecwid-canary-preview-policy.mjs';
import {isNorthDakotaGroceryCanaryPreview} from '../engine/src/north-dakota-retail-policy.mjs';
const {classifyPublicDrop,getDropClassificationIndex}=classificationModule.default||classificationModule;
const {normalizePublicDropEvidenceInput,isPublicDropFeedEligible,isCurrentInventoryEvidence}=evidenceModule.default||evidenceModule;
const {buildCoverageContract}=coverageModule.default||coverageModule;
const {normalizeDropForSite}=contractModule.default||contractModule;
const {loadWithMocks}=harness.default||harness;
const state=process.argv.find(value=>value.startsWith('--state='))?.slice(8);
assert.ok(['WI','OK','RI','MN','KS','AR','MO','MD','DE','ND'].includes(state),'Use a reviewed CityHive canary state');
const read=async file=>JSON.parse(await readFile(file,'utf8'));
const root=`engine/out/canary/${state}/site`,clock=new Date().toISOString();
const partition=await read(root+`/states/${state}/drops.json`),stats=await read(root+'/stats.json');
const lifecycle=await read(root+'/lifecycle-preview.json'),locations=(await read(root+'/locations.json')).locations;
const index=getDropClassificationIndex((await read('src/data/drop-feed-classification.generated.json')).records);
const classified=partition.drops.map(row=>normalizePublicDropEvidenceInput(classifyPublicDrop(normalizeDropForSite(row),index)));
const accepted=classified.filter(row=>isPublicDropFeedEligible(row)&&isCurrentInventoryEvidence(row,clock));
assert.ok(accepted.length>0,'Actual current app-eligible rows must survive the canary customer policy');
const exactInventory=row=>isCentralCityHiveInventory(row)||(state==='ND'&&isNorthDakotaGroceryCanaryPreview(row));
const acceptsCanaryRow=row=>state==='DE'
  ? isCentralCityHiveCanaryOnSiteSignal(row)||isDelawareEcwidCanaryPreview(row)
  : exactInventory(row);
assert.ok(accepted.every(row=>acceptsCanaryRow(row)&&row.previewOnly&&row.eligibleForOnSite
  &&row.canAlertAsInventory===false&&row.canAlertAsWatch===false&&row.eligibleForDelivery===false
  &&row.eligibleForEmail===false&&row.eligibleForSms===false
  &&(row.quantity===0||(state==='DE'&&row.quantity==null&&isDelawareEcwidCanaryPreview(row)))&&row.quantityIsExact===false));
const reviewedExamples=state==='ND'?[accepted.find(row=>isCentralCityHiveInventory(row)),
  accepted.find(row=>isNorthDakotaGroceryCanaryPreview(row))]:[accepted[0]];
for(const binary of reviewedExamples){
  assert.ok(binary,'Expected a current row for each reviewed inventory source family');
  for(const mutation of [{storeId:'unreviewed'},{productId:'unreviewed'},{quantity:1},{quantityIsExact:true},
    {storeAddress:'999 Other Street'},{sourceStale:true}])assert.equal(acceptsCanaryRow({...binary,...mutation}),false);
  const original=partition.drops.find(row=>row.id===binary.id);
  for(const mutation of [{canAlertAsInventory:true},{can_alert_as_inventory:true},{canAlertAsWatch:true},{alertable:true},
    {eligibleForDelivery:true},{eligibleForEmail:true},{eligibleForSms:true},{eligibleForWatch:true},{eligibleForOnSite:false}]){
    const changed=normalizePublicDropEvidenceInput(classifyPublicDrop(normalizeDropForSite({...original,...mutation}),index));
    assert.equal(isPublicDropFeedEligible(changed),false,`Canary customer policy accepted ${JSON.stringify(mutation)}`);
  }
}
const coverage=buildCoverageContract({lifecycle,stateRows:stats.stateCoverage.states,locations,
  stores:(await read(root+'/stores.json')).stores,drops:classified,degradedStates:[],generatedAt:stats.generatedAt,asOf:clock,healthLimited:false})
  .states.find(row=>row.code===state);
assert.equal(coverage?.capabilities.currentBottleAvailability,true);assert.equal(coverage?.capabilities.restockAlerts,false);
assert.ok(coverage.scope.searchableStores>0);assert.equal(coverage.scope.inventoryMonitoredStores,new Set(accepted.map(row=>row.storeId)).size);
// Authored public Coverage and Finder services execute with only snapshot/cache
// infrastructure replaced. This is local fixture evidence, not a live UI claim.
const payloads=Object.fromEntries(await Promise.all(['stats','locations','stores','drops'].map(async name=>[name,await read(root+'/'+name+'.json')])));
const coverageService=loadWithMocks('src/lib/coverage-server.ts',{
  'server-only':{},'@/config/stateLifecycle':{STATE_LIFECYCLE_CONFIG:lifecycle},'@/config/mississippi-known-stores.json':{stores:[]},
  '@/lib/coverage-model':coverageModule.default||coverageModule,'@/lib/coverage-known-stores':knownStoresModule.default||knownStoresModule,
  '@/lib/retailer-signal-feed':{retailerSubmissionToFeedCard:()=>null},'@/lib/retailer-public-submissions':{readCachedPublicRetailerSubmissions:async()=>[]},
  '@/lib/public-drop-evidence':evidenceModule.default||evidenceModule,'@/lib/drop-classification':classificationModule.default||classificationModule,
  '@/data/drop-feed-classification.generated.json':await read('src/data/drop-feed-classification.generated.json'),
  './nationwide-pilot-receipt':receiptModule.default||receiptModule,
  '@/lib/source-lane-runtime':{prepareRuntimeSourceDropOverlay: async () => async rows=>({drops:rows,version:'isolated-canary-fixture'})},
  '@/lib/site-engine-contract':{normalizeDropForSite,readSiteExportResults:async names=>names.map(name=>({payload:payloads[name],source:'remote-snapshot',snapshotId:'isolated-canary-fixture'}))},
});
const coverageRoute=loadWithMocks('src/app/api/coverage/route.ts',{
  'next/server':{NextResponse:Response},'@/lib/coverage-server':coverageService,'@/lib/nationwide-pilot-receipt':receiptModule.default||receiptModule,
});
const publicContract=await(await coverageRoute.GET(new Request('https://fixture.test/api/coverage'))).json();
assert.equal(publicContract.states.find(row=>row.code===state).freshness.currentInventoryStores,coverage.scope.inventoryMonitoredStores);
const stateLocations=locations.filter(row=>row.state===state);
// MN exposes a sixteen-store search cohort but only seven rotating live
// observations per run. Exercise one current exact-store target in this
// bounded fixture route; the full candidate roster remains checked below.
if(state==='MN')assert.equal(new Set(stateLocations.map(row=>row.id)).size,16,'MN retains all sixteen reviewed searchable premises');
const candidateLocations=state==='MN'
  ? [stateLocations.find(row=>row.hasSignals&&/stillwater/i.test(row.name))||stateLocations.find(row=>row.hasSignals)].filter(Boolean)
  : stateLocations;
const selectable=loadWithMocks('src/lib/sighting-store-directory.ts',{
  'next/cache':{unstable_cache:fn=>fn},'./approved-catalog-service':{listApprovedLocations:async()=>[]},
  './site-engine-contract':{readSiteExportResults:async()=>[{payload:{stores:candidateLocations}}],readBundledSiteExport:()=>null},
});
const directory=await selectable.readSightingStoreDirectory();
const contractHelpers=contractModule.default||contractModule;
const storeRoute=loadWithMocks('src/app/api/stores/route.ts',{
  '@/lib/sighting-store-directory':{readSightingStoreDirectory:async()=>directory,SIGHTING_STORE_DIRECTORY_VERSION:'isolated-canary-fixture'},
  '@/lib/site-engine-contract':{readSiteExport:async name=>payloads[name],siteExportHeaders:()=>({}),listStates:contractHelpers.listStates,normalizeStoreForSite:contractHelpers.normalizeStoreForSite},
});
const locationRoute=loadWithMocks('src/app/api/locations/route.ts',{
  '@/lib/site-engine-contract':{readSiteExport:async name=>payloads[name],readBundledSiteExport:()=>null,siteExportHeaders:()=>({}),
    listStates:contractHelpers.listStates,normalizeStoreForSite:contractHelpers.normalizeStoreForSite,normalizeDropForSite},
});
for(const location of candidateLocations){
  const searched=await coverageRoute.POST(new Request('https://fixture.test/api/coverage',{method:'POST',body:JSON.stringify({state,query:location.name})}));
  assert.equal(searched.status,200);const search=await searched.json();
  const expectedStoreStatus=['MN','AR','MO','MD'].includes(state)&&!location.hasSignals?'known-expansion-candidate':'actively-monitored';
  assert.ok(search.results.some(row=>row.kind==='store'&&row.storeId===location.id&&row.status===expectedStoreStatus),JSON.stringify(search.results));
  assert.ok(directory.some(row=>row.state===state&&row.id===location.id));
  for(const route of [storeRoute,locationRoute]){
    const response=await route.GET(new Request('https://fixture.test/api/stores?state='+state+'&limit=1000'));
    assert.equal(response.status,200);const result=await response.json();
    assert.ok(result.stores.some(row=>row.id===location.id),location.id);
  }
}
const proof={state,evaluatedAt:clock,scope:'local_customer_projection_of_workflow_canary_not_live_preview',
  rawRows:partition.drops.length,publicCurrentRows:accepted.length,publicCurrentStores:coverage.scope.inventoryMonitoredStores,
  searchableStores:coverage.scope.searchableStores,allDeliveryDisabled:true,binaryQuantityRemainsZero:true,
  actualCoverageAndFinderServicesUnderFixture:true,liveAuthenticatedUiExercised:false};
await writeFile(`engine/out/canary/${state}/public-projection.json`,JSON.stringify(proof,null,2)+'\n');console.log(JSON.stringify(proof));
