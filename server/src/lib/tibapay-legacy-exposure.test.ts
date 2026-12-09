import test from "node:test";
import assert from "node:assert/strict";
import {digest} from "./tibapay-intake.js";
import {parseLegacySnapshot,freshVerifiedLegacy} from "./tibapay-legacy-exposure.js";
const now=new Date("2026-12-09T12:00:00Z");
const rows=[{loanRef:"loan_123456",status:"ACTIVE",principal:100000,fee:10000,settled:20000,recordedPaid:20000,outstanding:90000,exposurePrincipal:100000,flags:[]}];
const snapshot={version:1,observedAt:now.toISOString(),rows,totals:{loanCount:1,exposurePrincipal:100000,outstanding:90000,exceptionCount:0},snapshotHash:digest(JSON.stringify(rows))};
test("valid snapshot recomputed; manipulated totals or digest rejected",()=>{assert.equal(parseLegacySnapshot(snapshot,now).totals.outstanding,90000);assert.throws(()=>parseLegacySnapshot({...snapshot,totals:{...snapshot.totals,outstanding:0}},now));assert.throws(()=>parseLegacySnapshot({...snapshot,snapshotHash:"0".repeat(64)},now));});
test("stale and unverified snapshots cannot satisfy gate",()=>{assert.throws(()=>parseLegacySnapshot(snapshot,new Date(now.getTime()+600000)));assert.equal(freshVerifiedLegacy({payload:snapshot,observedAt:now,verifiedAt:null,verifiedBy:null},now),null);assert.ok(freshVerifiedLegacy({payload:snapshot,observedAt:now,verifiedAt:now,verifiedBy:"finance"},now));assert.equal(freshVerifiedLegacy({payload:snapshot,observedAt:now,verifiedAt:now,verifiedBy:"finance"},new Date(now.getTime()+16*60000)),null);});
