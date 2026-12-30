// End-to-end money lifecycle against a running API (NODE_ENV=test) and the fake MarzPay
// in src/test/fake-marzpay-server.ts. Used by CI and runnable locally:
//   node scripts/financial-lifecycle.mjs
// Expects the seeded CI customer/admin and an empty disbursement history for them.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";
import { testPng } from "./test-business-photo-fixtures.mjs";

const API = process.env.LIFECYCLE_API_URL || "http://localhost:3000";
const FAKE = (process.env.MARZPAY_BASE_URL || "http://127.0.0.1:3999/api/v1").replace(/\/api\/v1\/?$/, "");
const WEBHOOK_TOKEN = process.env.MARZPAY_WEBHOOK_SECRET || "ci-webhook-secret";
const prisma = new PrismaClient();

async function call(method, path, { token, body, base = API, expect } = {}) {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json().catch(() => ({}));
  if (expect !== undefined) {
    assert.equal(response.status, expect, `${method} ${path} -> ${response.status} ${JSON.stringify(json)}`);
  } else if (!response.ok) {
    throw new Error(`${method} ${path} -> ${response.status} ${JSON.stringify(json)}`);
  }
  return json;
}
const webhook = (payload, expect) => call("POST", `/api/payments/marzpay/webhook?token=${WEBHOOK_TOKEN}`, { body: payload, expect });
const fakeSettle = (reference, status) => call("POST", "/__test/settle", { base: FAKE, body: { reference, status } });
const step = (name) => console.log(`- ${name}`);

const business = {
  businessName: "CI Grocery Trading", sector: "Retail / shop", tradingAs: "informal", registrationNumber: "", tradingMonths: 28,
  district: "Wakiso", physicalAddress: "CI Grocery Street", goodsOrServices: "Retail groceries and household items",
  customerType: "Walk-in customers", staffCount: 2, monthlySales: 1000000, monthlyBusinessExpenses: 250000, monthlyExistingDebt: 0,
  loanUse: "Restock retail inventory", repaymentPlan: "Daily sales cash flow",
};
const applicationBody = {
  amount: 100000, purpose: "Business: Working capital", termDays: 90, channel: "MTN MoMo", employmentStatus: "Business owner",
  occupationOrBusiness: "Grocery shop", employerOrBusinessName: "CI Grocery Trading", workDuration: "2+ years",
  incomeSource: "Business sales", repaymentSource: "Daily sales", declaredMonthlyIncome: 1000000, declaredMonthlyExpenses: 250000,
  existingDebtPayment: 0, business,
};

try {
  step("sign in customer and admin");
  const customer = await call("POST", "/api/auth/login", { body: { phone: process.env.DEMO_PHONE || "+256700000000", pin: process.env.DEMO_PIN || "7391" } });
  assert.ok(customer.token && customer.refreshToken);
  const admin = await call("POST", "/api/auth/admin-login", { body: { email: process.env.ADMIN_EMAIL || "admin-ci@kuula.test", password: process.env.ADMIN_PASSWORD || "Admin-CI-Password-Only-2026" } });
  assert.ok(admin.token);
  const C = customer.token;
  const A = admin.token;

  // The seeded demo account predates manual-photo KYC. Create an isolated, explicitly
  // test-only reviewed submission so the money lifecycle exercises the real
  // production identity gate rather than weakening or bypassing it.
  if (process.env.NODE_ENV !== "test") throw new Error("KYC fixture is restricted to NODE_ENV=test");
  const demoUser = await prisma.user.findUniqueOrThrow({where:{phone:process.env.DEMO_PHONE || "+256700000000"}});
  await prisma.kycSubmission.create({data:{
    userId:demoUser.id,version:1,status:"verified",fullName:demoUser.fullName,
    nationalId:"CM900000000000",dateOfBirth:new Date("1990-01-01T00:00:00.000Z"),
    frontRef:"test-fixture/front.jpg",backRef:"test-fixture/back.jpg",portraitRef:"test-fixture/portrait.jpg",
    frontMime:"image/jpeg",backMime:"image/jpeg",portraitMime:"image/jpeg",
    provider:"isolated-ci-fixture",reviewedAt:new Date(),
    decisionReason:"Non-production money lifecycle: identity gate fixture"
  }});
  step("apply; duplicate application refused; approval refused until the business is verified");
  const application = await call("POST", "/api/loans/applications", { token: C, body: applicationBody });
  const applicationId = application.application.id;
  assert.ok(applicationId);
  await call("POST", "/api/loans/applications", { token: C, body: applicationBody, expect: 409 });
  await call("POST", "/api/loans/applications/decision", { token: A, body: { id: applicationId, decision: "approved", notes: "Unverified business test must be denied" }, expect: 422 });
  const officerEmail="pricing-officer-ci@kuula.test", officerPassword="TestOfficer-CI-Password-2026";
  const officer=await prisma.user.upsert({where:{email:officerEmail},update:{role:"loan_officer",passwordHash:await bcrypt.hash(officerPassword,10),phoneVerified:true,deletedAt:null},create:{email:officerEmail,fullName:"CI Pricing Officer",role:"loan_officer",phoneVerified:true,passwordHash:await bcrypt.hash(officerPassword,10)}});
  const officerLogin=await call("POST","/api/auth/admin-login",{body:{email:officerEmail,password:officerPassword}});
  const adminId=(await prisma.user.findUniqueOrThrow({where:{email:process.env.ADMIN_EMAIL || "admin-ci@kuula.test"}})).id;
  await prisma.$executeRaw`INSERT INTO credit_cases(application_id,customer_id,current_level,status,current_assignee_id) VALUES(${applicationId}::uuid,${application.application.applicantId}::uuid,1,'field_evaluation',${officer.id}::uuid) ON CONFLICT(application_id) DO UPDATE SET current_level=1,status='field_evaluation',current_assignee_id=${officer.id}::uuid`;
  await prisma.$executeRaw`INSERT INTO approval_assignments(id,application_id,level,assignee_id,assigned_by) VALUES(${crypto.randomUUID()}::uuid,${applicationId}::uuid,1,${officer.id}::uuid,${adminId}::uuid)`;
  await call("POST", `/api/loans/applications/${applicationId}/business-review`, {
    token: A, body: { status: "verified", notes: "Inspected business turnover and premises photographs" }, expect: 403,
  });
  await call("POST", `/api/loans/applications/${applicationId}/business-review`, {
    token: officerLogin.token, body: { status: "verified", notes: "Verified business turnover without optional photo evidence" },
  });
  step("private business photos: optional uploads, distinctness and duplicate protection");
  const photoPath = `/api/loans/applications/${applicationId}/business-photos`;
  const photoData = {
    exterior: testPng(255, 0, 0),
    interior: testPng(0, 255, 0),
    applicant_at_business: testPng(0, 0, 255),
    stock_equipment: [testPng(240, 140, 10), testPng(220, 110, 15)],
    collateral_asset: [testPng(15, 170, 160), testPng(20, 125, 175)],
  };
  await call("GET", photoPath, { expect: 401 });
  await call("POST", photoPath, { token: C, body: { photoConsent: false, photos: photoData }, expect: 400 });
  await call("POST", photoPath, { token: C, body: { photoConsent: true, photos: { ...photoData, interior: photoData.exterior } }, expect: 400 });
  await call("POST", photoPath, { token: C, body: { photoConsent: true, photos: { exterior: photoData.exterior, stock_equipment: photoData.stock_equipment, collateral_asset: photoData.collateral_asset } }, expect: 201 });
  const photoList = await call("GET", photoPath, { token: C });
  assert.equal(photoList.photos.length, 5);
  assert.equal(photoList.photos.filter(photo => photo.type === "stock_equipment").length, 2);
  assert.equal(photoList.photos.filter(photo => photo.type === "collateral_asset").length, 2);
  assert.ok(photoList.photos.some(photo => photo.type === "exterior"));
  assert.ok(["interior", "applicant_at_business"].every(kind =>
    !photoList.photos.some(photo => photo.type === kind)));
  await call("POST", photoPath, { token: C, body: { photoConsent: true, photos: { exterior: photoData.exterior } }, expect: 409 });
  const review = await call("POST", `/api/loans/applications/${applicationId}/business-review`, { token: officerLogin.token, body: { status: "verified", notes: "CI verified trading operations and business turnover evidence" } });
  assert.equal(review.application.businessReviewStatus, "verified");
  step("prepare independent officer pricing and final review fixtures");
  await call("POST", "/api/loans/applications/decision", {token:A,body:{id:applicationId,decision:"approved",notes:"Must require independent review"},expect:409});
  await call("POST",`/api/operations/applications/${applicationId}/pricing-proposal`,{token:officerLogin.token,body:{aprPercent:10,charges:[]},expect:409});
  await call("POST",`/api/operations/applications/${applicationId}/evaluation`,{token:officerLogin.token,body:{businessObservations:"Stocked shop trading daily",financialObservations:"Sales cover costs",repaymentCapacity:"Comfortable",recommendation:"approve",recommendedAmount:applicationBody.amount,recommendedTermDays:applicationBody.termDays}});
  await call("POST",`/api/operations/applications/${applicationId}/pricing-proposal`,{token:officerLogin.token,body:{aprPercent:10,charges:[{label:"Processing fee",amount:100}]},expect:201});
  await call("POST", "/api/loans/applications/decision", {token:A,body:{id:applicationId,decision:"approved",notes:"Must require Level 3 approval"},expect:409});
  await prisma.$executeRaw`INSERT INTO approval_actions(id,application_id,level,actor_id,action,narrative) VALUES(${crypto.randomUUID()}::uuid,${applicationId}::uuid,3,${adminId}::uuid,'approve','Isolated final reviewer fixture for pricing approval')`;
  await prisma.$executeRaw`UPDATE credit_cases SET current_level=3,status='ready_for_offer',current_assignee_id=${adminId}::uuid WHERE application_id=${applicationId}::uuid`;
  step("an approval above the approver's configured authority is refused");
  const approverRole = admin.user?.role || admin.role;
  await call("PUT", `/api/staff/authority-limits/${approverRole}`, { token: A, body: { maxAmount: 50000, reason: "CI authority limit test" } });
  await call("POST", "/api/loans/applications/decision", { token: A, body: { id: applicationId, decision: "approved", notes: "Above authority must be refused" }, expect: 403 });
  await call("PUT", `/api/staff/authority-limits/${approverRole}`, { token: A, body: { maxAmount: null, reason: "CI removes the test limit" } });
  step("only a final approver may issue the offer");
  await call("POST", "/api/loans/applications/decision", { token: officerLogin.token, body: { id: applicationId, decision: "approved", notes: "A loan officer cannot issue offers" }, expect: 403 });
  const offer = await call("POST", "/api/loans/applications/decision", { token: A, body: { id: applicationId, decision: "approved", notes: "CI approval after underwriting recheck" } });
  assert.equal(offer.application.status, "offered");

  step("accepting needs the signed agreement and moves no money: the payout waits for release");
  await call("POST", `/api/loans/${applicationId}/accept`, { token: C, expect: 409 });
  const { paymentFees } = await call("GET", `/api/loans/${applicationId}/payment-fees`, { token: C });
  assert.equal(paymentFees, null, "Kuula pays the payment charges, so none are disclosed to the customer");
  await call("POST", `/api/loans/${applicationId}/agreement/accept`, { token: C, body: { clientContext: { source: "ci-no-fee-consent" } }, expect: 422 });
  const sign = (terms, expect = 200) => call("POST", `/api/loans/${applicationId}/agreement/accept`, { token: C, body: { clientContext: { source: "ci", signatureVersion: "typed_name_v1", signedByName: demoUser.fullName, explicitConsent: true, ...terms } }, expect });
  await sign({ paymentFeePolicy: "kuula-fixed-three-percent-2026-11-06", netDisbursement: 97000, payoutFee: 3000 }, 409);
  await sign({}, 409);
  const agreement = await sign({ paymentFeePolicy: null, netDisbursement: 100000, payoutFee: 0 });
  assert.equal(agreement.ok, true);
  const accepted = await call("POST", `/api/loans/${applicationId}/accept`, { token: C });
  assert.equal(accepted.disbursement.status, "awaiting_release");
  assert.ok(accepted.disbursement.legs.every((leg) => !leg.reference), "no payment reference exists before release");
  // The CI database is freshly seeded, so no payout transaction may exist yet.
  assert.equal(await prisma.transaction.count({ where: { type: "loan_disbursement_leg" } }), 0);

  step("release is refused to the borrower and to the admin who approved the loan");
  await call("POST", `/api/loans/${applicationId}/disbursement/release`, { token: C, expect: 403 });
  await call("POST", `/api/loans/${applicationId}/disbursement/release`, { token: A, expect: 403 });

  step("an independent finance officer releases it; MarzPay's charge is recorded");
  const financeEmail = "finance-ci@kuula.test";
  const financePassword = "Finance-CI-Password-Only-2026";
  await prisma.user.upsert({
    where: { email: financeEmail },
    update: { role: "finance", passwordHash: await bcrypt.hash(financePassword, 10), phoneVerified: true, deletedAt: null },
    create: { email: financeEmail, fullName: "CI Finance Officer", role: "finance", phoneVerified: true, passwordHash: await bcrypt.hash(financePassword, 10) },
  });
  const finance = await call("POST", "/api/auth/admin-login", { body: { email: financeEmail, password: financePassword } });
  const waiting = await call("GET", "/api/loans/disbursements/awaiting-release", { token: finance.token });
  assert.ok(waiting.payouts.some((payout) => payout.applicationId === applicationId));
  const released = await call("POST", `/api/loans/${applicationId}/disbursement/release`, { token: finance.token });
  assert.equal(released.ok, true);
  await call("POST", `/api/loans/${applicationId}/disbursement/release`, { token: finance.token, expect: 409 });
  const disbursementRef = released.disbursement.legs[0].reference;
  assert.ok(disbursementRef);
  const liquidity = await call("GET", "/api/admin/liquidity", { token: A });
  assert.equal(liquidity.wallet.availableUgx, Number(process.env.FAKE_MARZPAY_BALANCE || 50_000_000));
  assert.equal(liquidity.committed.inFlight, 101500, "a released payout counts as committed until it settles");
  const payoutTx = await prisma.transaction.findUnique({ where: { reference: disbursementRef } });
  assert.equal(payoutTx.providerFee, BigInt(1500), "send-money charge from the create response is stored");
  assert.ok(payoutTx.transactionId, "MarzPay transaction uuid is stored");

  step("a callback with the wrong amount is held; later callbacks stay blocked until reviewed");
  const finalPayout = await fakeSettle(disbursementRef, "completed");
  assert.equal(finalPayout.transaction.provider_reference, disbursementRef);
  assert.notEqual(finalPayout.transaction.reference, disbursementRef, "MarzPay's own reference differs from Kuula's");
  const wrongAmount = structuredClone(finalPayout);
  wrongAmount.transaction.amount.raw = 99999;
  await webhook(wrongAmount, 409);
  await webhook(finalPayout, 409);
  const held = await call("GET", "/api/admin/reconciliation", { token: A });
  assert.ok(held.transactions.some((row) => row.reference === disbursementRef && row.reconciliationStatus === "reconciliation_required"));
  await call("POST", `/api/admin/reconciliation/${payoutTx.id}/review`, { token: A, body: { note: "CI verified provider amount/reference before accepting replay" } });

  step("the documented send-money callback (our reference in provider_reference) settles the loan");
  const settledPayout = await webhook(finalPayout, 200);
  assert.equal(settledPayout.settled, true);
  const status = await call("GET", `/api/loans/${applicationId}/disbursement`, { token: C });
  assert.equal(status.disbursement.status, "settled");
  assert.equal(status.disbursement.totalSettled, 100000);
  const replay = await webhook(finalPayout, 200);
  assert.equal(replay.settled, false, "a repeated callback changes nothing");
  const payoutJournal = await prisma.journal.findUnique({ where: { transactionId: payoutTx.id }, include: { entries: true } });
  assert.deepEqual(
    payoutJournal.entries.map((entry) => `${entry.accountCode}:${entry.direction}:${entry.amount}`).sort(),
    ["LOAN_PRINCIPAL_RECEIVABLE:debit:100000", "MOBILE_MONEY_CLEARING:credit:101500", "PROVIDER_FEE_EXPENSE:debit:1500"],
  );
  await assert.rejects(prisma.journalEntry.updateMany({ where: { journalId: payoutJournal.id }, data: { amount: BigInt(1) } }), /append-only/);

  step("partial repayment confirmed by a status lookup, without any callback");
  const quote = amount => call("POST", "/api/loans/repayment/payment-quote", { token: C, body: { amount } });
  const q10 = await quote(10000);
  assert.equal(q10.totalDebit, 10000);
  assert.equal(q10.customerFee, 0);
  await call("POST", "/api/loans/repayment/pay", { token: C, body: { amount: 10000, feeConsent: { ...q10, totalDebit: 10300 } }, expect: 409 });
  const payment = await call("POST", "/api/loans/repayment/pay", { token: C, body: { amount: 10000, feeConsent: q10 } });
  assert.ok(payment.reference && payment.uuid);
  await call("POST", "/api/loans/repayment/pay", { token: C, body: { amount: 5000 }, expect: 409 });
  const paymentTx = await prisma.transaction.findUnique({ where: { reference: payment.reference } });
  await fakeSettle(payment.reference, "completed");
  const verified = await call("POST", `/api/admin/reconciliation/${paymentTx.id}/verify`, { token: A });
  assert.equal(verified.lookup, "found");
  assert.equal(verified.settlement.body.settled, true);
  assert.equal((await prisma.transaction.findUniqueOrThrow({ where: { id: paymentTx.id } })).reconciliationStatus, "matched", "expected provider/customer fee differences are not reconciliation errors");
  let repayment = await call("GET", "/api/loans/repayment", { token: C });
  assert.equal(repayment.repayment.amount_paid, 10000);

  step("the late callback for that same collection is a harmless duplicate");
  const lateCallback = await fakeSettle(payment.reference, "completed");
  lateCallback.transaction.charge = { raw: 350, currency: "UGX" };
  assert.equal((await webhook(lateCallback, 200)).settled, false);
  repayment = await call("GET", "/api/loans/repayment", { token: C });
  assert.equal(repayment.repayment.amount_paid, 10000);

  step("a failed collection leaves the balance unchanged and frees the customer to pay again");
  const failing = await call("POST", "/api/loans/repayment/pay", { token: C, body: { amount: 5000, feeConsent: await quote(5000) } });
  const failedCallback = await fakeSettle(failing.reference, "failed");
  await webhook(failedCallback, 200);
  repayment = await call("GET", "/api/loans/repayment", { token: C });
  assert.equal(repayment.repayment.amount_paid, 10000);

  step("a lost MarzPay response stays open, blocks a second prompt, and settles once confirmed");
  await call("POST", "/__test/lose-next-response", { base: FAKE, body: {} });
  const uncertain = await call("POST", "/api/loans/repayment/pay", { token: C, body: { amount: 20000, feeConsent: await quote(20000) }, expect: 202 });
  assert.equal(uncertain.isPending, true);
  const uncertainTx = await prisma.transaction.findUnique({ where: { reference: uncertain.reference } });
  assert.equal(uncertainTx.status, "pending");
  assert.equal(uncertainTx.reconciliationStatus, "awaiting_provider");
  await call("POST", "/api/loans/repayment/pay", { token: C, body: { amount: 20000 }, expect: 409 });
  await fakeSettle(uncertain.reference, "completed");
  const recovered = await call("POST", `/api/admin/reconciliation/${uncertainTx.id}/verify`, { token: A });
  assert.equal(recovered.settlement.body.settled, true);
  repayment = await call("GET", "/api/loans/repayment", { token: C });
  assert.equal(repayment.repayment.amount_paid, 30000);

  step("repayment journals settle interest first, then principal, crediting the borrower in full");
  const acceptedLoan = await prisma.loanApplication.findUniqueOrThrow({ where: { id: applicationId }, select: { interest: true, serviceFee: true } });
  const loanInterest = Number(acceptedLoan.interest);
  const loanFees = Number(acceptedLoan.serviceFee);
  assert.equal(loanFees, 100, "the accepted processing fee is classified separately");
  assert.ok(loanInterest > 0 && loanInterest < 10000, "the first 10,000 payment covers all interest");
  const credits = async (transactionId) => Object.fromEntries((await prisma.journalEntry.findMany({ where: { journal: { transactionId }, direction: "credit" } }))
    .map((entry) => [entry.accountCode, Number(entry.amount)]));
  assert.deepEqual(await credits(paymentTx.id), { INTEREST_INCOME: loanInterest, LOAN_PRINCIPAL_RECEIVABLE: 10000 - loanInterest - loanFees, LOAN_FEE_INCOME: loanFees });
  assert.deepEqual(await credits(uncertainTx.id), { LOAN_PRINCIPAL_RECEIVABLE: 20000 });
  const receivable = await prisma.journalEntry.groupBy({ by: ["direction"], where: { accountCode: "LOAN_PRINCIPAL_RECEIVABLE" }, _sum: { amount: true } });
  const byDirection = Object.fromEntries(receivable.map((row) => [row.direction, Number(row._sum.amount)]));
  assert.equal(byDirection.debit - byDirection.credit, 100000 - (30000 - loanInterest - loanFees), "principal receivable equals principal not yet repaid");
  const trial = await call("GET", "/api/admin/reconciliation/trial-balance", { token: A });
  assert.equal(trial.balanced, true, "total debits equal total credits");
  const account = (code) => trial.accounts.find((row) => row.account === code)?.balance ?? 0;
  assert.equal(account("LOAN_PRINCIPAL_RECEIVABLE"), 100000 - (30000 - loanInterest - loanFees));
  assert.equal(account("INTEREST_INCOME"), -loanInterest);
  const journalCount = await prisma.journal.count();
  assert.ok(journalCount >= 3);

  step("today's transactions reconcile exactly against MarzPay's own records");
  const today = new Date().toISOString().slice(0, 10);
  const run = await call("POST", "/api/admin/reconciliation/provider-runs", { token: A, body: { day: today } });
  const detail = await call("GET", `/api/admin/reconciliation/provider-runs/${run.id}`, { token: A });
  assert.equal(run.status, "matched", JSON.stringify(detail.run.exceptions));
  assert.equal(run.summary.kuulaCount, run.summary.providerCount);
  assert.equal(run.summary.kuulaCount, 4, "one payout and three collections");

  step("money that matches no open loan is held, then refunded by two different people");
  const orphanReference = crypto.randomUUID();
  const customerUser = await prisma.user.findUnique({ where: { phone: process.env.DEMO_PHONE || "+256700000000" } });
  await prisma.transaction.create({
    data: { userId: customerUser.id, loanId: `orphan-${orphanReference.slice(0, 8)}`, type: "loan_payment", amount: BigInt(5000), status: "pending", reference: orphanReference, provider: "marzpay", providerStatus: "processing", reconciliationStatus: "unreconciled" },
  });
  const orphanCallback = await call("POST", "/__test/record-collection", { base: FAKE, body: { reference: orphanReference, amount: 5000 } });
  assert.equal((await webhook(orphanCallback, 200)).unapplied, true);
  const refundable = await call("GET", "/api/admin/refunds", { token: A });
  const heldMoney = refundable.refundable.find((row) => row.reference === orphanReference);
  assert.equal(heldMoney.refundable, 5000);
  assert.equal(heldMoney.account, "LOAN_COLLECTIONS_SUSPENSE");
  await call("POST", "/api/admin/refunds", { token: A, body: { sourceTransactionId: heldMoney.transactionId, amount: 6000, reason: "Customer paid after the loan was settled" }, expect: 422 });
  const refund = await call("POST", "/api/admin/refunds", { token: A, body: { sourceTransactionId: heldMoney.transactionId, amount: 5000, reason: "Customer paid after the loan was settled" }, expect: 201 });
  await call("POST", "/api/admin/refunds", { token: A, body: { sourceTransactionId: heldMoney.transactionId, amount: 1, reason: "A second request must find nothing left" }, expect: 422 });
  await call("POST", `/api/admin/refunds/${refund.id}/approve`, { token: A, expect: 403 });
  const sent = await call("POST", `/api/admin/refunds/${refund.id}/approve`, { token: finance.token });
  assert.equal(sent.status, "sent");
  await call("POST", `/api/admin/refunds/${refund.id}/approve`, { token: finance.token, expect: 409 });
  const refundCallback = await fakeSettle(sent.reference, "completed");
  assert.equal((await webhook(refundCallback, 200)).settled, true);
  const refundTx = await prisma.transaction.findUnique({ where: { reference: sent.reference }, include: { journal: { include: { entries: true } } } });
  assert.deepEqual(
    refundTx.journal.entries.map((entry) => `${entry.accountCode}:${entry.direction}:${entry.amount}`).sort(),
    ["LOAN_COLLECTIONS_SUSPENSE:debit:5000", "MOBILE_MONEY_CLEARING:credit:6000", "PROVIDER_FEE_EXPENSE:debit:1000"],
  );
  const afterRefund = await call("GET", "/api/admin/refunds", { token: A });
  assert.equal(afterRefund.refunds.find((row) => row.id === refund.id).status, "completed");
  const openQueue = await call("GET", "/api/admin/reconciliation", { token: A });
  assert.ok(!openQueue.transactions.some((row) => row.reference === orphanReference), "a fully refunded payment leaves the open queue");
  assert.equal((await call("GET", "/api/admin/reconciliation/trial-balance", { token: A })).balanced, true);

  step("the customer is credited in full whatever MarzPay charges Kuula, and full repayment closes the loan");
  const q1 = await quote(1000);
  const savingPayment = await call("POST", "/api/loans/repayment/pay", { token: C, body: { amount: 1000, feeConsent: q1 } });
  const savingCallback = await fakeSettle(savingPayment.reference, "completed");
  savingCallback.transaction.charge = { raw: 29, currency: "UGX" };
  assert.notEqual((await webhook(savingCallback, 200)).unapplied, true);
  const savingTx = await prisma.transaction.findUniqueOrThrow({ where: { reference: savingPayment.reference } });
  const savingEntries = await prisma.journalEntry.findMany({ where: { journal: { transactionId: savingTx.id }, accountCode: "UNAPPLIED_CUSTOMER_FUNDS" } });
  assert.equal(savingEntries.reduce((sum, row) => sum + Number(row.amount), 0), 0);
  repayment = await call("GET", "/api/loans/repayment", { token: C });
  assert.equal(repayment.repayment.amount_paid, 31000);
  const remaining = repayment.repayment.total - repayment.repayment.amount_paid;
  const fullQuote = await quote(remaining);
  const full = await call("POST", "/api/loans/repayment/pay", { token: C, body: { amount: remaining, feeConsent: fullQuote } });
  const fullCallback = await fakeSettle(full.reference, "completed");
  delete fullCallback.transaction.charge; // MarzPay did not state its charge
  assert.equal((await webhook(fullCallback, 200)).settled, true);
  assert.equal((await prisma.transaction.findUniqueOrThrow({ where: { reference: full.reference } })).reconciliationStatus, "fee_unconfirmed", "finance is asked to confirm a charge Kuula has to pay");
  assert.equal((await webhook(fullCallback, 200)).settled, false);
  assert.equal((await call("GET", "/api/loans/repayment", { token: C })).repayment, null);
  assert.equal((await prisma.loanApplication.findUniqueOrThrow({ where: { id: applicationId } })).status, "paid");
  assert.equal((await call("GET", "/api/admin/reconciliation/trial-balance", { token: A })).balanced, true);
  const payoffTrial = await call("GET", "/api/admin/reconciliation/trial-balance", { token: A });
  assert.equal(payoffTrial.accounts.find((row) => row.account === "LOAN_PRINCIPAL_RECEIVABLE")?.balance ?? 0, 0, "full payoff closes principal receivable exactly");
  assert.equal(payoffTrial.accounts.find((row) => row.account === "LOAN_FEE_INCOME")?.balance, -loanFees);
  console.log("Financial lifecycle passed");
} finally {
  await prisma.$disconnect();
}
