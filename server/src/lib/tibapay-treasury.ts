import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { AppError } from "../middleware/error-handler.js";
import { payoutFee } from "./payment-fees.js";
import { providerLimit, splitDisbursementAmount, type DisbursementNetwork } from "./disbursements.js";
import { normalizeUgandaMobileMoneyPhone } from "./marzpay.js";
import { destinationAccountHash } from "./tibapay-hospital-destination.js";
import { readAgreementTerms } from "./tibapay-facility.js";
import { allocateRecourse } from "./tibapay-hospital-terms.js";
import { outstandingRecourse } from "./tibapay-hospital-ops.js";

type Tx = Prisma.TransactionClient;

/** Every healthcare capital decision takes this lock, so two reservations can never spend the same funds. */
export async function lockTreasury(tx: Tx): Promise<void> {
  await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended('kuula:treasury:ug:marzpay', 0))::text`);
}

export function requiredFundsFor(legs: number[]): number {
  try { return legs.reduce((sum, leg) => sum + leg + payoutFee(leg), 0); }
  catch { throw new AppError("The payout tariff for this amount is not verified; finance review is required", 409); }
}

/**
 * Money already promised from the MarzPay wallet: every leg of every payout that has
 * been approved but not yet confirmed sent, plus its tariff. Includes business loans.
 */
export async function committedOutflows(tx: Tx): Promise<{ committed: number; batches: number }> {
  const rows = await tx.$queryRaw<Array<{ amount: bigint }>>(Prisma.sql`
    SELECT l.amount FROM disbursement_legs l JOIN disbursement_batches b ON b.id=l.batch_id
    WHERE b.status IN ('awaiting_release','planned','processing','partially_disbursed','attention_required')
      AND l.status NOT IN ('settled','cancelled')`);
  const batches = await tx.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`
    SELECT count(*)::bigint AS count FROM disbursement_batches WHERE status IN ('awaiting_release','planned','processing','partially_disbursed','attention_required')`);
  return { committed: requiredFundsFor(rows.map((row) => Number(row.amount))), batches: Number(batches[0]?.count ?? 0) };
}

/** Outstanding healthcare principal plus principal reserved or in flight, for the approved portfolio cap. */
export async function healthcareExposure(tx: Tx): Promise<number> {
  const rows = await tx.$queryRaw<Array<{ exposure: bigint }>>(Prisma.sql`
    SELECT COALESCE(SUM(
      CASE WHEN f.state IN ('reserved','disbursing') THEN f.principal
           WHEN f.state = 'active' THEN GREATEST(0, f.principal - GREATEST(0, COALESCE(r.amount_paid,0) - (f.total - f.principal)))
           ELSE 0 END),0)::bigint AS exposure
    FROM tibapay_facilities f
    JOIN loan_applications a ON a.id=f.application_id
    LEFT JOIN repayments r ON r.loan_id=a.loan_id AND r.user_id=f.user_id`);
  return Number(rows[0]?.exposure ?? 0);
}

interface Profile { id: string; network: DisbursementNetwork; beneficiary_reference: string; max_single_amount: bigint; max_daily_amount: bigint | null; expires_at: Date | null }

/**
 * Re-reads the verified MarzPay partner destination and confirms it is still the exact
 * account Kuula checked against TibaPay's hospital evidence when the offer was made.
 */
/** Destination expected by a signed agreement. */
export function agreedDestination(hospitalRef: string, terms: unknown) {
  const t = readAgreementTerms(terms);
  return { hospitalRef, sourceHash: t.disbursement.destinationSourceHash, profileId: t.disbursement.destinationProfileId };
}

export async function verifiedHospitalDestination(tx: Tx, input: { hospitalRef: string; sourceHash: string; profileId: string }): Promise<Profile> {
  const source = await tx.tibaPayHospitalDestination.findUnique({ where: { hospitalRef: input.hospitalRef } });
  if (!source || !source.checkedAt || !source.profileId || source.sourceHash !== input.sourceHash || source.profileId !== input.profileId) {
    throw new AppError("The hospital payout account changed or is no longer verified; finance must re-check it and a new agreement is required", 409);
  }
  const rows = await tx.$queryRaw<Profile[]>(Prisma.sql`
    SELECT id, network, beneficiary_reference, max_single_amount, max_daily_amount, expires_at
    FROM payment_destination_profiles
    WHERE id=${source.profileId}::uuid AND market_code='UG' AND provider='marzpay' AND beneficiary_type='partner'
      AND status='verified' AND expires_at > CURRENT_TIMESTAMP AND max_daily_amount IS NOT NULL
    FOR UPDATE`);
  const profile = rows[0];
  if (!profile || profile.network !== source.network ||
      destinationAccountHash(profile.network, normalizeUgandaMobileMoneyPhone(profile.beneficiary_reference)) !== source.accountHash) {
    throw new AppError("The verified hospital payout profile expired or no longer matches the hospital's account", 409);
  }
  return profile;
}

async function committedToDestinationToday(tx: Tx, reference: string, network: string, excludeApplicationId: string): Promise<number> {
  const rows = await tx.$queryRaw<Array<{ committed: bigint }>>(Prisma.sql`
    SELECT COALESCE(SUM(approved_amount),0)::bigint AS committed FROM disbursement_batches
    WHERE market_code='UG' AND provider='marzpay' AND network=${network} AND beneficiary_type='partner'
      AND beneficiary_reference=${reference} AND application_id <> ${excludeApplicationId}::uuid
      AND created_at >= date_trunc('day', CURRENT_TIMESTAMP)
      AND status IN ('awaiting_release','planned','processing','partially_disbursed','settled','attention_required')`);
  return Number(rows[0]?.committed ?? 0);
}

/**
 * Plans the hospital payout inside the reservation transaction. The batch is parked as
 * `awaiting_release`; nothing is sent until an independent finance officer releases it.
 *
 * The borrower's principal is the full bill. The hospital receives the bill less its
 * signed discount and less any accepted recourse being recovered; both ride on the first
 * leg so they are recognised exactly when real money first reaches the hospital.
 */
export async function planHospitalPayout(tx: Tx, input: {
  applicationId: string; userId: string; loanId: string; amount: number; discount: number; hospitalRef: string; profile: Profile; maxPerTransaction: number;
}): Promise<{ batchId: string; legs: number[]; requiredFunds: number; discount: number; recourseOffset: number }> {
  const existing = await tx.$queryRaw<Array<{ id: string }>>(Prisma.sql`SELECT id FROM disbursement_batches WHERE application_id=${input.applicationId}::uuid LIMIT 1`);
  if (existing[0]) throw new AppError("A payout already exists for this healthcare loan", 409);
  if (!Number.isSafeInteger(input.discount) || input.discount < 0 || input.discount >= input.amount) throw new AppError("Hospital discount is invalid for this bill", 409);
  const limit = await providerLimit({ marketCode: "UG", provider: "marzpay", network: input.profile.network, beneficiaryType: "partner", beneficiaryReference: input.profile.beneficiary_reference });
  const maxSingle = Math.min(Number(limit.max_single_amount), input.maxPerTransaction);
  const minAmount = Number(limit.min_amount);
  const beforeOffset = input.amount - input.discount;
  const recourse = allocateRecourse(await outstandingRecourse(tx, input.hospitalRef), beforeOffset, minAmount);
  const cash = beforeOffset - recourse.offset;
  const legs = splitDisbursementAmount(cash, maxSingle, minAmount);
  const daily = [limit.max_daily_amount, input.profile.max_daily_amount].filter((value): value is bigint => value !== null).map(Number);
  if (daily.length) {
    const already = await committedToDestinationToday(tx, input.profile.beneficiary_reference, input.profile.network, input.applicationId);
    if (already + input.amount > Math.min(...daily)) throw new AppError("This payout would exceed the hospital account's verified daily limit; reserve it on another day", 422);
  }
  const batchId = randomUUID();
  await tx.$executeRaw(Prisma.sql`
    INSERT INTO disbursement_batches (id, application_id, user_id, loan_id, beneficiary_type, beneficiary_reference,
      market_code, provider, network, currency, approved_amount, total_planned, status)
    VALUES (${batchId}::uuid, ${input.applicationId}::uuid, ${input.userId}::uuid, ${input.loanId}, 'partner', ${input.profile.beneficiary_reference},
      'UG', 'marzpay', ${input.profile.network}, 'UGX', ${BigInt(input.amount)}, ${BigInt(cash)}, 'awaiting_release')`);
  let firstLegId = "";
  for (let index = 0; index < legs.length; index += 1) {
    const legId = randomUUID();
    if (index === 0) firstLegId = legId;
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO disbursement_legs (id, batch_id, sequence, amount, merchant_discount, recourse_offset, status)
      VALUES (${legId}::uuid, ${batchId}::uuid, ${index + 1}, ${BigInt(legs[index])}, ${BigInt(index === 0 ? input.discount : 0)}, ${BigInt(index === 0 ? recourse.offset : 0)}, 'planned')`);
  }
  for (const allocation of recourse.allocations) {
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO tibapay_recourse_offsets (id, claim_id, batch_id, leg_id, amount, state)
      VALUES (${randomUUID()}::uuid, ${allocation.claimId}::uuid, ${batchId}::uuid, ${firstLegId}::uuid, ${BigInt(allocation.amount)}, 'planned')`);
  }
  return { batchId, legs, requiredFunds: requiredFundsFor(legs), discount: input.discount, recourseOffset: recourse.offset };
}

/** Staff whose work on this healthcare loan disqualifies them from moving its money. */
export async function involvedHealthcareStaff(tx: Tx, intakeId: string): Promise<Set<string>> {
  const review = await tx.tibaPayCreditReview.findUnique({ where: { intakeId } });
  const facility = await tx.tibaPayFacility.findUnique({ where: { intakeId }, select: { offeredBy: true } });
  const proposals = await tx.tibaPayProposal.findMany({ where: { intakeId }, select: { preparedBy: true } });
  const ids = [review?.officerId, review?.managerId, review?.finalApproverId, review?.assignedOfficerId, review?.assignedManagerId, review?.assignedFinalId, facility?.offeredBy, ...proposals.map((row) => row.preparedBy)];
  return new Set(ids.filter((id): id is string => Boolean(id)));
}
