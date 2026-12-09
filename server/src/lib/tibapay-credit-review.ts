import { AppError } from "../middleware/error-handler.js";
import { COMPLIANCE } from "./compliance.js";
export const REVIEW_STAGES=["officer_review","manager_review","final_review","conditional_recommendation","not_recommended"] as const;
function whole(value:unknown,min:number,max:number,label:string) {
  if(typeof value!=="number"||!Number.isSafeInteger(value)||value<min||value>max) throw new AppError("Invalid "+label,400);
  return value;
}
export function reviewPolicy(env:NodeJS.ProcessEnv=process.env) {
  const version=env.TIBAPAY_REVIEW_POLICY_VERSION;
  const read=(name:string,min:number,max:number)=>{
    const value=env[name]; if(!value||!/^\d+$/.test(value)) throw new AppError("Healthcare review policy not configured",503);
    return whole(Number(value),min,max,name);
  };
  if(!version||!/^[A-Za-z0-9._-]{3,40}$/.test(version)) throw new AppError("Healthcare review policy not configured",503);
  return {version,annualRateBps:read("TIBAPAY_REVIEW_ANNUAL_RATE_BPS",0,Math.floor(COMPLIANCE.maxAprPercent*100)),maxPrincipal:read("TIBAPAY_REVIEW_MAX_PRINCIPAL_UGX",20000,2000000),maxExposure:read("TIBAPAY_REVIEW_MAX_EXPOSURE_UGX",20000,100000000),minTermDays:read("TIBAPAY_REVIEW_MIN_TERM_DAYS",COMPLIANCE.minTermDays,90)};
}
export function parseEvidence(input:Record<string,unknown>,now=new Date()){
  const reference=input.evidenceReference;
  if(typeof reference!=="string"||!/^[A-Za-z0-9._:/-]{8,160}$/.test(reference)) throw new AppError("A traceable financial evidence reference is required",400);
  if(input.invoiceVerified!==true||input.incomeVerified!==true||input.debtsReviewed!==true) throw new AppError("Invoice, income and debts must be independently reviewed",400);
  if(typeof input.observedAt!=="string"||!/^\d{4}-\d{2}-\d{2}$/.test(input.observedAt)) throw new AppError("Evidence observation date required",400);
  const observed=new Date(input.observedAt+"T00:00:00.000Z");
  if(!Number.isFinite(observed.getTime())||observed.toISOString().slice(0,10)!==input.observedAt||observed.getTime()>now.getTime()||now.getTime()-observed.getTime()>30*86400000) throw new AppError("Evidence must be current (within 30 days)",400);
  return {evidenceReference:reference,observedAt:input.observedAt,invoiceVerified:true,incomeVerified:true,debtsReviewed:true,
    verifiedMonthlyIncome:whole(input.verifiedMonthlyIncome,1,1000000000,"verified monthly income"),
    monthlyEssentialExpenses:whole(input.monthlyEssentialExpenses,0,1000000000,"monthly expenses"),
    otherMonthlyDebt:whole(input.otherMonthlyDebt,0,1000000000,"other monthly debt"),
    legacyTibaPayMonthlyDebt:whole(input.legacyTibaPayMonthlyDebt,0,1000000000,"legacy monthly debt"),
    legacyTibaPayPrincipal:whole(input.legacyTibaPayPrincipal,0,1000000000,"legacy principal")};
}
export type Evidence=ReturnType<typeof parseEvidence>;
export type Policy=ReturnType<typeof reviewPolicy>;
export function calculateReview(input:{principal:number;installments:number;openKuulaPrincipal:number;scheduledKuulaDebt:number;pendingHealthcarePrincipal:number;evidence:Evidence;policy:Policy}){
  const {principal,installments,evidence,policy}=input;
  whole(principal,20000,2000000,"principal"); whole(installments,1,3,"installments");
  for(const value of [input.openKuulaPrincipal,input.scheduledKuulaDebt,input.pendingHealthcarePrincipal]) whole(value,0,Number.MAX_SAFE_INTEGER,"exposure");
  // Equal principal, declining balance, rounded down interest, no extra fees.
  // This is a non-binding illustration; not an APR or final repayment schedule.
  const installmentPrincipal=Math.floor(principal/installments);
  let balance=principal;
  const schedule=Array.from({length:installments},(_,i)=>{
    const capital=i===installments-1?balance:installmentPrincipal;
    const interest=Math.floor(balance*policy.annualRateBps/120000);
    balance-=capital;
    return {month:i+1,principal:capital,interest,total:capital+interest};
  });
  const existingMonthlyDebt=input.scheduledKuulaDebt+evidence.otherMonthlyDebt+evidence.legacyTibaPayMonthlyDebt;
  const net=Math.max(0,evidence.verifiedMonthlyIncome-evidence.monthlyEssentialExpenses);
  const affordableMonthly=Math.max(0,Math.min(Math.floor(evidence.verifiedMonthlyIncome*0.35),Math.floor(net*0.5))-existingMonthlyDebt);
  const combinedPrincipal=input.openKuulaPrincipal+input.pendingHealthcarePrincipal+evidence.legacyTibaPayPrincipal+principal;
  const flags:string[]=[];
  if(installments*30<policy.minTermDays)flags.push("term_below_policy");
  if(principal>policy.maxPrincipal)flags.push("principal_above_policy");
  if(combinedPrincipal>policy.maxExposure)flags.push("combined_exposure_above_policy");
  if(Math.max(...schedule.map(row=>row.total))>affordableMonthly)flags.push("repayment_not_affordable");
  return {policyVersion:policy.version,annualNominalRateBps:policy.annualRateBps,principal,installments,fees:0,total:schedule.reduce((sum,row)=>sum+row.total,0),schedule,existingMonthlyDebt,affordableMonthly,combinedPrincipal,flags,conditionallyEligible:flags.length===0,legacyReconciled:false,financialApproval:false};
}
