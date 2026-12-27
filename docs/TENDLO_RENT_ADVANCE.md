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

## Phase 3–9 — controlled pilot rehearsal and live release gate
Apply the pilot migration after the lab migration. New admin UI scenarios default
to pilot-required; legacy/freeform lab runs remain standalone simulations.
A pilot-required run cannot reserve hypothetical capital until an independent
operator checks the exact passing, immutable snapshot. No real borrower data
is allowed: synthetic income, expenses, debt, buffer, explicitly entered
test policy limits and unique SIM- evidence references only. An adverse
affordability result or nonpositive projected net holds the scenario; create
a fresh scenario to change inputs. No approved commercial policy is implied.

For pricing rehearsal, projected positive net is split using the operator's
explicit hypothetical share. Loss remains unallocated; tax, statutory rates,
actual settlement costs and real contract economics require independent review.
The snapshot and check are append-only. No live offer can be generated.

Pilot test collections require a synthetic provider result linked to the
receipt before matching. The fixture endpoint is authenticated operator input,
NOT a provider webhook, no provider credentials, wallet identifiers, transfers
or signature verification. Pending, failed, wrong amount and conflicting
event IDs do not establish a matched fixture. Matching still requires a
separate receipt checker. Portfolio results aggregate all simulated scenarios,
including reversals, scheduled balances, arrears, unapplied amounts and the
delinquent-scenario rate. Scheduled balance at risk is not principal PAR.

### Production gate (not implemented as an enable switch)
Before implementation or activation of live finance, obtain and independently
verify the following documents and authorisations:
1. Product/licence scope confirmation for residential rent finance; counsel
   review of the applicable laws and regulations. Kuula's current business-only
   product scope is not evidence of this permission.
2. Underwriting policy and customer KYC/AML, identity, consent, data-minimisation,
   adverse-decision and hardship procedures approved by responsible officers.
3. Legally reviewed landlord settlement, tenant credit/service and intercompany
   contracts; explicit agreement to advance rent beyond the statutory limit
   where applicable. Versioned signed contracts, disclosure and acceptance
   independent of review consent. No double rent collection.
4. Approved schedule of all fees, lawful interest calculation and disclosure,
   actual capital sources, liquidity and exposure limits, revenue/loss/tax
   allocation, early exit, refunds and collections policy.
5. Provider written authorisation for this use case, settlement beneficiary
   verification, provider-specific authenticated callback verification, retry/
   idempotency handling, bank reconciliation, dual approvals, immutable ledger,
   provider sandbox and separately authorised production test.
6. Reconciliation and risk metrics on real facilities, controlled reminders and
   complaint handling with human oversight. No automated eviction or seizure.
7. Full local builds, production-equivalent PostgreSQL migration/rollback and
   restore drill, cross-app role/access checks, real devices, operations signoff,
   capped pilot cohort and explicit release authorisation. No paid CI required.

The isolated lab does not satisfy any of these live authority/evidence gates.
Keep TENDLO_RENT_LAB_ENABLED off in production. Test data and fixture results
cannot be promoted to real lending.

### Reproduce isolated pilot HTTP acceptance test
Use Node 20+ and temporary dependencies, without modifying the app's lockfile
or running paid CI. From the repository root:
```sh
TEST_DEPS="$(mktemp -d)"
npm install --prefix "$TEST_DEPS" --no-audit --no-fund typescript@5.9.3 express@5 @electric-sql/pglite
TENDLO_TEST_DEPS="$TEST_DEPS" node server/scripts/check-tendlo-pilot-http.mjs
```
This runs the actual router and both SQL migrations using loopback HTTP and
an isolated PGlite database with test-only authentication and Prisma adapters.
It does not verify the real auth implementation, production PostgreSQL,
application build, cross-app browser/device workflow or actual payments.
