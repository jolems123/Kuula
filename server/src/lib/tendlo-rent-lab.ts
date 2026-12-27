// Capital and repayment rehearsal. All economics are hypothetical whole UGX.
// No decision on a real borrower, actual capital or real payment is made here.
export const MAX_LAB_AMOUNT = 120_000_000;
export const MAX_LAB_BUDGET = 10_000_000_000;
export type LabInputs = {
  monthlyRent: number;
  months: number;
  discountBps: number;
  serviceBps: number;
  annualCapitalBps: number;
  collectionBps: number;
  payoutCost: number;
  monthlyOps: number;
  missedMonths: number;
};
export const intIn = (n: unknown, min: number, max: number): n is number =>
  typeof n === "number" && Number.isSafeInteger(n) && n >= min && n <= max;
const allowed = [
  "monthlyRent",
  "months",
  "discountBps",
  "serviceBps",
  "annualCapitalBps",
  "collectionBps",
  "payoutCost",
  "monthlyOps",
  "missedMonths",
];

export function parseLabInputs(raw: unknown): LabInputs {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Error("Enter scenario assumptions");
  const p = raw as Record<string, unknown>;
  if (
    Object.keys(p).length !== allowed.length ||
    !Object.keys(p).every((k) => allowed.includes(k)) ||
    !intIn(p.monthlyRent, 1, 10_000_000) ||
    !intIn(p.months, 3, 12) ||
    ![3, 6, 12].includes(p.months) ||
    !intIn(p.discountBps, 0, 2000) ||
    !intIn(p.serviceBps, 0, 1000) ||
    !intIn(p.annualCapitalBps, 0, 5000) ||
    !intIn(p.collectionBps, 0, 1000) ||
    !intIn(p.payoutCost, 0, 1_000_000) ||
    !intIn(p.monthlyOps, 0, 1_000_000) ||
    !intIn(p.missedMonths, 0, p.months)
  )
    throw Error("Invalid scenario assumptions; use whole UGX and permitted rates");
  return {
    monthlyRent: p.monthlyRent,
    months: p.months,
    discountBps: p.discountBps,
    serviceBps: p.serviceBps,
    annualCapitalBps: p.annualCapitalBps,
    collectionBps: p.collectionBps,
    payoutCost: p.payoutCost,
    monthlyOps: p.monthlyOps,
    missedMonths: p.missedMonths,
  };
}

export function labEconomics(input: LabInputs) {
  const p = parseLabInputs(input);
  const contractualRent = p.monthlyRent * p.months;
  const advance = contractualRent - Math.round((contractualRent * p.discountBps) / 10000);
  const serviceFee = Math.round((p.monthlyRent * p.serviceBps) / 10000);
  const payment = p.monthlyRent + serviceFee;
  const scheduled = payment * p.months;
  const stressed = payment * (p.months - p.missedMonths);
  // Illustrative capital is amortised equally across non-missed payments.
  // Stress missed payments occur at the end of the term, leaving capital outstanding.
  let outstanding = advance;
  let fundingCost = 0,
    stressedFundingCost = 0,
    stressedOutstanding = advance;
  const principalBase = Math.floor(advance / p.months);
  const principalRemainder = advance % p.months;
  const schedule = Array.from({ length: p.months }, (_, i) => {
    const principal = principalBase + (i < principalRemainder ? 1 : 0);
    const cost = Math.round((outstanding * p.annualCapitalBps) / 120000);
    fundingCost += cost;
    outstanding -= principal;
    stressedFundingCost += Math.round((stressedOutstanding * p.annualCapitalBps) / 120000);
    if (i < p.months - p.missedMonths) stressedOutstanding -= principal;
    return { month: i + 1, payment, illustrativePrincipal: principal, illustrativeCapitalCost: cost };
  });
  const collectionCost = Math.round((payment * p.collectionBps) / 10000) * p.months;
  const stressCollectionCost = Math.round((payment * p.collectionBps) / 10000) * (p.months - p.missedMonths);
  const operations = p.monthlyOps * p.months;
  return {
    advance,
    payment,
    scheduled,
    serviceFee,
    capitalCost: fundingCost,
    collectionCost,
    payoutCost: p.payoutCost,
    operations,
    projectedNet: scheduled - advance - fundingCost - collectionCost - p.payoutCost - operations,
    stressNet: stressed - advance - stressedFundingCost - stressCollectionCost - p.payoutCost - operations,
    stressCapitalOutstanding: stressedOutstanding,
    schedule,
  };
}

// Matched receipts are the only simulated cash allocated to monthly dues.
// Advance collections prepay future dues; an overpayment stays unapplied.
export function labStatement(monthlyPayment: number, months: number, matched: number, asOf: number) {
  if (
    !intIn(monthlyPayment, 1, 11_000_000) ||
    !intIn(months, 3, 12) ||
    ![3, 6, 12].includes(months) ||
    !intIn(matched, 0, MAX_LAB_BUDGET) ||
    !intIn(asOf, 0, months)
  )
    throw Error("Invalid simulation statement");
  let left = matched;
  const schedule = Array.from({ length: months }, (_, i) => {
    const allocated = Math.min(left, monthlyPayment);
    left -= allocated;
    return {
      month: i + 1,
      expected: monthlyPayment,
      matched: allocated,
      arrears: i < asOf ? monthlyPayment - allocated : 0,
      status: allocated === monthlyPayment ? "matched" : i < asOf ? "arrears" : "not_due",
    };
  });
  return {
    schedule,
    matched,
    unapplied: left,
    arrears: schedule.reduce((s, m) => s + m.arrears, 0),
    remaining: Math.max(0, monthlyPayment * months - matched),
  };
}

export function assertLabReference(value: unknown): string {
  if (typeof value !== "string" || !/^SIM-[A-Z0-9-]{6,64}$/.test(value)) throw Error("Use a synthetic SIM- reference");
  return value;
}
export function distinctMaker(maker: string, checker: string): boolean {
  return Boolean(maker && checker && maker !== checker);
}
export function reserveWithin(cap: number, reserved: number, request: number): boolean {
  return (
    intIn(cap, 0, MAX_LAB_BUDGET) &&
    intIn(reserved, 0, cap) &&
    intIn(request, 1, MAX_LAB_AMOUNT) &&
    request <= cap - reserved
  );
}
