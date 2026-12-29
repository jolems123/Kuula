import {TibaPayDestinationPanel} from "../TibaPayDestinationPanel";
import { TibaPayLegacyReconciliationPanel } from "../TibaPayLegacyReconciliationPanel";
import { useEffect, useState } from "react";
import { api, ApiError } from "../../api/client";
import { useAppContext } from "../../context/AppContext";
import { formatUGX } from "../../lib/export";
import { AdminCard, AdminLayout, AdminPageHeader, StatusBadge } from "../AdminLayout";

interface Props { onNavigate: (screen: string) => void }
type Row = Record<string, unknown>;

export function AdminReconciliationScreen({ onNavigate }: Props) {
  const { state } = useAppContext(); const token = state.session.token;
  const [status, setStatus] = useState("open"); const [rows, setRows] = useState<Row[]>([]);
  const [selected, setSelected] = useState<Row | null>(null); const [journal, setJournal] = useState<Record<string, unknown> | null>(null);
  const [note, setNote] = useState(""); const [error, setError] = useState(""); const [loading, setLoading] = useState(true);
  const load = async () => { if (!token) return; setLoading(true); try { setRows((await api.getReconciliationQueue(token, status)).transactions); setSelected(null); setError(""); } catch(e) { setError(e instanceof ApiError ? e.message : "Could not load reconciliation data."); } finally { setLoading(false); } };
  useEffect(()=>{ void load(); },[token,status]);
  const select = async (row: Row) => { setSelected(row); setJournal(null); if(token) try { setJournal((await api.getTransactionJournal(token,String(row.id))).journal); } catch(e) { setError(e instanceof Error ? e.message : "Could not load journal."); } };
  const [notice, setNotice] = useState("");
  // A section that fails to load must say so: an empty section would read as "nothing to release".
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const markSection = (name: string, ok: boolean) => setUnavailable(previous => ok ? previous.filter(item => item !== name) : previous.includes(name) ? previous : [...previous, name]);
  type RefundData = Awaited<ReturnType<typeof api.listRefunds>>;
  const [refundData, setRefundData] = useState<RefundData>({ refunds: [], refundable: [] });
  const loadRefunds = async () => { if (!token) return; try { setRefundData(await api.listRefunds(token)); markSection("Refunds", true); } catch { setRefundData({ refunds: [], refundable: [] }); markSection("Refunds", false); } };
  useEffect(() => { void loadRefunds(); }, [token]);
  const startRefund = async (source: RefundData["refundable"][number]) => {
    if (!token) return;
    const reason = window.prompt(`Refund UGX ${source.refundable.toLocaleString("en-UG")} to ${source.customerName}. Reason (at least 20 characters):`);
    if (!reason) return;
    setError(""); setNotice("");
    try { await api.requestRefund(token, { sourceTransactionId: source.transactionId, amount: source.refundable, reason }); setNotice("Refund requested. A different authorised person must approve it."); await loadRefunds(); }
    catch (e) { setError(e instanceof ApiError ? e.message : "The refund could not be requested."); }
  };
  const decideRefund = async (id: string, approve: boolean) => {
    if (!token) return;
    if (approve && !window.confirm("Approving sends real money to the customer's Mobile Money. Continue?")) return;
    setError(""); setNotice("");
    try { if (approve) setNotice((await api.approveRefund(token, id)).message); else { await api.cancelRefund(token, id); setNotice("Refund cancelled."); } await loadRefunds(); }
    catch (e) { setError(e instanceof ApiError ? e.message : "The refund could not be updated."); }
  };
  const [liquidity, setLiquidity] = useState<Awaited<ReturnType<typeof api.getLiquidity>> | null>(null);
  const loadLiquidity = () => { if (token) api.getLiquidity(token).then((data) => { setLiquidity(data); markSection("Liquidity", true); }).catch(() => { setLiquidity(null); markSection("Liquidity", false); }); };
  useEffect(loadLiquidity, [token]);
  type Run = Awaited<ReturnType<typeof api.listProviderReconciliationRuns>>["runs"][number];
  const [runs, setRuns] = useState<Run[]>([]);
  const [runDay, setRunDay] = useState(() => new Date(Date.now() - 86_400_000).toISOString().slice(0, 10));
  const [runExceptions, setRunExceptions] = useState<{ day: string; rows: Array<Record<string, unknown>> } | null>(null);
  const loadRuns = async () => { if (!token) return; try { setRuns((await api.listProviderReconciliationRuns(token)).runs); markSection("Daily reconciliation runs", true); } catch { setRuns([]); markSection("Daily reconciliation runs", false); } };
  useEffect(() => { void loadRuns(); }, [token]);
  const runReconciliation = async () => {
    if (!token) return; setError(""); setNotice("");
    try { const r = await api.runProviderReconciliation(token, runDay); setNotice(r.status === "failed" ? `Reconciliation could not complete: ${r.error}` : `Reconciliation for ${runDay}: ${r.status}.`); await loadRuns(); }
    catch (e) { setError(e instanceof ApiError ? e.message : "Reconciliation failed."); }
  };
  const openRun = async (run: Run) => { if (!token) return; try { const d = await api.getProviderReconciliationRun(token, run.id); setRunExceptions({ day: String(d.run.day).slice(0, 10), rows: d.run.exceptions }); } catch (e) { setError(e instanceof Error ? e.message : "Could not load the run."); } };
  type Payout = Awaited<ReturnType<typeof api.listPayoutsAwaitingRelease>>["payouts"][number];
  const [payouts, setPayouts] = useState<Payout[]>([]);
  const [releasing, setReleasing] = useState<string | null>(null);
  const loadPayouts = async () => { if (!token) return; try { setPayouts((await api.listPayoutsAwaitingRelease(token)).payouts); markSection("Payouts awaiting release", true); } catch { setPayouts([]); markSection("Payouts awaiting release", false); } };
  useEffect(() => { void loadPayouts(); }, [token]);
  type StuckPayout = Awaited<ReturnType<typeof api.listPayoutsNeedingAttention>>["payouts"][number];
  const [stuck, setStuck] = useState<StuckPayout[]>([]);
  const loadStuck = async () => { if (!token) return; try { setStuck((await api.listPayoutsNeedingAttention(token)).payouts); markSection("Payouts needing attention", true); } catch { setStuck([]); markSection("Payouts needing attention", false); } };
  useEffect(() => { void loadStuck(); }, [token]);
  const retryStuck = async (p: StuckPayout) => {
    if (!token || !window.confirm(`Send the failed transfer to ${p.applicantName} (${p.phone}) again? Kuula first confirms with MarzPay that the earlier attempt failed.`)) return;
    setError(""); setNotice("");
    try { const r = await api.retryPayout(token, p.applicationId); setNotice(r.ok ? "Transfer sent again to MarzPay." : `Not sent: ${r.result?.reason || "MarzPay refused it"}`); await loadStuck(); }
    catch (e) { setError(e instanceof ApiError ? e.message : "The transfer could not be retried."); }
  };
  const cancelStuck = async (p: StuckPayout) => {
    if (!token) return;
    const reason = window.prompt(`Cancel the payout to ${p.applicantName}? No money was sent; the customer will be told and can apply again. Reason (at least 20 characters):`);
    if (!reason) return;
    setError(""); setNotice("");
    try { await api.cancelPayout(token, p.applicationId, reason); setNotice("Payout cancelled and the customer notified."); await loadStuck(); }
    catch (e) { setError(e instanceof ApiError ? e.message : "The payout could not be cancelled."); }
  };
  const release = async (payout: Payout) => {
    if (!token || releasing) return;
    if (!window.confirm(`Send ${formatUGX(payout.netAmount)} to ${payout.applicantName} (${payout.phone})?${payout.netAmount < payout.amount ? ` This is the approved ${formatUGX(payout.amount)} less the ${formatUGX(payout.amount - payout.netAmount)} payout fee.` : ""} This sends real money.`)) return;
    setReleasing(payout.applicationId); setError(""); setNotice("");
    try { const result = await api.releasePayout(token, payout.applicationId); setNotice(result.message); await Promise.all([loadPayouts(), load()]); }
    catch (e) { setError(e instanceof ApiError ? e.message : "The payout could not be released."); }
    finally { setReleasing(null); }
  };
  const verify = async () => {
    if (!token || !selected) return;
    setNotice(""); setError("");
    try {
      const result = await api.verifyReconciliationWithProvider(token, String(selected.id));
      if (result.lookup === "error") setError(`MarzPay could not be checked: ${result.message || "unknown error"}`);
      else if (result.lookup === "not_found") setNotice("MarzPay has no record of this transaction yet. Nothing was changed.");
      else if (result.settlement?.body.settled) setNotice(`MarzPay reports "${result.providerStatus}". The transaction has been settled accordingly.`);
      else setNotice(`MarzPay reports "${result.providerStatus}". ${String(result.settlement?.body.error || "No change was needed.")}`);
      await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Verification failed."); }
  };
  const review = async () => { if(!token||!selected||!note.trim()) { setError("Enter a reconciliation review note."); return; } try { await api.reviewReconciliation(token,String(selected.id),note.trim()); setNote(""); await load(); } catch(e) { setError(e instanceof Error ? e.message : "Review could not be saved."); } };
  return <AdminLayout activeScreen="admin-reconciliation" onNavigate={onNavigate} title="Reconciliation"><AdminPageHeader title="Financial reconciliation" subtitle="Provider transactions and immutable ledger journals"/>{error&&<p role="alert" style={{color:"#B91C1C"}}>{error}</p>}{notice&&<p role="status" style={{color:"#166534"}}>{notice}</p>}{unavailable.length>0&&<div role="alert" className="kx-alert kx-alert--error">These sections could not be loaded, so they may have items that are not shown: {unavailable.join(", ")}. <button type="button" onClick={()=>{void loadRefunds();void loadRuns();void loadPayouts();void loadStuck();loadLiquidity();}}>Retry</button></div>}{token&&<TibaPayLegacyReconciliationPanel token={token}/>}{token&&<TibaPayDestinationPanel token={token}/>}<div className="kuula-loan-status-tabs" role="group" aria-label="Reconciliation status">{["open","awaiting_provider","reconciliation_required","reviewed","matched","all"].map(value=><button type="button" key={value} aria-pressed={status===value} className={`kuula-loan-status-tab${status===value?" is-selected":""}`} onClick={()=>setStatus(value)}>{value.charAt(0).toUpperCase()+value.slice(1).replaceAll("_"," ")}</button>)}</div>{payouts.length>0&&<AdminCard><h3 style={{marginTop:0}}>Payouts awaiting release</h3><p style={{fontSize:12,color:"#56657A",marginTop:0}}>Approved loans the borrower has accepted. Releasing sends the money; it must be done by someone who did not review or approve the loan.</p>{payouts.map(p=><div key={p.batchId} style={{display:"flex",flexWrap:"wrap",alignItems:"center",gap:10,padding:"8px 0",borderTop:"1px solid #E2E8F0"}}><div style={{flex:"1 1 200px",minWidth:0}}><strong>{p.applicantName}</strong><div style={{fontSize:12}}>Sends {formatUGX(p.netAmount)}{p.netAmount<p.amount?` (approved ${formatUGX(p.amount)} less fee)`:""} · {p.network.toUpperCase()} {p.phone} · {p.legs} transfer{p.legs===1?"":"s"}</div></div><button type="button" className="kx-btn kx-btn--primary" disabled={releasing!==null} onClick={()=>void release(p)}>{releasing===p.applicationId?"Releasing…":"Release payout"}</button></div>)}</AdminCard>}<AdminCard><h3 style={{marginTop:0}}>Daily MarzPay reconciliation</h3><p style={{fontSize:12,color:"#56657A",marginTop:0}}>Compares every Kuula MarzPay transaction of a day with MarzPay's own records. Runs automatically each morning for the previous day.</p><div style={{display:"flex",flexWrap:"wrap",gap:8,alignItems:"center",marginBottom:10}}><input type="date" aria-label="Day to reconcile" value={runDay} onChange={e=>setRunDay(e.target.value)}/><button type="button" className="kx-btn kx-btn--primary" onClick={()=>void runReconciliation()}>Run for this day</button></div>{runs.length===0?<p style={{fontSize:13}}>No runs yet.</p>:runs.slice(0,10).map(run=><button key={run.id} onClick={()=>void openRun(run)} style={{display:"flex",width:"100%",justifyContent:"space-between",padding:"6px 0",border:"none",borderTop:"1px solid #E2E8F0",background:"none",cursor:"pointer",textAlign:"left"}}><span>{String(run.day).slice(0,10)}</span><span>{run.status==="failed"?`failed: ${run.error||""}`:`${run.summary?.matched??0} matched · ${run.exception_count} exception${run.exception_count===1?"":"s"}`}</span><StatusBadge status={run.status}/></button>)}{runExceptions&&<div style={{marginTop:10}}><strong>Exceptions for {runExceptions.day}</strong>{runExceptions.rows.length===0?<p style={{fontSize:13}}>None: every transaction matched.</p>:<ul style={{fontSize:12,paddingLeft:18}}>{runExceptions.rows.map((row,i)=><li key={i}>{String(row.kind).replaceAll("_"," ")}: {String(row.reference ?? (Array.isArray(row.references)?row.references.join(" / "):""))} {row.kuulaStatus?`Kuula ${String(row.kuulaStatus)}`:""} {row.providerStatus?`MarzPay ${String(row.providerStatus)}`:""} {row.amount!=null?formatUGX(Number(row.amount)):""}{row.providerAmount!=null?` (MarzPay ${formatUGX(Number(row.providerAmount))} vs Kuula ${formatUGX(Number(row.kuulaAmount))})`:""}</li>)}</ul>}</div>}</AdminCard>{(refundData.refundable.length>0||refundData.refunds.length>0)&&<AdminCard><h3 style={{marginTop:0}}>Refunds</h3><p style={{fontSize:12,color:"#56657A",marginTop:0}}>Customer money Kuula holds but could not apply to a loan. One person requests a refund; a different person approves and sends it.</p>{refundData.refundable.map(s=><div key={s.transactionId} style={{display:"flex",gap:10,alignItems:"center",flexWrap:"wrap",padding:"6px 0",borderTop:"1px solid #E2E8F0"}}><div style={{flex:"1 1 200px",minWidth:0}}><strong>{s.customerName}</strong><div style={{fontSize:12}}>{formatUGX(s.refundable)} held · {s.reference}</div></div><button type="button" className="kx-btn kx-btn--secondary" onClick={()=>void startRefund(s)}>Request refund</button></div>)}{refundData.refunds.slice(0,20).map(r=><div key={r.id} style={{display:"flex",gap:10,alignItems:"center",flexWrap:"wrap",padding:"6px 0",borderTop:"1px solid #E2E8F0"}}><div style={{flex:"1 1 200px",minWidth:0}}><strong>{r.full_name}</strong><div style={{fontSize:12}}>{formatUGX(r.amount)} to {r.phone} · {r.reason}{r.failure_reason?` · ${r.failure_reason}`:""}</div></div><StatusBadge status={r.status}/>{r.status==="requested"&&<><button type="button" className="kx-btn kx-btn--primary" onClick={()=>void decideRefund(r.id,true)}>Approve &amp; send</button><button type="button" className="kx-btn kx-btn--secondary" onClick={()=>void decideRefund(r.id,false)}>Cancel</button></>}</div>)}</AdminCard>}{liquidity&&<AdminCard><h3 style={{marginTop:0}}>Liquidity</h3><div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(150px,1fr))",gap:10,fontSize:13}}><div>MarzPay wallet<br/><strong>{liquidity.wallet.availableUgx==null?"Unavailable":formatUGX(liquidity.wallet.availableUgx)}</strong></div><div>Committed to payouts<br/><strong>{formatUGX(liquidity.committed.total)}</strong></div><div>Free after commitments<br/><strong>{liquidity.freeAfterCommitments==null?"—":formatUGX(liquidity.freeAfterCommitments)}</strong></div><div>Expected next 4 weeks<br/><strong>{formatUGX(liquidity.expectedInflows.weekly.slice(0,4).reduce((sum,week)=>sum+week.expected,0))}</strong></div><div>Overdue, still collectible<br/><strong>{formatUGX(liquidity.expectedInflows.overdueCollectible)}</strong></div></div></AdminCard>}{stuck.length>0&&<AdminCard><h3 style={{marginTop:0}}>Payouts needing attention</h3><p style={{fontSize:12,color:"#56657A",marginTop:0}}>Released payouts that stopped. Retry re-sends a transfer MarzPay confirms failed; Cancel closes a payout that sent no money, so the customer can apply again. Both must be done by someone who did not work on the loan.</p>{stuck.map(p=><div key={p.batchId} style={{display:"flex",gap:10,alignItems:"center",flexWrap:"wrap",padding:"8px 0",borderTop:"1px solid #E2E8F0"}}><div style={{flex:"1 1 200px",minWidth:0}}><strong>{p.applicantName}</strong><div style={{fontSize:12}}>{formatUGX(p.amount)} · {p.phone} · {p.totalSettled>0?`${formatUGX(p.totalSettled)} already sent · `:""}{p.failureReason||p.status.replaceAll("_"," ")}</div></div><button type="button" className="kx-btn kx-btn--secondary" disabled={!p.canRetry} title={p.canRetry?"":"Nothing to retry, or a transfer is held for review"} onClick={()=>void retryStuck(p)}>Retry</button><button type="button" className="kx-btn kx-btn--secondary" disabled={!p.canCancel} title={p.canCancel?"":"Money was already sent or a transfer is in progress"} onClick={()=>void cancelStuck(p)}>Cancel payout</button></div>)}</AdminCard>}{loading?<AdminCard>Loading transactions…</AdminCard>:rows.length===0?<AdminCard>No transactions in this reconciliation state.</AdminCard>:<div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:14}}><AdminCard>{rows.map(row=><button key={String(row.id)} onClick={()=>void select(row)} style={{display:"block",width:"100%",textAlign:"left",padding:10,marginBottom:7,border:"1px solid #E2E8F0",borderRadius:9,background:"white"}}><strong>{String(row.reference)}</strong><div>{String(row.type)} · {formatUGX(Number(row.amount||0))}</div><StatusBadge status={String(row.reconciliationStatus||row.status)}/></button>)}</AdminCard><AdminCard>{!selected?"Select a transaction to inspect its journal.":<><h3>{String(selected.reference)}</h3><p>Provider: {String(selected.provider||"Not recorded")}</p><p>Provider status: {String(selected.providerStatus||"Not recorded")}</p><p>Journal: {journal ? "Posted and balanced record available" : "No posted journal"}</p>{selected.providerFee!=null&&<p>MarzPay charge: {formatUGX(Number(selected.providerFee))}</p>}{selected.provider==="marzpay"&&selected.status==="pending"&&<p><button type="button" className="kx-btn kx-btn--primary" onClick={()=>void verify()}>Check status with MarzPay</button></p>}{selected.reconciliationStatus==="reconciliation_required"&&<><textarea aria-label="Review note" value={note} onChange={e=>setNote(e.target.value)} placeholder="Required review note" style={{width:"100%",minHeight:80}}/><button type="button" className="kx-btn kx-btn--primary" onClick={()=>void review()}>Mark reviewed</button></>}</>}</AdminCard></div>}</AdminLayout>;
}
