import {Router} from "express";
import {Prisma} from "@prisma/client";
import prisma from "../lib/prisma.js";
import {authenticateToken,requirePermissions} from "../middleware/auth.js";
import {AppError} from "../middleware/error-handler.js";
import {parseLegacySnapshot} from "../lib/tibapay-legacy-exposure.js";
import {CONSENT_VERSION} from "../lib/tibapay-intake.js";
const router=Router();
router.use(authenticateToken,requirePermissions("reconciliation.manage"));
router.use((_req,res,next)=>{res.set("Cache-Control","no-store");if(process.env.TIBAPAY_LEGACY_SYNC_ENABLED!=="true"){res.status(404).json({error:"Legacy reconciliation unavailable"});return;}next();});
function id(value:unknown){const result=String(value||"");if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(result))throw new AppError("Invalid borrower reference",400);return result;}
router.get("/",async(_req,res)=>{
 const rows=await prisma.tibaPayLegacyExposure.findMany({orderBy:{receivedAt:"desc"},take:100,select:{userId:true,snapshotHash:true,observedAt:true,verifiedAt:true,payload:true}});
 res.json({records:rows.map(r=>({userId:r.userId,snapshotHash:r.snapshotHash,observedAt:r.observedAt,verifiedAt:r.verifiedAt,totals:parseLegacySnapshot(r.payload,new Date(),false).totals})),financialApproval:false});
});
router.get("/:userId",async(req,res)=>{
 const userId=id(req.params.userId);
 const row=await prisma.tibaPayLegacyExposure.findUnique({where:{userId}});
 if(!row)throw new AppError("Legacy snapshot not found",404);
 await prisma.auditEvent.create({data:{actorId:req.user!.userId,subjectUserId:userId,action:"tibapay.legacy_snapshot_viewed",resourceType:"tibapay_legacy_exposure",resourceId:userId}});
 res.json({userId,snapshot:parseLegacySnapshot(row.payload,new Date(),false),verifiedAt:row.verifiedAt,verificationRef:row.verificationRef,financialApproval:false});
});
router.post("/:userId/verify",async(req,res)=>{
 const userId=id(req.params.userId),actor=req.user!.userId,hash=req.body?.snapshotHash,ref=req.body?.verificationRef;
 if(req.user!.role!=="finance")throw new AppError("Independent finance officer required",403);
 if(req.body?.providerStatementsChecked!==true||typeof ref!=="string"||! /^[A-Za-z0-9._:/-]{8,160}$/.test(ref)||typeof hash!=="string"||! /^[a-f0-9]{64}$/.test(hash))throw new AppError("Provider statement verification evidence required",400);
 await prisma.$transaction(async tx=>{
  await tx.$queryRaw(Prisma.sql`SELECT id FROM users WHERE id=${userId}::uuid FOR UPDATE`);
  const row=await tx.tibaPayLegacyExposure.findUnique({where:{userId}}),link=await tx.tibaPayBorrowerLink.findUnique({where:{userId}});
  if(!row||row.snapshotHash!==hash||!link||link.revokedAt||link.consentVersion!==CONSENT_VERSION)throw new AppError("Current consent and matching snapshot required",409);
  if(Date.now()-row.observedAt.getTime()>15*60000)throw new AppError("Refresh legacy exposure before verification",409);
  const snapshot=parseLegacySnapshot(row.payload,new Date(),false);
  if(snapshot.totals.exceptionCount)throw new AppError("Unresolved legacy financial exceptions",409);
  const reviewer=await tx.tibaPayCreditReview.findFirst({where:{intake:{userId},OR:[{officerId:actor},{managerId:actor},{finalApproverId:actor},{assignedOfficerId:actor},{assignedManagerId:actor},{assignedFinalId:actor}]}});
  if(reviewer||actor===userId)throw new AppError("Independent finance verification required",403);
  await tx.tibaPayLegacyExposure.update({where:{userId},data:{verifiedBy:actor,verifiedAt:new Date(),verificationRef:ref}});
  await tx.auditEvent.create({data:{actorId:actor,subjectUserId:userId,action:"tibapay.legacy_snapshot_verified",resourceType:"tibapay_legacy_exposure",resourceId:userId,metadata:{snapshotHash:hash,verificationRef:ref,...snapshot.totals}}});
 });
 res.json({verified:true,financialApproval:false});
});
export default router;
