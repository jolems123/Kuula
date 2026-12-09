import { Router, Request, Response, NextFunction } from "express";
import { Prisma } from "@prisma/client";
import prisma from "../lib/prisma.js";
import { authenticateToken, hasPermission, requirePermissions } from "../middleware/auth.js";
import { AppError } from "../middleware/error-handler.js";
import { roleFitsLevel } from "../lib/credit-roles.js";
import { lockCreditGate, makeProposalTerms, proposalEnabled, publicProposal } from "../lib/tibapay-proposal.js";
import { freshVerifiedLegacy } from "../lib/tibapay-legacy-exposure.js";
import { OPEN_LOAN_STATES, CONSENT_VERSION } from "../lib/tibapay-intake.js";
import { calculateReview, parseEvidence, reviewPolicy } from "../lib/tibapay-credit-review.js";
const router=Router();
router.use(authenticateToken,requirePermissions("loan.review"));
router.use((_req:Request,res:Response,next:NextFunction)=>{
 res.set("Cache-Control","no-store");
 if(process.env.TIBAPAY_PARTNER_ENABLED!=="true"||process.env.TIBAPAY_INTAKE_ENABLED!=="true"||process.env.TIBAPAY_REVIEW_ENABLED!=="true"){res.status(404).json({error:"Healthcare review unavailable"});return;}
 next();
});
function uuid(value:string){if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value))throw new AppError("Invalid request reference",400);return value;}
function note(value:unknown){if(typeof value!=="string"||value.trim().length<20||value.length>1000)throw new AppError("Record a meaningful review rationale",400);return value.trim();}
async function caseLocked(tx:Prisma.TransactionClient,id:string){
 const initial=await tx.tibaPayHealthcareIntake.findUnique({where:{id}});
 if(!initial)throw new AppError("Healthcare request not found",404);
 await tx.$queryRaw(Prisma.sql`SELECT id FROM users WHERE id=${initial.userId}::uuid FOR UPDATE`);
 const row=await tx.tibaPayHealthcareIntake.findUnique({where:{id},include:{review:true,user:{select:{phoneVerified:true,kycVerified:true,deletedAt:true}}}});
 const link=await tx.tibaPayBorrowerLink.findUnique({where:{userId:initial.userId}});
 const kyc=await tx.kycSubmission.findFirst({where:{userId:initial.userId},orderBy:{version:"desc"},select:{status:true}});
 if(!row||row.status!=="review_required"||!link||link.revokedAt||link.consentVersion!==CONSENT_VERSION||row.user.deletedAt||!row.user.phoneVerified||!row.user.kycVerified||kyc?.status!=="verified")throw new AppError("Current verified consent and identity required",409);
 return row;
}
async function audit(tx:Prisma.TransactionClient,actorId:string,userId:string,id:string,action:string,rationale:string){
 await tx.auditEvent.create({data:{actorId,subjectUserId:userId,resourceType:"tibapay_intake",resourceId:id,action,metadata:{rationale}}});
}
async function assessment(tx:Prisma.TransactionClient,row:{id:string;userId:string;amount:bigint;installments:number},evidence:ReturnType<typeof parseEvidence>){
 const [loans,repayments,pending,legacy]=await Promise.all([
 tx.loanApplication.aggregate({where:{applicantId:row.userId,status:{in:OPEN_LOAN_STATES}},_sum:{amount:true}}),
 // Conservative: all unpaid scheduled amounts, not assumed monthly amortization.
 tx.repayment.findMany({where:{userId:row.userId,status:{notIn:["paid","completed","cancelled"]}},select:{total:true,amountPaid:true}}),
 tx.tibaPayHealthcareIntake.aggregate({where:{userId:row.userId,id:{not:row.id},status:"review_required"},_sum:{amount:true}}),
 tx.tibaPayLegacyExposure.findUnique({where:{userId:row.userId}})]);
 const scheduledKuulaDebt=repayments.reduce((sum,r)=>sum+Math.max(0,Number(r.total-r.amountPaid)),0);
 const verifiedLegacy=freshVerifiedLegacy(legacy);
 // Treat all verified outstanding legacy debt as due in the affordability period,
 // and never reduce a previously attested obligation based on the snapshot.
 const conservativeEvidence=verifiedLegacy?{...evidence,legacyTibaPayPrincipal:Math.max(evidence.legacyTibaPayPrincipal,verifiedLegacy.totals.exposurePrincipal),legacyTibaPayMonthlyDebt:Math.max(evidence.legacyTibaPayMonthlyDebt,verifiedLegacy.totals.outstanding)}:evidence;
 const computed=calculateReview({principal:Number(row.amount),installments:row.installments,openKuulaPrincipal:Number(loans._sum.amount??0n),scheduledKuulaDebt,pendingHealthcarePrincipal:Number(pending._sum.amount??0n),evidence:conservativeEvidence,policy:reviewPolicy()});
 return {...computed,legacySnapshotVerified:Boolean(verifiedLegacy),legacySnapshotHash:verifiedLegacy?.snapshotHash??null};

}
router.get("/staff/options",requirePermissions("admin.manage"),async(_req,res)=>{
 const staff=await prisma.user.findMany({where:{deletedAt:null,phoneVerified:true,role:{in:["loan_officer","officer","credit_manager","manager","final_approver","administrator","super_admin","admin"]}},select:{id:true,fullName:true,role:true},orderBy:{fullName:"asc"},take:250});
 res.json({staff});
});
router.post("/:id/assign",requirePermissions("admin.manage"),async(req,res)=>{
 const id=uuid(String(req.params.id)),actor=req.user!.userId;
 const officer=uuid(String(req.body?.officerId||"")),manager=uuid(String(req.body?.managerId||"")),final=uuid(String(req.body?.finalApproverId||""));
 const rationale=note(req.body?.rationale);
 if(new Set([officer,manager,final]).size!==3)throw new AppError("Three separate reviewers required",400);
 await prisma.$transaction(async tx=>{
  const row=await caseLocked(tx,id);
  if(row.review&&row.review.stage!=="officer_review")throw new AppError("Only cases awaiting officer review can be assigned",409);
  const users=await tx.user.findMany({where:{id:{in:[officer,manager,final]},deletedAt:null,phoneVerified:true},select:{id:true,role:true}});
  for(const [i,uid] of [officer,manager,final].entries())if(!roleFitsLevel(users.find(u=>u.id===uid)?.role,i+1))throw new AppError("Invalid reviewer role or account",400);
  const data={assignedOfficerId:officer,assignedManagerId:manager,assignedFinalId:final};
  await tx.tibaPayCreditReview.upsert({where:{intakeId:id},create:{intakeId:id,...data},update:data});
  await audit(tx,actor,row.userId,id,"tibapay.review_assigned",rationale);
 });
 res.json({assigned:true});
});
router.get("/:id",async(req,res)=>{
 const id=uuid(String(req.params.id)), role=req.user!.role;
 if(![1,2,3].some(level=>roleFitsLevel(role,level)))throw new AppError("Credit reviewer required",403);
 const row=await prisma.tibaPayHealthcareIntake.findUnique({where:{id},include:{review:true,proposals:{orderBy:{preparedAt:"desc"},take:1}}});
 if(!row)throw new AppError("Healthcare request not found",404);
 if(!hasPermission(role,"admin.manage") && ![row.review?.assignedOfficerId,row.review?.assignedManagerId,row.review?.assignedFinalId].includes(req.user!.userId))throw new AppError("Case outside assigned workload",403);
 await prisma.auditEvent.create({data:{actorId:req.user!.userId,subjectUserId:row.userId,action:"tibapay.review_viewed",resourceType:"tibapay_intake",resourceId:id}});
 res.json({id,stage:row.review?.stage??"officer_review",status:row.status,review:row.review,proposalEnabled:proposalEnabled(),proposal:row.proposals[0]?publicProposal(row.proposals[0]):null,financialApproval:false});
});
router.post("/:id/evidence",async(req,res)=>{
 if(!roleFitsLevel(req.user!.role,1))throw new AppError("Loan officer required",403);
 const id=uuid(String(req.params.id)),actor=req.user!.userId,evidence=parseEvidence(req.body||{}),rationale=note(req.body?.rationale);
 const result=await prisma.$transaction(async tx=>{
  const row=await caseLocked(tx,id);
  if(row.review?.assignedOfficerId!==actor)throw new AppError("Case outside assigned workload",403);
  if(row.review.stage!=="officer_review")throw new AppError("Review already submitted",409);
  const computed=await assessment(tx,row,evidence);
  const review=await tx.tibaPayCreditReview.upsert({where:{intakeId:id},create:{intakeId:id,stage:"manager_review",officerId:actor,evidence,assessment:computed,reviewedAt:new Date()},update:{stage:"manager_review",officerId:actor,evidence,assessment:computed,reviewedAt:new Date()}});
  await audit(tx,actor,row.userId,id,"tibapay.officer_review_submitted",rationale);
  return review;
 });
 res.json({stage:result.stage,assessment:result.assessment,financialApproval:false});
});
router.post("/:id/decision",async(req,res)=>{
 const id=uuid(String(req.params.id)),actor=req.user!.userId,role=req.user!.role,rationale=note(req.body?.rationale),action=req.body?.action;
 if(!["recommend","return","decline"].includes(action))throw new AppError("Invalid review decision",400);
 const result=await prisma.$transaction(async tx=>{
  const row=await caseLocked(tx,id),review=row.review;
  if(!review||!review.evidence)throw new AppError("Officer review required",409);
  const level=review.stage==="manager_review"?2:review.stage==="final_review"?3:0;
  if(!level||!roleFitsLevel(role,level))throw new AppError("Current review level not authorized",403);
  if((level===2?review.assignedManagerId:review.assignedFinalId)!==actor)throw new AppError("Case outside assigned workload",403);
  if(actor===review.officerId||actor===review.managerId)throw new AppError("Independent reviewer required",403);
  const evidence=parseEvidence(review.evidence as Record<string,unknown>);
  const computed=await assessment(tx,row,evidence);
  if(action==="recommend"&&level===3&&(!review.assessment || ["policyVersion","annualNominalRateBps","principal","total","existingMonthlyDebt","affordableMonthly","combinedPrincipal","legacySnapshotHash","legacySnapshotVerified"].some(key=>(computed as Record<string,unknown>)[key]!==(review.assessment as Record<string,unknown>)[key])))throw new AppError("Assessment changed; return for renewed review",409);
  if(action==="recommend"&&!computed.conditionallyEligible)throw new AppError("Affordability or policy conditions not met",409);
  const stage=action==="return"?"officer_review":action==="decline"?"not_recommended":level===2?"final_review":"conditional_recommendation";
  const updated=await tx.tibaPayCreditReview.update({where:{intakeId:id},data:{stage,assessment:computed,managerId:action==="return"?null:level===2?actor:review.managerId,finalApproverId:action==="return"?null:level===3?actor:null,decidedAt:new Date()}});
  await audit(tx,actor,row.userId,id,"tibapay."+stage,rationale);
  return updated;
 });
 res.json({stage:result.stage,assessment:result.assessment,financialApproval:false,settlementEnabled:false});
});
router.post("/:id/proposal",requirePermissions("loan.approve"),async(req,res)=>{
 if(!proposalEnabled())throw new AppError("Proposal preparation unavailable",404);
 if(!roleFitsLevel(req.user!.role,3))throw new AppError("Final credit reviewer required",403);
 const id=uuid(String(req.params.id)),actor=req.user!.userId,rationale=note(req.body?.rationale);
 const result=await prisma.$transaction(async tx=>{
  const row=await caseLocked(tx,id),review=row.review;
  if(review?.stage!=="conditional_recommendation"||review.finalApproverId!==actor||review.assignedFinalId!==actor||!review.evidence||!review.assessment)throw new AppError("Assigned final recommendation required",409);
  await lockCreditGate(tx,row.userId);
  const legacy=await tx.tibaPayLegacyExposure.findUnique({where:{userId:row.userId}});
  const fresh=freshVerifiedLegacy(legacy);
  if(!fresh||!legacy?.verifiedBy||[review.officerId,review.managerId,review.finalApproverId].includes(legacy.verifiedBy))throw new AppError("Fresh independent legacy reconciliation required",409);
  // Conservative pilot: no existing open Kuula loans or other pending healthcare requests.
  if(await tx.loanApplication.count({where:{applicantId:row.userId,status:{in:OPEN_LOAN_STATES}}}))throw new AppError("Existing Kuula credit prevents provisional hold",409);
  if(await tx.tibaPayHealthcareIntake.count({where:{userId:row.userId,id:{not:id},status:"review_required"}}))throw new AppError("Other healthcare requests must be resolved first",409);
  const authority=await tx.$queryRaw<Array<{max_amount:bigint}>>(Prisma.sql`SELECT max_amount FROM credit_authority_limits WHERE role=${req.user!.role} LIMIT 1`);
  if(!authority[0]||authority[0].max_amount<row.amount)throw new AppError("Configured approval authority required",403);
  const computed=await assessment(tx,row,parseEvidence(review.evidence as Record<string,unknown>));
  const keys=["policyVersion","annualNominalRateBps","principal","total","existingMonthlyDebt","affordableMonthly","combinedPrincipal","legacySnapshotHash","legacySnapshotVerified"];
  if(!computed.conditionallyEligible||!computed.legacySnapshotVerified||keys.some(k=>(computed as Record<string,unknown>)[k]!==(review.assessment as Record<string,unknown>)[k]))throw new AppError("Review inputs changed; renew the credit review",409);
  const now=new Date(), existing=await tx.tibaPayProposal.findFirst({where:{userId:row.userId,state:{in:["prepared","acknowledged"]},expiresAt:{gt:now}},orderBy:{preparedAt:"desc"}});
  if(existing){if(existing.intakeId!==id)throw new AppError("Another provisional hold exists",409);return existing;}
  const expiresAt=new Date(Math.min(now.getTime()+10*60000,legacy.observedAt.getTime()+15*60000,legacy.verifiedAt!.getTime()+24*3600000));
  if(expiresAt.getTime()-now.getTime()<60000)throw new AppError("Refresh verified financial snapshot before preparing",409);
  const {terms,termsHash}=makeProposalTerms(computed,row.billRef,row.hospitalRef);
  const created=await tx.tibaPayProposal.create({data:{intakeId:id,userId:row.userId,principal:row.amount,terms,termsHash,legacyHash:fresh.snapshotHash,preparedBy:actor,preparedAt:now,expiresAt}});
  await audit(tx,actor,row.userId,id,"tibapay.proposal_prepared",rationale);
  return created;
 });
 res.json({proposal:publicProposal(result)});
});
router.post("/:id/reopen",requirePermissions("loan.approve"),async(req,res)=>{
 if(!roleFitsLevel(req.user!.role,3))throw new AppError("Final credit reviewer required",403);
 const id=uuid(String(req.params.id)),actor=req.user!.userId,rationale=note(req.body?.rationale);
 await prisma.$transaction(async tx=>{
  const row=await caseLocked(tx,id);
  if(row.review?.assignedFinalId!==actor||row.review.stage!=="conditional_recommendation")throw new AppError("Assigned final reviewer required",403);
  await tx.tibaPayProposal.updateMany({where:{intakeId:id,state:{in:["prepared","acknowledged"]}},data:{state:"released"}});
  await tx.tibaPayCreditReview.update({where:{intakeId:id},data:{stage:"officer_review",managerId:null,finalApproverId:null}});
  await audit(tx,actor,row.userId,id,"tibapay.review_reopened",rationale);
 });
 res.json({reopened:true});
});
export default router;
