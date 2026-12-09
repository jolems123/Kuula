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
