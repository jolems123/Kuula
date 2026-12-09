import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import { postSettlementJournal } from "./ledger.js";

type Tx = Prisma.TransactionClient;

export async function acceptedHospitalTerms(tx: Tx, hospitalRef: string) {
  return tx.tibaPayHospitalTerms.findFirst({ where: { hospitalRef, state: "accepted" } });
}

/** Accepted or upheld recourse not yet recovered or already earmarked, oldest first. Locks the claims. */
export async function outstandingRecourse(tx: Tx, hospitalRef: string): Promise<Array<{ id: string; outstanding: number }>> {
  const rows = await tx.$queryRaw<Array<{ id: string; outstanding: bigint }>>(Prisma.sql`
    SELECT c.id, c.amount - c.recovered_amount - COALESCE((SELECT SUM(o.amount) FROM tibapay_recourse_offsets o WHERE o.claim_id=c.id AND o.state='planned'),0) AS outstanding
    FROM tibapay_recourse_claims c
    WHERE c.hospital_ref=${hospitalRef} AND c.state IN ('accepted','upheld')
    ORDER BY c.opened_at ASC
    FOR UPDATE OF c`);
  return rows.map((row) => ({ id: row.id, outstanding: Number(row.outstanding) })).filter((row) => row.outstanding > 0);
}

/** Inside the settlement transaction: a payout leg that netted recourse has now actually paid. */
export async function recoverOffsetsForLeg(tx: Tx, legId: string): Promise<void> {
  const offsets = await tx.$queryRaw<Array<{ id: string; claim_id: string; amount: bigint }>>(Prisma.sql`
    UPDATE tibapay_recourse_offsets SET state='recovered', settled_at=CURRENT_TIMESTAMP WHERE leg_id=${legId}::uuid AND state='planned' RETURNING id, claim_id, amount`);
  for (const offset of offsets) {
    await tx.$executeRaw(Prisma.sql`
      UPDATE tibapay_recourse_claims SET recovered_amount=recovered_amount+${offset.amount},
        state=CASE WHEN recovered_amount+${offset.amount} >= amount THEN 'recovered' ELSE state END
      WHERE id=${offset.claim_id}::uuid`);
  }
}

/** A payout that never paid frees the recourse it had earmarked for recovery. */
export async function releaseOffsetsForBatch(tx: Tx, batchId: string): Promise<void> {
  await tx.$executeRaw(Prisma.sql`UPDATE tibapay_recourse_offsets SET state='released', settled_at=CURRENT_TIMESTAMP WHERE batch_id=${batchId}::uuid AND state='planned'`);
}

/**
 * The hospital now owes Kuula: a non-cash ledger transaction (no provider) carries the
 * balanced journal, so every journal still hangs off a transaction record.
 */
export async function accrueRecourse(tx: Tx, claim: { id: string; amount: bigint }, borrower: { userId: string; loanId: string | null }): Promise<string> {
  const transaction = await tx.transaction.create({
    data: {
      userId: borrower.userId, loanId: borrower.loanId, type: "hospital_recourse_accrual", amount: claim.amount, status: "completed",
      reference: "RCL-" + claim.id, provider: "internal", providerStatus: "not_applicable", reconciliationStatus: "matched", reconciledAt: new Date(),
    },
  });
  await postSettlementJournal(tx, transaction);
  return transaction.id;
}

export const newId = () => randomUUID();
