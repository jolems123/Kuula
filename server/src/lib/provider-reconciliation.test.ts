import test from "node:test";
import assert from "node:assert/strict";
import { compareWithProvider } from "./provider-reconciliation-comparison.js";

const kuula = (reference: string, status: string, amount = 10_000) => ({ id: reference, reference, type: "loan_payment", status, amount });
const marz = (references: string[], status: string, amount: number | null = 10_000) => ({ uuid: `u-${references[0]}`, references, status, amount, type: "collection" });

test("matching records produce no exceptions", () => {
  const result = compareWithProvider([kuula("a", "completed"), kuula("b", "pending")], [marz(["a"], "completed"), marz(["sys-b", "b"], "processing")]);
  assert.equal(result.summary.matched, 2);
  assert.deepEqual(result.exceptions, []);
});

test("every kind of difference is reported", () => {
  const result = compareWithProvider(
    [kuula("only-kuula", "completed"), kuula("status", "pending"), kuula("amount", "completed", 10_000), kuula("rejected", "failed")],
    [marz(["status"], "completed"), marz(["amount"], "completed", 9_000), marz(["only-marzpay"], "completed", 5_000)],
  );
  assert.deepEqual(result.exceptions.map((exception) => exception.kind).sort(), ["amount_mismatch", "missing_at_kuula", "missing_at_provider", "status_mismatch"]);
  assert.equal(result.summary.matched, 1, "a request MarzPay rejected is expected to be absent there");
  assert.equal(result.summary.providerCompletedAmount, 24_000);
});

test("missing completed amount or unknown provider status is not a match",()=>{
 const result=compareWithProvider([kuula("a","completed"),kuula("b","pending")],[marz(["a"],"completed",null),marz(["b"],"unexpected")]);
 assert.equal(result.summary.matched,0);
 assert.deepEqual(result.exceptions.map(e=>e.kind),["missing_provider_evidence","missing_provider_evidence"]);
});
test("duplicate provider reference and identity are not silently overwritten",()=>{
 const result=compareWithProvider([kuula("a","completed")],[marz(["a"],"completed"),{...marz(["a"],"completed"),uuid:"different"}]);
 assert.equal(result.summary.matched,0);assert.ok(result.exceptions.some(e=>e.kind==="ambiguous_reference"));
 const second=compareWithProvider([kuula("a","completed"),kuula("b","completed")],[marz(["a"],"completed"),{...marz(["b"],"completed"),uuid:"u-a"}]);
 assert.equal(second.summary.matched,0);assert.ok(second.exceptions.some(e=>e.kind==="duplicate_provider_identity"));
});
test("one provider row cannot match two local references",()=>{
 const result=compareWithProvider([kuula("a","completed"),kuula("b","completed")],[marz(["a","b"],"completed")]);
 assert.equal(result.summary.matched,0);assert.deepEqual(result.exceptions.map(e=>e.kind),["ambiguous_reference","ambiguous_reference"]);
});
test("repeated alias on same provider row is safe; invalid local money is not",()=>{
 assert.equal(compareWithProvider([kuula("a","completed")],[marz(["a","a"],"completed")]).summary.matched,1);
 assert.equal(compareWithProvider([kuula("a","completed",-1)],[marz(["a"],"completed")]).exceptions[0].kind,"invalid_kuula_evidence");
});
