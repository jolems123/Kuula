# TibaPay integration: phase 1

Kuula remains authoritative for future healthcare lending, but the public business-only catalog is unchanged. This release implements **read-only partner readiness**, not healthcare origination or settlement.

## Contract
GET /api/v1/partners/tibapay/readiness — HTTPS, dedicated Bearer token, no caching. Returns contractVersion=1, service=kuula, partner=tibapay, authenticated, databaseReady, healthcareProductActive, healthcarePartnerActive, originationEnabled=false, settlementEnabled=false. Disabled: 404; unauthorized: 401; unavailable: 503.

Configure TIBAPAY_PARTNER_ENABLED=true and TIBAPAY_PARTNER_TOKEN as a random 32-byte base64url secret (43 characters) in the Kuula API environment only after review. Give the same secret to TibaPay API via KUULA_PARTNER_TOKEN; never put it in a frontend, URL, log, or repository. Use a separate credential from JWT and MarzPay. Rotate both ends together.

## Next release gates
- Approve healthcare credit product, borrower consent and privacy policy, verified identity mapping and combined exposure reservation.
- Add idempotent intake and durable event delivery, immutable offer/acceptance, independent finance release, one financial ledger, repayment and exception reconciliation.
- Reconcile legacy TibaPay loans and payments before cutover; do not reissue or resend historical transfers.
- Run sandbox lifecycle and negative cross-partner tests before enabling any money movement.

## Phase 2 — consent and review-only intake
The independently gated intake routes require a distinct 32-byte base64url write token. A verified Kuula customer reads and explicitly accepts the versioned consent, generating a 10-minute one-time code bound to their TibaPay reference. TibaPay redeems it from a verified account with matching phone. The customer can revoke consent (which withdraws queued intakes). Only opaque bill and hospital identifiers, UGX amount and preferred installments are stored, not diagnosis or medical documents. The immutable bill fingerprint rejects conflicting replays. The exposure snapshot is advisory and excludes unreconciled historical TibaPay liabilities. No credit approval, financial reservation, pricing, disbursement or repayment is performed. Staff can read the review queue with loan.review permission. Do not enable in production until consent UI, privacy review, migration verification and legacy intake freeze are confirmed.

## Phase 3 — conditional credit review
Three separate credit roles record traceable staff-attested financial evidence, independently review it, and make a conditional recommendation. Review uses fresh KYC, consent, current open Kuula principal, all unpaid scheduled repayments (conservative), other pending healthcare intake principal and staff-attested legacy obligations. Explicit approved policy configuration is required; no default rate or exposure cap. Pricing is an illustration of equal principal and declining balance monthly interest with no fees; not APR or a legally binding offer. Recompute at each review stage. There is no approval, reservation, acceptance or payout. Staff must reconcile legacy obligations and implement a common atomic exposure reservation mechanism with business lending before binding offers. The partner status route returns only the borrower's own review stage; no internal evidence or decision notes leave Kuula. Feature flags remain off pending scope/assignment, migration, full tests and compliance review.

Healthcare staff queues now use assigned reviewer IDs; only administrators can assign cases. The three assignments must be distinct and match active staff roles. The final conditional recommendation requires matching material assessment results from the previous level. The existing business queue remains separate.

## Phase 4 — legacy exposure reconciliation
Consent v2 explicitly covers legacy balances and exception flags; earlier links must re-consent. The authenticated snapshot receiver validates age, canonical hash, integer amounts, duplicate references and recomputes totals. Changed content invalidates verification. A separate finance role must attest provider statement review against the exact hash; stale data and any exceptions block verification. Conditional underwriting incorporates fresh verified legacy principal and conservatively treats all outstanding legacy debt as payable. No binding offer, capital reservation, accounting migration, payout or settlement is implemented by this phase. A staff attestation is not automatic provider verification. Full ledger cutover and atomic shared credit reservation still require validation and implementation.
