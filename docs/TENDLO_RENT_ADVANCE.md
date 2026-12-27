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
