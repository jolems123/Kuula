import { Router, type Request, type Response, type NextFunction } from "express";
import { randomUUID } from "node:crypto";
import { Prisma } from "@prisma/client";
import prisma from "../lib/prisma.js";
import { AppError } from "../middleware/error-handler.js";
import { authenticateToken, requirePermissions } from "../middleware/auth.js";
import {
  parseLabInputs,
  labEconomics,
  labStatement,
  intIn,
  assertLabReference,
  distinctMaker,
  reserveWithin,
  MAX_LAB_BUDGET,
  MAX_LAB_AMOUNT,
  type LabInputs,
} from "../lib/tendlo-rent-lab.js";

import { buildPilot, parseProviderFixture, portfolioSummary } from "../lib/tendlo-rent-pilot.js";

export const tendloRentLabRouter = Router();
type Tx = Prisma.TransactionClient;
type Run = {
  id: string;
  assumptions: LabInputs;
  economics: ReturnType<typeof labEconomics>;
  advance: string;
  status: string;
  maker: string;
  checker: string | null;
  as_of_month: number;
  pilot_required: boolean;
};
type Receipt = {
  id: string;
  run_id: string;
  reference: string;
  expected: string;
  observed: string | null;
  status: string;
  maker: string;
  checker: string | null;
};
const enabled = () => process.env.TENDLO_RENT_LAB_ENABLED === "true";
const actor = (req: Request) => req.user!.userId;
const validID = (id: unknown): id is string => typeof id === "string" && /^[a-f0-9-]{36}$/.test(id);

tendloRentLabRouter.use(authenticateToken, requirePermissions("admin.manage", "loan.approve"));
tendloRentLabRouter.get("/", async (_req: Request, res: Response) => {
  if (!enabled()) {
    res.json({ enabled: false, mode: "simulation_only", runs: [], budget: { cap: 0, reserved: 0, available: 0 } });
    return;
  }
  const [budget, runs] = await Promise.all([
    prisma.$queryRaw<Array<{ cap: string; reserved: string }>>(Prisma.sql`
      SELECT b.cap::text,COALESCE((SELECT SUM(advance) FROM tendlo_rent_lab_runs WHERE status IN ('reserved','funded_test')),0)::text AS reserved
      FROM tendlo_rent_lab_budget b WHERE b.id='simulation'`),
    prisma.$queryRaw<Run[]>(
      Prisma.sql`SELECT id,assumptions,economics,advance::text,status,maker,checker,as_of_month,pilot_required FROM tendlo_rent_lab_runs ORDER BY created_at DESC LIMIT 100`,
    ),
  ]);
  const cap = Number(budget[0]?.cap ?? 0),
    reserved = Number(budget[0]?.reserved ?? 0);
  res.json({ enabled: true, mode: "simulation_only", budget: { cap, reserved, available: cap - reserved }, runs });
});
tendloRentLabRouter.use((req: Request, _res: Response, next: NextFunction) => {
  if (!enabled()) throw new AppError("Rent lab disabled", 503);
  if (req.method !== "GET" && req.body?.simulation !== true)
    throw new AppError("Explicit simulation confirmation required", 400);
  next();
});

async function event(tx: Tx, runId: string | null, action: string, who: string, details: Record<string, unknown>) {
  await tx.$executeRaw(
    Prisma.sql`INSERT INTO tendlo_rent_lab_events(id,run_id,action,actor,details) VALUES(${randomUUID()},${runId},${action},${who},${JSON.stringify(details)}::jsonb)`,
  );
}
async function lockBudget(tx: Tx) {
  const rows = await tx.$queryRaw<Array<{ cap: string }>>(
    Prisma.sql`SELECT cap::text FROM tendlo_rent_lab_budget WHERE id='simulation' FOR UPDATE`,
  );
  if (!rows[0]) throw new AppError("Simulation budget unavailable", 503);
  const used = await tx.$queryRaw<Array<{ used: string }>>(
    Prisma.sql`SELECT COALESCE(SUM(advance),0)::text AS used FROM tendlo_rent_lab_runs WHERE status IN ('reserved','funded_test')`,
  );
  return { cap: Number(rows[0].cap), used: Number(used[0].used) };
}
async function lockRun(tx: Tx, id: unknown) {
  if (!validID(id)) throw new AppError("Invalid scenario", 400);
  const row = (
    await tx.$queryRaw<Run[]>(
      Prisma.sql`SELECT id,assumptions,economics,advance::text,status,maker,checker,as_of_month,pilot_required FROM tendlo_rent_lab_runs WHERE id=${id} FOR UPDATE`,
    )
  )[0];
  if (!row) throw new AppError("Scenario not found", 404);
  return row;
}
async function statement(tx: Tx, row: Run) {
  const receipts = await tx.$queryRaw<Receipt[]>(
    Prisma.sql`SELECT r.id,r.run_id,r.reference,r.expected::text,r.observed::text,CASE WHEN v.receipt_id IS NOT NULL THEN 'reversed' ELSE r.status END AS status,r.maker,r.checker FROM tendlo_rent_lab_receipts r LEFT JOIN tendlo_rent_lab_reversals v ON v.receipt_id=r.id WHERE r.run_id=${row.id} ORDER BY r.created_at,r.id`,
  );
  const matched = receipts.filter((r) => r.status === "matched").reduce((sum, r) => sum + Number(r.expected), 0);
  return { receipts, statement: labStatement(row.economics.payment, row.assumptions.months, matched, row.as_of_month) };
}

tendloRentLabRouter.post("/budget", async (req: Request, res: Response) => {
  const cap = req.body?.cap;
  if (!intIn(cap, 0, MAX_LAB_BUDGET)) throw new AppError("Enter a hypothetical whole-UGX capital budget", 400);
  await prisma.$transaction(async (tx) => {
    const before = await lockBudget(tx);
    if (cap < before.used) throw new AppError("Budget cannot be less than outstanding simulated reservations", 409);
    await tx.$executeRaw(
      Prisma.sql`UPDATE tendlo_rent_lab_budget SET cap=${cap},updated_at=NOW() WHERE id='simulation'`,
    );
    await event(tx, null, "simulation_budget_changed", actor(req), { before: before.cap, cap });
  });
  res.json({ ok: true, mode: "simulation_only" });
});

tendloRentLabRouter.post("/runs", async (req: Request, res: Response) => {
  let assumptions: LabInputs;
  try {
    assumptions = parseLabInputs(req.body?.assumptions);
  } catch (e) {
    throw new AppError((e as Error).message, 400);
  }
  const pilotRequired = req.body?.pilotRequired ?? false;
  if (typeof pilotRequired !== "boolean") throw new AppError("Invalid pilot rehearsal mode", 400);
  const economics = labEconomics(assumptions),
    id = randomUUID();
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw(Prisma.sql`INSERT INTO tendlo_rent_lab_runs(id,assumptions,economics,advance,status,maker,pilot_required)
      VALUES(${id},${JSON.stringify(assumptions)}::jsonb,${JSON.stringify(economics)}::jsonb,${economics.advance},'draft',${actor(req)},${pilotRequired})`);
    await event(tx, id, "simulation_created", actor(req), { advance: economics.advance, months: assumptions.months });
  });
  res.status(201).json({ id, economics, mode: "simulation_only" });
});

tendloRentLabRouter.get("/runs/:id", async (req: Request, res: Response) => {
  const result = await prisma.$transaction(async (tx) => {
    const row = await lockRun(tx, req.params.id);
    return {
      run: row,
      ...(await statement(tx, row)),
      pilot: await pilotReview(tx, row.id),
      fixtures: await tx.$queryRaw(
        Prisma.sql`SELECT f.event_id,f.receipt_id,f.payload FROM tendlo_rent_pilot_fixtures f JOIN tendlo_rent_lab_receipts r ON r.id=f.receipt_id WHERE r.run_id=${row.id} ORDER BY f.created_at DESC,f.event_id DESC`,
      ),
      mode: "simulation_only",
    };
  });
  res.json(result);
});

tendloRentLabRouter.post("/runs/:id/transition", async (req: Request, res: Response) => {
  const action = req.body?.action;
  if (!["reserve", "simulate_funding", "cancel", "complete"].includes(action))
    throw new AppError("Unknown simulation transition", 400);
  const status = await prisma.$transaction(async (tx) => {
    // Every capital-changing transition serialises on the same budget row.
    const budget = await lockBudget(tx),
      row = await lockRun(tx, req.params.id);
    let next: string;
    let checker: string | null = row.checker;
    if (action === "reserve") {
      if (row.status !== "draft" || row.maker !== actor(req))
        throw new AppError("The scenario maker can reserve a draft", 409);
      const pilot = await pilotReview(tx, row.id);
      if ((row.pilot_required || pilot) && (!pilot || pilot.snapshot.outcome !== "test_policy_pass" || !pilot.checker))
        throw new AppError("Pilot rehearsal needs a passing snapshot and independent checker", 409);
      if (!reserveWithin(budget.cap, budget.used, Number(row.advance)))
        throw new AppError("Insufficient hypothetical capital available", 409);
      next = "reserved";
    } else if (action === "simulate_funding") {
      if (row.status !== "reserved" || !distinctMaker(row.maker, actor(req)))
        throw new AppError("A separate checker must confirm reserved simulation", 409);
      checker = actor(req);
      next = "funded_test";
    } else if (action === "cancel") {
      if (!["draft", "reserved"].includes(row.status))
        throw new AppError("Only unfunded simulations can be cancelled", 409);
      next = "cancelled";
    } else {
      if (row.status !== "funded_test" || row.as_of_month !== row.assumptions.months)
        throw new AppError("Only a funded-test scenario at its final month may complete", 409);
      const s = await statement(tx, row);
      if (
        s.statement.remaining ||
        s.statement.unapplied ||
        s.receipts.some((r) => ["pending", "mismatch"].includes(r.status))
      )
        throw new AppError("Resolve every simulated collection and reconciliation exception before completion", 409);
      next = "completed_test";
    }
    await tx.$executeRaw(
      Prisma.sql`UPDATE tendlo_rent_lab_runs SET status=${next},checker=${checker},updated_at=NOW() WHERE id=${row.id}`,
    );
    await event(tx, row.id, "simulation_" + action, actor(req), {
      previous: row.status,
      next,
      advance: Number(row.advance),
    });
    return next;
  });
  res.json({ status, mode: "simulation_only" });
});

tendloRentLabRouter.post("/runs/:id/as-of", async (req: Request, res: Response) => {
  await prisma.$transaction(async (tx) => {
    const row = await lockRun(tx, req.params.id),
      month = req.body?.month;
    if (row.status !== "funded_test" || !intIn(month, row.as_of_month, row.assumptions.months))
      throw new AppError("Choose a later period within the funded-test term", 409);
    await tx.$executeRaw(
      Prisma.sql`UPDATE tendlo_rent_lab_runs SET as_of_month=${month},updated_at=NOW() WHERE id=${row.id}`,
    );
    await event(tx, row.id, "simulation_period_changed", actor(req), { month });
  });
  res.json({ ok: true });
});

tendloRentLabRouter.post("/runs/:id/receipts", async (req: Request, res: Response) => {
  const expected = req.body?.amount;
  if (!intIn(expected, 1, MAX_LAB_AMOUNT)) throw new AppError("Enter a positive simulated collection amount", 400);
  let reference: string;
  try {
    reference = assertLabReference(req.body?.reference);
  } catch (e) {
    throw new AppError((e as Error).message, 400);
  }
  const result = await prisma.$transaction(async (tx) => {
    const row = await lockRun(tx, req.params.id);
    if (row.status !== "funded_test") throw new AppError("Only funded-test scenarios accept simulated receipts", 409);
    await tx.$queryRaw(Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${"rent-lab:" + reference},0))::text`);
    const existing = (
      await tx.$queryRaw<Receipt[]>(
        Prisma.sql`SELECT r.id,r.run_id,r.reference,r.expected::text,r.observed::text,CASE WHEN v.receipt_id IS NOT NULL THEN 'reversed' ELSE r.status END AS status,r.maker,r.checker FROM tendlo_rent_lab_receipts r LEFT JOIN tendlo_rent_lab_reversals v ON v.receipt_id=r.id WHERE r.reference=${reference}`,
      )
    )[0];
    if (existing) {
      if (existing.run_id !== row.id || Number(existing.expected) !== expected)
        throw new AppError("Conflicting simulation reference", 409);
      return { id: existing.id, status: existing.status };
    }
    const summary = await statement(tx, row);
    const outstanding = summary.receipts
      .filter((r) => ["pending", "mismatch"].includes(r.status))
      .reduce((s, r) => s + Number(r.expected), 0);
    if (summary.statement.matched + outstanding + expected > MAX_LAB_BUDGET)
      throw new AppError("Simulation collection limit exceeded", 409);
    const id = randomUUID();
    await tx.$executeRaw(Prisma.sql`INSERT INTO tendlo_rent_lab_receipts(id,run_id,reference,expected,status,maker)
      VALUES(${id},${row.id},${reference},${expected},'pending',${actor(req)})`);
    await event(tx, row.id, "simulation_receipt_recorded", actor(req), { id, reference, expected });
    return { id, status: "pending" };
  });
  res.json(result);
});

tendloRentLabRouter.post("/runs/:id/receipts/:receiptId/reconcile", async (req: Request, res: Response) => {
  const mode = req.body?.action;
  if (mode !== "match" && mode !== "void") throw new AppError("Choose simulated match or void", 400);
  const observed = req.body?.observed;
  if (mode === "match" && !intIn(observed, 0, MAX_LAB_AMOUNT))
    throw new AppError("Enter a synthetic observed amount", 400);
  const next = await prisma.$transaction(async (tx) => {
    const row = await lockRun(tx, req.params.id);
    if (row.status !== "funded_test") throw new AppError("Scenario is not open for simulated reconciliation", 409);
    const receipt = (
      await tx.$queryRaw<Receipt[]>(
        Prisma.sql`SELECT id,run_id,reference,expected::text,observed::text,status,maker,checker FROM tendlo_rent_lab_receipts WHERE run_id=${row.id} AND id=${String(req.params.receiptId)} FOR UPDATE`,
      )
    )[0];
    if (!receipt) throw new AppError("Simulated receipt not found", 404);
    if (
      (
        await tx.$queryRaw<Array<{ receipt_id: string }>>(
          Prisma.sql`SELECT receipt_id FROM tendlo_rent_lab_reversals WHERE receipt_id=${receipt.id}`,
        )
      )[0]
    )
      throw new AppError("Simulated receipt has been reversed", 409);
    if (!distinctMaker(receipt.maker, actor(req))) throw new AppError("Separate maker and checker required", 409);
    if (!["pending", "mismatch"].includes(receipt.status)) {
      if (
        (receipt.status === "matched" && mode === "match" && Number(receipt.observed) === observed) ||
        (receipt.status === "void" && mode === "void")
      )
        return receipt.status;
      throw new AppError("Receipt has already been reconciled", 409);
    }
    const status = mode === "void" ? "void" : Number(receipt.expected) === observed ? "matched" : "mismatch";
    const amount = mode === "void" ? null : observed;
    if (status === "matched" && (await pilotReview(tx, row.id))) {
      const fixture = (
        await tx.$queryRaw<Array<{ ok: boolean }>>(
          Prisma.sql`SELECT EXISTS(SELECT 1 FROM tendlo_rent_pilot_fixtures WHERE receipt_id=${receipt.id} AND payload->>'result'='test_match') AS ok`,
        )
      )[0];
      if (!fixture?.ok) throw new AppError("Pilot rehearsal requires a matched synthetic provider fixture", 409);
    }
    await tx.$executeRaw(
      Prisma.sql`UPDATE tendlo_rent_lab_receipts SET observed=${amount},status=${status},checker=${actor(req)},checked_at=NOW() WHERE id=${receipt.id}`,
    );
    await event(tx, row.id, "simulation_receipt_" + status, actor(req), {
      id: receipt.id,
      expected: Number(receipt.expected),
      observed: amount,
    });
    return status;
  });
  res.json({ status: next, mode: "simulation_only" });
});

// Compensating simulation event, not a real refund or a mutation of matched history.
tendloRentLabRouter.post("/runs/:id/receipts/:receiptId/reverse", async (req: Request, res: Response) => {
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : "";
  if (reason.length < 20 || reason.length > 500) throw new AppError("Record a synthetic reversal reason", 400);
  await prisma.$transaction(async (tx) => {
    const row = await lockRun(tx, req.params.id);
    if (row.status !== "funded_test") throw new AppError("Scenario is not open", 409);
    const receipt = (
      await tx.$queryRaw<Receipt[]>(
        Prisma.sql`SELECT id,run_id,reference,expected::text,observed::text,status,maker,checker FROM tendlo_rent_lab_receipts WHERE run_id=${row.id} AND id=${String(req.params.receiptId)} FOR UPDATE`,
      )
    )[0];
    if (!receipt || receipt.status !== "matched" || !distinctMaker(receipt.maker, actor(req)))
      throw new AppError("A separate operator may reverse a matched synthetic receipt", 409);
    const inserted = await tx.$executeRaw(
      Prisma.sql`INSERT INTO tendlo_rent_lab_reversals(receipt_id,actor,reason) VALUES(${receipt.id},${actor(req)},${reason}) ON CONFLICT(receipt_id) DO NOTHING`,
    );
    if (inserted)
      await event(tx, row.id, "simulation_receipt_reversed", actor(req), {
        id: receipt.id,
        amount: Number(receipt.expected),
        reason,
      });
  });
  res.json({ ok: true, mode: "simulation_only" });
});

type Pilot = {
  snapshot: ReturnType<typeof buildPilot>["snapshot"];
  snapshot_hash: string;
  maker: string;
  checker: string | null;
};
async function pilotReview(tx: Tx, id: string) {
  return (
    (
      await tx.$queryRaw<Pilot[]>(Prisma.sql`
    SELECT p.snapshot,p.snapshot_hash,p.maker,s.checker FROM tendlo_rent_pilot_reviews p
    LEFT JOIN tendlo_rent_pilot_signoffs s ON s.run_id=p.run_id AND s.snapshot_hash=p.snapshot_hash
    WHERE p.run_id=${id}`)
    )[0] ?? null
  );
}

tendloRentLabRouter.post("/runs/:id/pilot", async (req: Request, res: Response) => {
  const result = await prisma.$transaction(async (tx) => {
    const row = await lockRun(tx, req.params.id);
    if (row.status !== "draft" || row.maker !== actor(req))
      throw new AppError("Only the draft scenario maker may prepare a pilot rehearsal", 409);
    let prepared: ReturnType<typeof buildPilot>;
    try {
      prepared = buildPilot(req.body?.inputs, row.assumptions);
    } catch (e) {
      throw new AppError((e as Error).message, 400);
    }
    const old = await pilotReview(tx, row.id);
    if (old) {
      if (old.snapshot_hash !== prepared.hash)
        throw new AppError("Snapshot is frozen; create a new scenario to amend", 409);
      return old;
    }
    await tx.$executeRaw(Prisma.sql`INSERT INTO tendlo_rent_pilot_reviews(run_id,snapshot,snapshot_hash,maker)
      VALUES(${row.id},${JSON.stringify(prepared.snapshot)}::jsonb,${prepared.hash},${actor(req)})`);
    await tx.$executeRaw(Prisma.sql`UPDATE tendlo_rent_lab_runs SET pilot_required=true WHERE id=${row.id}`);
    await event(tx, row.id, "pilot_review_prepared", actor(req), {
      hash: prepared.hash,
      outcome: prepared.snapshot.outcome,
    });
    return await pilotReview(tx, row.id);
  });
  res.json({ pilot: result, mode: "simulation_only" });
});
tendloRentLabRouter.post("/runs/:id/pilot/signoff", async (req: Request, res: Response) => {
  await prisma.$transaction(async (tx) => {
    const row = await lockRun(tx, req.params.id),
      p = await pilotReview(tx, row.id);
    if (
      row.status !== "draft" ||
      !p ||
      !distinctMaker(p.maker, actor(req)) ||
      p.snapshot.outcome !== "test_policy_pass" ||
      req.body?.hash !== p.snapshot_hash
    )
      throw new AppError("Independent checker must confirm the exact passing synthetic snapshot", 409);
    if (p.checker) {
      if (p.checker !== actor(req)) throw new AppError("Snapshot already checked", 409);
      return;
    }
    await tx.$executeRaw(Prisma.sql`INSERT INTO tendlo_rent_pilot_signoffs(run_id,checker,snapshot_hash)
       VALUES(${row.id},${actor(req)},${p.snapshot_hash})`);
    await event(tx, row.id, "pilot_test_signed_off", actor(req), { hash: p.snapshot_hash });
  });
  res.json({ ok: true, mode: "simulation_only" });
});

// Authenticated manual fixture input, NOT a real provider webhook or signature verification.
tendloRentLabRouter.post("/runs/:id/receipts/:receiptId/provider-fixture", async (req: Request, res: Response) => {
  const result = await prisma.$transaction(async (tx) => {
    const row = await lockRun(tx, req.params.id);
    if (row.status !== "funded_test" || !(await pilotReview(tx, row.id))?.checker)
      throw new AppError("Only independently checked pilot test runs accept provider fixtures", 409);
    const receipt = (
      await tx.$queryRaw<
        Receipt[]
      >(Prisma.sql`SELECT id,run_id,reference,expected::text,observed::text,status,maker,checker
      FROM tendlo_rent_lab_receipts WHERE run_id=${row.id} AND id=${String(req.params.receiptId)} FOR UPDATE`)
    )[0];
    if (!receipt) throw new AppError("Synthetic receipt not found", 404);
    if (!distinctMaker(receipt.maker, actor(req)))
      throw new AppError("Separate operator must enter provider fixture", 409);
    let fixture: ReturnType<typeof parseProviderFixture>;
    try {
      fixture = parseProviderFixture(req.body?.fixture, receipt.reference, Number(receipt.expected));
    } catch (e) {
      throw new AppError((e as Error).message, 400);
    }
    await tx.$queryRaw(
      Prisma.sql`SELECT pg_advisory_xact_lock(hashtextextended(${"rent-pilot:" + fixture.eventId},0))::text`,
    );
    const previous = (
      await tx.$queryRaw<Array<{ receipt_id: string; payload_hash: string; payload: typeof fixture }>>(Prisma.sql`
      SELECT receipt_id,payload_hash,payload FROM tendlo_rent_pilot_fixtures WHERE event_id=${fixture.eventId}`)
    )[0];
    if (previous) {
      if (previous.receipt_id !== receipt.id || previous.payload_hash !== fixture.hash)
        throw new AppError("Conflicting synthetic event ID", 409);
      return previous.payload;
    }
    if (!["pending", "mismatch"].includes(receipt.status)) throw new AppError("Receipt is already reconciled", 409);
    await tx.$executeRaw(Prisma.sql`INSERT INTO tendlo_rent_pilot_fixtures(event_id,receipt_id,payload,payload_hash,actor)
      VALUES(${fixture.eventId},${receipt.id},${JSON.stringify(fixture)}::jsonb,${fixture.hash},${actor(req)})`);
    await event(tx, row.id, "pilot_provider_fixture", actor(req), {
      eventId: fixture.eventId,
      receiptId: receipt.id,
      result: fixture.result,
    });
    return fixture;
  });
  res.json({ fixture: result, mode: "simulation_only" });
});

tendloRentLabRouter.get("/portfolio", async (_req: Request, res: Response) => {
  const rows = await prisma.$queryRaw<
    Array<{ status: string; payment: string; months: number; matched: string; as_of_month: number; advance: string }>
  >(Prisma.sql`
    SELECT r.status,r.economics->>'payment' AS payment,(r.assumptions->>'months')::integer AS months,
    COALESCE(m.matched,0)::text AS matched,r.as_of_month,r.advance::text
    FROM tendlo_rent_lab_runs r LEFT JOIN (
      SELECT t.run_id,SUM(t.expected) AS matched FROM tendlo_rent_lab_receipts t
      LEFT JOIN tendlo_rent_lab_reversals v ON v.receipt_id=t.id WHERE t.status='matched' AND v.receipt_id IS NULL GROUP BY t.run_id
    ) m ON m.run_id=r.id`);
  res.json(
    portfolioSummary(
      rows.map((r) => ({
        status: r.status,
        monthlyPayment: Number(r.payment),
        months: r.months,
        matched: Number(r.matched),
        asOf: r.as_of_month,
        advance: Number(r.advance),
      })),
    ),
  );
});
