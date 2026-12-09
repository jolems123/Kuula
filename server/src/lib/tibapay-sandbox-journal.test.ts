import test from "node:test";
import assert from "node:assert/strict";
import {journalFor,validateJournal} from "./tibapay-sandbox-journal.js";
import type {Facility} from "./tibapay-lifecycle.js";
const f={agreement:{principal:100000,installments:[{amount:52000},{amount:51000}]},phase:"settling",paid:[0,0]} as unknown as Facility;
const e={id:"sandbox_event",at:1000};
test("synthetic funding recognizes gross receivable without recognizing interest income",()=>{
 const lines=journalFor(f,{...f,phase:"active"},{...e,kind:"payout_confirmed",reference:"sandbox_ref",amount:100000});
 assert.deepEqual(lines,[{account:"GROSS_CONTRACT_RECEIVABLE",direction:"debit",amount:103000},{account:"VIRTUAL_WALLET",direction:"credit",amount:100000},{account:"DEFERRED_FINANCE_CHARGE",direction:"credit",amount:3000}]);
});
test("collections and reversals balance and require exact deltas",()=>{
 const a={...f,phase:"active" as const},b={...a,paid:[52000,8000]},c={...a,paid:[50000,8000]};
 assert.deepEqual(journalFor(a,b,{...e,kind:"collection",reference:"sandbox_ref",amount:60000}),[{account:"VIRTUAL_WALLET",direction:"debit",amount:60000},{account:"GROSS_CONTRACT_RECEIVABLE",direction:"credit",amount:60000}]);
 assert.deepEqual(journalFor(b,c,{...e,kind:"reversal",reference:e.id,collectionRef:"sandbox_ref",amount:2000}),[{account:"GROSS_CONTRACT_RECEIVABLE",direction:"debit",amount:2000},{account:"VIRTUAL_WALLET",direction:"credit",amount:2000}]);
 assert.throws(()=>journalFor(a,b,{...e,kind:"collection",reference:"sandbox_ref",amount:1}));
});
test("pending dispatch and failed payout do not post financial entries",()=>{
 assert.deepEqual(journalFor(f,{...f,phase:"failed"},{...e,kind:"payout_failed",reference:"sandbox_ref",amount:100000}),[]);
 assert.deepEqual(journalFor({...f,phase:"authorized"},f,{...e,kind:"dispatch",reference:"sandbox_ref"}),[]);
});
test("invalid and unbalanced journal entries fail closed",()=>{
 assert.throws(()=>validateJournal([{account:"VIRTUAL_WALLET",direction:"debit",amount:1}]));
 assert.throws(()=>validateJournal([{account:"VIRTUAL_WALLET",direction:"debit",amount:-1}]));
});
