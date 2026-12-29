import { useEffect, useState } from "react";
import { env } from "../config/env";

type Consent = {version:string;text:string;expiresInSeconds:number};
const card={background:"white",borderRadius:16,padding:16,display:"grid",gap:10} as const;
const button={border:0,borderRadius:9,background:"#1768B5",color:"white",padding:"10px 14px",fontWeight:700} as const;
async function request<T>(token:string,path:string,body?:unknown):Promise<T>{
 const response=await fetch(env.API_BASE_URL+"/api/v1/partners/tibapay/customer/"+path,{method:body===undefined?"GET":"POST",headers:{Authorization:"Bearer "+token,"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body),cache:"no-store"});
 if(!response.ok) throw new Error(response.status===404?"Healthcare linking is not enabled.":"Account linking could not be completed. Verify your identity and retry.");
 return await response.json() as T;
}
export function TibaPayConsentCard({token}:{token:string|null|undefined}){
 const [consent,setConsent]=useState<Consent|null>(null);
 const [reference,setReference]=useState("");
 const [accepted,setAccepted]=useState(false);
 const [code,setCode]=useState("");
 const [expires,setExpires]=useState("");
 const [busy,setBusy]=useState(false);
 const [message,setMessage]=useState("");
 useEffect(()=>{setConsent(null);setReference("");setAccepted(false);setCode("");setExpires("");setMessage("");},[token]);
 async function load(){if(!token||busy)return;setBusy(true);setMessage("");try{setConsent(await request<Consent>(token,"consent"));}catch(e){setMessage(e instanceof Error?e.message:"Unavailable");}finally{setBusy(false);}}
 async function issue(){if(!token||!consent||!accepted||busy)return;setBusy(true);setCode("");setMessage("");try{const result=await request<{code:string;expiresAt:string}>(token,"consent",{partnerRef:reference.trim(),accepted:true,version:consent.version});setCode(result.code);setExpires(result.expiresAt);setAccepted(false);}catch(e){setMessage(e instanceof Error?e.message:"Could not issue consent");}finally{setBusy(false);}}
 async function revoke(){if(!token||busy||!window.confirm("Withdraw consent and pending healthcare review requests? Existing loan obligations are not cancelled."))return;setBusy(true);setMessage("");try{await request(token,"revoke",{});setCode("");setExpires("");setAccepted(false);setMessage("Consent withdrawn.");}catch(e){setMessage(e instanceof Error?e.message:"Could not withdraw consent");}finally{setBusy(false);}}
 return <section style={card} aria-label="TibaPay account linking">
 <strong>TibaPay account linking</strong><p style={{margin:0,fontSize:13}}>Manage consent for healthcare financing review. This does not approve a loan.</p>
 {!consent&&<button type="button" style={button} disabled={busy||!token} onClick={()=>void load()}>Review linking consent</button>}
 {consent&&<><p style={{fontSize:13,lineHeight:1.6,margin:0}}>{consent.text}</p>
 <label style={{fontSize:13}}>TibaPay account reference<input value={reference} onChange={e=>{setReference(e.target.value);setAccepted(false);setCode("");}} maxLength={100} autoComplete="off" style={{width:"100%",boxSizing:"border-box",padding:10,border:"1px solid #CBD5E1",borderRadius:8,marginTop:5}}/></label>
 <label style={{display:"flex",alignItems:"flex-start",gap:8,fontSize:13}}><input type="checkbox" checked={accepted} onChange={e=>setAccepted(e.target.checked)}/>I have read and accept this account-linking consent.</label>
 <button type="button" style={button} disabled={busy||!accepted||!(/^[A-Za-z0-9_-]{8,100}$/.test(reference.trim()))} onClick={()=>void issue()}>Generate consent code</button>
 {code&&<div role="status" style={{overflowWrap:"anywhere",background:"#F0FDF4",padding:10,borderRadius:8}}><strong>{code}</strong><p style={{fontSize:12}}>Expires {new Date(expires).toLocaleTimeString("en-UG", { timeStyle: "short" })}. Enter only in your signed-in TibaPay account. Do not share with staff or anyone else.</p></div>}</>}
 <button type="button" disabled={busy||!token} onClick={()=>void revoke()} style={{...button,background:"#F1F5F9",color:"#334155"}}>Withdraw TibaPay consent</button>
 {message&&<p role="status" style={{fontSize:13,margin:0}}>{message}</p>}
 </section>;
}
