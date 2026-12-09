import test from "node:test";
import assert from "node:assert/strict";
import {hashTerms,proposalState,publicProposal,proposalEnabled} from "./tibapay-proposal.js";
const now=new Date("2026-12-09T12:00:00Z");
test("proposal hashes are canonical and reject modifications",()=>{
 const terms={principal:100001,schedule:[{month:1,total:100001}]};
 assert.equal(hashTerms(terms),hashTerms({schedule:[{total:100001,month:1}],principal:100001}));
 const row={id:"test",terms,termsHash:hashTerms(terms),state:"prepared",expiresAt:new Date(now.getTime()+1000)};
 assert.equal(publicProposal(row,now).binding,false);
 assert.throws(()=>publicProposal({...row,terms:{...terms,principal:1}},now));
 assert.equal(proposalState(row,new Date(now.getTime()+1000)),"expired");
});
test("every feature gate is required",()=>{assert.equal(proposalEnabled({TIBAPAY_PROPOSAL_ENABLED:"true"}),false);});
