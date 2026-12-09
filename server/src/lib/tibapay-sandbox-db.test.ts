import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {LifecycleSandbox,sandboxUrl} from "./tibapay-sandbox-db.js";
import type {Agreement,Event} from "./tibapay-lifecycle.js";
test("sandbox configuration rejects production, application database, remote and tunneled query URLs",()=>{
 const env={TIBAPAY_SANDBOX_DB_ENABLED:"true",TIBAPAY_SANDBOX_DATABASE_URL:"postgresql://sandbox@127.0.0.1:5432/tibapay_lifecycle_sandbox"};
 assert.equal(sandboxUrl(env),env.TIBAPAY_SANDBOX_DATABASE_URL);
 for(const bad of [{...env,NODE_ENV:"production"},{...env,TIBAPAY_SANDBOX_DB_ENABLED:"false"},{...env,DATABASE_URL:env.TIBAPAY_SANDBOX_DATABASE_URL},{...env,TIBAPAY_SANDBOX_DATABASE_URL:"postgresql://sandbox@db.example.com/tibapay_lifecycle_sandbox"},{...env,TIBAPAY_SANDBOX_DATABASE_URL:env.TIBAPAY_SANDBOX_DATABASE_URL+"?host=other"},{...env,TIBAPAY_SANDBOX_DATABASE_URL:"postgresql://sandbox@localhost/kuula"}])assert.throws(()=>sandboxUrl(bad));
});
test("PostgreSQL: concurrent reservations, durable history, exact retry and cross-facility provider uniqueness",{skip:process.env.TIBAPAY_SANDBOX_DB_ENABLED!=="true"},async()=>{
 const runId="sandbox_"+randomUUID(),ref=(s:string)=>runId+"_"+s,now=Date.now(),db=await LifecycleSandbox.connect();
 const agreement=(n:string):Agreement=>({id:ref("facility"+n),borrower:ref("borrower"+n),hospital:ref("hospital"),creditReviewer:ref("credit"),policy:"sandbox-only",documentHash:"a".repeat(64),principal:100000,installments:[{dueDate:new Date(now+86400000*30).toISOString(),amount:52000},{dueDate:new Date(now+86400000*60).toISOString(),amount:51000}],expiresAt:now+600000});
 const a=agreement("a"),b=agreement("b");
 const event=(id:string)=>({id:ref(id),at:now+1000});
 try{
   await db.createPool(runId,150000);
   const first=await db.createFacility(runId,a,now),second=await db.createFacility(runId,b,now);
   await db.process(runId,a.id,{...event("accept_a"),kind:"accept",borrower:a.borrower,hash:first.hash});
   await db.process(runId,b.id,{...event("accept_b"),kind:"accept",borrower:b.borrower,hash:second.hash});
   const candidates=[a,b];
   const attempts=await Promise.allSettled(candidates.map((x,i)=>db.process(runId,x.id,{...event("reserve_"+i),kind:"reserve",actor:ref("finance1")})));
   assert.equal(attempts.filter(x=>x.status==="fulfilled").length,1);
   const winner=candidates[attempts.findIndex(x=>x.status==="fulfilled")], loser=candidates.find(x=>x.id!==winner.id)!;
   assert.equal((await db.read(runId,winner.id)).pool.reserved,100000);
   await db.process(runId,winner.id,{...event("authorize"),kind:"authorize",actor:ref("finance2")});
   const dispatch:Event={...event("dispatch"),kind:"dispatch",reference:ref("provider")};
   await db.process(runId,winner.id,dispatch);
   assert.equal((await db.process(runId,winner.id,dispatch)).duplicate,true);
   await assert.rejects(db.process(runId,winner.id,{...dispatch,at:now+2000}));
   await db.process(runId,winner.id,{...event("failed"),kind:"payout_failed",reference:ref("provider"),amount:100000});
   await db.process(runId,loser.id,{...event("reserve_loser"),kind:"reserve",actor:ref("finance1")});
   await db.process(runId,loser.id,{...event("authorize_loser"),kind:"authorize",actor:ref("finance2")});
   await assert.rejects(db.process(runId,loser.id,{...event("duplicate_provider"),kind:"dispatch",reference:ref("provider")}));
   const before=await db.read(runId,loser.id);assert.equal(before.facility.phase,"authorized");assert.equal(before.pool.reserved,100000);assert.equal(before.history.length,3);
   await db.process(runId,loser.id,{...event("dispatch_loser"),kind:"dispatch",reference:ref("provider2")});
   await db.process(runId,loser.id,{...event("confirmed"),kind:"payout_confirmed",reference:ref("provider2"),amount:100000});
   await db.process(runId,loser.id,{...event("collection"),kind:"collection",reference:ref("receipt"),amount:60000});
   const reopened=await LifecycleSandbox.connect();
   try{const after=await reopened.read(runId,loser.id);assert.deepEqual(after.facility.paid,[52000,8000]);assert.equal(after.pool.disbursed,100000);assert.equal(after.version,"6");assert.equal(after.history.length,6);assert.equal(after.history.at(-1)?.outstanding_delta,-60000);const audit=await reopened.auditRun(runId);assert.equal(audit.verified,true);assert.equal(audit.facilities,2);assert.equal(audit.events,11);assert.deepEqual(audit.pool,after.pool);}finally{await reopened.close();}
 }finally{await db.close();}
});
