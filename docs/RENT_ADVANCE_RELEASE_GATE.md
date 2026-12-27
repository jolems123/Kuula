# Tendlo Rent Advance powered by Kuula — commercial release decision record
**27 December 2026 | NOT APPROVED | no money movement or binding offers.**

## Regulatory and commercial approval
Current public material identifies the Tier 4 regulatory framework, but does not
prove Kuula's current licence or residential digital-product authority. Confirm
the competent current regulator and written scope determination, licence
number/category, validity, and any applicable digital-lending/product approvals.
URSB incorporation or business-only permissions are not equivalent to permission
to operate this product. Uganda's 2024 Legal Notice 21 specifies a 2.8% monthly
maximum for money lenders on the principal/actual advance. Confirm applicability
and current requirements with counsel, including treatment of discounts and
fees. Uganda Landlord and Tenant Act 2022 sections 23–25 require careful
treatment of accrual, advance rent by agreement and receipts. No fee or rate is
approved by this document or script.

### Decision proposal for finance, counsel and board
A separate modelling tool uses an actual principal equal to the discounted
landlord settlement, equal principal payments plus interest on opening
outstanding principal, and **zero separate tenant service fee**. This is a
model for consideration, not a binding commercial offer or determination of
legal compliance. The assumed monthly guard of 280 basis points is not a
recommendation to charge the legal maximum. The landlord discount is passed
through to reduce the financed principal; it must not be counted twice as
revenue. Split only verified positive net after agreed costs, loss reserves and
tax; the model illustrates a split before losses and tax and is deliberately
not an accounting allocation instruction. Negotiate actual capital costs,
MarzPay fees and reserves first. No new charges are wired into the existing
tenant quote or applied to normal rent.

Illustrative 12-month scenario (UGX): existing 500,000/month, 10% landlord
discount, 2.2% monthly on declining balance, no separate tenant fee, 15% assumed
annual capital cost, 3% assumed collections, 5,000 assumed payout and 10,000
monthly operations. A purely illustrative 30:70 Tendlo:Kuula positive net split.
- Nominal rent: 6,000,000; actual advance 5,400,000; total tenant repayments
  6,172,200; first/last payments 568,800/459,900.
- Gross interest 772,200; cost assumptions: 438,750 funding, 185,166 collection,
  5,000 payout, 120,000 operations. Projected pre-tax/pre-loss net 23,284.
- One missed final payment without recovery: negative cash spread 422,819
  before further financing costs/tax. Illustrative scenario not a launch case.

Reproduce and vary the explicit assumptions locally:
```sh
node server/scripts/rent-advance-pricing-proposal.mjs '{"monthlyRent":500000,"months":12,"landlordDiscountBps":1000,"monthlyInterestBps":220,"annualFundingCostBps":1500,"collectionCostBps":300,"payoutCost":5000,"monthlyOperations":10000,"tendloShareBps":3000}'
node --test server/scripts/rent-advance-pricing-proposal.test.mjs
```

## Sign-off record — all initially pending
| Evidence | Required owner | Status |
| --- | --- | --- |
| Valid licence, scope/product confirmation, applicable law | Compliance and competent regulator | Pending |
| Pricing, payment fees, capital cost, reserves, discounts and net revenue/loss split | Boards/finance of both companies | Pending |
| Landlord settlement/lease addendum, tenant financing/service contract, intercompany servicing agreement; privacy and complaints | Independent qualified Ugandan counsel and authorised signatories | Pending |
| MarzPay account scope, KYC, Uganda collection/payout service permissions, signing, verified test results | Finance and provider | Pending |
| Full application builds, integration, physical Android and iOS acceptance, backups/restore and migration rehearsal | Engineering and operations | Pending |
| Explicit capped pilot budget, cohort, per-case underwriting, maker/checker, escalation and stop criteria | Boards, finance, risk and operations | Pending |

Approval references, dates and signatories must be obtained from authorised
persons. This worksheet cannot be used to self-approve or fabricate evidence.

## Read-only provider verification (not settlement)
Both APIs expose MarzPay environment variable names on Railway; values remain
redacted through OAuth. This proves configuration names only. Run the new
read-only probe in an authorised API runtime with current provider credentials
and provide the JSON report (never the secrets).
```sh
# Run in the correct API repository/service context.
node server/scripts/rent-advance-provider-preflight.mjs kuula live-readonly
# With dedicated sandbox credentials in an isolated test environment:
node server/scripts/rent-advance-provider-preflight.mjs kuula sandbox
node --test server/scripts/rent-advance-provider-preflight.test.mjs
```
If runtime root is server, omit server/ from all script paths. The probe calls
only the official GET balance URL with country UG, refuses redirects or
unexpected provider base, requires positive mode confirmation and prints no
balance or secret. It checks account status/shape only; does not establish
collection or payout permissions, signing-secret correctness, ledger integrity
or any real settlement. The model and probe never initiate money movement.
For actual sandbox or live financial tests, obtain fresh explicit authorisation,
confirm the provider/account mode and beneficiary, exact amounts and applicable
fees; use unique reference UUID, provider-signed callback plus canonical
transaction re-query, and reconcile independent ledger/journal/receipt.
Never reuse business loan disbursement routes for this unapproved product.
Do not turn live mode or real-money flags on to make a test pass.

## Release sequence
Build pinned PR heads in clean isolated checkouts, with dedicated test databases
and no production credentials, then run the respective root/server suites.
Test ordinary business/tenancy regression, role boundaries, signed integration,
withdrawals, dual control, pending/failed/mismatched/replayed callbacks and
refunds; separately exercise physical Android/iOS devices. Do not rely on paid
GitHub Actions. Only merge the tested code when the complete required checks
pass; deploy disabled in both services first. Even when software is deployed,
the live pilot needs all sign-offs above plus a separate implementation of the
authorised actual lending, providers, signed agreements and finance ledger.
The existing lab remains synthetic and disabled in production.
