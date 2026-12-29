import {useEffect,useState} from "react";
import {env} from "../config/env";
import {AdminCard} from "./AdminLayout";
type Destination={hospitalRef:string;sourceHash:string;network:string|null;maskedAccount:string|null;sourceVerifiedAt:string|null;observedAt:string;profileId:string|null;checkedAt:string|null;sourceFresh:boolean;verificationRecorded:boolean};
const btn={border:0,borderRadius:8,background:"#1768B5",color:"white",padding:"10px 14px",fontWeight:700} as const;
async function request<T>(token:string,path:string,body?:unknown):Promise<T>{
 const response=await fetch(env.API_BASE_URL+"/api/admin/tibapay/hospital-destinations"+path,{method:body===undefined?"GET":"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body),cache:"no-store"});
 const result=await response.json().catch(()=>({}));if(!response.ok)throw new Error(result.error||"Destination check unavailable");return result as T;
}
export function TibaPayDestinationPanel({token}:{token:string}){
 const [records,setRecords]=useState<Destination[]>([]),[selected,setSelected]=useState<Destination|null>(null),[profileId,setProfileId]=useState(""),[evidenceRef,setEvidenceRef]=useState(""),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[loaded,setLoaded]=useState(false),[error,setError]=useState(""),[notice,setNotice]=useState("");
 useEffect(()=>{setRecords([]);setSelected(null);setLoaded(false);setConfirmed(false);setProfileId("");setEvidenceRef("");setNotice("");setError("");},[token]);
 async function fetchRecords(){const r=await request<{records:Destination[]}>(token,"");setRecords(r.records);setLoaded(true);}
 async function load(){if(busy)return;setBusy(true);setError("");setSelected(null);try{await fetchRecords();}catch(e){setError(e instanceof Error?e.message:"Unavailable");setLoaded(false);}finally{setBusy(false);}}
 async function check(){if(!selected||!confirmed||busy)return;setBusy(true);setError("");setNotice("");try{
  await request(token,"/"+encodeURIComponent(selected.hospitalRef)+"/check",{profileId:profileId.trim(),sourceHash:selected.sourceHash,evidenceRef:evidenceRef.trim(),ownershipChecked:true});
  setNotice("Independent destination check recorded. No payment authorized.");setSelected(null);setConfirmed(false);await fetchRecords();
 }catch(e){setError(e instanceof Error?e.message:"Check failed");}finally{setBusy(false);}}
 return <AdminCard><h3 style={{marginTop:0}}>TibaPay hospital destination evidence</h3><p style={{fontSize:13,color:"#56657A"}}>Finance must match the hospital's current source evidence against an independently verified partner destination in Payment Provider Limits. This is not payment authorization.</p>
 <button type="button" style={btn} disabled={busy} onClick={()=>void load()}>Load hospital evidence</button>
 {error&&<p role="alert" style={{color:"#991B1B"}}>{error}</p>}{notice&&<p role="status">{notice}</p>}
 {loaded&&records.length===0&&<p>No hospital destination evidence received.</p>}
 {loaded&&records.map(row=><div key={row.hospitalRef} style={{borderTop:"1px solid #E2E8F0",padding:"10px 0",overflowWrap:"anywhere",fontSize:13}}><strong>{row.hospitalRef}</strong><div>{row.network?.toUpperCase()||"Unverified"} {row.maskedAccount||""}</div><div>Source observed: {new Date(row.observedAt).toLocaleString("en-UG", { dateStyle: "medium", timeStyle: "short" })}</div><div>{row.sourceFresh?"Fresh source at last refresh":"Source missing or stale"}</div><div>{row.verificationRecorded?"Independent check recorded; revalidate before use":"Awaiting independent check"}</div><button type="button" disabled={busy||!row.sourceFresh} onClick={()=>{setSelected(row);setProfileId(row.profileId||"");setEvidenceRef("");setConfirmed(false);}}>Check destination</button></div>)}
 {selected&&<section style={{display:"grid",gap:8,marginTop:12}}><strong>Checking {selected.hospitalRef}</strong><label>Verified provider destination profile ID<input value={profileId} onChange={e=>setProfileId(e.target.value)} style={{display:"block",width:"100%",boxSizing:"border-box",padding:8}}/></label><label>Independent ownership evidence reference<input value={evidenceRef} onChange={e=>setEvidenceRef(e.target.value)} maxLength={160} style={{display:"block",width:"100%",boxSizing:"border-box",padding:8}}/></label><label><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> I independently verified hospital ownership and matching provider destination.</label><button type="button" style={btn} disabled={busy||!confirmed||profileId.trim().length!==36||evidenceRef.trim().length<8} onClick={()=>void check()}>Record independent check</button></section>}
 </AdminCard>;
}
