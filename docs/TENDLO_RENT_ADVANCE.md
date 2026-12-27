# Tendlo partner referral: scope review only
Deploy the additive rent-advance intake migration before exposing the route.
Set TENDLO_RENT_ADVANCE_SHARED_SECRET (dedicated shared 32+ chars) and
TENDLO_RENT_ADVANCE_REFERRALS_ENABLED=true only once the partner privacy/scope
review is complete. The API uses timestamped HMAC over raw JSON, rejects
unknown fields, and is idempotent by opaque UUID. Withdrawal is terminal.
Only users with admin.manage and loan.approve can view or record scope findings.
The partner financing screen shows the anonymous queue. No applicant account,
loan, limit, payout, payment, approval or underwriting decision is created.
This must remain distinct from the existing business credit catalog.

## Phase 2 — isolated financing lab
The additive `20261227210000_tendlo_rent_lab` migration creates simulation-only
tables. `TENDLO_RENT_LAB_ENABLED` defaults to off; set it to true only in an
isolated test environment with at least two separately authorised operators.
Every mutation requires `simulation: true`; both admin.manage and loan.approve
are required. No production lending, funds transfer, wallet or ledger writes,
real customers, payment-provider calls or credit decisions are implemented.

The lab models whole-UGX economics and capital capacity, term-specific funding
cost, expected and stress collection shortfalls, FIFO instalment allocation,
period-based arrears and unapplied balances. Results are hypothetical, before
corporate tax and do not include costs beyond the assumed term. Reserve a
scenario within the budget, confirm simulated funding with a different operator,
and reconcile synthetic SIM- references against a second operator's observed
amount. Mismatches and overpayments must be resolved; a reversal is compensating
and audit history is append-only. Completion requires full coverage of the
schedule and no unmatched, unapplied or pending entries. Cancelled unfunded
reservations or completed scenarios release hypothetical capital.

Keep disabled in production. Residential underwriting/product authorisation,
legally reviewed binding agreements, real settlement rails, capital controls,
consumer protection and operational approval must precede live funding.
