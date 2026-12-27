// Board/counsel modelling ONLY; no approved pricing, loan, fee, ledger or payment.
import { pathToFileURL } from "node:url";
const int = (v, min, max) => Number.isSafeInteger(v) && v >= min && v <= max;
const money = (n, bps, denom=10000) => Math.round(n*bps/denom);
export function modelPricing(p) {
  const required=["monthlyRent","months","landlordDiscountBps","monthlyInterestBps","annualFundingCostBps",
    "collectionCostBps","payoutCost","monthlyOperations","tendloShareBps"];
  if(!p || typeof p!=="object" || Object.keys(p).length!==required.length || !required.every(k=>Object.hasOwn(p,k)) ||
    !int(p.monthlyRent,1,10_000_000) || ![3,6,12].includes(p.months) ||
    !int(p.landlordDiscountBps,0,2000) || !int(p.monthlyInterestBps,0,280) ||
    !int(p.annualFundingCostBps,0,5000) || !int(p.collectionCostBps,0,1000) ||
    !int(p.payoutCost,0,1_000_000) || !int(p.monthlyOperations,0,1_000_000) || !int(p.tendloShareBps,0,10000))
    throw Error("Invalid unapproved whole-UGX assumptions");
  const nominalRent=p.monthlyRent*p.months;
  const landlordDiscount=money(nominalRent,p.landlordDiscountBps);
  const actualPrincipal=nominalRent-landlordDiscount;
  const principalBase=Math.floor(actualPrincipal/p.months), remainder=actualPrincipal%p.months;
  let outstanding=actualPrincipal;
  const schedule=Array.from({length:p.months},(_,i)=>{
    const opening=outstanding, principal=principalBase+(i<remainder?1:0);
    // Floor interest so rounding does not exceed the assumed monthly rate.
    const interest=Math.floor(opening*p.monthlyInterestBps/10000);
    const payment=principal+interest;
    const fundingCost=money(opening,p.annualFundingCostBps,120000);
    outstanding-=principal;
    return {month:i+1,opening,principal,interest,serviceFee:0,payment,closing:outstanding,
      fundingCost,collectionCost:money(payment,p.collectionCostBps)};
  });
  const sum=k=>schedule.reduce((s,r)=>s+r[k],0);
  const interest=sum("interest"), totalTenantPayment=sum("payment");
  const fundingCost=sum("fundingCost"), collectionCost=sum("collectionCost");
  const operations=p.monthlyOperations*p.months;
  const netBeforeTaxAndLoss=interest-fundingCost-collectionCost-p.payoutCost-operations;
  const positiveNet=Math.max(netBeforeTaxAndLoss,0);
  const tendloShare=Math.floor(positiveNet*p.tendloShareBps/10000);
  const final=schedule.at(-1);
  return {mode:"unapproved_scenario",nominalRent,landlordDiscount,actualPrincipal,tenantServiceFee:0,
    interest,totalTenantPayment,firstPayment:schedule[0].payment,lastPayment:final.payment,
    fundingCost,collectionCost,payoutCost:p.payoutCost,operations,netBeforeTaxAndLoss,
    tendloShare,kuulaShare:positiveNet-tendloShare,unallocatedLoss:Math.min(0,netBeforeTaxAndLoss),
    stressMissedFinalPayment:netBeforeTaxAndLoss-final.payment+final.collectionCost,
    schedule,approved:false,notes:["No flat tenant service fee in this scenario",
    "Landlord discount reduces actual financed principal, not a second revenue item",
    "Rate ceiling is a modelling guard, not a legal determination or approved rate",
    "Projected spread excludes taxes, actual default recovery and costs beyond term"]};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  if(!process.argv[2])throw Error("Provide explicit JSON scenario; no default commercial rates.");
  console.log(JSON.stringify(modelPricing(JSON.parse(process.argv[2])),null,2));
 }catch(e){console.error(e.message);process.exitCode=1;}
}
