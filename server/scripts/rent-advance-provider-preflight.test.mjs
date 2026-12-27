import test from "node:test";
import assert from "node:assert/strict";
import { inspectProvider } from "./rent-advance-provider-preflight.mjs";
const env = {MARZPAY_API_KEY:"test-key",MARZPAY_API_SECRET:"test-secret",
 MARZPAY_WEBHOOK_SECRET:"test-hook",MARZPAY_WEBHOOK_SIGNATURE_SECRET:"test-signature",
 REAL_MONEY_ENABLED:"false",MARZPAY_ALLOW_QUERY_WEBHOOK_TOKEN:"false"};
const payload = {status:"success",metadata:{sandbox_mode:true},data:{account:{status:{account_status:"active",is_frozen:false},
 available_balance:{raw:987654321},currency:"UGX"}}};
const fake=(p=payload)=>async (url,opts)=>{
 assert.equal(url,"https://wallet.wearemarz.com/api/v1/balance?country=UG");
 assert.equal(opts.method,"GET");assert.equal(opts.redirect,"error");
 assert.match(opts.headers.Authorization,/^Basic /);
 return {ok:true,status:200,json:async()=>p};
};
test("read-only sandbox result never prints credentials, balance or implies paid settlement",async()=>{
 const r=await inspectProvider({app:"kuula",mode:"sandbox",env,fetcher:fake()});
 assert.equal(r.ok,true);assert.equal(r.moneyMoved,false);assert.equal(r.paymentVerified,false);
 const serialized=JSON.stringify(r);assert.doesNotMatch(serialized,/test-key|test-secret|987654321/);
});
test("unknown mode and arbitrary provider URLs block requests",async()=>{
 const fetcher=()=>{throw Error("must not call");};
 for(const params of [{mode:"live"},{env:{...env,MARZPAY_BASE_URL:"https://bad.invalid/api/v1"}},{env:{}},
  {env:{...env,MARZPAY_ALLOW_QUERY_WEBHOOK_TOKEN:"true"}}]){
  const r=await inspectProvider({app:"kuula",mode:"sandbox",env,fetcher,...params});
  assert.equal(r.ok,false);assert.notEqual(r.reason,"provider_request_or_response_failed");
 }
});
test("provider sandbox mode must be positively verified and match requested mode",async()=>{
 for(const p of [{...payload,metadata:{}},{...payload,metadata:{sandbox_mode:false}}]){
  assert.equal((await inspectProvider({app:"kuula",mode:"sandbox",env,fetcher:fake(p)})).ok,false);
 }
 const r=await inspectProvider({app:"tendlo",mode:"live-readonly",env:{...env,PROVIDERS_SIMULATE:"true"},
  fetcher:fake({...payload,metadata:{sandbox_mode:false}})});
 assert.equal(r.ok,true);assert.equal(r.flags.providersSimulate,true);assert.equal(r.paymentVerified,false);
});
test("frozen accounts, missing balances and unexpected currency fail closed",async()=>{
 for(const account of [{status:{account_status:"active",is_frozen:true},available_balance:{raw:0}},
   {status:{account_status:"active",is_frozen:false},available_balance:{raw:""}},
   {...payload.data.account,currency:"USD"}]){
  assert.equal((await inspectProvider({app:"kuula",mode:"sandbox",env,fetcher:fake({...payload,data:{account}})})).ok,false);
 }
});
test("HTTP rejection and network/parse errors expose only controlled status",async()=>{
 for(const fetcher of [async()=>({ok:false,status:401}),async()=>{throw Error("private token");}]){
  const r=await inspectProvider({app:"kuula",mode:"sandbox",env,fetcher});
  assert.equal(r.ok,false);assert.doesNotMatch(JSON.stringify(r),/private token/);
 }
});
