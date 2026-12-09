import test from "node:test";
import assert from "node:assert/strict";
import { parseIntake, makeConsentCode, digest, normalizePartnerPhone } from "./tibapay-intake.js";
const body={partnerRef:"patient_123",billRef:"bill_123456",hospitalRef:"hospital_123",amount:50000,installments:2};
test("intake payload fingerprint is stable and changes when financial terms change",()=>{
 assert.equal(parseIntake(body).payloadHash,parseIntake({...body}).payloadHash);
 assert.notEqual(parseIntake(body).payloadHash,parseIntake({...body,amount:60000}).payloadHash);
 for(const amount of ["50000",0,NaN,1.5,2000001]) assert.throws(()=>parseIntake({...body,amount}));
 assert.throws(()=>parseIntake({...body,installments:4}));
 assert.throws(()=>parseIntake({...body,billRef:"bad ref"}));
});
test("consent secret and phone normalization",()=>{
 const code=makeConsentCode();assert.match(code,/^[A-Za-z0-9_-]{43}$/);assert.equal(digest(code).length,64);
 assert.equal(normalizePartnerPhone("0772123456"),"+256772123456");
 assert.throws(()=>normalizePartnerPhone("123"));
});
