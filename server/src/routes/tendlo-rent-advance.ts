import { Router, type Request, type Response } from "express";
import { Prisma } from "@prisma/client";
import prisma from "../lib/prisma.js";
import { AppError } from "../middleware/error-handler.js";
import { authenticateToken, requirePermissions } from "../middleware/auth.js";
import {
  parseIntake,
  intakeHash,
  requestedAdvance,
  verifyPartnerSignature,
  nextReviewStatus,
  type Status,
} from "../lib/tendlo-rent-advance.js";

export const tendloPartnerRouter = Router();
export const tendloAdminRouter = Router();
type Receipt = { reference: string; status: Status; payload_hash: string | null };

tendloPartnerRouter.post("/rent-advance", async (req: Request, res: Response) => {
  const secret = process.env.TENDLO_RENT_ADVANCE_SHARED_SECRET ?? "";
  if (process.env.TENDLO_RENT_ADVANCE_REFERRALS_ENABLED !== "true" || secret.length < 32)
    throw new AppError("Partner intake is not enabled", 503);
  const raw = (req as Request & { rawBody?: Buffer }).rawBody;
  if (
    !raw ||
    !verifyPartnerSignature(secret, req.get("x-tendlo-timestamp") ?? "", req.get("x-tendlo-signature") ?? "", raw)
  )
    throw new AppError("Invalid partner authentication", 401);
  let input;
  try {
    input = parseIntake(req.body);
  } catch {
    throw new AppError("Invalid partner intake", 400);
  }
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${"tendlo-rent-advance:" + input.reference},0))::text`,
    );
    const existing = (
      await tx.$queryRaw<Receipt[]>(
        Prisma.sql`SELECT reference,status,payload_hash FROM tendlo_rent_advance_intakes WHERE reference=${input.reference} FOR UPDATE`,
      )
    )[0];
    if (input.action === "status") {
      if (!existing) throw new AppError("Intake not found", 404);
      return existing;
    }
    if (input.action === "withdraw") {
      // Remove the anonymous economics and review note; keep only a replay tombstone.
      await tx.$executeRaw(Prisma.sql`INSERT INTO tendlo_rent_advance_intakes(reference,status)
        VALUES(${input.reference},'withdrawn') ON CONFLICT(reference) DO UPDATE SET status='withdrawn',
        payload=NULL,payload_hash=NULL,requested_advance=NULL,review_note=NULL,reviewed_by=NULL,reviewed_at=NULL,updated_at=NOW()`);
      return { reference: input.reference, status: "withdrawn" as const };
    }
    if (input.action !== "submit") throw new AppError("Invalid action", 400);
    const hash = intakeHash(input);
    if (existing) {
      if (existing.status === "withdrawn") return existing;
      if (existing.payload_hash !== hash) throw new AppError("Conflicting intake reference", 409);
      return existing;
    }
    await tx.$executeRaw(Prisma.sql`INSERT INTO tendlo_rent_advance_intakes(reference,payload,payload_hash,requested_advance,status)
      VALUES(${input.reference},${JSON.stringify(input)}::jsonb,${hash},${requestedAdvance(input)},'received')`);
    return { reference: input.reference, status: "received" as const };
  });
  res.json({ reference: result.reference, status: result.status });
});

tendloAdminRouter.use(authenticateToken, requirePermissions("admin.manage", "loan.approve"));
tendloAdminRouter.get("/", async (_req: Request, res: Response) => {
  const rows = await prisma.$queryRaw<
    Array<{
      reference: string;
      status: Status;
      payload: unknown;
      requested_advance: string | null;
      review_note: string | null;
      created_at: Date;
    }>
  >(Prisma.sql`
    SELECT reference,status,payload,requested_advance::text,review_note,created_at
    FROM tendlo_rent_advance_intakes ORDER BY created_at DESC LIMIT 250`);
  res.json({ cases: rows, mode: "scope_review_only" });
});
tendloAdminRouter.post("/:reference/review", async (req: Request, res: Response) => {
  const note = typeof req.body?.note === "string" ? req.body.note.trim() : "";
  if (note.length < 20 || note.length > 1000)
    throw new AppError("Record a product-scope review note, not personal data", 400);
  const result = await prisma.$transaction(async (tx) => {
    const reference = String(req.params.reference);
    const row = (
      await tx.$queryRaw<Receipt[]>(
        Prisma.sql`SELECT reference,status,payload_hash FROM tendlo_rent_advance_intakes WHERE reference=${reference} FOR UPDATE`,
      )
    )[0];
    if (!row) throw new AppError("Intake not found", 404);
    const next = nextReviewStatus(row.status, req.body?.status);
    if (!next) throw new AppError("Only a received case can be scope-reviewed or marked unsupported", 409);
    await tx.$executeRaw(
      Prisma.sql`UPDATE tendlo_rent_advance_intakes SET status=${next},review_note=${note},reviewed_by=${req.user!.userId},reviewed_at=NOW(),updated_at=NOW() WHERE reference=${reference}`,
    );
    await tx.auditEvent.create({
      data: {
        actorId: req.user!.userId,
        action: "tendlo.rent_advance_scope_reviewed",
        resourceType: "tendlo_rent_advance_intake",
        resourceId: reference,
        metadata: { status: next },
      },
    });
    return { reference, status: next };
  });
  res.json(result);
});
