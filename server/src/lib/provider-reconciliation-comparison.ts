import type { MarzPayListedTransaction } from "./marzpay.js";
export interface KuulaSideTransaction { id:string; reference:string; type:string; status:string; amount:number }
export type ReconciliationException =
 | {kind:"missing_at_provider";reference:string;kuulaStatus:string;amount:number;type:string}
 | {kind:"missing_at_kuula";references:string[];providerStatus:string;amount:number|null;providerUuid:string}
 | {kind:"status_mismatch";reference:string;kuulaStatus:string;providerStatus:string;amount:number}
 | {kind:"amount_mismatch";reference:string;kuulaAmount:number;providerAmount:number}
 | {kind:"ambiguous_reference";reference:string;kuulaCount:number;providerCount:number}
 | {kind:"duplicate_provider_identity";providerUuid:string;count:number}
 | {kind:"missing_provider_evidence";reference:string;providerUuid:string;reason:string}
 | {kind:"invalid_kuula_evidence";reference:string;reason:string};
export interface ReconciliationComparison {
 summary:{kuulaCount:number;providerCount:number;matched:number;exceptions:number;kuulaCompletedAmount:number;providerCompletedAmount:number};
 exceptions:ReconciliationException[];
}
function normalizedStatus(status:string):"completed"|"failed"|"pending"|"unknown"{
 const s=String(status||"").trim().toLowerCase();
 if(/^(completed|successful|success)$/.test(s))return "completed";
 if(/^(failed|failure|cancelled|canceled|rejected)$/.test(s))return "failed";
 if(/^(pending|processing|initiated|queued|awaiting_provider|fee_unconfirmed)$/.test(s))return "pending";
 return "unknown";
}
const validAmount=(v:unknown):v is number=>typeof v==="number"&&Number.isSafeInteger(v)&&v>0;
export function compareWithProvider(kuula:KuulaSideTransaction[],provider:MarzPayListedTransaction[]):ReconciliationComparison{
 const refs=new Map<string,Set<number>>(),identities=new Map<string,number[]>(),localRefs=new Map<string,number[]>();
 provider.forEach((row,i)=>{
  for(const ref of new Set(row.references.filter(Boolean))){const set=refs.get(ref)??new Set<number>();set.add(i);refs.set(ref,set);}
  if(row.uuid){const ids=identities.get(row.uuid)??[];ids.push(i);identities.set(row.uuid,ids);}
 });
 kuula.forEach((row,i)=>{const ids=localRefs.get(row.reference)??[];ids.push(i);localRefs.set(row.reference,ids);});
 const exceptions:ReconciliationException[]=[],seen=new Set<number>(),ambiguousProvider=new Set<number>(),matches=new Map<number,number[]>();
 for(const [uuid,ids] of identities)if(ids.length>1){exceptions.push({kind:"duplicate_provider_identity",providerUuid:uuid,count:ids.length});ids.forEach(i=>ambiguousProvider.add(i));}
 kuula.forEach((row,i)=>{const candidates=[...(refs.get(row.reference)??[])];matches.set(i,candidates);candidates.forEach(x=>seen.add(x));});
 const usage=new Map<number,number>();
 for(const candidates of matches.values())for(const i of candidates)usage.set(i,(usage.get(i)??0)+1);
 let matched=0;
 for(const [i,transaction] of kuula.entries()){
  const candidates=matches.get(i)??[],localCount=localRefs.get(transaction.reference)?.length??0;
  if(localCount!==1||candidates.length>1||candidates.some(x=>ambiguousProvider.has(x)||(usage.get(x)??0)>1)){
   exceptions.push({kind:"ambiguous_reference",reference:transaction.reference,kuulaCount:localCount,providerCount:candidates.length});continue;
  }
  const localStatus=normalizedStatus(transaction.status);
  if(!transaction.reference||!validAmount(transaction.amount)||localStatus==="unknown"){
   exceptions.push({kind:"invalid_kuula_evidence",reference:transaction.reference,reason:"Missing reference, invalid amount or unknown status"});continue;
  }
  if(!candidates.length){
   if(localStatus==="failed")matched+=1;else exceptions.push({kind:"missing_at_provider",reference:transaction.reference,kuulaStatus:transaction.status,amount:transaction.amount,type:transaction.type});
   continue;
  }
  const row=provider[candidates[0]],providerStatus=normalizedStatus(row.status);
  if(!row.uuid||providerStatus==="unknown"||(row.amount!==null&&!validAmount(row.amount))||(providerStatus==="completed"&&!validAmount(row.amount))){
   exceptions.push({kind:"missing_provider_evidence",reference:transaction.reference,providerUuid:row.uuid,reason:"Missing provider identity, confirmed amount or valid status"});continue;
  }
  if(localStatus!==providerStatus){exceptions.push({kind:"status_mismatch",reference:transaction.reference,kuulaStatus:transaction.status,providerStatus:row.status,amount:transaction.amount});continue;}
  if(row.amount!==null&&row.amount!==transaction.amount){exceptions.push({kind:"amount_mismatch",reference:transaction.reference,kuulaAmount:transaction.amount,providerAmount:row.amount});continue;}
  matched+=1;
 }
 provider.forEach((row,i)=>{if(!seen.has(i))exceptions.push({kind:"missing_at_kuula",references:row.references,providerStatus:row.status,amount:row.amount,providerUuid:row.uuid});});
 const completed=(s:string)=>normalizedStatus(s)==="completed";
 // Totals describe raw valid reported amounts, not verified net cash or matched totals.
 return {summary:{kuulaCount:kuula.length,providerCount:provider.length,matched,exceptions:exceptions.length,kuulaCompletedAmount:kuula.filter(r=>completed(r.status)&&validAmount(r.amount)).reduce((s,r)=>s+r.amount,0),providerCompletedAmount:provider.filter(r=>completed(r.status)&&validAmount(r.amount)).reduce((s,r)=>s+(r.amount??0),0)},exceptions};
}
