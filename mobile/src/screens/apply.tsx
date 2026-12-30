import { FileQuestion, Trash2 } from "lucide-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Image, Pressable, View, type ScrollViewInstance } from "react-native";
import { BUSINESS_LOAN_PURPOSES, formatBusinessLoanPurposes, parseBusinessLoanPurposes, type BusinessLoanPurposeOption } from "../../../src/app/lib/business-loan-purpose";
import { checkLoanForm, type LoanFormIssue } from "../../../src/app/lib/loan-form-checks";
import { MAX_AMOUNT, MIN_AMOUNT, TERM_OPTIONS } from "../config";
import { tr, ugx } from "../i18n";
import { api, messageOf } from "../lib/api";
import { clearForm, clearPhotos, heldPhotos, holdPhotos, holdSubmission, readForm, readSentLoan, rememberSentLoan, saveForm } from "../lib/drafts";
import { currentLocation } from "../lib/location";
import { pickPhoto } from "../lib/photos";
import { PinMap } from "../map";
import { useNav, useParams } from "../nav";
import { useKuula } from "../state";
import { C } from "../theme";
import type { BusinessDetails, LoanForm, LoanSubmission, Photo, PhotoType, Photos } from "../types";
import { Banner, Button, Card, Checkbox, Chip, Chips, Empty, ErrorBox, Field, Loading, MoneyField, Picker, Row, Screen, Section, Steps, T, s } from "../ui";
import { PhotoButtons } from "./kyc";

const EMPTY: BusinessDetails = {
  businessName: "", applicantPosition: "", locationSource: "none", locationCapturedAt: null, locationAccuracyMeters: null, sector: "", tradingAs: "informal", registrationNumber: "",
  tradingMonths: 0, district: "", physicalAddress: "", latitude: null, longitude: null, goodsOrServices: "",
  customerType: "", primarySuppliers: "", supplierPaymentTerms: "", salesFrequency: "unknown", seasonalPattern: "", lowSeasonMonthlySales: 0, inventoryCost: 0, rentCost: 0, wagesCost: 0, otherOperatingCosts: 0, otherDebtDetails: "", staffCount: 0, preferredRepaymentFrequency: "at_maturity", useOfFunds: { stock: 0, equipment: 0, operations: 0, expansion: 0, other: 0 }, loanUse: "", repaymentPlan: "", guarantors: [{ name: "", phone: "" }, { name: "", phone: "" }],
};
const FIRST: LoanForm = {
  amount: MIN_AMOUNT, termDays: 90, purpose: "Working capital", purposes: ["Working capital"], otherPurpose: "", method: "MTN MoMo", employmentStatus: "Business owner",
  occupationOrBusiness: "", employerOrBusinessName: "", workDuration: "", incomeSource: "Business sales", repaymentSource: "", income: 0, expenses: 0, existingDebt: 0, businessDetails: EMPTY,
};
const same = (values: readonly string[]) => values.map((value) => ({ value, label: value }));
const POSITIONS = same(["Owner", "Co-owner", "Director", "Manager", "Operator", "Other authorized representative"]);
const SECTORS = same(["Retail / shop", "Wholesale / trading", "Agriculture", "Food and hospitality", "Transport and logistics", "Manufacturing", "Beauty and personal care", "Professional services", "Other"]);
const REGISTRATION = [{ value: "informal", label: "Informal / not formally registered" }, { value: "registered", label: "Registered business" }];
const PHOTOS: Array<{ type: PhotoType; label: string; hint: string; max: number; front?: boolean }> = [
  { type: "exterior", label: "Business exterior", hint: "Show the entrance and surrounding premises.", max: 1 },
  { type: "interior", label: "Inside your business", hint: "Show your workspace, shelves or equipment.", max: 1 },
  { type: "applicant_at_business", label: "You at your business", hint: "Include your face AND identifiable business surroundings in one photo.", max: 1, front: true },
  { type: "stock_equipment", label: "Stock or equipment (optional)", hint: "Photograph merchandise, tools or working equipment.", max: 8 },
  { type: "collateral_asset", label: "Pledged security / collateral (optional)", hint: "Photograph the actual asset offered as security. Include identifiable features; photos alone do not prove ownership or valuation.", max: 8 },
];
const durationBand = (months: number) => (months < 6 ? "Less than 6 months" : months < 12 ? "6–12 months" : months < 24 ? "1–2 years" : "2+ years");
/** Which of the four steps holds each checked answer. */
const stepOf = (target: string) => (/^loan-(identity|amount|term|purposes|other-purpose)$/.test(target) ? 1 : /^loan-(photo)/.test(target) ? 3 : /^loan-(income|expenses|debt|finances|guarantor)/.test(target) ? 4 : 2);
const TITLES = ["Your loan", "Your business", "Business photos", "Money and contacts"];

/** Keeps the saved copy on Kuula's server the same as the photos on screen, one change at a time. */
function usePhotoSync(photos: Photos, consent: boolean, ready: boolean, saved: React.RefObject<Photos>) {
  const [error, setError] = useState("");
  const queue = useRef(Promise.resolve());
  useEffect(() => {
    if (!ready) return;
    let active = true;
    const timer = setTimeout(() => {
      queue.current = queue.current.then(async () => {
        let failed = false;
        for (const { type } of PHOTOS) {
          const now = consent ? photos[type] ?? [] : [];
          for (let i = 0; i < Math.max(now.length, saved.current[type]?.length ?? 0); i += 1) {
            const before = saved.current[type]?.[i];
            if (now[i] === before) continue;
            try {
              if (now[i]) await api.saveDraftPhoto(type, i, now[i].dataUrl); else await api.deleteDraftPhoto(type, i);
              const next = [...(saved.current[type] ?? [])];
              if (now[i]) next[i] = now[i]; else delete next[i];
              saved.current = { ...saved.current, [type]: next };
            } catch { failed = true; }
          }
        }
        if (active) setError(failed ? "One or more photos could not be saved to Kuula. Check your connection and try again." : "");
      });
    }, 750);
    return () => { active = false; clearTimeout(timer); };
  }, [photos, consent, ready, saved]);
  return error;
}

export function Apply() {
  const nav = useNav();
  const suggested = useParams<"Apply">();
  const { user } = useKuula();
  const userId = user?.id ?? "";
  const scroll = useRef<ScrollViewInstance>(null);
  const [form, setForm] = useState<LoanForm | null>(null);
  const [step, setStep] = useState(1);
  const [identity, setIdentity] = useState<"loading" | "approved" | "blocked" | "error">("loading");
  const [photos, setPhotos] = useState<Photos>(heldPhotos().photos);
  const [consent, setConsent] = useState(heldPhotos().consent);
  const [remote, setRemote] = useState(false);
  const [saveNote, setSaveNote] = useState("");
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState("");
  const [picking, setPicking] = useState<PhotoType | null>(null);
  const [locating, setLocating] = useState(false);
  const [showMap, setShowMap] = useState(false);
  const savedPhotos = useRef<Photos>({});
  const photoError = usePhotoSync(photos, consent, remote, savedPhotos);

  const checkIdentity = useCallback(async () => {
    try { const ok = (await api.kycStatus()).loanEligible === true; setIdentity(ok ? "approved" : "blocked"); return ok; } catch { setIdentity("error"); return false; }
  }, []);
  useEffect(() => { void checkIdentity(); return nav.addListener("focus", () => { void checkIdentity(); }); }, [checkIdentity]);
  useEffect(() => {
    let active = true;
    const clean = (data: LoanForm): LoanForm => ({ ...FIRST, ...data, purposes: data.purposes ?? [data.purpose], termDays: TERM_OPTIONS.includes(data.termDays) ? data.termDays : 90, businessDetails: { ...EMPTY, ...data.businessDetails } });
    const withChoice = (data: LoanForm): LoanForm => {
      const purpose = suggested ? parseBusinessLoanPurposes(suggested.purpose) : null;
      return suggested ? { ...data, amount: suggested.amount, termDays: suggested.termDays, ...(purpose ? { purposes: purpose.options, purpose: purpose.options[0], otherPurpose: purpose.otherDetails || data.otherPurpose } : {}) } : data;
    };
    void (async () => {
      const local = await readForm(userId);
      try {
        const { draft, photos: stored } = await api.draft();
        if (!active) return;
        setForm(withChoice(draft ? clean(draft.data) : local ? clean(local) : FIRST));
        const files = await Promise.all(stored.map(async (photo) => ({ ...photo, dataUrl: await api.draftPhoto(photo.id) })));
        if (!active) return;
        const restored: Photos = {};
        for (const { type, dataUrl } of files.sort((a, b) => a.position - b.position)) restored[type] = [...(restored[type] ?? []), { uri: dataUrl, dataUrl }];
        savedPhotos.current = restored;
        if (files.length) { setPhotos((now) => ({ ...restored, ...now })); setConsent(true); }
        setRemote(true);
      } catch {
        if (!active) return;
        setForm((now) => now ?? withChoice(local ? clean(local) : FIRST));
        setSaveNote("Kuula could not be reached, so your answers are only saved on this phone for now.");
      }
    })();
    return () => { active = false; };
  }, [userId]);
  useEffect(() => { holdPhotos(photos, consent); }, [photos, consent]);
  useEffect(() => {
    if (!form) return;
    const b = form.businessDetails ?? EMPTY;
    const full: LoanForm = { ...form, purpose: form.purposes?.[0] ?? "Working capital", occupationOrBusiness: b.goodsOrServices, employerOrBusinessName: b.businessName, workDuration: durationBand(b.tradingMonths), repaymentSource: b.repaymentPlan };
    void saveForm(userId, full).catch(() => undefined);
    if (!remote) return;
    const timer = setTimeout(() => { api.saveDraft(full).then(() => setSaveNote(""), () => setSaveNote("Kuula could not be reached, so your answers are only saved on this phone for now.")); }, 750);
    return () => clearTimeout(timer);
  }, [form, remote, userId]);

  const b = form?.businessDetails ?? EMPTY;
  const issues = useMemo(() => (form ? checkLoanForm({
    amount: form.amount, term: form.termDays, purposes: form.purposes ?? [], otherPurpose: form.otherPurpose, business: b, income: form.income, expenses: form.expenses, debt: form.existingDebt,
    photos, consent, identityApproved: identity === "approved",
  }) : []), [form, b, photos, consent, identity]);
  if (!form) return <Loading title="Loading your application…" />;

  const set = (change: Partial<LoanForm>) => { setError(""); setForm((now) => (now ? { ...now, ...change } : now)); };
  const setB = (change: Partial<BusinessDetails>) => { setError(""); setForm((now) => (now ? { ...now, businessDetails: { ...EMPTY, ...now.businessDetails, ...change } } : now)); };
  // The shared check words an empty answer as a length rule, which reads badly beside a field.
  const blank = (message: string) => / enter 1–\d+ characters\.$/.test(message);
  const problem = (target: string) => { const message = checked ? issues.find((issue) => issue.target === target)?.message : undefined; return message && blank(message) ? "This answer is needed." : message; };
  const go = (next: number) => { setError(""); setStep(next); scroll.current?.scrollTo({ y: 0, animated: false }); };
  const stopAt = (issue: LoanFormIssue) => { go(stepOf(issue.target)); setChecked(true); setError(blank(issue.message) ? "Some answers are missing. Fill in the fields marked in red." : issue.message); };
  const next = async () => {
    // The identity decision is Kuula's to make, so it never stops someone preparing the form.
    const here = issues.filter((issue) => issue.target !== "loan-identity" && stepOf(issue.target) === step);
    if (here.length) return stopAt(here[0]);
    if (step < 4) { setChecked(false); return go(step + 1); }
    const other = issues.filter((issue) => issue.target !== "loan-identity");
    if (other.length) return stopAt(other[0]);
    if (!await checkIdentity()) return setError("Your identity documents must be verified and approved before you can apply.");
    const business = { ...b, monthlySales: form.income, monthlyBusinessExpenses: form.expenses, monthlyExistingDebt: form.existingDebt };
    holdSubmission({
      business, amount: form.amount, termDays: form.termDays, purpose: formatBusinessLoanPurposes(form.purposes ?? [form.purpose], form.otherPurpose), channel: form.method,
      employmentStatus: "Business owner", occupationOrBusiness: b.goodsOrServices, employerOrBusinessName: b.businessName, workDuration: durationBand(b.tradingMonths), incomeSource: "Business sales",
      repaymentSource: b.repaymentPlan, declaredMonthlyIncome: form.income, declaredMonthlyExpenses: form.expenses, existingDebtPayment: form.existingDebt,
    });
    setError(""); nav.navigate("Review");
  };
  const addPhoto = async (type: PhotoType, max: number, from: "camera" | "library", front?: boolean) => {
    setPicking(type); setError("");
    try {
      const photo = await pickPhoto(from, { front });
      if (photo) setPhotos((now) => ({ ...now, [type]: max === 1 ? [photo] : [...(now[type] ?? []), photo].slice(0, max) }));
    } catch (e) { setError(messageOf(e, "This photo could not be used. Take it again, or choose a JPG or PNG photo.")); }
    finally { setPicking(null); }
  };
  const locate = async () => {
    setLocating(true); setError("");
    try {
      const here = await currentLocation();
      setB({ latitude: here.latitude, longitude: here.longitude, locationSource: "gps", locationCapturedAt: here.capturedAt, locationAccuracyMeters: here.accuracy }); setShowMap(true);
    } catch (e) { setError(messageOf(e, "Your phone could not find its location.")); }
    finally { setLocating(false); }
  };
  const point = b.latitude != null && b.longitude != null ? { latitude: b.latitude, longitude: b.longitude } : null;
  const text = (key: "businessName" | "registrationNumber" | "district" | "physicalAddress" | "goodsOrServices", label: string, placeholder: string, maxLength: number) =>
    <Field label={label} value={b[key]} onChange={(value) => setB({ [key]: value })} placeholder={placeholder} maxLength={maxLength} error={problem(`loan-${key}`)} multiline={key === "goodsOrServices"} autoCapitalize="sentences" />;
  const guarantor = (index: number, change: { name?: string; phone?: string }) => setB({ guarantors: [0, 1].map((i) => ({ ...(b.guarantors?.[i] ?? { name: "", phone: "" }), ...(i === index ? change : {}) })) });

  return <Screen scrollRef={scroll} footer={<>
    <ErrorBox>{error}</ErrorBox>
    <View style={{ flexDirection: "row", gap: 10 }}>
      {step > 1 && <Button title="Back" kind="secondary" onPress={() => go(step - 1)} style={{ flex: 1 }} />}
      <Button title={step === 4 ? "Review application" : "Continue"} onPress={() => { void next(); }} style={{ flex: 2 }} />
    </View>
  </>}>
    <Steps step={step} of={4} />
    <T k="title">{TITLES[step - 1]}</T>
    {saveNote ? <Banner tone="warn">{saveNote}</Banner> : null}
    {step === 1 && <>
      {identity === "blocked" && <Banner tone="warn" title="Verify your identity first"><T k="small" color={C.warn}>Your answers are saved while you wait. You can send the application once your identity is approved.</T><Button title="Identity verification" kind="secondary" onPress={() => nav.navigate("Kyc")} style={{ minHeight: 44, marginTop: 6 }} /></Banner>}
      {identity === "error" && <Banner tone="warn">Your identity status could not be checked. You can keep filling in the form.</Banner>}
      <Card>
        <MoneyField label="How much do you need?" value={form.amount} onChange={(amount) => set({ amount })} error={problem("loan-amount") ?? (form.amount > MAX_AMOUNT || (form.amount > 0 && form.amount < MIN_AMOUNT) ? "Enter a whole loan amount between UGX 50,000 and UGX 2,000,000." : undefined)} hint="From UGX 50,000 to UGX 2,000,000" />
        <Chips>{[100_000, 300_000, 500_000, 1_000_000, 2_000_000].map((n) => <Chip key={n} title={ugx(n)} on={form.amount === n} onPress={() => set({ amount: n })} />)}</Chips>
      </Card>
      <Card><T k="label">How long do you need to repay?</T><Chips>{TERM_OPTIONS.map((n) => <Chip key={n} title="{{count}} days" values={{ count: n }} on={form.termDays === n} onPress={() => set({ termDays: n })} />)}</Chips></Card>
      <Card><T k="label">What will the loan pay for? Choose all that apply.</T>
        <Chips>{BUSINESS_LOAN_PURPOSES.map((p) => { const list = form.purposes ?? []; const on = list.includes(p); return <Chip key={p} title={p === "Other" ? "Other business purpose" : p} on={on} onPress={() => set({ purposes: (on ? list.filter((x) => x !== p) : [...list, p]) as BusinessLoanPurposeOption[] })} />; })}</Chips>
        {problem("loan-purposes") ? <T k="small" color={C.danger}>{problem("loan-purposes")!}</T> : null}
        {form.purposes?.includes("Other") && <Field label="Describe the other purpose" value={form.otherPurpose} onChange={(otherPurpose) => set({ otherPurpose })} maxLength={100} error={problem("loan-other-purpose")} />}
        <T k="small">Kuula lends for business only.</T>
      </Card>
      <Card><T k="label">Where should Kuula send the money?</T><Chips>{["MTN MoMo", "Airtel Money"].map((m) => <Chip key={m} title={m} on={form.method === m} onPress={() => set({ method: m })} />)}</Chips>
        <T k="small">Approved business credit is sent to your verified mobile-money account. Kuula may request business or supplier details during review.</T></Card>
    </>}
    {step === 2 && <>
      <T color={C.muted}>We lend only for businesses. A Kuula officer will verify these declarations before approval. Both formally registered and informal businesses can be assessed.</T>
      {text("businessName", "Business or trading name", "e.g. Amina's Grocery", 120)}
      <Picker label="Your position in this business" placeholder="Choose your position" value={b.applicantPosition} options={POSITIONS} onChange={(applicantPosition) => setB({ applicantPosition })} error={problem("loan-applicantPosition")} />
      <Picker label="Business sector" placeholder="Select your sector" value={b.sector} options={SECTORS} onChange={(sector) => setB({ sector })} error={problem("loan-sector")} />
      <Picker label="Registration status" placeholder="Registration status" value={b.tradingAs} options={REGISTRATION} onChange={(value) => setB({ tradingAs: value as BusinessDetails["tradingAs"] })} />
      {b.tradingAs === "registered" && text("registrationNumber", "Business registration number", "Registration / URSB number", 120)}
      <Field label="Months this business has operated" keyboard="number-pad" value={b.tradingMonths ? String(b.tradingMonths) : ""} onChange={(v) => setB({ tradingMonths: Number(v.replace(/\D/g, "").slice(0, 4)) })} placeholder="e.g. 24" error={problem("loan-tradingMonths")} />
      {text("goodsOrServices", "Main products or services", "What does the business sell or provide?", 300)}
      {text("district", "District", "e.g. Wakiso", 80)}
      {text("physicalAddress", "Business location / address", "Trading centre, street, shop or market", 200)}
      <Card>
        <T k="strong">Pin your business on the map (optional)</T>
        <T k="small">Use your phone's location to start, then drag the map until the pin is on your business. Kuula never tracks you in the background.</T>
        {showMap ? <PinMap point={point} locating={locating} onLocate={() => { void locate(); }} onChange={(p) => setB({ ...p, locationSource: "manual", locationCapturedAt: new Date().toISOString(), locationAccuracyMeters: null })} />
          : <><Button title={locating ? "Finding your location…" : "Use my current location"} busy={locating} onPress={() => { void locate(); }} /><Button kind="secondary" title="Choose location on map" onPress={() => setShowMap(true)} /></>}
        {point && <View style={s.between}><T k="small" raw>{`${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)}`}</T>
          <Pressable accessibilityRole="button" hitSlop={10} onPress={() => { setB({ latitude: null, longitude: null, locationSource: "none", locationCapturedAt: null, locationAccuracyMeters: null }); setShowMap(false); }}><T k="strong" color={C.danger}>Remove pin</T></Pressable></View>}
      </Card>
    </>}
    {step === 3 && <>
      <T color={C.muted}>You may provide clear, recent photos of your place of business to support review. Photos are optional, and uploading them does not verify your business automatically.</T>
      {photoError ? <Banner tone="warn">{photoError}</Banner> : null}
      {PHOTOS.map(({ type, label, hint, max, front }) => { const list: Photo[] = photos[type] ?? []; return <Card key={type}>
        <View style={{ gap: 3 }}><T k="strong">{label}</T><T k="small">{hint}</T>{max > 1 && <T k="small">Up to 8 different photos.</T>}</View>
        {list.length > 0 && <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 10 }}>{list.map((photo, i) => <View key={i} style={{ width: max === 1 ? "100%" : "47%", gap: 4 }}>
          <Image source={{ uri: photo.uri }} style={{ width: "100%", height: max === 1 ? 190 : 120, borderRadius: 12, backgroundColor: C.bg }} accessibilityLabel={`${tr(label)} ${i + 1}`} />
          <Pressable accessibilityRole="button" onPress={() => setPhotos((now) => ({ ...now, [type]: list.filter((_, x) => x !== i) }))} style={[s.row, { gap: 6, minHeight: 40 }]}><Trash2 size={16} color={C.danger} /><T k="small" color={C.danger}>Remove photo</T></Pressable>
        </View>)}</View>}
        {list.length < max && <PhotoButtons busy={picking === type} disabled={!!picking && picking !== type} onPick={(from) => { void addPhoto(type, max, from, front); }} />}
      </Card>; })}
      <Checkbox checked={consent} onChange={setConsent} error={problem("loan-photo-consent")}>If you provide photos, I consent to Kuula securely storing them for business verification, underwriting review, fraud prevention and applicable record retention. I confirm the images are of my business and I have permission to submit them.</Checkbox>
    </>}
    {step === 4 && <>
      <Section title="Affordability information" detail="Use your best monthly estimate. These three figures let Kuula assess affordability; an officer may confirm them with you."><Card style={{ gap: 16 }}>
        <MoneyField label="Average monthly business sales" value={form.income} onChange={(income) => set({ income })} hint="Business revenue before any costs; do not enter gross profit or your personal salary." error={problem("loan-income")} />
        <MoneyField label="Total monthly operating expenses" value={form.expenses} onChange={(expenses) => set({ expenses })} hint="Include stock purchases, rent, wages, utilities and other operating costs. Exclude loan repayments." error={problem("loan-expenses")} />
        <MoneyField label="Existing monthly debt repayments" value={form.existingDebt} onChange={(existingDebt) => set({ existingDebt })} hint="Include payments for every other loan or supplier financing arrangement." error={problem("loan-debt")} />
        <Row last label="Left over each month before this loan" value={ugx(Math.max(0, form.income - form.expenses - form.existingDebt))} bold />
        {problem("loan-finances") ? <T k="small" color={C.danger}>{problem("loan-finances")!}</T> : null}
      </Card></Section>
      <Section title="Two guarantor contacts" detail="Add two people Kuula may contact if a guarantor is required. This does not make either person liable: Kuula will separately verify their identity and ask for their independent agreement before any guarantee exists.">
        {problem("loan-guarantors") ? <T k="small" color={C.danger}>{problem("loan-guarantors")!}</T> : null}
        {[0, 1].map((i) => <Card key={i}><T k="strong">{`Guarantor ${i + 1}`}</T>
          <Field label="Full name" value={b.guarantors?.[i]?.name ?? ""} onChange={(name) => guarantor(i, { name })} autoCapitalize="words" maxLength={120} error={problem(`loan-guarantor-${i + 1}-name`)} />
          <Field label="Phone number" value={b.guarantors?.[i]?.phone ?? ""} onChange={(phone) => guarantor(i, { phone })} keyboard="phone-pad" placeholder="07XXXXXXXX" rawPlaceholder maxLength={16} error={problem(`loan-guarantor-${i + 1}-phone`)} />
        </Card>)}
      </Section>
      <T k="small">Interest, fees, charges and the final repayment amount will be disclosed in the approved loan offer, before you decide whether to accept it.</T>
    </>}
  </Screen>;
}

const OPEN = ["pending", "resubmitted", "offered", "approved", "disbursing", "active", "overdue"];
const STAGES = { checking: "Checking existing applications...", creating: "Submitting the loan application...", uploading: "Securely uploading business photographs...", finishing: "Finishing submission..." };

export function Review() {
  const nav = useNav();
  const { user } = useKuula();
  const userId = user?.id ?? "";
  const [draft] = useState<LoanSubmission | null>(heldPhotos().submission);
  const [agreed, setAgreed] = useState(false);
  const [stage, setStage] = useState<keyof typeof STAGES | null>(null);
  const [error, setError] = useState("");
  const [exists, setExists] = useState(false);
  const sending = useRef(false);
  if (!draft) return <Empty icon={FileQuestion} title="Application details expired" detail="Return to the credit form so Kuula can review the exact amount, term and affordability information you intend to submit."><Button title="Return to application" onPress={nav.goBack} /></Empty>;
  const submit = async () => {
    if (!agreed || sending.current) return;
    sending.current = true; setError(""); setExists(false); setStage("checking");
    let created = false;
    try {
      const { photos, consent } = heldPhotos();
      const files = Object.entries(photos).filter(([, list]) => list.length);
      if (files.length && !consent) throw new Error("Photo consent is required for the photos you provided. Return to the application and confirm consent.");
      if ((await api.kycStatus()).loanEligible !== true) throw new Error("Your identity documents must be verified and approved before you can apply.");
      // If an earlier attempt reached Kuula but its answer was lost, a second one must not create another loan.
      const open = (await api.loans()).filter((loan) => OPEN.includes(loan.status));
      const sent = await readSentLoan(userId);
      let loanId = open.find((loan) => loan.id === sent)?.id;
      if (!loanId) {
        if (open.length) { created = true; throw new Error("Kuula already has an open loan application. Open My loans to track it. Do not submit another request."); }
        setStage("creating");
        loanId = (await api.submitLoan(draft)).id;
        await rememberSentLoan(userId, loanId);
      }
      created = true;
      if (files.length) {
        setStage("uploading");
        const stored = await api.loanPhotos(loanId);
        const received = files.every(([type, list]) => stored.filter((photo) => photo.type === type).length >= list.length);
        if (!received && stored.length) throw new Error("Some business photos have already been received. Contact Kuula support so the case can be reconciled safely.");
        if (!received) await api.uploadLoanPhotos(loanId, Object.fromEntries(files.map(([type, list]) => [type, list.length > 1 || type === "stock_equipment" || type === "collateral_asset" ? list.map((p) => p.dataUrl) : list[0].dataUrl])));
      }
      setStage("finishing");
      try { await api.deleteDraft(); } catch { throw new Error("Your application was submitted, but Kuula could not clear the saved draft. Open My loans to track it and do not submit again."); }
      await clearForm(userId);
      clearPhotos();
      nav.popToTop(); nav.navigate("LoanStatus", { loanId });
    } catch (e) { setExists(created); setError(messageOf(e, "We could not confirm your application. Your case may already exist; check My loans before retrying.")); }
    finally { sending.current = false; setStage(null); }
  };
  const { business: v } = draft;
  const photoCount = Object.values(heldPhotos().photos).reduce((sum, list) => sum + list.length, 0);
  return <Screen footer={<>
    <ErrorBox>{error}</ErrorBox>
    {exists && <Button title="My loans" kind="secondary" onPress={() => nav.navigate("Tabs", { screen: "Borrow" })} />}
    <Button title={stage ? STAGES[stage] : "Submit application for review"} busy={!!stage} disabled={!agreed} onPress={() => { void submit(); }} />
  </>}>
    <Card style={{ backgroundColor: C.light, gap: 4 }}><T k="small">Requested amount</T><T k="money" raw color={C.navy}>{ugx(draft.amount)}</T><T k="small" raw>{`${tr("{{count}} days", { count: draft.termDays })} · ${draft.channel}`}</T></Card>
    <Section title="Business information"><Card style={{ gap: 0, paddingVertical: 6 }}>
      <Row label="Loan purpose" value={draft.purpose} translate />
      <Row label="Business or trading name" value={v.businessName} />
      <Row label="Your position in this business" value={v.applicantPosition} translate />
      <Row label="Business sector" value={v.sector} translate />
      <Row label="Registration status" value={v.tradingAs === "registered" ? "Registered business" : "Informal business"} translate />
      {v.tradingAs === "registered" && <Row label="Registration number" value={v.registrationNumber} />}
      <Row label="Main products or services" value={v.goodsOrServices} />
      <Row label="District and location" value={`${v.district} · ${v.physicalAddress}`} />
      <Row label="Map pin" value={v.latitude != null ? "Added" : "Not added"} translate />
      <Row label="Months trading" value={String(v.tradingMonths)} />
      <Row label="Photos" value={String(photoCount)} />
      <Row label="Guarantor contacts" value={(v.guarantors ?? []).map((g) => `${g.name}\n${g.phone}`).join("\n")} last />
    </Card></Section>
    <Section title="Affordability Declaration"><Card style={{ gap: 0, paddingVertical: 6 }}>
      <Row label="Monthly business sales" value={ugx(draft.declaredMonthlyIncome)} /><Row label="Monthly business expenses" value={ugx(draft.declaredMonthlyExpenses)} /><Row label="Existing monthly debt" value={ugx(draft.existingDebtPayment)} last />
    </Card></Section>
    <Banner title="Before submitting">This is an application, not a priced offer. The authorized credit team will determine interest and additional charges. You will review the complete final loan offer and repayment schedule before accepting any contract.</Banner>
    <Checkbox checked={agreed} onChange={setAgreed} disabled={!!stage}>I confirm the application, livelihood and affordability information above is accurate to the best of my knowledge. I understand this is a credit application, not a loan agreement or guarantee of approval.</Checkbox>
  </Screen>;
}
