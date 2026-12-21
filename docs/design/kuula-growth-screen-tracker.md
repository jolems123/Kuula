# Kuula Growth visual redesign — design review checkpoint

**Selected identity:** B / Growth, geometric three-piece K and Kuula wordmark. Deep blue `#103B70`, royal blue `#1768B5`, sky blue `#47B8DC`, gold `#D5AC45`. White/light blue-grey surfaces. Use gold sparingly; blue for primary actions, green for verified/success only, red for overdue/error, amber for attention. High contrast and consistent accessible controls. Marketing imagery should reflect real Ugandan businesses; staff data must be illustrative only.

**Status:** visual direction / pending user approval. No implementation, deployment, functional or security change is authorised by this design checkpoint. All figures are placeholders unless backed by live pricing or policy. Marketing copy must disclose eligibility, actual costs, repayment dates and verified contact details. TibaPay is a Kuula product for hospital-verified financing, up to UGX 2,000,000 subject to eligibility; do not conflate this with business loan eligibility or limits.

**Baseline:** local Kuula repository commit `001e9a9` inspected 21 December 2026 (`src/app/screens/registry.ts`, `src/app/App.tsx`, `public/site`, roles in `src/app/lib/staff-routing.ts`). Recheck current main before implementation. Existing screen IDs and routes are preserved; redirects are not new pages. Screens are drafts, not verified production screenshots. Some image mock-up labels may differ from actual workflows; actual server rules take precedence.

## Marketing website

| ID | Existing page / proposed route | Design board | Scope |
|---|---|---|---|
| M01 | public/site/index.html | 01 | Homepage; acquisition and product overview |
| M02 | public/site/business-loans.html | 01 | Working capital, asset finance, business growth |
| M03 | public/site/how-it-works.html | 01 | Application to repayment process |
| M04 | public/site/eligibility.html | 01 | Eligibility and exclusions |
| M05 | public/site/pricing.html | 02 | Pricing, example costs, transparent breakdown |
| M06 | public/site/about.html | 02 | Company and responsible lending |
| M07 | public/site/faq.html | 02 | FAQs |
| M08 | public/site/contact.html | 02 | Contact and application help |
| M09 | public/site/404.html | 02 | Not found and recovery navigation |
| M10 | Proposed TibaPay marketing page | 02 | New page proposal only; hospital-verified financing |

## Customer and public app portal

| ID | Route / embedded state | Board | Scope |
|---|---|---|---|
| C01 | /welcome | 03 | Welcome |
| C02 | /language | 03 | Language selection |
| C03 | /login | 03 | Phone/PIN login |
| C04 | /create-account | 03 | Registration |
| C05 | /phone-verify | 03 | OTP verification |
| C06 | /kyc | 03 | Identity and business verification |
| C07 | /guarantor/invitation | 03 | Invitation and consent |
| C08 | /login recovery state | 03 | Forgot PIN, SMS code, new PIN |
| C09 | /home | 04 | Customer home |
| C10 | /dashboard | 04 | Loan overview |
| C11 | /loan-calculator | 04 | Calculator |
| C12 | /quick-actions | 04 | Actions |
| C13 | /loan-apply | 04 | Application |
| C14 | /loan-review | 04 | Review |
| C15 | /loan-approval | 04 | Decision status |
| C16 | /loan-agreement | 04 | Agreement and acceptance |
| C17 | /loan-detail | 05 | Loan details and schedule |
| C18 | /loan-history | 05 | Loan history |
| C19 | /make-payment | 05 | Payment |
| C20 | /payment-confirm | 05 | Confirmation/pending |
| C21 | /transaction-history | 05 | Transaction history |
| C22 | /transaction-detail | 05 | Receipt and transaction detail |
| C23 | /credit-dashboard | 05 | **Retired** redirects to loan history; concept only, do not restore |
| C24 | /credit-breakdown | 05 | **Retired** redirects to loan history; concept only, do not restore |
| C25 | /improve-credit | 06 | **Retired** redirects to loan history; concept only, do not restore |
| C26 | /notifications | 06 | Notifications |
| C27 | /settings | 06 | Settings |
| C28 | /profile | 06 | Profile |
| C29 | /personal-info | 06 | Personal information |
| C30 | /notification-settings | 06 | Preferences |
| C31 | /privacy-security | 06 | Security |
| C32 | /help-support | 06 | Help |
| C33 | /contact-support | 07 | Contact support |
| C34 | /about-app | 07 | About |
| C35 | /delete-account | 07 | Account deletion |
| C36 | /customer-officer-assigned | 07 | Application officer and case messages |
| C37 | /user-support-chat | 07 | Support conversation |
| C38 | /customer-privacy-policy | 07 | Privacy policy |
| C39 | /customer-terms | 07 | Terms |
| C40 | /partner-financing | 07 | Partner financing status, verified TibaPay flow |

## Staff operations

| ID | Route / embedded state | Board | Scope |
|---|---|---|---|
| S01 | /admin-login, /admin-otp | 08 | Staff login, OTP; preserve email OTP and recovery |
| S02 | /admin-activate | 08 | Account activation |
| S03 | /admin-dashboard | 08 | Admin dashboard |
| S04 | /admin-loan-apps | 08 | Loan applications |
| S05 | /admin-active-loans | 08 | Active loans |
| S06 | /admin-overdue-loans | 08 | Collections |
| S07 | /admin-loan-history | 09 | Loan history |
| S08 | /admin-customer-list | 09 | Customer directory |
| S09 | /admin-customer-kyc | 09 | KYC queue |
| S10 | /admin-officer-dashboard | 09 | Officer dashboard |
| S11 | /admin-approval-workflow | 09 | Three-level approval queue |
| S12 | /admin-approval-levels | 09 | Describe existing levels; no automation or policy changes |
| S13 | /admin-reports | 10 | Reports |
| S14 | /admin-reconciliation | 10 | Finance reconciliation |
| S15 | /admin-staff | 10 | Super admin only |
| S16 | /admin-support-inbox | 10 | Support inbox |
| S17 | /admin-officer-assignment | 10 | Assignment |
| S18 | /admin-approval-history | 10, 12 | Approval history; actual role-dependent case review |
| S19 | /admin-officer-contact | 10 | Officer contacts |
| S20 | /admin-partner-financing | 11 | Partner overview |
| S21 | Partner financing embedded consent/credit panels | 11 | Credit review and consent |
| S22 | Partner financing embedded facilities, hospital terms and destination | 11 | Hospital controls |
| S23 | Partner reconciliation embedded panels | 11 | Reconciliation, discount, recourse and exceptions |
| S24 | /admin-approval-history field officer state | 12 | Business visit, location, evidence, recommendation |
| S25 | /admin-approval-history officer pricing form | 12 | Pricing proposal, cost breakdown |
| S26 | /admin-approval-history senior review state | 12 | Questions, return/recommend |
| S27 | /admin-approval-history final review state | 12 | Final authority before canonical offer |
| S28 | /admin-loan-apps detail state | 12 | Loan application detail and evidence |
| S29 | /admin-reconciliation exception detail | 12 | Settlement trace and matching exceptions |

## Implementation gates (not started)

1. Approve logo, palette, marketing design, customer screens, staff screens, and TibaPay workflow individually.
2. Lock the selected artwork and implement brand tokens; preserve server validation, routes and guards, financial calculations, status labels and disclosures. Do not publish marketing or deploy until approved.
3. Re-check all registered routes and redirects on current main. Validate responsive marketing pages on desktop/tablet/phone. Verify keyboard focus, screenreader labels, text contrast and long-form error/empty/loading states. Keep existing languages and native mobile behaviours.
4. Regression test users, credit officer, senior reviewer, final approver, finance, collections, KYC, support, administrator and super admin separately. Do not add permissions, unverified settlement indicators, or alter approval logic for appearance.
5. Compare each page to its approved visual reference and mark implemented / validated / approved. Keep retired screens redirected.

## Legacy redirects

These deliberately use destination design; they do not receive separate new navigation or resurrected workflows.
- `/credit-dashboard` → `/loan-history`
- `/credit-breakdown` → `/loan-history`
- `/improve-credit` → `/loan-history`
- `/customer-disbursement-status` → `/loan-agreement`
- `/customer-loan-rejection` → `/loan-history`
- `/customer-credit-limit-increase` → `/loan-history`
- `/customer-loan-refinance` → `/loan-detail`
- `/loan-purpose` → `/loan-apply`
- `/loan-disbursement` → `/loan-apply`
- `/loan-schedule` → `/loan-detail`
- `/wallet` → `/quick-actions`
- `/add-payment-method` → `/home`
- `/payment-methods-list` → `/home`
- `/notification-detail` → `/notifications`
- `/customer-support-chat` → `/user-support-chat`
- `/customer-chat-history` → `/user-support-chat`
- `/customer-create-ticket` → `/user-support-chat`
- `/customer-ticket-status` → `/user-support-chat`
- `/customer-ticket-details` → `/user-support-chat`
- `/customer-available-promotions` → `/home`
- `/customer-claim-promotion` → `/home`
- `/customer-autopay-setup` → `/make-payment`
- `/customer-autopay-settings` → `/make-payment`
- `/customer-autopay-history` → `/loan-history`
- `/customer-autopay-failure` → `/make-payment`
- `/customer-autopay-link` → `/make-payment`
- `/customer-autopay-notification` → `/make-payment`
- `/customer-repayment-offer` → `/make-payment`
- `/customer-accept-plan` → `/make-payment`

- `/partner-network` → `/quick-actions`
- `/onboarding` → `/welcome`
- `/` redirects by session and role.

## Visual correction register

- V01 (boards 01–02): use **verified ongoing trading, valid Ugandan National ID, Mobile Money registered to borrower, business sales/cost/debt information and business purpose**. Formal registration and a business bank account are not universal eligibility requirements. Preserve informal traders and registered businesses equally; the business loan route is not for general personal or medical bills. TibaPay is separately hospital-verified.
- V02 (board 01): disbursement and repayment copy should name verified Mobile Money rails, not imply universal bank-account disbursement.
- V03 (board 02): replace sample telephone, email, street address, rates and numerical loan examples with verified published contact and authoritative server-calculated costs. The illustrated numbers and company images are layout placeholders only. Do not imply that ordinary personal loans are available.
- V04 (boards 05–06): credit score concepts are retired, excluded from implementation without an explicit later change request.
- V05 (board 09): approval levels are informational in existing workflow; do not implement editable levels based on design imagery.
- V06 (boards 04–05): displayed amounts, term ranges, installment counts and credit-limit numbers are illustrative only. Use live product caps, pricing and schedule logic. Agreement must retain all consent/verification and not imply bank disbursement. Pending and confirmed payments are mutually exclusive states; not simultaneously presented as actual status.
- V07 (board 12 original): erroneously shows KES, Kenya and fabricated fee names. Only UGX, Ugandan location, anonymised illustration, verified server pricing and provider settlement apply. Revision requested; use revised visual where available. No fee or approval logic is inferred from mockups.

## Approved implementation scope
B/Growth identity applied across all existing UI surfaces and the new TibaPay marketing page. Existing screen layouts, routes, access controls, financial terms and workflows retained; no retired credit scoring screens restored. Visual boards were design directions, not exact production screenshots. Brand asset source files are in public; native assets generated from vectors. Individual page visual regression and physical mobile release testing remain separate verification tasks.

### Colour alignment follow-up
Shared Growth colour contract: navy structure, royal blue primary actions, gold emphasis and entry calls to action, cool neutral work surfaces, blue focus on light backgrounds and gold focus on navy. Semantic provider-confirmed success remains green; pending/attention amber or informational blue; errors red. Tinted green legacy surfaces converted to cool blue neutrals without changing business logic. Marketing hero uses the same dark navy treatment as the app.
