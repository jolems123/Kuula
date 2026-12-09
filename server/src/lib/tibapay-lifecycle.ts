import { createHash } from "node:crypto";

// Pure accounting state machine. No provider calls, network, or production authorization.
export type Phase = "offered" | "accepted" | "reserved" | "authorized" | "settling" | "active" | "repaid" | "cancelled" | "failed";
export type Agreement = { id: string; borrower: string; hospital: string; policy: string; documentHash: string; principal: number; installments: { dueDate: string; amount: number }[]; expiresAt: number; creditReviewer: string };
export type Facility = { agreement: Agreement; hash: string; phase: Phase; acceptedBy: string | null; reservedBy: string | null; releasedBy: string | null; payoutRef: string | null; paid: number[]; events: Record<string, { digest: string; kind: string }>; collections: Record<string, { allocation: number[]; reversed: number[] }> };
export type Pool = { capacity: number; available: number; reserved: number; disbursed: number };
export type Event = { id: string; at: number } & (
  { kind: "accept"; borrower: string; hash: string } |
  { kind: "reserve"; actor: string } |
  { kind: "authorize"; actor: string } |
  { kind: "dispatch"; reference: string } |
  { kind: "payout_confirmed" | "payout_failed"; reference: string; amount: number } |
  { kind: "cancel" } |
  { kind: "collection"; reference: string; amount: number } |
  { kind: "reversal"; reference: string; collectionRef: string; amount: number }
);
function check(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
function whole(n: number) { return Number.isSafeInteger(n) && n >= 0; }
function ref(value: string) { return typeof value === "string" && /^[A-Za-z0-9_-]{8,100}$/.test(value) && !["__proto__", "constructor", "prototype"].includes(value); }
function canonical(v: unknown): string {
  if (Array.isArray(v)) return "[" + v.map(canonical).join(",") + "]";
  if (v !== null && typeof v === "object") return "{" + Object.entries(v).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0).map(([k,x]) => JSON.stringify(k)+":"+canonical(x)).join(",") + "}";
  return JSON.stringify(v) ?? "null";
}
export function fingerprint(v: unknown) { return createHash("sha256").update(canonical(v)).digest("hex"); }
export function openFacility(agreement: Agreement, now: number): Facility {
  check([agreement.id,agreement.borrower,agreement.hospital,agreement.creditReviewer].every(ref), "Invalid agreement identity");
  check(typeof agreement.policy === "string" && agreement.policy.length > 0 && /^[a-f0-9]{64}$/.test(agreement.documentHash), "Missing agreement policy or document evidence");
  check(whole(agreement.principal) && agreement.principal > 0 && whole(now) && whole(agreement.expiresAt) && agreement.expiresAt > now, "Invalid principal or expiry");
  check(agreement.installments.length > 0 && agreement.installments.length <= 3, "Invalid installments");
  let previous = now;
  for (const item of agreement.installments) {
    const date = Date.parse(item.dueDate);
    check(whole(item.amount) && item.amount > 0 && Number.isFinite(date) && date > previous, "Invalid installment schedule");
    previous = date;
  }
  const total = agreement.installments.reduce((s,x) => s+x.amount,0);
  check(whole(total) && total >= agreement.principal, "Invalid repayment total");
  return { agreement: structuredClone(agreement), hash:fingerprint(agreement), phase:"offered", acceptedBy:null,reservedBy:null,releasedBy:null,payoutRef:null,paid:agreement.installments.map(()=>0),events:{},collections:{} };
}
export function makePool(capacity: number): Pool { check(whole(capacity), "Invalid virtual capital"); return {capacity,available:capacity,reserved:0,disbursed:0}; }
function validatePool(p: Pool) { check([p.capacity,p.available,p.reserved,p.disbursed].every(whole) && p.available+p.reserved+p.disbursed===p.capacity, "Capital invariant violated"); }
export function outstanding(f: Facility) { return f.agreement.installments.reduce((sum,x,i)=>sum+x.amount-f.paid[i],0); }
export function applyEvent(input: Facility, capital: Pool, event: Event): {facility:Facility;pool:Pool;duplicate:boolean} {
  check(ref(event.id) && whole(event.at), "Invalid event identity");
  check(input.hash===fingerprint(input.agreement), "Agreement integrity failure");
  validatePool(capital);
  const hash=fingerprint(event),prior=Object.hasOwn(input.events,event.id)?input.events[event.id]:null;
  if(prior){check(prior.digest===hash,"Conflicting event replay");return {facility:input,pool:capital,duplicate:true};}
  const f=structuredClone(input),p={...capital},a=f.agreement;
  const beforeExpiry=()=>check(event.at<a.expiresAt,"Offer expired");
  const release=()=>{p.reserved-=a.principal;p.available+=a.principal;};
  switch(event.kind){
    case "accept":
      beforeExpiry();check(f.phase==="offered" && event.borrower===a.borrower && event.hash===f.hash,"Invalid borrower acceptance");f.acceptedBy=event.borrower;f.phase="accepted";break;
    case "reserve":
      beforeExpiry();check(f.phase==="accepted" && ref(event.actor) && event.actor!==a.creditReviewer && event.actor!==a.borrower,"Independent capital reservation required");check(p.available>=a.principal,"Insufficient virtual capital");p.available-=a.principal;p.reserved+=a.principal;f.reservedBy=event.actor;f.phase="reserved";break;
    case "authorize":
      beforeExpiry();check(f.phase==="reserved" && ref(event.actor) && event.actor!==a.borrower && event.actor!==a.creditReviewer && event.actor!==f.reservedBy,"Independent release authorization required");f.releasedBy=event.actor;f.phase="authorized";break;
    case "dispatch":
      beforeExpiry();check(f.phase==="authorized" && ref(event.reference),"Release authorization required");f.payoutRef=event.reference;f.phase="settling";break;
    case "payout_confirmed":
      check(f.phase==="settling" && event.reference===f.payoutRef && event.amount===a.principal,"Payout confirmation mismatch");p.reserved-=a.principal;p.disbursed+=a.principal;f.phase="active";break;
    case "payout_failed":
      check(f.phase==="settling" && event.reference===f.payoutRef && event.amount===a.principal,"Payout failure mismatch");release();f.phase="failed";break;
    case "cancel":
      check(["offered","accepted","reserved","authorized"].includes(f.phase),"Cannot cancel a dispatched or funded facility");if(f.phase==="reserved"||f.phase==="authorized")release();f.phase="cancelled";break;
    case "collection": {
      check(f.phase==="active" && ref(event.reference) && !Object.hasOwn(f.collections,event.reference) && whole(event.amount) && event.amount>0 && event.amount<=outstanding(f),"Invalid or duplicate collection");
      let left=event.amount;const allocation=f.paid.map((paid,i)=>{const part=Math.min(left,a.installments[i].amount-paid);left-=part;return part;});
      f.paid=f.paid.map((paid,i)=>paid+allocation[i]);f.collections[event.reference]={allocation,reversed:allocation.map(()=>0)};
      if(outstanding(f)===0)f.phase="repaid";break;
    }
    case "reversal": {
      check((f.phase==="active"||f.phase==="repaid") && ref(event.reference) && event.reference===event.id && ref(event.collectionRef) && Object.hasOwn(f.collections,event.collectionRef) && whole(event.amount) && event.amount>0,"Invalid collection reversal");
      const original=f.collections[event.collectionRef];check(event.amount<=original.allocation.reduce((s,x,i)=>s+x-original.reversed[i],0),"Reversal exceeds collection");
      let left=event.amount;for(let i=f.paid.length-1;i>=0;i--){const part=Math.min(left,original.allocation[i]-original.reversed[i]);original.reversed[i]+=part;f.paid[i]-=part;left-=part;}f.phase="active";break;
    }
    default: throw new Error("Unknown lifecycle event");
  }
  validatePool(p);check(f.paid.every((x,i)=>whole(x)&&x<=a.installments[i].amount),"Repayment invariant violated");f.events[event.id]={digest:hash,kind:event.kind};return {facility:f,pool:p,duplicate:false};
}
