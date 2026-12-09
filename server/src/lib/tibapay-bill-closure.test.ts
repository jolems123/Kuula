import test from "node:test";
import assert from "node:assert/strict";
import {parseBillClosure,matchesClosure} from "./tibapay-bill-closure.js";
const input=parseBillClosure({billRef:"bill_12345",hospitalRef:"hospital_123",requestRef:"closure_123",amount:20000,expectedIntakeId:null});
test("closure replay matches only the same bill facts and request",()=>{
 const row={hospitalRef:input.hospitalRef,amount:20000n,requestRef:input.requestRef,intakeId:null};
 assert.equal(matchesClosure(row,input),true);
 assert.equal(matchesClosure(row,{...input,amount:30000}),false);
 assert.equal(matchesClosure(row,{...input,requestRef:"other_123"}),false);
 assert.throws(()=>parseBillClosure({...input,amount:1}));
});
