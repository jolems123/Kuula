import test from "node:test";
import assert from "node:assert/strict";
import {destinationAccountHash,parseHospitalDestination,sourceIsFresh} from "./tibapay-hospital-destination.js";
const now=new Date("2026-12-09T12:00:00Z"),body={hospitalRef:"hospital_123",observedAt:now.toISOString(),sourceHash:"a".repeat(64),verified:true,network:"mtn",maskedAccount:"****3456",accountHash:destinationAccountHash("mtn","+256772123456"),sourceVerifiedAt:now.toISOString()};
test("destination source freshness and validation",()=>{
 const row=parseHospitalDestination(body,now);assert.equal(sourceIsFresh(row,now),true);assert.equal(sourceIsFresh(row,new Date(now.getTime()+16*60000)),false);
 assert.throws(()=>parseHospitalDestination({...body,network:"unknown"},now));assert.throws(()=>parseHospitalDestination({...body,verified:false},now));
 assert.notEqual(destinationAccountHash("airtel","+256772123456"),body.accountHash);
});
