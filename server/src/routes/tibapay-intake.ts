import { Router, Request, Response, NextFunction } from "express";
import { Prisma } from "@prisma/client";
import prisma from "../lib/prisma.js";
import { authenticateToken, hasPermission, requireRoles, requirePermissions } from "../middleware/auth.js";
import { AppError } from "../middleware/error-handler.js";
import { freshVerifiedLegacy, parseLegacySnapshot } from "../lib/tibapay-legacy-exposure.js";
import { hashTerms, proposalEnabled, proposalState, publicProposal } from "../lib/tibapay-proposal.js";
import {lockPartnerBill,matchesClosure,parseBillClosure} from "../lib/tibapay-bill-closure.js";
import {parseHospitalDestination} from "../lib/tibapay-hospital-destination.js";
import { partnerTokenMatches } from "../lib/tibapay-partner-auth.js";
import { lockUser, verifiedBorrower as verified } from "../lib/tibapay-borrower.js";
import { issueBindingOffer, originationEnabled, withdrawOpenOffer } from "../lib/tibapay-origination.js";
import { facilitySnapshot } from "../lib/tibapay-outbox.js";
import { CONSENT_TEXT, CONSENT_VERSION, OPEN_LOAN_STATES, digest, makeConsentCode, normalizePartnerPhone, opaqueReference, parseIntake } from "../lib/tibapay-intake.js";

const router = Router();
function enabled(_req: Request, res: Response, next: NextFunction) {
  res.set("Cache-Control", "no-store");
  if (process.env.TIBAPAY_PARTNER_ENABLED !== "true" || process.env.TIBAPAY_INTAKE_ENABLED !== "true") { res.status(404).json({error:"Healthcare intake unavailable"}); return; }
  next();
}
function partner(req: Request, res: Response, next: NextFunction) {
  const secret = process.env.TIBAPAY_INTAKE_TOKEN;
  if (!secret || secret === process.env.TIBAPAY_PARTNER_TOKEN || !partnerTokenMatches(req.get("authorization"), secret)) {
    res.status(401).json({error:"Invalid intake credentials"}); return;
  }
  next();
}
async function audit(tx: Prisma.TransactionClient,userId:string,action:string,id:string) {
  await tx.auditEvent.create({data:{subjectUserId:userId,action,resourceType:"tibapay_intake",resourceId:id,metadata:{source:"tibapay",consentVersion:CONSENT_VERSION}}});
}
router.get("/customer/consent", enabled, authenticateToken, requireRoles("customer"), (_req,res) => {
  res.json({version:CONSENT_VERSION,text:CONSENT_TEXT,expiresInSeconds:600});
});
router.post("/customer/consent",enabled,authenticateToken,requireRoles("customer"),async(req,res)=>{
  const userId=req.user!.userId;
  const ref=opaqueReference(req.body?.partnerRef);
  if(req.body?.accepted!==true || req.body?.version!==CONSENT_VERSION) throw new AppError("Explicit current consent required",400);
  const code=makeConsentCode(), now=new Date(), expiresAt=new Date(now.getTime()+600000);
  await prisma.$transaction(async tx=>{
    await lockUser(tx,userId); await verified(tx,userId);
    const existing=await tx.tibaPayBorrowerLink.findUnique({where:{userId}});
    if(existing && (existing.partnerRef!==ref || (!existing.revokedAt && existing.consentVersion===CONSENT_VERSION))) throw new AppError("Existing account link requires review",409);
    const data={partnerRef:ref,tokenHash:digest(code),version:CONSENT_VERSION,issuedAt:now,expiresAt,consumedAt:null};
    await tx.tibaPayLinkConsent.upsert({where:{userId},create:{userId,...data},update:data});
    await audit(tx,userId,"tibapay.consent_granted",userId);
  });
  res.status(201).json({code,expiresAt,version:CONSENT_VERSION});
});
router.post("/customer/revoke",authenticateToken,requireRoles("customer"),async(req,res)=>{
  res.set("Cache-Control","no-store");
  const userId=req.user!.userId;
  await prisma.$transaction(async tx=>{
    await lockUser(tx,userId);
    await tx.tibaPayLinkConsent.deleteMany({where:{userId}});
    await tx.tibaPayBorrowerLink.updateMany({where:{userId,revokedAt:null},data:{revokedAt:new Date()}});
    await tx.tibaPayHealthcareIntake.updateMany({where:{userId,status:"review_required"},data:{status:"withdrawn"}});
    await tx.tibaPayLegacyExposure.updateMany({where:{userId},data:{verifiedAt:null,verifiedBy:null,verificationRef:null}});
    await tx.tibaPayProposal.updateMany({where:{userId,state:{in:["prepared","acknowledged"]}},data:{state:"released"}});
    // Unaccepted binding offers end with consent; signed agreements continue to be serviced.
    await withdrawOpenOffer(tx,userId,"Offer withdrawn: TibaPay consent revoked.");
    await audit(tx,userId,"tibapay.consent_revoked",userId);
  });
  res.json({revoked:true});
});
router.post("/link",enabled,partner,async(req,res)=>{
  const ref=opaqueReference(req.body?.partnerRef), phone=normalizePartnerPhone(req.body?.phone);
  const code=req.body?.code;
  if(typeof code!=="string" || !/^[A-Za-z0-9_-]{43}$/.test(code)) throw new AppError("Invalid or expired consent",403);
  const tokenHash=digest(code);
  try {
    const result=await prisma.$transaction(async tx=>{
      const initial=await tx.tibaPayLinkConsent.findUnique({where:{tokenHash}});
      if(!initial) throw new AppError("Invalid or expired consent",403);
      await lockUser(tx,initial.userId);
      const consent=await tx.tibaPayLinkConsent.findUnique({where:{tokenHash}});
      if(!consent || consent.partnerRef!==ref || consent.version!==CONSENT_VERSION || consent.expiresAt<=new Date()) throw new AppError("Invalid or expired consent",403);
      const user=await verified(tx,consent.userId);
      if(normalizePartnerPhone(user.phone)!==phone) throw new AppError("Verified account mismatch",403);
      const existing=await tx.tibaPayBorrowerLink.findUnique({where:{userId:user.id}});
      if(existing && existing.partnerRef!==ref) throw new AppError("Existing account link requires review",409);
      if(consent.consumedAt) {
        if(existing && !existing.revokedAt) return existing;
        throw new AppError("Invalid or expired consent",403);
      }
      const linked=await tx.tibaPayBorrowerLink.upsert({where:{userId:user.id},create:{userId:user.id,partnerRef:ref,consentVersion:CONSENT_VERSION},update:{revokedAt:null,linkedAt:new Date(),consentVersion:CONSENT_VERSION}});
      await tx.tibaPayLinkConsent.update({where:{userId:user.id},data:{consumedAt:new Date()}});
      await audit(tx,user.id,"tibapay.borrower_linked",linked.id);
      return linked;
    });
    res.json({linked:true,linkId:result.id});
  } catch(err) { if((err as {code?:string}).code==="P2002") throw new AppError("Existing account link requires review",409); throw err; }
});
router.post("/applications",enabled,partner,async(req,res)=>{
  const input=parseIntake(req.body||{}), phone=normalizePartnerPhone(req.body?.phone);
  try {
    const result=await prisma.$transaction(async tx=>{
      await lockPartnerBill(tx,input.billRef);
      if(await tx.tibaPayBillClosure.findUnique({where:{billRef:input.billRef}}))throw new AppError("This hospital bill is permanently closed",409);
      const initial=await tx.tibaPayBorrowerLink.findUnique({where:{partnerRef:input.partnerRef}});
      if(!initial) throw new AppError("Verified account link required",403);
      await lockUser(tx,initial.userId);
      const link=await tx.tibaPayBorrowerLink.findUnique({where:{partnerRef:input.partnerRef}});
      if(!link || link.revokedAt || link.consentVersion!==CONSENT_VERSION) throw new AppError("Verified account link required",403);
      const user=await verified(tx,link.userId);
      if(normalizePartnerPhone(user.phone)!==phone) throw new AppError("Verified account mismatch",403);
      const existing=await tx.tibaPayHealthcareIntake.findUnique({where:{billRef:input.billRef}});
      if(existing) {
        if(existing.userId!==user.id || existing.payloadHash!==input.payloadHash) throw new AppError("Bill reference already used",409);
        return {row:existing,duplicate:true};
      }
      const [loans,pending]=await Promise.all([
        tx.loanApplication.aggregate({where:{applicantId:user.id,status:{in:OPEN_LOAN_STATES}},_sum:{amount:true},_count:true}),
        tx.tibaPayHealthcareIntake.aggregate({where:{userId:user.id,status:"review_required"},_sum:{amount:true},_count:true}),
      ]);
      const row=await tx.tibaPayHealthcareIntake.create({data:{userId:user.id,billRef:input.billRef,hospitalRef:input.hospitalRef,amount:BigInt(input.amount),installments:input.installments,payloadHash:input.payloadHash,exposureSnapshot:{openKuulaCount:loans._count,openKuulaPrincipal:String(loans._sum.amount??0n),pendingHealthcareCount:pending._count,pendingHealthcarePrincipal:String(pending._sum.amount??0n),legacyTibaPayReconciled:false,authoritative:false}}});
      await audit(tx,user.id,"tibapay.healthcare_intake_received",row.id);
      return {row,duplicate:false};
    });
    res.status(result.duplicate?200:201).json({id:result.row.id,status:result.row.status,amount:Number(result.row.amount),duplicate:result.duplicate,approved:false,settlementEnabled:false});
  } catch(err) { if((err as {code?:string}).code==="P2002") throw new AppError("Bill reference already used; retry identical request",409); throw err; }
});
router.post("/legacy-exposure",enabled,partner,async(req,res)=>{
  if(process.env.TIBAPAY_LEGACY_SYNC_ENABLED!=="true")throw new AppError("Legacy synchronization unavailable",404);
  const ref=opaqueReference(req.body?.partnerRef),phone=normalizePartnerPhone(req.body?.phone),snapshot=parseLegacySnapshot(req.body?.snapshot);
  const initial=await prisma.tibaPayBorrowerLink.findUnique({where:{partnerRef:ref}});
  if(!initial)throw new AppError("Current verified account link required",403);
  await prisma.$transaction(async tx=>{
    await lockUser(tx,initial.userId);
    const link=await tx.tibaPayBorrowerLink.findUnique({where:{partnerRef:ref}});
    if(!link||link.revokedAt||link.consentVersion!==CONSENT_VERSION)throw new AppError("Current verified account link required",403);
    const user=await verified(tx,link.userId);
    if(normalizePartnerPhone(user.phone)!==phone)throw new AppError("Verified account mismatch",403);
    const previous=await tx.tibaPayLegacyExposure.findUnique({where:{userId:user.id}});
    const observedAt=new Date(snapshot.observedAt);
    if(previous&&observedAt<previous.observedAt)throw new AppError("Older legacy snapshot rejected",409);
    if(previous&&observedAt.getTime()===previous.observedAt.getTime()&&previous.snapshotHash!==snapshot.snapshotHash)throw new AppError("Conflicting legacy snapshot",409);
    const data={snapshotHash:snapshot.snapshotHash,observedAt,receivedAt:new Date(),payload:snapshot};
    const changed=previous?.snapshotHash!==snapshot.snapshotHash;
    if(changed){
      await tx.tibaPayProposal.updateMany({where:{userId:user.id,state:{in:["prepared","acknowledged"]}},data:{state:"released"}});
      await withdrawOpenOffer(tx,user.id,"Offer withdrawn: legacy TibaPay balances changed.");
    }
    await tx.tibaPayLegacyExposure.upsert({where:{userId:user.id},create:{userId:user.id,...data},update:{...data,...(changed?{verifiedAt:null,verifiedBy:null,verificationRef:null}:{})}});
    await tx.auditEvent.create({data:{subjectUserId:user.id,action:"tibapay.legacy_snapshot_received",resourceType:"tibapay_legacy_exposure",resourceId:user.id,metadata:{snapshotHash:snapshot.snapshotHash,...snapshot.totals}}});
  });
  res.json({received:true,snapshotHash:snapshot.snapshotHash,financialApproval:false});
});
router.post("/applications/status",enabled,partner,async(req,res)=>{
  const ref=opaqueReference(req.body?.partnerRef),phone=normalizePartnerPhone(req.body?.phone),billRef=opaqueReference(req.body?.billRef);
  const link=await prisma.tibaPayBorrowerLink.findUnique({where:{partnerRef:ref}});
  if(!link||link.revokedAt)throw new AppError("Verified account link required",403);
  const result=await prisma.$transaction(async tx=>{
    await lockUser(tx,link.userId);
    const current=await tx.tibaPayBorrowerLink.findUnique({where:{partnerRef:ref}});
    if(!current||current.revokedAt||current.consentVersion!==CONSENT_VERSION)throw new AppError("Current verified account link required",403);
    const user=await verified(tx,link.userId);
    if(normalizePartnerPhone(user.phone)!==phone)throw new AppError("Verified account mismatch",403);
    const row=await tx.tibaPayHealthcareIntake.findUnique({where:{billRef},include:{review:{select:{stage:true}},proposals:{orderBy:{preparedAt:"desc"},take:1}}});
    if(!row||row.userId!==user.id)return {found:false,approved:false,settlementEnabled:false};
    const facility=await facilitySnapshot(tx,row.id);
    const approved=!!facility&&!["expired","declined","cancelled"].includes(facility.state);
    return {id:row.id,status:row.status,reviewStage:row.status==="withdrawn"?"withdrawn":row.review?.stage??"officer_review",amount:Number(row.amount),proposal:row.status==="review_required"&&proposalEnabled()&&row.proposals[0]?publicProposal(row.proposals[0]):null,facility,approved,settlementEnabled:approved&&["disbursing","active","closed"].includes(facility!.state)};
  });
  res.json(result);
});
router.post("/applications/proposal-response",enabled,partner,async(req,res)=>{
 if(!proposalEnabled())throw new AppError("Proposal response unavailable",404);
 const ref=opaqueReference(req.body?.partnerRef),phone=normalizePartnerPhone(req.body?.phone),billRef=opaqueReference(req.body?.billRef);
 const id=opaqueReference(req.body?.proposalId),hash=req.body?.termsHash,action=req.body?.action;
 if(!/^[a-f0-9-]{36}$/i.test(id)||typeof hash!=="string"||! /^[a-f0-9]{64}$/.test(hash)||!["acknowledge","decline"].includes(action)||req.body?.nonBindingConfirmed!==true)throw new AppError("Explicit non-binding response required",400);
 const initial=await prisma.tibaPayBorrowerLink.findUnique({where:{partnerRef:ref}});
 if(!initial)throw new AppError("Verified account link required",403);
 const result=await prisma.$transaction(async tx=>{
   await lockUser(tx,initial.userId);
   const link=await tx.tibaPayBorrowerLink.findUnique({where:{partnerRef:ref}});
   if(!link||link.revokedAt||link.consentVersion!==CONSENT_VERSION)throw new AppError("Current account consent required",403);
   const user=await verified(tx,link.userId);
   if(normalizePartnerPhone(user.phone)!==phone)throw new AppError("Verified account mismatch",403);
   const row=await tx.tibaPayProposal.findUnique({where:{id},include:{intake:true}});
   if(!row||row.userId!==user.id||row.intake.billRef!==billRef||!["review_required","financing","financed"].includes(row.intake.status)||hash!==row.termsHash||hashTerms(row.terms)!==hash)throw new AppError("Matching proposal not found",404);
   const state=proposalState(row),target=action==="acknowledge"?"acknowledged":"declined";
   if(state===target||(state==="converted"&&target==="acknowledged")){
     const existing=await tx.tibaPayFacility.findUnique({where:{proposalId:row.id}});
     return {updated:row,offer:existing?{agreementHash:existing.agreementHash,terms:existing.terms as never}:null,intakeId:row.intakeId};
   }
   if(row.intake.status!=="review_required")throw new AppError("Proposal no longer available",409);
   if(state!=="prepared"&&!(state==="acknowledged"&&target==="declined"))throw new AppError("Proposal no longer available",409);
   if(target==="acknowledged"){
     const current=freshVerifiedLegacy(await tx.tibaPayLegacyExposure.findUnique({where:{userId:user.id}}));
     if(!current||current.snapshotHash!==row.legacyHash)throw new AppError("Reconciliation changed; request renewed review",409);
   }
   const updated=await tx.tibaPayProposal.update({where:{id},data:{state:target,respondedAt:new Date()}});
   await audit(tx,user.id,"tibapay.proposal_"+target,id);
   let offer=null;
   if(target==="acknowledged"&&originationEnabled()){
     offer=await issueBindingOffer(tx,{proposal:updated,intake:row.intake,borrower:{id:user.id,fullName:user.fullName}});
   }
   const final=offer?await tx.tibaPayProposal.findUniqueOrThrow({where:{id}}):updated;
   return {updated:final,offer,intakeId:row.intakeId};
 });
 const facility=result.offer?await facilitySnapshot(prisma as unknown as Prisma.TransactionClient,result.intakeId):null;
 res.json({proposal:publicProposal(result.updated),offer:result.offer?{agreementHash:result.offer.agreementHash,terms:result.offer.terms}:null,facility});
});
router.post("/hospital/destination-snapshot",enabled,partner,async(req,res)=>{
 if(process.env.TIBAPAY_DESTINATION_CHECK_ENABLED!=="true")throw new AppError("Hospital destination check unavailable",404);
 const input=parseHospitalDestination(req.body||{});
 await prisma.$transaction(async tx=>{
  await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${"tibapay:destination:"+input.hospitalRef},0))::text`);
  const previous=await tx.tibaPayHospitalDestination.findUnique({where:{hospitalRef:input.hospitalRef}});
  if(previous&&input.observedAt<previous.observedAt)throw new AppError("Older destination snapshot rejected",409);
  if(previous&&input.observedAt.getTime()===previous.observedAt.getTime()&&input.sourceHash!==previous.sourceHash)throw new AppError("Conflicting destination snapshot",409);
  const unchanged=previous&&previous.sourceHash===input.sourceHash&&previous.accountHash===input.accountHash&&previous.network===input.network&&previous.sourceVerifiedAt?.getTime()===input.sourceVerifiedAt?.getTime();
  await tx.tibaPayHospitalDestination.upsert({where:{hospitalRef:input.hospitalRef},create:input,update:{...input,...(unchanged?{}:{profileId:null,profileVerifiedBy:null,checkedBy:null,checkedAt:null,evidenceRef:null})}});
  await tx.auditEvent.create({data:{action:"tibapay.hospital_destination_received",resourceType:"tibapay_hospital_destination",resourceId:input.hospitalRef,metadata:{sourceHash:input.sourceHash,verified:!!input.accountHash}}});
 });
 res.json({received:true,hospitalRef:input.hospitalRef,sourceHash:input.sourceHash,settlementEnabled:false});
});
router.post("/hospital/close-bill",enabled,partner,async(req,res)=>{
 if(process.env.TIBAPAY_BILL_CLOSURE_ENABLED!=="true")throw new AppError("Bill closure unavailable",404);
 const input=parseBillClosure(req.body||{});
 const closure=await prisma.$transaction(async tx=>{
  await lockPartnerBill(tx,input.billRef);
  const previous=await tx.tibaPayBillClosure.findUnique({where:{billRef:input.billRef}});
  if(previous){if(!matchesClosure(previous,input))throw new AppError("Conflicting closure record",409);return previous;}
  const initial=await tx.tibaPayHealthcareIntake.findUnique({where:{billRef:input.billRef}});
  if(input.expectedIntakeId&&initial?.id!==input.expectedIntakeId)throw new AppError("Intake reference mismatch",409);
  if(initial){
    if(initial.hospitalRef!==input.hospitalRef||initial.amount!==BigInt(input.amount))throw new AppError("Bill facts mismatch",409);
    await lockUser(tx,initial.userId);
    const row=await tx.tibaPayHealthcareIntake.findUnique({where:{id:initial.id}});
    if(!row||!["review_required","withdrawn"].includes(row.status))throw new AppError("Financially committed intake cannot be closed",409);
    // This release is limited to the current non-binding review system.
    // Future funded or binding agreements require their own close-out procedure.
    await tx.tibaPayProposal.updateMany({where:{intakeId:row.id,state:{in:["prepared","acknowledged"]}},data:{state:"released"}});
    await tx.tibaPayHealthcareIntake.update({where:{id:row.id},data:{status:"withdrawn"}});
    await audit(tx,row.userId,"tibapay.bill_permanently_closed",row.id);
  }
  const created=await tx.tibaPayBillClosure.create({data:{billRef:input.billRef,hospitalRef:input.hospitalRef,amount:BigInt(input.amount),requestRef:input.requestRef,intakeId:initial?.id??null}});
  await tx.auditEvent.create({data:{action:"tibapay.bill_closure_recorded",resourceType:"tibapay_bill_closure",resourceId:input.billRef,metadata:{requestRef:input.requestRef,hospitalRef:input.hospitalRef,remoteIntakeId:created.intakeId}}});
  return created;
 });
 res.json({closed:true,billRef:closure.billRef,hospitalRef:closure.hospitalRef,requestRef:closure.requestRef,amount:Number(closure.amount),intakeId:closure.intakeId,settlementEnabled:false,paymentAuthorized:false});
});
router.post("/hospital/bill-status",enabled,partner,async(req,res)=>{
  // This endpoint serves hospital staff via the trusted TibaPay backend only.
  // Do not disclose borrower identity, KYC, credit evidence, terms or decline reasons.
  const hospitalRef=opaqueReference(req.body?.hospitalRef),billRef=opaqueReference(req.body?.billRef);
  const row=await prisma.tibaPayHealthcareIntake.findUnique({where:{billRef},select:{id:true,hospitalRef:true,billRef:true,amount:true,status:true,review:{select:{stage:true}}}});
  if(!row||row.hospitalRef!==hospitalRef){res.json({found:false,settlementEnabled:false});return;}
  const state=row.status==="withdrawn"?"withdrawn":["financing","financed"].includes(row.status)?"approved":row.review?.stage==="not_recommended"?"not_proceeding":row.review?.stage==="conditional_recommendation"?"review_complete":"under_review";
  res.json({found:true,id:row.id,hospitalRef:row.hospitalRef,billRef:row.billRef,amount:Number(row.amount),state,settlementEnabled:false,paymentAuthorized:false});
});
router.get("/admin/intakes",enabled,authenticateToken,requirePermissions("loan.review"),async(req,res)=>{
  res.set("Cache-Control","no-store");
  const rows=await prisma.tibaPayHealthcareIntake.findMany({where:{status:"review_required",...(hasPermission(req.user!.role,"admin.manage")?{}:{review:{is:{OR:[{assignedOfficerId:req.user!.userId},{assignedManagerId:req.user!.userId},{assignedFinalId:req.user!.userId}]}}})},orderBy:{createdAt:"asc"},take:100,select:{id:true,userId:true,billRef:true,hospitalRef:true,amount:true,installments:true,status:true,exposureSnapshot:true,createdAt:true,review:{select:{stage:true}}}});
  res.json({requests:rows.map(row=>({...row,amount:Number(row.amount)})),originationEnabled:false,settlementEnabled:false});
});
export default router;
