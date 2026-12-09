import {Router} from "express";
import {Prisma} from "@prisma/client";
import prisma from "../lib/prisma.js";
import {authenticateToken,requirePermissions} from "../middleware/auth.js";
import {AppError} from "../middleware/error-handler.js";
import {opaqueReference} from "../lib/tibapay-intake.js";
import {destinationAccountHash,sourceIsFresh} from "../lib/tibapay-hospital-destination.js";
import {normalizeUgandaMobileMoneyPhone} from "../lib/marzpay.js";
const router=Router();
router.use(authenticateToken,requirePermissions("reconciliation.manage"));
router.use((_req,res,next)=>{res.set("Cache-Control","no-store");if(process.env.TIBAPAY_DESTINATION_CHECK_ENABLED!=="true"){res.status(404).json({error:"Destination check unavailable"});return;}next();});
type Profile={id:string;network:string;beneficiary_reference:string;expires_at:Date|null;max_single_amount:bigint;max_daily_amount:bigint|null};
router.get("/",async(_req,res)=>{
 const records=await prisma.tibaPayHospitalDestination.findMany({orderBy:{observedAt:"desc"},take:100,select:{hospitalRef:true,sourceHash:true,accountHash:true,network:true,maskedAccount:true,sourceVerifiedAt:true,observedAt:true,profileId:true,checkedAt:true}});
 res.json({records:records.map(({accountHash,...row})=>({...row,sourceFresh:sourceIsFresh({...row,accountHash}),verificationRecorded:!!row.checkedAt})),settlementEnabled:false});
});
router.post("/:hospitalRef/check",async(req,res)=>{
 if(req.user!.role!=="finance")throw new AppError("Independent finance role required",403);
 const actor=req.user!.userId,hospitalRef=opaqueReference(req.params.hospitalRef),profileId=String(req.body?.profileId||""),sourceHash=req.body?.sourceHash,evidenceRef=req.body?.evidenceRef;
 if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(profileId)||typeof sourceHash!=="string"||! /^[a-f0-9]{64}$/.test(sourceHash)||typeof evidenceRef!=="string"||! /^[A-Za-z0-9._:/-]{8,160}$/.test(evidenceRef)||req.body?.ownershipChecked!==true)throw new AppError("Independent ownership evidence required",400);
 await prisma.$transaction(async tx=>{
  await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${"tibapay:destination:"+hospitalRef},0))::text`);
  const source=await tx.tibaPayHospitalDestination.findUnique({where:{hospitalRef}});
  if(!source||source.sourceHash!==sourceHash||!sourceIsFresh(source))throw new AppError("Refresh verified TibaPay source evidence",409);
  const rows=await tx.$queryRaw<Profile[]>(Prisma.sql`SELECT id,network,beneficiary_reference,expires_at,max_single_amount,max_daily_amount FROM payment_destination_profiles WHERE id=${profileId}::uuid AND market_code='UG' AND provider='marzpay' AND beneficiary_type='partner' AND status='verified' AND expires_at>CURRENT_TIMESTAMP AND max_daily_amount IS NOT NULL FOR UPDATE`);
  const profile=rows[0];
  if(!profile||profile.network!==source.network||destinationAccountHash(profile.network,normalizeUgandaMobileMoneyPhone(profile.beneficiary_reference))!==source.accountHash)throw new AppError("Verified provider profile does not match hospital evidence",409);
  const proof=await tx.auditEvent.findFirst({where:{resourceType:"payment_destination_profile",resourceId:profile.id,action:"payment.destination_limit_verified"},orderBy:{createdAt:"desc"},select:{actorId:true}});
  if(!proof?.actorId||proof.actorId===actor)throw new AppError("Different provider verifier required",403);
  const verifier=await tx.user.findUnique({where:{id:proof.actorId},select:{deletedAt:true,role:true}});
  if(!verifier||verifier.deletedAt)throw new AppError("Provider verification provenance unavailable",409);
  await tx.tibaPayHospitalDestination.update({where:{hospitalRef},data:{profileId:profile.id,profileVerifiedBy:proof.actorId,checkedBy:actor,checkedAt:new Date(),evidenceRef}});
  await tx.auditEvent.create({data:{actorId:actor,action:"tibapay.hospital_destination_checked",resourceType:"tibapay_hospital_destination",resourceId:hospitalRef,metadata:{sourceHash,profileId,profileVerifiedBy:proof.actorId,evidenceRef}}});
 });
 res.json({checked:true,settlementEnabled:false,paymentAuthorized:false});
});
export default router;
