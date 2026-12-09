import { AppError } from "../middleware/error-handler.js";
import { digest, opaqueReference } from "./tibapay-intake.js";
const states=new Set(["PENDING","APPROVED","ACTIVE","DEFAULTED","COMPLETED","REJECTED","EXPIRED"]);
const open=new Set(["PENDING","APPROVED","ACTIVE","DEFAULTED"]);
const flagsAllowed=new Set(["collection_ledger_mismatch","collection_evidence_missing","collection_pending","overpayment_review","payout_pending","payout_ledger_mismatch","payout_evidence_mismatch","unknown_loan_status","closed_with_balance","cancelled_with_money_activity","deleted_open_loan","open_reconciliation_exception"]);
const invalid=()=>new AppError("Invalid legacy exposure snapshot",400);
function object(value:unknown):Record<string,unknown>{if(!value||typeof value!=="object"||Array.isArray(value))throw invalid();return value as Record<string,unknown>;}
function money(value:unknown){if(typeof value!=="number"||!Number.isSafeInteger(value)||value<0||value>1000000000000)throw invalid();return value;}
export function parseLegacySnapshot(value:unknown,now=new Date(),requireFresh=true){
 const data=object(value);
 if(data.version!==1||typeof data.observedAt!=="string"||typeof data.snapshotHash!=="string"||!Array.isArray(data.rows)||data.rows.length>500)throw invalid();
 const observedAt=new Date(data.observedAt);
 if(!Number.isFinite(observedAt.getTime())||observedAt.getTime()>now.getTime()+30000||(requireFresh&&now.getTime()-observedAt.getTime()>300000))throw new AppError("Legacy snapshot is stale",409);
 const rows=data.rows.map(raw=>{
   const r=object(raw),loanRef=opaqueReference(r.loanRef),status=r.status;
   if(typeof status!=="string"||!states.has(status)||!Array.isArray(r.flags)||r.flags.length>flagsAllowed.size||r.flags.some(f=>typeof f!=="string"||!flagsAllowed.has(f)))throw invalid();
   const flags=[...new Set(r.flags as string[])].sort();
   const principal=money(r.principal),fee=money(r.fee),settled=money(r.settled),recordedPaid=money(r.recordedPaid);
   const exposure=open.has(status)||flags.length>0;
   const outstanding=exposure?Math.max(0,principal+fee-Math.min(settled,recordedPaid)):0;
   const exposurePrincipal=exposure?principal:0;
   if(r.outstanding!==outstanding||r.exposurePrincipal!==exposurePrincipal)throw invalid();
   if(settled!==recordedPaid&&!flags.includes("collection_ledger_mismatch"))throw invalid();
   if(status==="COMPLETED"&&principal+fee>Math.min(settled,recordedPaid)&&!flags.includes("closed_with_balance"))throw invalid();
   return {loanRef,status,principal,fee,settled,recordedPaid,outstanding,exposurePrincipal,flags};
 }).sort((a,b)=>a.loanRef.localeCompare(b.loanRef));
 if(new Set(rows.map(r=>r.loanRef)).size!==rows.length)throw invalid();
 const totals={loanCount:rows.length,exposurePrincipal:rows.reduce((s,r)=>s+r.exposurePrincipal,0),outstanding:rows.reduce((s,r)=>s+r.outstanding,0),exceptionCount:rows.filter(r=>r.flags.length).length};
 const declared=object(data.totals);
 for(const key of Object.keys(totals) as (keyof typeof totals)[])if(declared[key]!==totals[key])throw invalid();
 const snapshotHash=digest(JSON.stringify(rows));if(snapshotHash!==data.snapshotHash)throw invalid();
 return {version:1,observedAt:observedAt.toISOString(),rows,totals,snapshotHash};
}
export function freshVerifiedLegacy(row:{payload:unknown;observedAt:Date;verifiedAt:Date|null;verifiedBy:string|null}|null,now=new Date()){
 if(!row||!row.verifiedAt||!row.verifiedBy||now.getTime()-row.observedAt.getTime()>15*60000||now.getTime()-row.verifiedAt.getTime()>24*3600000)return null;
 const snapshot=parseLegacySnapshot(row.payload,now,false);
 return snapshot.totals.exceptionCount===0?snapshot:null;
}
