import {readFile,mkdir} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import wiManifest from '../../data/state-integration/WI.json' with {type:'json'};
import okManifest from '../../data/state-integration/OK.json' with {type:'json'};
import riManifest from '../../data/state-integration/RI.json' with {type:'json'};
import ksManifest from '../../data/state-integration/KS.json' with {type:'json'};
import arManifest from '../../data/state-integration/AR.json' with {type:'json'};
import moManifest from '../../data/state-integration/MO.json' with {type:'json'};
import mdManifest from '../../data/state-integration/MD.json' with {type:'json'};
import deManifest from '../../data/state-integration/DE.json' with {type:'json'};
import {collectDelawareEcwidResearch,delawareEcwidResearchSource,isDelawareEcwidShadowPickup} from '../research-delaware-ecwid.mjs';
import {STATE_LIFECYCLE_CONFIG} from '../state-lifecycle.mjs';
import {validateImmutablePromotionEvidence,evaluateStateControl} from '../reliability-policy.mjs';
import {collectionSignal,writeCollectionFile} from '../core/collection-context.mjs';
import {fetchReviewedCityHiveText as fetchProductionText,validateCityHiveIncidentJournal as validateJournal,persistCityHiveIncidentJournal as persistJournal} from './central-cityhive-transport.mjs';
import {sourceErrorForHttp} from '../sources/source-error.mjs';
import {createSourceAdapter} from '../sources/source-adapter.mjs';
import {runSourceAdapters} from '../sources/source-runner.mjs';
import {summarizeSourceResult} from '../sources/source-result.mjs';
import {collectCentralCityHiveExpansion,centralCityHiveLibraryTier} from './central-cityhive-expansion.mjs';
import {CENTRAL_CITYHIVE_PRODUCTION_SOURCES,CENTRAL_CITYHIVE_PRODUCTION_COHORTS} from './central-cityhive-premises.mjs';
import {isCentralCityHiveProductionOnSiteSignal} from '../central-cityhive-policy.mjs';
import {CENTRAL_CITYHIVE_PRODUCTION_STATES,CENTRAL_CITYHIVE_PRODUCTION_BUDGETS,centralCityHiveProductionCohortKey,centralCityHiveProductionRuntimeId} from '../central-cityhive-production-config.mjs';

export const CENTRAL_CITYHIVE_CACHE_MAX_AGE_MS=30*60_000;
const manifests={WI:wiManifest,OK:okManifest,RI:riManifest,KS:ksManifest,AR:arManifest,MO:moManifest,MD:mdManifest,DE:deManifest},DAY=86_400_000,DENIALS=new Set([401,403,429,435]);
const sha=value=>createHash('sha256').update(value).digest('hex');
export function centralCityHiveSourceConfigHash(state,manifest=manifests[state]){
  if(!CENTRAL_CITYHIVE_PRODUCTION_STATES.includes(state)||!manifest)throw new Error('Unreviewed production CityHive state');
  return sha(JSON.stringify(Object.fromEntries(['lifecycle','collector','storeIdentity','sourceSemantics','customerPaths'].map(key=>[key,manifest[key]]))));
}
export function centralCityHiveProductionAllowed(state,config=STATE_LIFECYCLE_CONFIG,{manifest=manifests[state],env=process.env}={}){
  const entry=config?.states?.[state],evidence=entry?.promotionEvidence;
  const policy={...config?.reliabilityPolicy?.promotionPolicy,minShadowRuns:Math.max(3,Number(config?.reliabilityPolicy?.promotionPolicy?.minShadowRuns)||3),minCanaryRuns:Math.max(2,Number(config?.reliabilityPolicy?.promotionPolicy?.minCanaryRuns)||2)};
  return Boolean(CENTRAL_CITYHIVE_PRODUCTION_STATES.includes(state)&&config?.activeStates?.includes(state)
    &&entry?.publicStatus==='active'&&entry.promotionStage==='active'&&entry.inventoryAlertable===false&&entry.watchAlertable===false
    &&manifest?.state===state&&manifest.lifecycle?.publicStatus==='active'&&manifest.lifecycle.refinementLevel==='store'
    &&manifest.sourceSemantics?.inventoryAlertable===false&&manifest.sourceSemantics.watchAlertable===false
    &&manifest.collector?.cohortSha256===centralCityHiveProductionCohortKey(state)
    &&manifest.collector.cohortSha256===CENTRAL_CITYHIVE_PRODUCTION_COHORTS[state]
    &&JSON.stringify(manifest.collector.sourceIds)===JSON.stringify(state==='DE'
      ?[centralCityHiveProductionRuntimeId(state),'de:ecwid-pickup']:[centralCityHiveProductionRuntimeId(state)])
    &&Number(evidence?.shadowRuns)>=policy.minShadowRuns&&Number(evidence?.canaryRuns)>=policy.minCanaryRuns
    &&Number.isFinite(Date.parse(evidence?.verifiedAt||''))
    &&evidence.verticalSliceManifest===`engine/data/state-integration/${state}.json`&&evidence.fixtureContract===`engine/data/state-fixtures/${state}.json`
    &&evaluateStateControl(state,env).collect&&evaluateStateControl(state,env).publishCandidate
    &&validateImmutablePromotionEvidence(state,evidence,policy)
    &&evidence.immutableEvidence.provenance.repository==='tarsagent22/Bourbon-Signal'
    &&JSON.stringify(manifest.evidence?.immutablePromotionEvidence)===JSON.stringify(evidence.immutableEvidence)
    &&evidence.immutableEvidence.sourceConfigHash===centralCityHiveSourceConfigHash(state,manifest));
}
async function strictJson(file){try{const value=JSON.parse(await readFile(file,'utf8'));if(!value||typeof value!=='object'||Array.isArray(value))throw Error('State is not an object');return value;}catch(error){if(error.code==='ENOENT')return null;throw error;}}
function completeCohort(metadata,state){
  const sources=CENTRAL_CITYHIVE_PRODUCTION_SOURCES.filter(source=>source.state===state),ids=sources.map(source=>source.storeId);
  const complete=metadata?.complete===true&&JSON.stringify(metadata.selectedStores)===JSON.stringify(ids)
    &&metadata.verifiedPremises?.length===ids.length&&ids.every(id=>metadata.verifiedPremises.includes(id))
    &&metadata.requests?.length>=sources.length&&metadata.requests.length<=CENTRAL_CITYHIVE_PRODUCTION_BUDGETS[state].maxRequests
    &&metadata.requests.every(row=>row.ok===true&&row.status===200);
  if(!complete)return false;
  if(!['RI','KS','AR','MO','MD','DE'].includes(state))return sources.every(source=>metadata.requests.some(row=>row.url===source.categoryUrl));
  const expectedRequestCount=state==='DE'?CENTRAL_CITYHIVE_PRODUCTION_BUDGETS[state].maxRequests-2:CENTRAL_CITYHIVE_PRODUCTION_BUDGETS[state].maxRequests;
  if(metadata.requests.length!==expectedRequestCount
    ||new Set(metadata.requests.map(row=>row.url)).size!==metadata.requests.length)return false;
  return sources.every(source => {
    const requests = metadata.requests.filter(row => row.sourceId === source.id);
    const priorityTerms=Array.isArray(source.prioritySearchTerms)&&source.prioritySearchTerms.length
      ?source.prioritySearchTerms:[source.prioritySearchTerm||'barrel proof'];
    if(requests.length!==priorityTerms.length+1)return false;
    const terms = requests.map(row => {
      const url = URL.parse(row.url);
      if (url?.origin !== source.baseUrl || url.pathname !== '/shop/' || url.hash || url.username || url.password
        || [...url.searchParams].length !== 2 || url.searchParams.get('merchant-id') !== source.merchantId
        || !url.searchParams.get('ch-query')?.trim() || url.searchParams.get('ch-query').length>120) return null;
      return url.searchParams.get('ch-query');
    });
    return terms.every(Boolean)&&priorityTerms.every(term=>terms.includes(term))
      &&(state!=='MD'||(requests.length===2&&new Set(terms).size===2));
  });
}
const silent=row=>({...row,canAlertAsInventory:false,canAlertAsWatch:false,alertable:false,
  eligibleForOnSite:true,eligibleForDropFeed:true,eligibleForWatch:false,eligibleForDelivery:false,eligibleForEmail:false,eligibleForSms:false});
function currentRows(rows,bible,nowMs){return rows.filter(row=>isCentralCityHiveProductionOnSiteSignal(row,{nowMs})).flatMap(row=>{
  const tier=centralCityHiveLibraryTier(row,bible);return['limited','allocated','unicorn'].includes(tier)?[silent({...row,tier})]:[];
});}
function cacheMatches(cache,state,nowMs){
  const age=nowMs-Date.parse(cache?.generatedAt||'');
  return cache?.schemaVersion===1&&cache.state===state&&cache.cohortKey===centralCityHiveProductionCohortKey(state)
    &&Number.isFinite(age)&&age>=0&&age<=CENTRAL_CITYHIVE_CACHE_MAX_AGE_MS&&completeCohort(cache.metadata,state)
    &&Array.isArray(cache.signals)&&cache.signals.every(row=>row.state===state&&isCentralCityHiveProductionOnSiteSignal(row,{nowMs})
      &&nowMs-Date.parse(row.observedAt)<=CENTRAL_CITYHIVE_CACHE_MAX_AGE_MS);
}

export async function collectCentralCityHiveProductionSource(config,bible,{lifecycleConfig=STATE_LIFECYCLE_CONFIG,promotionManifest,
  env=process.env,fetchText=fetchProductionText,cacheDir=path.resolve('out/cache/central-cityhive-production'),
  incidentDir=path.resolve('out/source-incidents/central-cityhive'),signal,nowMs=Date.now(),sleep,cursorDir,
  forceLive=process.env.BOURBON_SIGNAL_FORCE_SOURCE_RUN==='1',timeoutMs,persistIncidentJournal=persistJournal,onRequest=()=>{}}={}){
  const state=config?.id;
  if(!CENTRAL_CITYHIVE_PRODUCTION_STATES.includes(state))throw Error('Unreviewed production CityHive state');
  if(!centralCityHiveProductionAllowed(state,lifecycleConfig,{manifest:promotionManifest||manifests[state],env}))return{
    signals:[],roadblocks:[],metadata:{complete:false,blockedByPromotion:true},accounting:{requestCount:0,bytes:0,elapsedMs:0,completeSnapshot:false}};
  const inherited=collectionSignal(signal);inherited?.throwIfAborted();
  const incidentFile=path.join(incidentDir,state+'.json'),cacheFile=path.join(cacheDir,state+'.json');
  let journal=validateJournal(await strictJson(incidentFile),state);
  if(journal.inFlight)throw Object.assign(Error('Unresolved prior CityHive observation; review the incident journal before another request'),{code:'CITYHIVE_UNRESOLVED_ATTEMPT'});
  const denied=Object.values(journal.hosts).find(entry=>Date.parse(entry.nextAllowedAt)>nowMs);
  if(denied)throw sourceErrorForHttp(denied.httpStatus,'CityHive host remains in durable denial cooldown',{details:{requestCount:0,nextAllowedAt:denied.nextAllowedAt,incidentPersisted:true}});
  await persistIncidentJournal(incidentFile,journal);
  const cached=await strictJson(cacheFile);
  inherited?.throwIfAborted();
  if(!forceLive&&cacheMatches(cached,state,nowMs)){inherited?.throwIfAborted();return{signals:currentRows(cached.signals,bible,nowMs),roadblocks:[],
    metadata:{...cached.metadata,cacheReused:true,sourceObservedAt:cached.generatedAt},accounting:{requestCount:0,bytes:0,elapsedMs:0,completeSnapshot:true}};}
  const max=CENTRAL_CITYHIVE_PRODUCTION_BUDGETS[state].sourceMs,budget=Number.isFinite(timeoutMs)&&timeoutMs>0?Math.min(timeoutMs,max):max;
  const deadline=AbortSignal.timeout(budget),bounded=inherited?AbortSignal.any([inherited,deadline]):deadline;
  journal={...journal,inFlight:{attemptId:randomUUID(),startedAt:new Date(nowMs).toISOString()}};
  // A failed denied-response write leaves this durable incident-only latch in
  // place. Another process cannot infer permission from an absent denial row.
  await persistIncidentJournal(incidentFile,journal);
  let lastDenied=null,denialPersisted=false,requestCount=0,bytes=0;const started=Date.now();
  const measured=async(url,options)=>{
    if (requestCount >= CENTRAL_CITYHIVE_PRODUCTION_BUDGETS[state].maxRequests) {
      throw Error('CityHive reached the reviewed request limit');
    }
    const observeDenial=async response=>{
    if(DENIALS.has(Number(response.status))){
      const at=Math.max(nowMs,Date.now()),retry=Math.max(0,Number(response.retryAfterSeconds)||0),host=new URL(url).hostname;
      lastDenied={status:Number(response.status),retry};
      const next={...journal,inFlight:null,hosts:{...journal.hosts,[host]:{httpStatus:lastDenied.status,lastAttemptAt:new Date(at).toISOString(),
        nextAllowedAt:new Date(Math.min(8_640_000_000_000_000,Math.max(Date.parse(journal.hosts[host]?.nextAllowedAt)||0,at+DAY,at+retry*1000))).toISOString()}}};
      try{await persistIncidentJournal(incidentFile,validateJournal(next,state));journal=next;denialPersisted=true;}
      catch(error){throw sourceErrorForHttp(lastDenied.status,'CityHive denial journal write failed; unresolved durable attempt blocks further HTTP',{cause:error,details:{incidentWriteFailed:true,incidentErrorCode:error.code||null,unresolvedAttempt:true,retryAfterSeconds:retry,requestCount}});}
      throw sourceErrorForHttp(lastDenied.status,'CityHive host denied the observation',{details:{incidentPersisted:true,retryAfterSeconds:retry,requestCount}});
    }
    };
    bounded.throwIfAborted();requestCount++;onRequest();
    const response=await fetchText(url,{...options,timeoutMs:CENTRAL_CITYHIVE_PRODUCTION_BUDGETS[state].requestTimeoutMs||options.timeoutMs,signal:bounded,onResponse:observeDenial});bytes+=Buffer.byteLength(response.text||'');
    await observeDenial(response);
    if(response.ok){const requested=new URL(url),final=new URL(response.url);requested.searchParams.sort();final.searchParams.sort();if(requested.href!==final.href)throw Error('CityHive source redirected or omitted its first-party final URL');}
    return response;
  };
  try{
    const result=await collectCentralCityHiveExpansion(config,bible,{fetchText:measured,observedAt:new Date(nowMs).toISOString(),nowMs,signal:bounded,sleep,cursorDir});
    bounded.throwIfAborted();if(!completeCohort(result.metadata,state))throw Error('Production CityHive collection did not verify its complete reviewed cohort');
    const cohort=centralCityHiveProductionCohortKey(state),rows=result.signals.map(row=>silent({...row,sourceRuntimeId:centralCityHiveProductionRuntimeId(state),
      sourceProductBinding:{...row.sourceProductBinding,productionOnSiteOnly:true,productionCohortSha256:cohort}}));
    const metadata={...result.metadata,recordsInspected:result.metadata.verifiedPremises.length,cohortKey:cohort,
      sourceObservedAt:new Date(nowMs).toISOString(),observation:'production_onsite_only',productionAlertDeliveryAllowed:false};
    await mkdir(cacheDir,{recursive:true});bounded.throwIfAborted();
    await writeCollectionFile(cacheFile,JSON.stringify({schemaVersion:1,state,cohortKey:cohort,generatedAt:metadata.sourceObservedAt,signals:rows,metadata},null,2),{signal:bounded});
    bounded.throwIfAborted();journal={...journal,inFlight:null};await persistIncidentJournal(incidentFile,journal);
    return{signals:currentRows(rows,bible,nowMs),roadblocks:[],metadata,accounting:{requestCount,bytes,elapsedMs:Date.now()-started,completeSnapshot:true}};
  }catch(error){
    if(!lastDenied){journal={...journal,inFlight:null};await persistIncidentJournal(incidentFile,journal);}
    if(lastDenied&&!error.status)throw sourceErrorForHttp(lastDenied.status,'CityHive denial preceded cancellation',{cause:error,details:{incidentPersisted:denialPersisted,requestCount}});
    throw error;
  }
}

export async function collectCentralCityHiveProductionState(config,bible,options={}){
  const state=config.id,id=centralCityHiveProductionRuntimeId(state),label=`${state} reviewed first-party pickup availability`,startedAt=new Date().toISOString();
  if(!centralCityHiveProductionAllowed(state,options.lifecycleConfig||STATE_LIFECYCLE_CONFIG,{manifest:options.promotionManifest||manifests[state],env:options.env||process.env}))return{
    state,label:config.label,startedAt,finishedAt:new Date().toISOString(),lastGoodAt:null,status:'not_promoted',stale:false,
    signals:[],sources:[],sourceResults:[],roadblocks:[],metadata:{blockedByPromotion:true,requestCount:0}};
  const budget=CENTRAL_CITYHIVE_PRODUCTION_BUDGETS[state].sourceMs;let requests=0;
  const run=await runSourceAdapters([createSourceAdapter({id,label,url:CENTRAL_CITYHIVE_PRODUCTION_SOURCES.find(source=>source.state===state).baseUrl,
    metadata:{stateId:state,lane:'promoted_cityhive_onsite'},execute:(_context,{signal})=>collectCentralCityHiveProductionSource(config,bible,{...options,...options.cityHiveSourceOptions,
      signal:collectionSignal(options.signal?AbortSignal.any([options.signal,signal]):signal),onRequest:()=>{requests++;}}),
    validate:value=>value?.metadata?.complete===true&&Array.isArray(value.signals)?true:'Incomplete reviewed CityHive cohort',recordCount:value=>value.metadata.verifiedPremises.length,
  })],{}, {...options.sourceRunnerOptions,previousResults:options.previousSourceResults,circuitBreaker:options.sourceCircuitBreaker,
    concurrency:1,perDomain:1,schedule:false,timeoutMs:Math.min(Number(options.sourceRunnerOptions?.timeoutMs)||budget,budget),maxAttempts:1});
  const source=run.results[0],value=source.ok?source.value:null;
  let ecwid=null,ecwidError=null;
  if(state==='DE'){try{
    // Banks has its own merchant, host and retry clock. CityHive's source
    // hold remains in force without suppressing this independent observation.
    const result=await collectDelawareEcwidResearch(delawareEcwidResearchSource('DE'),bible,{...options.ecwidOptions,
      clocksFile:options.ecwidOptions?.clocksFile ?? path.resolve('out/cache/central-cityhive-production/DE-ecwid-attempt.json'),
      cacheFile:options.ecwidOptions?.cacheFile ?? path.resolve('out/cache/central-cityhive-production/DE-ecwid.json'),
      // The shared production state directory is reused across runs. Raw HTML
      // captures are written by the isolated research workflow only.
      reportDirectory:null,allowPromotedProduction:true,env:options.env||process.env,signal:options.signal});
    ecwid=result;
  }catch(error){ecwidError=error;}}
  const finishedAt=new Date().toISOString();
  const extraRows=[];
  if(state==='DE'&&ecwid?.status==='useful')for(const row of ecwid.signals||[]){
    if(!isDelawareEcwidShadowPickup(row,{nowMs:Date.parse(row.observedAt)}))continue;
    const {shadowOnly:_shadowOnly,reportedQuantity:_reportedQuantity,...raw}=row.raw||{};
    const cohort=centralCityHiveProductionCohortKey('DE');
    extraRows.push({...row,sourceRuntimeId:'de:ecwid-pickup',raw:{...raw,productionOnSiteOnly:true},
      eligibleForOnSite:true,eligibleForDropFeed:true,eligibleForWatch:false,eligibleForDelivery:false,eligibleForEmail:false,eligibleForSms:false,
      sourceProductBinding:{...row.sourceProductBinding,productionOnSiteOnly:true,productionCohortSha256:cohort}});
  }
  const outputSignals=[...(value?.signals||[]),...extraRows];
  const ecwidComplete=ecwid?.metadata?.complete===true;
  const sourceObservedAt=[value?.metadata?.sourceObservedAt,ecwidComplete?ecwid.metadata.sourceObservedAt:null]
    .filter(clock=>Number.isFinite(Date.parse(clock))).sort().at(-1)??null;
  const stateStatus=source.ok
    ?(state==='DE'&&!ecwidComplete?(outputSignals.length?'partial_useful':'blocked'):(outputSignals.length?'useful':'monitored_no_current_inventory'))
    :(extraRows.length?'partial_useful':'blocked');
  return{state,label:config.label,tier:config.tier,strategy:config.strategy,cadence:config.cadence,startedAt,finishedAt,lastGoodAt:sourceObservedAt,
    status:stateStatus,stale:false,signals:outputSignals,
    sources:[{sourceRuntimeId:id,label,url:source.sourceUrl,ok:source.ok,status:source.error?.status||(source.ok?200:source.status),
      signalType:'retailer_store_inventory_result',matchedBottleCount:value?.signals.length||0,error:source.error?.message||null},
      ...(state==='DE'?[{sourceRuntimeId:'de:ecwid-pickup',label:'Banks Wines & Spirits Millville first-party pickup',
        url:'https://bankswinesandspirits.com/products/old-forester-bws-single-barrel-bourbon-barrel-strength-750ml',
        ok:ecwid?.metadata?.complete===true,status:ecwidError?.status||(ecwid?.metadata?.complete?200:ecwid?.metadata?.requests?.at(-1)?.status||0),
        signalType:'retailer_store_inventory_result',matchedBottleCount:extraRows.length,error:ecwidError?.message||null}]:[])],
    sourceResults:[{...summarizeSourceResult(source),lastGoodAt:value?.metadata.sourceObservedAt||null,alertable:false},...(state==='DE'?[{
      sourceId:'de:ecwid-pickup',sourceRuntimeId:'de:ecwid-pickup',label:'Banks Wines & Spirits Millville first-party pickup',
      ok:ecwidComplete,status:ecwidComplete?'success':ecwid?.status==='not_due'?'not_due':'failed',alertable:false,
      startedAt:ecwid?.startedAt||null,checkedAt:ecwid?.metadata?.sourceObservedAt||null,
      lastGoodAt:ecwidComplete?ecwid.metadata.sourceObservedAt:null,attemptCount:Number((ecwid?.metadata?.requests?.length||0)>0),
      recordCount:extraRows.length,
    }]:[])],sourceCircuitState:run.circuitState,
    roadblocks:[...(source.ok?[]:[{state,source:label,sourceRuntimeId:id,url:source.sourceUrl,status:source.error?.status||source.status,error:source.error?.message||'CityHive observation failed'}]),...(ecwid?.roadblocks||[]),...(ecwidError?[{state,source:'Banks Wines & Spirits Millville first-party pickup',sourceRuntimeId:'de:ecwid-pickup',status:ecwidError.status||0,error:ecwidError.message}]:[])],
    metadata:{cityhive:value?.metadata||null,ecwid:state==='DE'?ecwid?.metadata||{complete:false,error:ecwidError?.message||'not_due_or_unavailable'}:null,
      requestCount:(value?.accounting?.requestCount??requests)+(state==='DE'?(ecwid?.metadata?.requests?.length||0):0),allDeliveryDisabled:true}};
}
