import {Prisma} from "@prisma/client";
import {AppError} from "../middleware/error-handler.js";
import {digest} from "./tibapay-intake.js";
import {calculateReview} from "./tibapay-credit-review.js";
export const PROPOSAL_NOTICE="This is a non-binding financing illustration. Acknowledging it does not create a loan, authorize payment, or commit Kuula to lend. Final approved terms require separate acceptance.";
export function proposalEnabled(env:NodeJS.ProcessEnv=process.env){
 return ["TIBAPAY_PARTNER_ENABLED","TIBAPAY_INTAKE_ENABLED","TIBAPAY_REVIEW_ENABLED","TIBAPAY_LEGACY_SYNC_ENABLED","TIBAPAY_PROPOSAL_ENABLED"].every(key=>env[key]==="true");
}
export async function lockCreditGate(tx:Prisma.TransactionClient,userId:string){
 await tx.$executeRaw(Prisma.sql`INSERT INTO tibapay_credit_gates(user_id,revision) VALUES (${userId}::uuid,1) ON CONFLICT(user_id) DO UPDATE SET revision=tibapay_credit_gates.revision+1`);
}
export function makeProposalTerms(review:ReturnType<typeof calculateReview>,billRef:string,hospitalRef:string){
 if(!review.conditionallyEligible||review.financialApproval!==false)throw new AppError("Conditional review required",409);
 const terms={version:"tibapay-proposal-v1",lender:"Kuula Microfinance Company Limited",currency:"UGX",billRef,hospitalRef,policyVersion:review.policyVersion,principal:review.principal,installments:review.installments,annualNominalRateBps:review.annualNominalRateBps,fees:review.fees,total:review.total,schedule:review.schedule.map(r=>({month:r.month,principal:r.principal,interest:r.interest,total:r.total})),notice:PROPOSAL_NOTICE};
 return {terms,termsHash:hashTerms(terms)};
}
// Canonical serialization survives PostgreSQL JSONB key reordering.
function canonical(value:unknown):string {
 if(Array.isArray(value))return "["+value.map(canonical).join(",")+"]";
 if(value!==null&&typeof value==="object")return "{"+Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,v])=>JSON.stringify(key)+":"+canonical(v)).join(",")+"}";
 return JSON.stringify(value)??"null";
}
export function hashTerms(value:unknown){return digest(canonical(value));}
export function proposalState(row:{state:string;expiresAt:Date},now=new Date()){
 return ["prepared","acknowledged"].includes(row.state)&&row.expiresAt<=now?"expired":row.state;
}
export function publicProposal(row:{id:string;terms:unknown;termsHash:string;state:string;expiresAt:Date},now=new Date()){
 if(hashTerms(row.terms)!==row.termsHash)throw new AppError("Proposal terms integrity failure",409);
 return {id:row.id,terms:row.terms,termsHash:row.termsHash,state:proposalState(row,now),expiresAt:row.expiresAt.toISOString(),binding:false,financialApproval:false,settlementEnabled:false};
}
