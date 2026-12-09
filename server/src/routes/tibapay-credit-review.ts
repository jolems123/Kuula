import { Router, Request, Response, NextFunction } from "express";
import { Prisma } from "@prisma/client";
import prisma from "../lib/prisma.js";
import { authenticateToken, requirePermissions } from "../middleware/auth.js";
import { AppError } from "../middleware/error-handler.js";
import { roleFitsLevel } from "../lib/credit-roles.js";
import { OPEN_LOAN_STATES } from "../lib/tibapay-intake.js";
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
 if(!row||row.status!=="review_required"||!link||link.revokedAt||row.user.deletedAt||!row.user.phoneVerified||!row.user.kycVerified||kyc?.status!=="verified")throw new AppError("Current verified consent and identity required",409);
 return row;
}
async function audit(tx:Prisma.TransactionClient,actorId:string,userId:string,id:string,action:string,rationale:string){
 await tx.auditEvent.create({data:{actorId,subjectUserId:userId,resourceType:"tibapay_intake",resourceId:id,action,metadata:{rationale}}});
}
async function assessment(tx:Prisma.TransactionClient,row:{id:string;userId:string;amount:bigint;installments:number},evidence:ReturnType<typeof parseEvidence>){
 const [loans,repayments,pending]=await Promise.all([
 tx.loanApplication.aggregate({where:{applicantId:row.userId,status:{in:OPEN_LOAN_STATES}},_sum:{amount:true}}),
 // Conservative: all unpaid scheduled amounts, not assumed monthly amortization.
 tx.repayment.findMany({where:{userId:row.userId,status:{notIn:["paid","completed","cancelled"]}},select:{total:true,amountPaid:true}}),
 tx.tibaPayHealthcareIntake.aggregate({where:{userId:row.userId,id:{not:row.id},status:"review_required"},_sum:{amount:true}})]);
 const scheduledKuulaDebt=repayments.reduce((sum,r)=>sum+Math.max(0,Number(r.total-r.amountPaid)),0);
 return calculateReview({principal:Number(row.amount),installments:row.installments,openKuulaPrincipal:Number(loans._sum.amount??0n),scheduledKuulaDebt,pendingHealthcarePrincipal:Number(pending._sum.amount??0n),evidence,policy:reviewPolicy()});
}
router.get("/:id",async(req,res)=>{
 const id=uuid(String(req.params.id)), role=req.user!.role;
 if(![1,2,3].some(level=>roleFitsLevel(role,level)))throw new AppError("Credit reviewer required",403);
 const row=await prisma.tibaPayHealthcareIntake.findUnique({where:{id},include:{review:true}});
 if(!row)throw new AppError("Healthcare request not found",404);
 await prisma.auditEvent.create({data:{actorId:req.user!.userId,subjectUserId:row.userId,action:"tibapay.review_viewed",resourceType:"tibapay_intake",resourceId:id}});
 res.json({id,stage:row.review?.stage??"officer_review",status:row.status,review:row.review,financialApproval:false});
});
router.post("/:id/evidence",async(req,res)=>{
 if(!roleFitsLevel(req.user!.role,1))throw new AppError("Loan officer required",403);
 const id=uuid(String(req.params.id)),actor=req.user!.userId,evidence=parseEvidence(req.body||{}),rationale=note(req.body?.rationale);
 const result=await prisma.$transaction(async tx=>{
  const row=await caseLocked(tx,id);
  if(row.review&&row.review.stage!=="officer_review")throw new AppError("Review already submitted",409);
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
  if(actor===review.officerId||actor===review.managerId)throw new AppError("Independent reviewer required",403);
  const evidence=parseEvidence(review.evidence as Record<string,unknown>);
  const computed=await assessment(tx,row,evidence);
  if(action==="recommend"&&!computed.conditionallyEligible)throw new AppError("Affordability or policy conditions not met",409);
  const stage=action==="return"?"officer_review":action==="decline"?"not_recommended":level===2?"final_review":"conditional_recommendation";
  const updated=await tx.tibaPayCreditReview.update({where:{intakeId:id},data:{stage,assessment:computed,managerId:action==="return"?null:level===2?actor:review.managerId,finalApproverId:action==="return"?null:level===3?actor:null,decidedAt:new Date()}});
  await audit(tx,actor,row.userId,id,"tibapay."+stage,rationale);
  return updated;
 });
 res.json({stage:result.stage,assessment:result.assessment,financialApproval:false,settlementEnabled:false});
});
export default router;
