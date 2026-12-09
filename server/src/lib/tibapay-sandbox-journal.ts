import type { Event, Facility } from "./tibapay-lifecycle.js";
export type Line = {account:"VIRTUAL_WALLET"|"GROSS_CONTRACT_RECEIVABLE"|"DEFERRED_FINANCE_CHARGE";direction:"debit"|"credit";amount:number};
function check(ok:unknown,message:string):asserts ok { if(!ok)throw new Error(message); }
export function journalFor(before:Facility,after:Facility,event:Event):Line[]{
 const total=before.agreement.installments.reduce((sum,i)=>sum+i.amount,0),principal=before.agreement.principal;
 const paid=(f:Facility)=>f.paid.reduce((s,n)=>s+n,0);
 let lines:Line[]=[];
 if(event.kind==="payout_confirmed"){
  check(before.phase==="settling"&&after.phase==="active"&&event.amount===principal&&Number.isSafeInteger(total)&&total>=principal,"Invalid synthetic payout");
  lines=[{account:"GROSS_CONTRACT_RECEIVABLE",direction:"debit",amount:total},{account:"VIRTUAL_WALLET",direction:"credit",amount:principal}];
  if(total>principal)lines.push({account:"DEFERRED_FINANCE_CHARGE",direction:"credit",amount:total-principal});
 }else if(event.kind==="collection"){
  check(paid(after)-paid(before)===event.amount,"Collection delta mismatch");
  lines=[{account:"VIRTUAL_WALLET",direction:"debit",amount:event.amount},{account:"GROSS_CONTRACT_RECEIVABLE",direction:"credit",amount:event.amount}];
 }else if(event.kind==="reversal"){
  check(paid(before)-paid(after)===event.amount,"Reversal delta mismatch");
  lines=[{account:"GROSS_CONTRACT_RECEIVABLE",direction:"debit",amount:event.amount},{account:"VIRTUAL_WALLET",direction:"credit",amount:event.amount}];
 }
 validateJournal(lines);
 return lines;
}
export function validateJournal(lines:Line[]){
 let debit=0,credit=0;
 for(const l of lines){
  check(["VIRTUAL_WALLET","GROSS_CONTRACT_RECEIVABLE","DEFERRED_FINANCE_CHARGE"].includes(l.account)&&Number.isSafeInteger(l.amount)&&l.amount>0,"Invalid journal entry");
  check(l.direction==="debit"||l.direction==="credit","Invalid journal direction");
  if(l.direction==="debit")debit+=l.amount;else credit+=l.amount;
 }
 check(Number.isSafeInteger(debit)&&Number.isSafeInteger(credit)&&debit===credit,"Unbalanced journal");
}
