# Production assurance release gates

## Safe diagnostics
Run after building the server, from its authorised runtime:
- `node scripts/marzpay-readonly-readiness.mjs`: read-only provider balance API, no balances or credentials printed. An active account and known mode are not proof of successful payments.
- `node scripts/production-assurance.mjs`: approved healthcare configuration gate and flag status only; never print values or enable features.
- `node scripts/production-assurance.mjs --ledger`: additionally check balanced journals, completed unmatched MarzPay transactions and discount/recourse journal posting discrepancies using a read-only database transaction. Zero discrepancy counts do not establish reconciliation to an independent provider statement.

The healthcare review policy, maximum exposure and principal, agreement version and approval reference, offer validity, portfolio cap and hospital terms require business approval. Do not invent settings or toggle live origination/settlement solely to pass checks. Finance must approve recognition timing and clearance of recourse suspense. Compare actual statements to settled transactions, fees, refunds and journal entries.

## Release checks
- Install locked frontend and backend dependencies using Node 22 and npm 10.9.2. Run `npm audit --package-lock-only` in each directory, including build tooling.
- Run frontend tests, typecheck, production web build; generate Prisma client, compile server, run its full unit suite.
- Run migrations and the staged-credit, financial, healthcare, guarantor and staff MFA lifecycle tests only against a disposable local PostgreSQL database and fake provider. Run partner sandbox preflight with separately authorised sandbox credentials before initiating any sandbox transactions.
- Check staff MFA delivery with an authorised staff account; never reset or disable MFA to pass a smoke test.
- Check Railway /api/ready on deployment; it includes the healthcare schema. Confirm database migrations were applied and check recent logs. Validate the public website and protected routes.
- Confirm each native build on physical Android and iOS devices, including offline/resume, camera, KYC, location, OTP and network interruptions.
- Keep a release open for untested provider settlement, production financial reconciliation, policy approvals or device validation. Do not certify an untested release.
