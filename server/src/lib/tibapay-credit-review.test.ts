import test from "node:test";
import assert from "node:assert/strict";
import { calculateReview, parseEvidence, reviewPolicy } from "./tibapay-credit-review.js";
const policy={version:"test",annualRateBps:2400,maxPrincipal:200000,maxExposure:500000,minTermDays:30};
const evidence=parseEvidence({evidenceReference:"evidence-001",observedAt:"2026-12-01",invoiceVerified:true,incomeVerified:true,debtsReviewed:true,verifiedMonthlyIncome:1000000,monthlyEssentialExpenses:300000,otherMonthlyDebt:0,legacyTibaPayMonthlyDebt:0,legacyTibaPayPrincipal:0},new Date("2026-12-09T00:00:00Z"));
const input={principal:100001,installments:3,openKuulaPrincipal:0,scheduledKuulaDebt:0,pendingHealthcarePrincipal:0,evidence,policy};
test("integer schedule balances and is never a financial approval",()=>{const r=calculateReview(input);assert.equal(r.schedule.reduce((n,x)=>n+x.principal,0),input.principal);assert.equal(r.total,r.schedule.reduce((n,x)=>n+x.total,0));assert.equal(r.conditionallyEligible,true);assert.equal(r.financialApproval,false);assert.equal(r.legacyReconciled,false);});
test("exposure and obligations block recommendation",()=>{assert.ok(calculateReview({...input,openKuulaPrincipal:450000}).flags.includes("combined_exposure_above_policy"));assert.ok(calculateReview({...input,scheduledKuulaDebt:400000}).flags.includes("repayment_not_affordable"));assert.ok(calculateReview({...input,installments:1,policy:{...policy,minTermDays:90}}).flags.includes("term_below_policy"));});
test("policy and stale financial evidence fail closed",()=>{assert.throws(()=>reviewPolicy({}));assert.throws(()=>parseEvidence({...evidence,observedAt:"2026-09-01"},new Date("2026-12-09T00:00:00Z")));assert.throws(()=>parseEvidence({...evidence,incomeVerified:false},new Date("2026-12-09T00:00:00Z")));});
