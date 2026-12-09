import { Prisma } from "@prisma/client";
import { AppError } from "../middleware/error-handler.js";
import { OPEN_LOAN_STATES } from "./tibapay-intake.js";
import { sourceIsFresh } from "./tibapay-hospital-destination.js";
import {
  HEALTHCARE_PRODUCT_CODE, OPEN_FACILITY_STATES, TIBAPAY_PARTNER_CODE,
  agreementHash, buildAgreementTerms, originationConfig, readProposalTerms,
} from "./tibapay-facility.js";
import { healthcareExposure, lockTreasury, verifiedHospitalDestination } from "./tibapay-treasury.js";
import { emitFacilityEvent } from "./tibapay-outbox.js";
import { discountFor, hospitalTermsEnabled, hospitalTermsRequired } from "./tibapay-hospital-terms.js";
import { acceptedHospitalTerms } from "./tibapay-hospital-ops.js";

type Tx = Prisma.TransactionClient;

export function originationEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  try { originationConfig(env); return true; } catch { return false; }
}

/**
 * Converts a patient-acknowledged proposal into Kuula's binding offer, in the same
 * transaction as the acknowledgement. The credit decision was recorded by the assigned
 * final approver when the proposal was prepared; this step re-verifies that decision,
 * the approver's current authority, the hospital destination and the portfolio cap,
 * then creates the loan application, direct-payee partner request and agreement.
 */
export async function issueBindingOffer(tx: Tx, input: {
  proposal: { id: string; intakeId: string; userId: string; principal: bigint; terms: unknown; termsHash: string; preparedBy: string };
  intake: { id: string; billRef: string; hospitalRef: string; amount: bigint };
  borrower: { id: string; fullName: string };
  now?: Date;
}) {
  const config = originationConfig();
  const now = input.now ?? new Date();
  const { proposal, intake, borrower } = input;
  const proposalTerms = readProposalTerms(proposal.terms);
  if (proposalTerms.billRef !== intake.billRef || proposalTerms.hospitalRef !== intake.hospitalRef || proposalTerms.principal !== Number(intake.amount) || BigInt(proposalTerms.principal) !== proposal.principal) {
    throw new AppError("The approved proposal no longer matches the hospital bill", 409);
  }
  if (proposalTerms.policyVersion !== config.policy.version || proposalTerms.annualNominalRateBps !== config.policy.annualRateBps) {
    throw new AppError("Lending policy changed after review; a renewed review is required", 409);
  }
  if (proposalTerms.principal > config.policy.maxPrincipal) throw new AppError("Principal exceeds the approved healthcare limit", 409);

  const review = await tx.tibaPayCreditReview.findUnique({ where: { intakeId: intake.id } });
  if (!review || review.stage !== "conditional_recommendation" || !review.finalApproverId || review.finalApproverId !== proposal.preparedBy) {
    throw new AppError("A recorded final credit decision by the assigned approver is required", 409);
  }
  const approver = await tx.user.findUnique({ where: { id: proposal.preparedBy }, select: { role: true, deletedAt: true } });
  const authority = approver ? await tx.$queryRaw<Array<{ max_amount: bigint }>>(Prisma.sql`SELECT max_amount FROM credit_authority_limits WHERE role=${approver.role} LIMIT 1`) : [];
  if (!approver || approver.deletedAt || !authority[0] || authority[0].max_amount < proposal.principal) {
    throw new AppError("The approver no longer holds authority for this amount", 409);
  }

  const [openLoan, openFacility] = await Promise.all([
    tx.loanApplication.findFirst({ where: { applicantId: borrower.id, status: { in: [...OPEN_LOAN_STATES] } }, select: { id: true } }),
    tx.tibaPayFacility.findFirst({ where: { userId: borrower.id, state: { in: OPEN_FACILITY_STATES } }, select: { intakeId: true } }),
  ]);
  if (openLoan || openFacility) throw new AppError("The borrower already has an open Kuula facility", 409);

  const [product, partner] = await Promise.all([
    tx.creditProduct.findUnique({ where: { code: HEALTHCARE_PRODUCT_CODE } }),
    tx.partner.findUnique({ where: { code: TIBAPAY_PARTNER_CODE } }),
  ]);
  if (!product || product.status !== "active" || product.category !== "health" || product.disbursementMode !== "direct_payee" || product.marketCode !== "UG") {
    throw new AppError("The approved healthcare credit product is not active", 503);
  }
  if (!partner || partner.status !== "active" || partner.marketCode !== "UG") throw new AppError("The TibaPay partner is not active", 503);
  if (proposalTerms.principal < Number(product.minAmount) || proposalTerms.principal > Number(product.maxAmount)) throw new AppError("Principal is outside the healthcare product range", 409);
  const termDays = proposalTerms.installments * 30;
  if (termDays < product.minTermDays || termDays > product.maxTermDays) throw new AppError("Term is outside the healthcare product range", 409);

  const source = await tx.tibaPayHospitalDestination.findUnique({ where: { hospitalRef: intake.hospitalRef } });
  if (!source || !source.checkedAt || !source.profileId || !source.maskedAccount || !source.network || !sourceIsFresh(source, now)) {
    throw new AppError("The hospital payout account must be freshly verified before an agreement is issued", 409);
  }
  const profile = await verifiedHospitalDestination(tx, { hospitalRef: intake.hospitalRef, sourceHash: source.sourceHash, profileId: source.profileId });

  // The hospital's signed commercial terms fix the discount for this bill now; later
  // changes to the terms never alter a bill Kuula has already agreed to finance.
  const hospitalTerms = hospitalTermsEnabled() ? await acceptedHospitalTerms(tx, intake.hospitalRef) : null;
  if (hospitalTermsRequired() && !hospitalTerms) throw new AppError("The hospital has not signed Kuula's partner terms", 409);
  const discountAmount = hospitalTerms ? discountFor(proposalTerms.principal, hospitalTerms.discountBps) : 0;

  await lockTreasury(tx);
  if ((await healthcareExposure(tx)) + proposalTerms.principal > config.portfolioCap) {
    throw new AppError("The approved healthcare portfolio limit is fully committed", 409);
  }

  // The binding offer replaces the provisional hold: convert it first so the shared
  // exposure guard sees exactly one open commitment (the loan application below).
  const converted = await tx.tibaPayProposal.updateMany({ where: { id: proposal.id, state: "acknowledged" }, data: { state: "converted" } });
  if (converted.count !== 1) throw new AppError("The acknowledged proposal is no longer available", 409);

  const offerExpiresAt = new Date(now.getTime() + config.offerValidityHours * 3_600_000);
  const interest = proposalTerms.total - proposalTerms.principal;
  const rate = new Prisma.Decimal(proposalTerms.annualNominalRateBps).div(10_000);
  const application = await tx.loanApplication.create({
    data: {
      applicantId: borrower.id,
      applicantName: borrower.fullName,
      amount: BigInt(proposalTerms.principal),
      purpose: "Hospital bill (TibaPay)",
      termDays,
      channel: "DIRECT_PAYEE",
      disbursementMethod: "direct_payee",
      apr: rate,
      interestRate: rate,
      serviceFeeRate: new Prisma.Decimal(0),
      serviceFee: BigInt(0),
      interest: BigInt(interest),
      total: BigInt(proposalTerms.total),
      status: "offered",
      approvedBy: proposal.preparedBy,
      decidedAt: now,
      offerExpiresAt,
      referralSource: null,
      decisionNotes: "Healthcare financing approved through TibaPay three-level credit review.",
    },
  });
  const request = await tx.partnerFinancingRequest.create({
    data: {
      userId: borrower.id,
      marketCode: "UG",
      partnerId: partner.id,
      productId: product.id,
      externalReference: "tibapay:" + intake.id,
      invoiceReference: intake.billRef,
      purpose: "Hospital bill",
      amount: BigInt(proposalTerms.principal),
      status: "offered",
      payeeName: "TibaPay hospital " + intake.hospitalRef,
      payeeReference: intake.hospitalRef,
      loanApplicationId: application.id,
      metadata: {
        source: "tibapay",
        directPayeeRequired: true,
        invoiceVerified: true,
        payeeVerified: true,
        destinationProfileId: profile.id,
        settlementNetwork: profile.network,
        destinationSourceHash: source.sourceHash,
        intakeId: intake.id,
      },
    },
  });
  const terms = buildAgreementTerms({
    proposalTerms: proposal.terms,
    proposalHash: proposal.termsHash,
    applicationId: application.id,
    agreementNumber: application.agreementNumber,
    borrowerName: borrower.fullName,
    borrowerId: borrower.id,
    offerExpiresAt,
    agreementVersion: config.agreementVersion,
    approvalRef: config.approvalRef,
    destination: { sourceHash: source.sourceHash, maskedAccount: source.maskedAccount, network: source.network, profileId: profile.id },
  });
  await tx.tibaPayFacility.create({
    data: {
      intakeId: intake.id,
      applicationId: application.id,
      proposalId: proposal.id,
      partnerRequestId: request.id,
      userId: borrower.id,
      billRef: intake.billRef,
      hospitalRef: intake.hospitalRef,
      principal: BigInt(proposalTerms.principal),
      total: BigInt(proposalTerms.total),
      agreementVersion: config.agreementVersion,
      agreementHash: agreementHash(terms),
      terms: terms as unknown as Prisma.InputJsonValue,
      offeredBy: proposal.preparedBy,
      offerExpiresAt,
      hospitalTermsId: hospitalTerms?.id ?? null,
      discountAmount: BigInt(discountAmount),
    },
  });
  await tx.tibaPayHealthcareIntake.update({ where: { id: intake.id }, data: { status: "financing" } });
  await tx.auditEvent.create({ data: { actorId: proposal.preparedBy, subjectUserId: borrower.id, action: "loan.offer_created", resourceType: "loan_application", resourceId: application.id, metadata: { channel: "tibapay", intakeId: intake.id, principal: proposalTerms.principal, total: proposalTerms.total, agreementVersion: config.agreementVersion } } });
  await emitFacilityEvent(tx, intake.id, "offer.issued", now);
  return { applicationId: application.id, agreementNumber: application.agreementNumber, terms, agreementHash: agreementHash(terms) };
}

/** Withdraws an unaccepted binding offer when consent or legacy facts change. No money exists yet. */
export async function withdrawOpenOffer(tx: Tx, userId: string, reason: string): Promise<number> {
  const offers = await tx.tibaPayFacility.findMany({ where: { userId, state: "offered" }, select: { intakeId: true, applicationId: true, partnerRequestId: true } });
  for (const offer of offers) {
    await tx.tibaPayFacility.update({ where: { intakeId: offer.intakeId }, data: { state: "cancelled" } });
    await tx.loanApplication.updateMany({ where: { id: offer.applicationId, status: "offered", acceptedAt: null }, data: { status: "cancelled", decisionNotes: reason } });
    await tx.partnerFinancingRequest.update({ where: { id: offer.partnerRequestId }, data: { status: "cancelled" } });
    await tx.tibaPayHealthcareIntake.update({ where: { id: offer.intakeId }, data: { status: "withdrawn" } });
    await emitFacilityEvent(tx, offer.intakeId, "offer.withdrawn");
  }
  return offers.length;
}
