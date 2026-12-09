import { PrismaClient, Prisma } from "@prisma/client";
import { applyEvent, fingerprint, makePool, openFacility, outstanding, type Agreement, type Event, type Facility, type Pool } from "./tibapay-lifecycle.js";

// Deliberately not imported by any HTTP route, worker, or provider integration.
// This harness may only open a separately created loopback-only sandbox DB.
export function sandboxUrl(env: NodeJS.ProcessEnv = process.env): string {
  if (env.NODE_ENV === "production" || env.TIBAPAY_SANDBOX_DB_ENABLED !== "true") throw new Error("Local lifecycle sandbox is disabled");
  const raw = env.TIBAPAY_SANDBOX_DATABASE_URL;
  if (!raw) throw new Error("Explicit TIBAPAY_SANDBOX_DATABASE_URL required");
  const url = new URL(raw);
  if (!["postgresql:", "postgres:"].includes(url.protocol) || !["127.0.0.1","localhost","[::1]"].includes(url.hostname) || url.pathname !== "/tibapay_lifecycle_sandbox" || url.search || url.hash || !url.username) throw new Error("Dedicated loopback tibapay_lifecycle_sandbox database required");
  if (raw === env.DATABASE_URL) throw new Error("Sandbox must not use application DATABASE_URL");
  return raw;
}
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
function sandboxRef(value: string) { assert(typeof value === "string" && /^sandbox_[A-Za-z0-9_-]{1,90}$/.test(value), "Synthetic reference required"); return value; }
function virtualAmount(value: number) { assert(Number.isSafeInteger(value) && value > 0 && value <= 1000000000, "Invalid virtual amount"); return value; }
const json = (value: unknown) => JSON.stringify(value);
type PoolRow = {capacity: bigint; available: bigint; reserved: bigint; disbursed: bigint; event_count:bigint};
type FacilityRow = {run_id:string; state: Facility; version:bigint; last_event_at:bigint};
type EventRow = {run_id:string; facility_id:string; digest:string};
function poolFrom(row: PoolRow): Pool { return {capacity:Number(row.capacity),available:Number(row.available),reserved:Number(row.reserved),disbursed:Number(row.disbursed)}; }
async function checkDatabase(tx: Prisma.TransactionClient) {
  const rows = await tx.$queryRaw<Array<{db:string; app_tables:boolean}>>(Prisma.sql`SELECT current_database() AS db, (to_regclass('public.users') IS NOT NULL OR to_regclass('public.loan_applications') IS NOT NULL) AS app_tables`);
  assert(rows[0]?.db === "tibapay_lifecycle_sandbox" && rows[0]?.app_tables === false, "Refusing to use an application database");
}
export class LifecycleSandbox {
  private constructor(private readonly db: PrismaClient) {}
  static async connect(env: NodeJS.ProcessEnv = process.env) {
    const db = new PrismaClient({datasourceUrl:sandboxUrl(env)});
    try {
      await db.$transaction(async tx=>{
        await checkDatabase(tx);
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(82973101)::text`;
        await tx.$executeRaw`CREATE SCHEMA IF NOT EXISTS tibapay_sim`;
        await tx.$executeRaw`CREATE TABLE IF NOT EXISTS tibapay_sim.pools (
          run_id TEXT PRIMARY KEY CHECK(run_id LIKE 'sandbox_%'), capacity BIGINT NOT NULL CHECK(capacity>0 AND capacity<=1000000000),
          available BIGINT NOT NULL CHECK(available>=0), reserved BIGINT NOT NULL CHECK(reserved>=0), disbursed BIGINT NOT NULL CHECK(disbursed>=0),
          event_count BIGINT NOT NULL DEFAULT 0 CHECK(event_count>=0), CHECK(available+reserved+disbursed=capacity))`;
        await tx.$executeRaw`CREATE TABLE IF NOT EXISTS tibapay_sim.facilities (
          id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES tibapay_sim.pools(run_id), agreement_hash CHAR(64) NOT NULL,
          initial_state JSONB NOT NULL, state JSONB NOT NULL, version BIGINT NOT NULL DEFAULT 0 CHECK(version>=0), last_event_at BIGINT NOT NULL,
          CHECK(id LIKE 'sandbox_%'), CHECK(state->>'hash'=agreement_hash))`;
        await tx.$executeRaw`CREATE TABLE IF NOT EXISTS tibapay_sim.events (
          event_id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES tibapay_sim.pools(run_id), facility_id TEXT NOT NULL REFERENCES tibapay_sim.facilities(id),
          run_sequence BIGINT NOT NULL CHECK(run_sequence>0), version BIGINT NOT NULL CHECK(version>0), digest CHAR(64) NOT NULL, event JSONB NOT NULL, provider_ref TEXT UNIQUE,
          phase_before TEXT NOT NULL, phase_after TEXT NOT NULL, available_delta BIGINT NOT NULL, reserved_delta BIGINT NOT NULL, disbursed_delta BIGINT NOT NULL,
          outstanding_delta BIGINT NOT NULL, recorded_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
          UNIQUE(run_id,run_sequence), UNIQUE(facility_id,version), CHECK(available_delta+reserved_delta+disbursed_delta=0))`;
        await tx.$executeRaw`CREATE OR REPLACE FUNCTION tibapay_sim.reject_history_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Sandbox event history is append-only'; END; $$`;
        await tx.$executeRaw`DROP TRIGGER IF EXISTS append_only ON tibapay_sim.events`;
        await tx.$executeRaw`CREATE TRIGGER append_only BEFORE UPDATE OR DELETE ON tibapay_sim.events FOR EACH ROW EXECUTE FUNCTION tibapay_sim.reject_history_change()`;
      });
      return new LifecycleSandbox(db);
    } catch (error) { await db.$disconnect(); throw error; }
  }
  async close() { await this.db.$disconnect(); }
  async createPool(runId: string, capacity: number) {
    sandboxRef(runId); virtualAmount(capacity);
    const p=makePool(capacity);
    await this.db.$executeRaw`INSERT INTO tibapay_sim.pools(run_id,capacity,available,reserved,disbursed) VALUES (${runId},${p.capacity},${p.available},0,0)`;
    return p;
  }
  async createFacility(runId:string, agreement:Agreement, now:number) {
    sandboxRef(runId); for (const id of [agreement.id,agreement.borrower,agreement.hospital,agreement.creditReviewer]) sandboxRef(id);
    assert(agreement.policy==="sandbox-only", "Synthetic contract policy required");
    virtualAmount(agreement.principal);
    const state=openFacility(agreement,now);
    await this.db.$transaction(async tx=>{
      const rows=await tx.$queryRaw<PoolRow[]>`SELECT capacity,available,reserved,disbursed,event_count FROM tibapay_sim.pools WHERE run_id=${runId} FOR UPDATE`;
      assert(rows.length===1,"Virtual capital pool not found");
      await tx.$executeRaw`INSERT INTO tibapay_sim.facilities(id,run_id,agreement_hash,initial_state,state,last_event_at) VALUES (${agreement.id},${runId},${state.hash},${json(state)}::jsonb,${json(state)}::jsonb,${BigInt(now)})`;
    });
    return state;
  }
  async process(runId:string,facilityId:string,event:Event) {
    sandboxRef(runId);sandboxRef(facilityId);sandboxRef(event.id);
    if("borrower" in event)sandboxRef(event.borrower);
    if("actor" in event)sandboxRef(event.actor);
    if("reference" in event)sandboxRef(event.reference);
    if("collectionRef" in event)sandboxRef(event.collectionRef);
    return this.db.$transaction(async tx=>{
      // Same lock order for every mutation: pool then facility. No network calls.
      const pools=await tx.$queryRaw<PoolRow[]>`SELECT capacity,available,reserved,disbursed,event_count FROM tibapay_sim.pools WHERE run_id=${runId} FOR UPDATE`;
      assert(pools.length===1,"Virtual capital pool not found");
      const rows=await tx.$queryRaw<FacilityRow[]>`SELECT run_id,state,version,last_event_at FROM tibapay_sim.facilities WHERE id=${facilityId} AND run_id=${runId} FOR UPDATE`;
      const row=rows[0]; assert(row,"Sandbox facility not found");
      const pool=poolFrom(pools[0]), previous=row.state, digest=fingerprint(event);
      const seen=await tx.$queryRaw<EventRow[]>`SELECT run_id,facility_id,digest FROM tibapay_sim.events WHERE event_id=${event.id}`;
      if(seen[0]){
        assert(seen[0].run_id===runId&&seen[0].facility_id===facilityId&&seen[0].digest===digest,"Conflicting event replay");
        return {facility:previous,pool,duplicate:true,version:String(row.version)};
      }
      assert(Number.isSafeInteger(event.at)&&BigInt(event.at)>=row.last_event_at,"Out-of-order sandbox event");
      const next=applyEvent(previous,pool,event);
      assert(!next.duplicate,"Event projection/history mismatch");
      const providerRef=event.kind==="dispatch"||event.kind==="collection"||event.kind==="reversal"?event.reference:null;
      const version=row.version+1n;
      // Unique event id and provider ref are enforced globally, across all runs.
      // A failure anywhere rolls back the projection, reservation and event.
      await tx.$executeRaw`INSERT INTO tibapay_sim.events(event_id,run_id,facility_id,run_sequence,version,digest,event,provider_ref,phase_before,phase_after,available_delta,reserved_delta,disbursed_delta,outstanding_delta)
        VALUES (${event.id},${runId},${facilityId},${pools[0].event_count+1n},${version},${digest},${json(event)}::jsonb,${providerRef},${previous.phase},${next.facility.phase},${next.pool.available-pool.available},${next.pool.reserved-pool.reserved},${next.pool.disbursed-pool.disbursed},${outstanding(next.facility)-outstanding(previous)})`;
      await tx.$executeRaw`UPDATE tibapay_sim.pools SET available=${next.pool.available},reserved=${next.pool.reserved},disbursed=${next.pool.disbursed},event_count=event_count+1 WHERE run_id=${runId}`;
      await tx.$executeRaw`UPDATE tibapay_sim.facilities SET state=${json(next.facility)}::jsonb,version=${version},last_event_at=${BigInt(event.at)} WHERE id=${facilityId} AND run_id=${runId}`;
      return {...next,version:String(version)};
    },{timeout:15000});
  }
  async auditRun(runId:string) {
    sandboxRef(runId);
    return this.db.$transaction(async tx=>{
      const pools=await tx.$queryRaw<PoolRow[]>`SELECT capacity,available,reserved,disbursed,event_count FROM tibapay_sim.pools WHERE run_id=${runId} FOR SHARE`;
      const persisted=pools[0];assert(persisted,"Virtual capital pool not found");
      const facilities=await tx.$queryRaw<Array<{id:string;initial_state:Facility;state:Facility;version:bigint}>>`SELECT id,initial_state,state,version FROM tibapay_sim.facilities WHERE run_id=${runId}`;
      const events=await tx.$queryRaw<Array<{event_id:string;facility_id:string;run_sequence:bigint;version:bigint;digest:string;event:Event;phase_before:string;phase_after:string;available_delta:bigint;reserved_delta:bigint;disbursed_delta:bigint;outstanding_delta:bigint}>>`SELECT event_id,facility_id,run_sequence,version,digest,event,phase_before,phase_after,available_delta,reserved_delta,disbursed_delta,outstanding_delta FROM tibapay_sim.events WHERE run_id=${runId} ORDER BY run_sequence`;
      let pool=makePool(Number(persisted.capacity)),sequence=0n;
      const projections=new Map<string,{facility:Facility;version:bigint}>();
      for(const row of facilities){
        const initial=row.initial_state;
        assert(initial.agreement.id===row.id&&initial.phase==="offered"&&initial.hash===fingerprint(initial.agreement)&&initial.paid.every(n=>n===0)&&Object.keys(initial.events).length===0&&Object.keys(initial.collections).length===0&&initial.acceptedBy===null&&initial.reservedBy===null&&initial.releasedBy===null&&initial.payoutRef===null,"Invalid opening projection");
        projections.set(row.id,{facility:initial,version:0n});
      }
      for(const row of events){
        const current=projections.get(row.facility_id);assert(current,"Missing event facility");
        sequence+=1n;
        assert(row.run_sequence===sequence&&row.version===current.version+1n&&row.event.id===row.event_id&&fingerprint(row.event)===row.digest,"Journal identity or sequence mismatch");
        const next=applyEvent(current.facility,pool,row.event);
        assert(!next.duplicate&&row.phase_before===current.facility.phase&&row.phase_after===next.facility.phase,"Journal transition mismatch");
        assert(Number(row.available_delta)===next.pool.available-pool.available&&Number(row.reserved_delta)===next.pool.reserved-pool.reserved&&Number(row.disbursed_delta)===next.pool.disbursed-pool.disbursed&&Number(row.outstanding_delta)===outstanding(next.facility)-outstanding(current.facility),"Journal balance delta mismatch");
        pool=next.pool;projections.set(row.facility_id,{facility:next.facility,version:row.version});
      }
      assert(sequence===persisted.event_count&&fingerprint(pool)===fingerprint(poolFrom(persisted)),"Virtual capital projection mismatch");
      for(const row of facilities){const replayed=projections.get(row.id)!;assert(row.version===replayed.version&&fingerprint(row.state)===fingerprint(replayed.facility),"Facility projection mismatch");}
      return {sandbox:true,verified:true,facilities:facilities.length,events:events.length,pool};
    },{timeout:15000});
  }
  async read(runId:string,facilityId:string) {
    sandboxRef(runId);sandboxRef(facilityId);
    return this.db.$transaction(async tx=>{
      const pools=await tx.$queryRaw<PoolRow[]>`SELECT capacity,available,reserved,disbursed,event_count FROM tibapay_sim.pools WHERE run_id=${runId} FOR SHARE`;
      const rows=await tx.$queryRaw<FacilityRow[]>`SELECT run_id,state,version,last_event_at FROM tibapay_sim.facilities WHERE id=${facilityId} AND run_id=${runId}`;
      assert(pools[0]&&rows[0],"Sandbox facility not found");
      const history=await tx.$queryRaw<Array<{event_id:string;version:bigint;digest:string;event:Event;phase_before:string;phase_after:string;available_delta:bigint;reserved_delta:bigint;disbursed_delta:bigint;outstanding_delta:bigint}>>`SELECT event_id,version,digest,event,phase_before,phase_after,available_delta,reserved_delta,disbursed_delta,outstanding_delta FROM tibapay_sim.events WHERE run_id=${runId} AND facility_id=${facilityId} ORDER BY version`;
      return {sandbox:true,facility:rows[0].state,pool:poolFrom(pools[0]),version:String(rows[0].version),history:history.map(h=>({...h,version:String(h.version),available_delta:Number(h.available_delta),reserved_delta:Number(h.reserved_delta),disbursed_delta:Number(h.disbursed_delta),outstanding_delta:Number(h.outstanding_delta)}))};
    });
  }
}
