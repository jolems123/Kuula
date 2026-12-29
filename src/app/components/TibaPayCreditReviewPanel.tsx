import { useEffect, useState } from "react";
import { env } from "../config/env";

type Review={stage:string;status:string;proposalEnabled?:boolean;proposal?:{id:string;state:string;expiresAt:string;termsHash:string;terms:{principal:number;total:number}}|null;review:{assignedOfficerId?:string;assignedManagerId?:string;assignedFinalId?:string;assessment?:{total:number;affordableMonthly:number;combinedPrincipal:number;flags:string[];schedule:Array<{month:number;total:number}>}}|null};
type Staff={id:string;fullName:string;role:string};
const field={width:"100%",padding:8,border:"1px solid #CBD5E1",borderRadius:8,boxSizing:"border-box"} as const;
const button={border:0,borderRadius:8,background:"#1768B5",color:"white",padding:"10px 14px",fontWeight:700} as const;
const amountFields=[["verifiedMonthlyIncome","Verified monthly income (UGX)"],["monthlyEssentialExpenses","Essential monthly expenses (UGX)"],["otherMonthlyDebt","Other monthly debt (UGX)"],["legacyTibaPayMonthlyDebt","Legacy TibaPay monthly debt (UGX)"],["legacyTibaPayPrincipal","Legacy TibaPay principal (UGX)"]] as const;
async function request<T>(token:string,path:string,body?:unknown):Promise<T>{
 const response=await fetch(env.API_BASE_URL+"/api/admin/tibapay/reviews/"+path,{method:body===undefined?"GET":"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body),cache:"no-store"});
 const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||"Review request failed");return result as T;
}
export function TibaPayCreditReviewPanel({token,id,onChanged}:{token:string;id:string;onChanged:()=>void}){
 const [review,setReview]=useState<Review|null>(null),[staff,setStaff]=useState<Staff[]>([]),[assign,setAssign]=useState({officerId:"",managerId:"",finalApproverId:""}),[form,setForm]=useState<Record<string,string>>({}),[confirmed,setConfirmed]=useState(false),[rationale,setRationale]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function load(){setBusy(true);setError("");try{setReview(await request<Review>(token,id));}catch(e){setError(e instanceof Error?e.message:"Unavailable");}finally{setBusy(false);}}
 useEffect(()=>{setReview(null);setStaff([]);setForm({});setRationale("");setConfirmed(false);setAssign({officerId:"",managerId:"",finalApproverId:""});void load();},[id,token]);
 async function submit(path:string,body:unknown){if(busy)return;setBusy(true);setError("");try{await request(token,id+"/"+path,body);setRationale("");setConfirmed(false);setReview(await request<Review>(token,id));onChanged();}catch(e){setError(e instanceof Error?e.message:"Request failed");}finally{setBusy(false);}}
 async function options(){setBusy(true);setError("");try{setStaff((await request<{staff:Staff[]}>(token,"staff/options")).staff);}catch(e){setError(e instanceof Error?e.message:"Unavailable");}finally{setBusy(false);}}
 const validMoney=amountFields.every(([key])=>/^\d+$/.test(form[key]||""));
 return <section style={{display:"grid",gap:10,padding:12,border:"1px solid #CBD5E1",borderRadius:10,marginTop:10}}>
 <strong>Credit review · {review?.stage.replaceAll("_"," ")||"Loading"}</strong>
 <p style={{margin:0,color:"#56657A",fontSize:12}}>Non-binding review and temporary borrower hold only. No capital commitment, approved loan or money movement.</p>
 {error&&<p role="alert" style={{color:"#991B1B"}}>{error}</p>}
 {review?.review?.assessment&&<div style={{fontSize:13}}><div>Illustrative repayment: UGX {review.review.assessment.total.toLocaleString("en-UG")}</div><div>Monthly capacity: UGX {review.review.assessment.affordableMonthly.toLocaleString("en-UG")}</div><div>Combined principal estimate: UGX {review.review.assessment.combinedPrincipal.toLocaleString("en-UG")}</div>{review.review.assessment.flags.map(flag=><div key={flag} style={{color:"#991B1B"}}>{flag.replaceAll("_"," ")}</div>)}{review.review.assessment.schedule.map(row=><div key={row.month}>Month {row.month}: UGX {row.total.toLocaleString("en-UG")}</div>)}</div>}
 {review?.stage==="officer_review"&&<>
 <button type="button" style={button} disabled={busy} onClick={()=>void options()}>Load reviewer directory (administrator)</button>
 {staff.length>0&&<><div style={{display:"grid",gap:8}}>{([["officerId",["loan_officer","officer"]],["managerId",["credit_manager","manager"]],["finalApproverId",["final_approver","administrator","super_admin","admin"]]] as const).map(([key,roles])=><label key={key}>{key}<select style={field} value={assign[key]} onChange={e=>setAssign(prev=>({...prev,[key]:e.target.value}))}><option value="">Select reviewer</option>{staff.filter(s=>(roles as readonly string[]).includes(s.role)).map(s=><option key={s.id} value={s.id}>{s.fullName} · {s.role}</option>)}</select></label>)}</div><button type="button" style={button} disabled={busy||rationale.trim().length<20||Object.values(assign).some(v=>!v)} onClick={()=>void submit("assign",{...assign,rationale})}>Assign three reviewers</button></>}
 <label>Evidence reference<input style={field} value={form.evidenceReference||""} onChange={e=>setForm(p=>({...p,evidenceReference:e.target.value}))}/></label>
 <label>Evidence date<input type="date" style={field} value={form.observedAt||""} onChange={e=>setForm(p=>({...p,observedAt:e.target.value}))}/></label>
 {amountFields.map(([key,label])=><label key={key}>{label}<input inputMode="numeric" style={field} value={form[key]||""} onChange={e=>setForm(p=>({...p,[key]:e.target.value}))}/></label>)}
 <label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I have verified the invoice, income evidence and debt obligations.</label>
 <button type="button" style={button} disabled={busy||!confirmed||!validMoney||!form.evidenceReference||!form.observedAt||rationale.trim().length<20} onClick={()=>void submit("evidence",{...form,...Object.fromEntries(amountFields.map(([key])=>[key,Number(form[key])])),invoiceVerified:true,incomeVerified:true,debtsReviewed:true,rationale})}>Submit officer assessment</button>
 </>}
 {["officer_review","manager_review","final_review","conditional_recommendation"].includes(review?.stage||"")&&<label>Review rationale (at least 20 characters)<textarea style={{...field,minHeight:80}} value={rationale} onChange={e=>setRationale(e.target.value)} maxLength={1000}/></label>}
 {["manager_review","final_review"].includes(review?.stage||"")&&<div style={{display:"flex",flexWrap:"wrap",gap:8}}>{[["recommend","Recommend conditionally"],["return","Return to officer"],["decline","Do not recommend"]].map(([action,label])=><button type="button" key={action} style={button} disabled={busy||rationale.trim().length<20} onClick={()=>void submit("decision",{action,rationale})}>{label}</button>)}</div>}
 {review?.stage==="conditional_recommendation"&&<div style={{display:"grid",gap:8}}>
 {review.proposal&&<div style={{fontSize:13,overflowWrap:"anywhere"}}><strong>Illustration: {review.proposal.state}</strong><div>Principal UGX {review.proposal.terms.principal.toLocaleString("en-UG")}</div><div>Total UGX {review.proposal.terms.total.toLocaleString("en-UG")}</div><div>Expires {new Date(review.proposal.expiresAt).toLocaleString("en-UG", { dateStyle: "medium", timeStyle: "short" })}</div><div>Terms hash: {review.proposal.termsHash}</div></div>}
 <p style={{fontSize:12,margin:0}}>Preparing a proposal requires a fresh independently verified legacy snapshot and matching approved policy review. It temporarily prevents overlapping credit, but does not approve a loan.</p>
 {review.proposalEnabled&&<button type="button" style={button} disabled={busy||rationale.trim().length<20} onClick={()=>void submit("proposal",{rationale})}>Prepare non-binding proposal</button>}
 <button type="button" style={{...button,background:"#475569"}} disabled={busy||rationale.trim().length<20} onClick={()=>void submit("reopen",{rationale})}>Release hold and reopen review</button>
 </div>}
 <button type="button" style={{...button,background:"#E2E8F0",color:"#334155"}} disabled={busy} onClick={()=>void load()}>Refresh review</button>
 </section>;
}
