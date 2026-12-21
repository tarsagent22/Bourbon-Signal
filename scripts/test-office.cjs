const {test}=require('node:test');
const assert=require('node:assert/strict');
const {moduleFrom}=require('./astra-security-test-helpers.cjs');
const {PGlite}=require('@electric-sql/pglite');

test('office is pinned to one verified owner and isolates write conflicts',async()=>{
 const db=new PGlite();
 try{
  await db.exec("create table executive_office(singleton boolean primary key, owner_id text, summary jsonb, policy jsonb, pending jsonb, revision bigint)");
  const summary={updated:2,title:'Office',why:'Ready',held:false,attempts:0,finance:null,operations:null,campaign:null,changes:[],dashboard:'https://bourbon-signal-office.fixture.chatgpt.site'};
  const policy={focus:'auto',models:'on',pause:'off'};
  await db.query("insert into executive_office values(true,'owner',$1,$2,'{}',0)",[summary,policy]);
  let uid,verified=true,reads=0;
  const clerk={'@clerk/nextjs/server':{auth:async()=>({userId:uid}),clerkClient:async()=>({users:{getUser:async()=>({
   primaryEmailAddressId:'p',emailAddresses:[{id:'p',verification:{status:verified?'verified':'unverified'},emailAddress:uid==='other'?'other@example.org':'owner@example.org'}]})}})}};
  const access={isAdminEmail:e=>e==='owner@example.org'};
  const owner=moduleFrom('src/lib/owner-auth.ts',{...clerk,'../../shared/admin-access':access,'next/navigation':{},'next/server':{NextResponse:Response}});
  const stubs={...clerk,'@/lib/owner-auth':owner,'../../../../../shared/admin-access':access,'@/lib/owner-workspace':{coverageDatabase:()=>({query:async(sql,v)=>{reads++;return (await db.query(sql,v)).rows}})}};
  const api=moduleFrom('src/app/api/admin/executive-office/route.ts',stubs);
  const menu=moduleFrom('src/app/api/admin/access/route.ts',stubs);
  const update=(key='pause',value='on',revision=0,extra={})=>api.PATCH(new Request('https://example.org',{method:'PATCH',headers:{authorization:'Bearer fixture','content-type':'application/json',...extra},body:JSON.stringify({key,value,revision})}));
  assert.equal((await api.GET()).status,401);
  uid='other';assert.equal((await api.GET()).status,403);assert.equal((await update()).status,403);
  assert.equal((await (await menu.GET()).json()).office,false);
  uid='owner';verified=false;assert.equal((await api.GET()).status,403);assert.equal(reads,0);
  verified=true;uid='replacement';assert.equal((await api.GET()).status,403);
  assert.equal((await update()).status,409);assert.equal((await (await menu.GET()).json()).office,false);
  uid='owner';const result=await api.GET();assert.equal(result.status,200);
  assert.equal((await (await menu.GET()).json()).office,true);
  assert.equal(result.headers.get('cache-control'),'private, no-store');
  assert.deepEqual((await result.json()).policy,policy);
  assert.equal((await update('pause','on',0,{origin:'https://example.org'})).status,403);
  assert.equal((await update('publish')).status,400);
  assert.equal((await update('focus','send')).status,400);
  const write=await update();assert.equal(write.status,200);assert.deepEqual((await write.json()).pending,['pause']);
  assert.equal((await update()).status,409);
  assert.equal((await (await api.GET()).json()).policy.pause,'on');
  await db.exec("update executive_office set summary='{}'");assert.equal((await api.GET()).status,503);
 } finally {await db.close()}
})
