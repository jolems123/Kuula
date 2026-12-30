# Kuula: Google Play and App Store submission pack

Prepared 30 December 2026 for version **3.0.0**, the fully native app in `mobile/`, app ID `com.kuula.app`.
How to build it is in `mobile/README.md`. The older app (version 2.4.1, in `android/` and `ios/`) is no longer the one to submit.

## Do not submit yet: decisions and blockers

### 1. The 3% payment fees break Apple's price limit

New loan agreements take 3% from the payout and add 3% to each repayment
(`server/src/lib/payment-fees.ts`). Apple allows at most **36% a year including all costs
and fees**. With 33.6% interest plus both fees, the real yearly cost is:

| Loan term | Interest only | Interest and both 3% fees |
|---|---|---|
| 61 days | 33.6% | **72.7%** |
| 90 days | 33.6% | **60.8%** |
| 120 days | 33.6% | **54.5%** |
| 180 days | 33.6% | **48.2%** |
| 365 days | 33.6% | **41.9%** |

(One repayment at the end of the term, measured on the money the customer receives.)

Keeping only one of the two fees still gives 37.6% to 53.1%, so that does not pass either.
The website, the app's About, Help and Terms screens and the calculator also say "no fees",
"no hidden fees" or "all-in 33.6%". That is untrue while the fees are charged, and it is a
problem with customers and the regulator as well as the stores.

**Recommended:** Kuula pays the Mobile Money fees itself on new loans. Every published claim
then becomes true and both stores' price rules can be met. The listing text below is written for that.
If the fees stay, do not submit to Apple, correct the website and app wording, and replace
33.6% with 72.7% in the Google text.

### 2. Only Kuula can supply these

- [ ] UMRA licence copy, valid and in the name Kuula Microfinance Limited. The app also says
      "BOU Regulated"; remove that unless you hold written proof.
- [x] Apple and Google developer accounts: **Jolems Investments Limited** (owner confirms both are approved).
- [ ] Check that both accounts are **organisation** accounts, not individual ones. Apple requires this for finance apps.
- [ ] Proof linking the two companies (see "Publisher and lender").
- [ ] Android upload key and Apple signing set up in Codemagic. Back up the Android key.
- [ ] For phone alerts: a Firebase project (Android) and an Apple push key (iPhone). See `mobile/README.md`. The app works without them, but sends no phone alerts.
- [ ] A Luganda and a Swahili speaker to check the new wording in `mobile/src/strings.json`.
- [ ] Reviewer login (see "Review access").
- [ ] A lawyer's review of the new `/privacy`, `/terms` and `/delete-account` pages, above all
      the "up to 10 years" record-keeping period.
- [ ] `support@` and `privacy@kuulapp.com` answered by a person.
- [ ] A test on a real iPhone and Android phone: fingerprint and Face ID, camera for ID photos, map and
      business location, saving a receipt, Mobile Money prompt, phone alerts, Back button, deleting an account.

### 3. Publisher and lender

The app is published by **Jolems Investments Limited**. The lender named in the app, the loan
agreements and the website is **Kuula Microfinance Limited**. Customers will see Jolems as the
seller or developer in both stores.

Apple asks loan apps for documents showing the partnership with the licensed lender. Google must be
able to connect the developer account to the licence, and asks how the lender relates to the business.
So send with both submissions:

- [ ] The UMRA licence.
- [ ] The signed letter in `publisher-authorisation-letter.md`, on Kuula letterhead.
- [ ] Company documents showing the relationship, if one company owns the other.

If the licence is in Jolems' name instead, stop: the lender's name in the app, agreements and
website would then need correcting before submission.

Codemagic must sign the iPhone app with the Jolems Apple team, and `com.kuula.app` must be registered there.

### 4. Health finance

TibaPay is not in the native app, so the stores have nothing to ask about health data.

## Images

| Store | Folder or file | Size | Number |
|---|---|---|---|
| Apple | `apple/screenshots/iphone-6.9` | 1320 x 2868 | 6 |
| Apple | `apple/screenshots/iphone-6.3` | 1206 x 2622 | 6 |
| Apple | `apple/screenshots/ipad-13` | 2064 x 2752 | 6 |
| Apple | `apple/app-icon-1024.png` | 1024 x 1024, no transparency | 1 |
| Google | `google/screenshots/phone` | 1080 x 1920 | 6 |
| Google | `google/screenshots/tablet-7` | 1080 x 1920 | 6 |
| Google | `google/screenshots/tablet-10` | 1440 x 2560 | 6 |
| Google | `google/feature-graphic-1024x500.png` | 1024 x 500 | 1 |
| Google | `google/app-icon-512.png` | 512 x 512 | 1 |

Upload in number order. Every screen is drawn by the native app's own code, run in a browser, with invented
customers and businesses. Retake them on a phone if anything looks different there.
If the fees stay, retake `2-choose-amount`: it shows a total of UGX 1,082,849, which leaves the fees out.

## Listing text

### Both stores

- **Category:** Finance
- **Support page:** https://www.kuulapp.com/contact
- **Privacy policy:** https://www.kuulapp.com/privacy
- **Account deletion page (Google):** https://www.kuulapp.com/delete-account
- **Price:** Free. **Country:** Uganda only.

The privacy and deletion pages go live when this work is merged and deployed.

### Names and short text

| Field | Text |
|---|---|
| Google name (30) | Kuula: Business Loans |
| Google short description (80) | Apply for a business loan in Uganda and repay with MTN or Airtel Mobile Money. |
| Apple name (30) | Kuula: Business Loans |
| Apple subtitle (30) | Loans for Uganda's traders |
| Apple promotional text (170) | Apply from your phone, follow each step of the review and see what you still owe. In English, Luganda and Swahili. |
| Apple keywords (100) | uganda,trader,shop,credit,finance,mobile money,capital,stock,sme,borrow,repay,microfinance,luganda |

### Full description (both stores)

> Kuula provides business loans to traders, shop owners and growing businesses in Uganda. Your business can be registered or informal.
>
> HOW IT WORKS
> 1. Create an account with your phone number.
> 2. Confirm your identity with your National ID.
> 3. Tell us about your business and choose an amount and a term.
> 4. Our team reviews your application. We may ask questions or visit your business.
> 5. If you are approved, read your offer and loan agreement before you accept.
> 6. The loan is sent to your MTN or Airtel Mobile Money number.
>
> WHAT IT COSTS
> - Loan amount: UGX 50,000 to UGX 2,000,000
> - Repayment period: minimum 61 days, maximum 365 days
> - Maximum APR: 33.6%, simple interest, including all fees
> - Example: borrow UGX 1,000,000 for 90 days at 33.6% APR. Interest is UGX 82,849 and fees are UGX 0. You repay UGX 1,082,849 in total.
>
> You can repay part or all of your loan at any time before the due date.
>
> IN THE APP
> - Follow your application at every step
> - See what you have paid, what is left and when it is due
> - Repay from your phone with MTN or Airtel Mobile Money
> - Get receipts and statements
> - Message our support team
> - Unlock with your fingerprint or face
> - Use the app in English, Luganda or Swahili
>
> WHO CAN APPLY
> You must be 18 or over, have a valid Ugandan National ID, and run a business that is trading today. Every loan is subject to review and approval.
>
> YOUR PRIVACY
> Kuula never reads your contacts, messages or call log. Kuula staff will never ask for your PIN.
> Privacy policy: https://www.kuulapp.com/privacy
>
> Loans are provided by Kuula Microfinance Limited, Kampala, Uganda. The app is published by Jolems Investments Limited on its behalf.
> Questions? support@kuulapp.com

Add the UMRA licence number to the last lines once you have confirmed it.

## Google Play forms

**Financial features:** declare personal loans, name Kuula Microfinance Limited as the lender and explain
that Jolems Investments Limited publishes the app for it. Choose "direct lender" only if the licensed lender
and the account holder are the same company or group; otherwise choose the facilitator option.
Upload the UMRA licence and the authorisation letter.

**Data safety.** Encrypted in transit: yes. Users can ask for deletion: yes. Data sold: no.
No advertising or tracking.

| Google data type | Collected | Why |
|---|---|---|
| Name, email, phone, address, user IDs | Yes | Account and app features |
| Other personal details (National ID, date of birth) | Yes | Identity check, fraud prevention |
| User payment info, purchase history, credit score, other financial info | Yes | Loan assessment and repayment |
| Approximate location | Yes, optional | Pin the business |
| Device or other IDs (address for phone alerts) | Yes, optional | Loan and account alerts |
| Photos | Yes | ID, portrait and business photos |
| Other in-app messages | Yes | Support |
| Contacts, call log, SMS, precise location, installed apps, advertising ID | No | |

Declare data as shared only where Google's form says a transfer counts (for example a credit
bureau). Companies that process data on Kuula's instructions do not count as sharing.

**App access:** give the reviewer login below. **Ads:** no. **Target age:** 18 and over.
**Permissions in the app:** internet, camera, approximate location, fingerprint or face unlock, vibration and
notifications. The notification service also adds a few that start or wake the app for an alert.
No contacts, SMS, call log, photo library, precise or background location.

## App Store Connect forms

**App Privacy.** Linked to the user, not used for tracking, purpose "App Functionality": name, email,
phone, physical address, other contact info (guarantors), payment info, credit info, other
financial info, coarse location, sensitive info, photos, customer support, user ID, device ID, other data
(National ID, date of birth). This matches `mobile/app.config.js`.

**Encryption:** exempt, standard HTTPS only (already set in the app).
**Age rating:** no objectionable content; answer the current questionnaire in full.
**Copyright:** 2026 Kuula Microfinance Limited (or Jolems Investments Limited, if it owns the app).

**Review notes** (paste, then fill in the brackets):

> Jolems Investments Limited publishes this app on behalf of Kuula Microfinance Limited, the lender, which is licensed in Uganda by UMRA, licence no. [NUMBER]. The licence and a signed authorisation letter are attached.
> Maximum APR is 33.6% including all fees. In this app the shortest loan is 61 days and the longest is 365 days. Interest is simple. The rate, total to repay and due date are shown before the customer accepts.
> The app is for customers in Uganda. Our team reviews every application, so approval is not instant.
> Demo login: phone [NUMBER], PIN [PIN]. The account is verified and has an active loan. No real money moves on this account.
> To delete an account: Account > PIN and security > Delete Account. The demo account has an active loan, so deletion is refused until it is repaid. A second account with no loan is [NUMBER], PIN [PIN].
> Location is optional and used only to pin the business on a map. Camera is used for the National ID, portrait and business photos.

## Review access

Reviewers are outside Uganda and cannot receive your SMS codes. Create two test customers that
sign in with phone and PIN only: one verified with an active loan, one with no loan. Make sure
neither can trigger a real payout or collection. Do not turn on `VITE_REVIEWER_MODE`.

## What the native app does for the stores

- It is a real iPhone and Android app, not a website in a frame: native screens, fingerprint and Face ID,
  phone alerts, camera, encrypted sign-in storage, and sharing of receipts.
- It is for customers only. Staff keep using the website.
- The shortest loan is 61 days, on both stores. The website still offers 30, 45 and 60 days.
- Android targets version 16 (API 36). Precise location, photo library and background permissions are left out.
- The 3% fees are shown before the customer accepts. It makes no "no hidden fees" or "BOU Regulated" claim.
- Deleting an account erases personal data.

## Order of work

1. Decide on the fees and gather the items in section 2.
2. Merge and deploy, then open the three new web pages.
3. Build the native app with the workflows in `mobile/codemagic.yaml` (see `mobile/README.md`). They make signed files but do not upload them.
4. Google: upload to **Internal testing**, test on a phone, then move to production.
   Newer personal accounts need a longer closed test; organisation accounts normally do not.
5. Apple: upload to **TestFlight**, test on an iPhone, then submit for review.
6. Raise the version number for every new upload.

## Official rules used

- Apple App Review Guidelines: https://developer.apple.com/app-store/review/guidelines/ (3.2.2 for loans, 5.1.1 for deletion)
- Apple screenshot sizes: https://developer.apple.com/help/app-store-connect/reference/screenshot-specifications/
- Google Financial Services policy: https://support.google.com/googleplay/android-developer/answer/9876821
- Google preview assets: https://support.google.com/googleplay/android-developer/answer/9866151
- Apple, documents for review: https://developer.apple.com/help/app-review/before-submitting-for-review/complete-review/
- Google financial features form: https://support.google.com/googleplay/android-developer/answer/13849271

Google's pages could only be read through search results, so check them again before you submit.
