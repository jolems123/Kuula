import test from "node:test";
import assert from "node:assert/strict";
import {modelPricing} from "./rent-advance-pricing-proposal.mjs";
const example={monthlyRent:500000,months:12,landlordDiscountBps:1000,monthlyInterestBps:220,
 annualFundingCostBps:1500,collectionCostBps:300,payoutCost:5000,monthlyOperations:10000,tendloShareBps:3000};
test("pricing model charges interest only against outstanding actual advance",()=>{
 const r=modelPricing(example);
 assert.equal(r.actualPrincipal,5400000);assert.equal(r.interest,772200);assert.equal(r.totalTenantPayment,6172200);
 assert.equal(r.firstPayment,568800);assert.equal(r.lastPayment,459900);assert.equal(r.tenantServiceFee,0);
 assert.equal(r.schedule.at(-1).closing,0);assert.equal(r.approved,false);
 assert.equal(r.netBeforeTaxAndLoss,23284);assert.equal(r.tendloShare+r.kuulaShare,23284);
 assert.equal(r.schedule.reduce((s,m)=>s+m.principal,0),r.actualPrincipal);
 assert.ok(r.stressMissedFinalPayment<0);
});
test("rounding conserves principal across terms, never charges interest above assumed cap",()=>{
 for(const months of [3,6,12])for(const monthlyRent of [1,10231,500001,10000000]){
  const r=modelPricing({...example,months,monthlyRent,monthlyInterestBps:280});
  assert.equal(r.schedule.at(-1).closing,0);
  assert.equal(r.schedule.reduce((s,m)=>s+m.principal,0),r.actualPrincipal);
  for(const m of r.schedule)assert.ok(m.interest*10000<=m.opening*280);
 }
});
test("losses are not distributed, rates and unknown fields fail closed",()=>{
 const r=modelPricing({...example,monthlyInterestBps:0});
 assert.equal(r.tendloShare,0);assert.equal(r.kuulaShare,0);assert.ok(r.unallocatedLoss<0);
 for(const p of [{...example,monthlyInterestBps:281},{...example,monthlyInterestBps:-1},
  {...example,tenantServiceFee:10000},{...example,months:24},{...example,monthlyRent:"500000"}])
  assert.throws(()=>modelPricing(p));
});
