const {test}=require("node:test");
const assert=require("node:assert/strict");
const {moduleFrom}=require("./astra-security-test-helpers.cjs");
const push=moduleFrom("src/lib/push-devices.ts");
function setup() {
  const calls=[], updates=[];
  const user={publicMetadata:{ monitoringScopes:["state:VA"], alertMode:"anything_notable",
    notificationPreferences:{push:{enabled:true},onSite:{enabled:true}} },
    privateMetadata:{pushDevices:[{enabled:true,deviceId:"own",expoPushToken:"ExpoPushToken[fixtureonly]"}]}};
  const state={paid:true,userId:"member",owned:true,accept:true,user,calls,updates};
  const users={getUser:async()=>user,updateUserMetadata:async(id,{privateMetadata})=>{
    assert.equal(id,state.userId);updates.push(privateMetadata);Object.assign(user.privateMetadata,privateMetadata);
  }};
  const handler=moduleFrom("src/app/api/v1/me/watch-check/route.ts",{
    "@clerk/nextjs/server":{auth:async()=>({userId:state.userId}),clerkClient:async()=>({users})},
    "@/lib/server-entitlements":{isServerPaidTier:async()=>state.paid},
    "@/lib/alert-queue/member-lease":{withMemberAlertLease:async(id,fn)=>({acquired:true,result:await fn(async()=>{})})},
    "@/lib/monitoring-scopes":{monitoringScopesFromPreferences:(_,areas)=>areas},
    "@/lib/notification-preferences":{normalizeNotificationPreferences:p=>p},
    "@/lib/push-devices":push,
    "@/lib/push-ownership":{ownedPushDevices:async(id,d)=>state.owned?d:[],sendOwnedExpoPushMessages:async(id,devices,msg)=>{
      assert.equal(id,"member");assert.equal(devices.length,1);assert.ok(user.privateMetadata.watchTestAt);
      calls.push(...msg);return {accepted:state.accept?1:0};
    }}
  });
  state.run=(action,deviceId="own",headers={},extra={})=>handler.POST(new Request("https://example.com/api/v1/me/watch-check",
    {method:"POST",headers:{Authorization:"Bearer test","Content-Type":"application/json",...headers},body:JSON.stringify({action,deviceId,...extra})}));
  return state;
}
test("watch check requires paid, signed in, mobile, active watch and ownership",async()=>{
  const f=setup();
  assert.equal((await f.run("test","own",{Origin:"https://example.com"})).status,403);
  assert.equal((await f.run("test","own",{}, {expoPushToken:"untrusted"})).status,400);
  assert.equal((await f.run("test","other")).status,409);
  f.owned=false;assert.equal((await f.run("test")).status,409);f.owned=true;
  f.user.privateMetadata.pushPreferenceProjection={status:"pending"};
  assert.equal((await f.run("test")).status,409);
  f.user.privateMetadata.pushPreferenceProjection={};
  f.user.publicMetadata.alertMode="specific_bottles";
  assert.equal((await f.run("phone")).status,409);
  f.user.publicMetadata.monitoringScopes=[];assert.equal((await f.run("inbox")).status,409);
  f.paid=false;assert.equal((await f.run("test")).status,403);
  f.userId=null;assert.equal((await f.run("test")).status,401);
  assert.equal(f.updates.length+f.calls.length,0);
});
test("channel confirmations never send notifications or rewrite alert preferences",async()=>{
  const f=setup(),before=JSON.stringify(f.user.publicMetadata);
  assert.equal((await f.run("inbox")).status,200);
  assert.equal(f.updates[0].watchDelivery,"inbox");
  assert.ok(!f.updates[0].activation.phone_registered);
  assert.equal((await f.run("phone")).status,200);
  assert.ok(f.updates[1].activation.phone_registered);
  assert.equal(f.updates[1].activation.watch_confirmed,f.updates[0].activation.watch_confirmed);
  assert.equal(JSON.stringify(f.user.publicMetadata),before);
  assert.equal(f.calls.length,0);
  f.user.publicMetadata.notificationPreferences.onSite.enabled=false;
  assert.equal((await f.run("inbox")).status,409);
});
test("one opt-in test, no automatic replay and no inventory identifiers on the wire",async()=>{
  const f=setup();
  assert.equal((await f.run("test")).status,200);
  assert.equal((await f.run("test")).status,429);
  assert.equal(f.calls.length,1);
  assert.equal(f.updates[0].activation,undefined);
  await push.sendExpoPushMessages(f.calls,async(_,req)=>{
    const [msg]=JSON.parse(req.body);
    assert.deepEqual(msg.data,{screen:"watch-test"});
    assert.match(msg.title,/test/i);assert.equal(msg.to,"ExpoPushToken[fixtureonly]");
    assert.equal(msg.dedupeKey,undefined);
    return Response.json({data:[{status:"ok",id:"mock-ticket"}]});
  });
  const bad=setup();bad.accept=false;
  assert.equal((await bad.run("test")).status,503);assert.equal((await bad.run("test")).status,429);
});
