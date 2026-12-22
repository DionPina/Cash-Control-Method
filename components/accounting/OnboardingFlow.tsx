"use client";

import { useEffect, useRef, useState, type Ref } from "react";

import { formatDate, todayIso } from "@/lib/accounting/dates";
import { formatCurrency, parseNonNegativeAmount } from "@/lib/accounting/format";
import { buildOnboardingData, type OnboardingValues } from "@/lib/accounting/onboarding";
import type { AccountingData, StudentPriority } from "@/lib/accounting/types";

import {
  Field,
  MoneyTextInput,
  PrimaryButton,
  SecondaryButton,
  SelectInput,
  TextInput,
} from "./ui";

const priorityOptions: Array<{
  value: StudentPriority;
  label: string;
  helper: string;
}> = [
  { value: "make-money-last", label: "Make my money last", helper: "See what is available after upcoming needs." },
  { value: "stay-ahead-of-bills", label: "Stay ahead of bills", helper: "Keep required payments visible." },
  { value: "understand-spending", label: "Understand my spending", helper: "See where money goes each week and month." },
  { value: "control-spending", label: "Control flexible spending", helper: "Set realistic amounts for everyday choices." },
  { value: "build-savings", label: "Build savings", helper: "Make steady progress toward a goal or buffer." },
  { value: "reduce-debt", label: "Reduce debt", helper: "Plan payments and see what reduces the balance." },
];

const initialValues: OnboardingValues = {
  firstName: "",
  priorities: [],
  checkingName: "Checking",
  checkingBalance: "",
  savingsBalance: "",
  incomeSource: "",
  nextIncomeDate: "",
  expectedIncome: "",
  housingSituation: "dorm",
  rent: "",
  rentDueDay: "1",
  utilitiesIncluded: "yes",
  utilities: "",
  mealPlanType: "none",
  mealPlanName: "Campus meal plan",
  mealPlanBalance: "",
  mealPlanSemesterCost: "",
  mealPlanSwipes: "",
  groceries: "",
  diningOut: "",
  transportation: "",
  otherSpending: "",
  plannedSavings: "",
  safetyBuffer: "",
  debtName: "",
  debtBalance: "",
  minimumPayment: "",
  debtDueDay: "1",
  essentialsReviewed: false,
};

export default function OnboardingFlow({
  onComplete,
  onLoadSample,
  onImportBackup,
}: {
  onComplete: (data: AccountingData) => void;
  onLoadSample: () => void;
  onImportBackup: () => void;
}) {
  const [step, setStep] = useState(0);
  const [values, setValues] = useState(initialValues);
  const [error, setError] = useState<string | null>(null);
  const [beforeEdit, setBeforeEdit] = useState<OnboardingValues | null>(null);
  const [debtDetailsOpen, setDebtDetailsOpen] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(0);

  useEffect(() => {
    if (step === previousStep.current) return;
    previousStep.current = step;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start", behavior: "instant" });
  }, [step]);

  const update = <Key extends keyof OnboardingValues,>(field: Key, value: OnboardingValues[Key]) => {
    setValues((current) => ({
      ...current,
      essentialsReviewed: false,
      [field]: value,
    }));
    setError(null);
  };

  const goToStep = (destination: number, snapshot: OnboardingValues | null = null) => {
    setError(null);
    setBeforeEdit(snapshot);
    setStep(destination);
  };

  const amount = (value: string) => parseNonNegativeAmount(value) ?? 0;
  const summarizeAmounts = (inputs: string[]) => inputs.some((value) => value.trim())
    ? formatCurrency(inputs.reduce((total, value) => total + amount(value), 0))
    : "Not entered";

  const next = () => {
    if (step === 2 && !values.checkingBalance.trim()) {
      setError("Enter the amount currently available in your main account.");
      return;
    }
    const stepAmounts: Partial<Record<number, string[]>> = {
      2: [values.checkingBalance, values.savingsBalance],
      3: [values.expectedIncome],
      4: [
        values.rent, values.utilitiesIncluded === "yes" ? "" : values.utilities,
        values.groceries, values.diningOut, values.transportation, values.otherSpending,
        values.plannedSavings, values.safetyBuffer,
        ...(values.mealPlanType === "none" ? [] : [values.mealPlanBalance, values.mealPlanSemesterCost]),
      ],
    };
    if (stepAmounts[step]?.some((raw) => parseNonNegativeAmount(raw) === null)) {
      setError("Check the amounts marked above before continuing.");
      return;
    }
    if (step === 4 && values.mealPlanType === "swipes" && values.mealPlanSwipes.trim() &&
      (!/^\d+$/.test(values.mealPlanSwipes.trim()) || !Number.isSafeInteger(Number(values.mealPlanSwipes)))) {
      setError("Enter a whole number for swipes remaining.");
      return;
    }
    if (step === 3 && amount(values.expectedIncome) > 0 && (!values.incomeSource.trim() || !values.nextIncomeDate)) {
      setError("Add both the source and expected date for the income amount.");
      return;
    }
    goToStep(beforeEdit ? 5 : step + 1);
  };

  const finish = () => {
    if ([values.debtBalance, values.minimumPayment].some((raw) => parseNonNegativeAmount(raw) === null)) {
      setDebtDetailsOpen(true);
      setError("Check the amounts marked above before continuing.");
      return;
    }
    if (amount(values.minimumPayment) > 0 && amount(values.debtBalance) === 0) {
      setDebtDetailsOpen(true);
      setError("Enter the amount owed for this minimum payment.");
      return;
    }
    const today = todayIso();
    onComplete(buildOnboardingData(values, today));
  };

  return (
    <section className="bg-[#f5f7fa] px-4 py-10 sm:py-16">
      <div className="mx-auto max-w-3xl">
        {step > 0 && (
          <div className="mb-6">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>Getting started</span>
              <span>{step} of 5</span>
            </div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200">
              <div className="h-full rounded-full bg-sky-600 transition-all" style={{ width: `${step * 20}%` }} />
            </div>
          </div>
        )}

        <div className="rounded-[2rem] border border-slate-200 bg-white p-6 shadow-sm sm:p-10">
          {step === 0 && (
            <div className="py-4 text-center sm:py-8">
              <p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-700">Welcome to Cash Control</p>
              <h2 ref={heading} tabIndex={-1} className="mx-auto mt-4 max-w-2xl scroll-mt-24 text-3xl font-semibold tracking-tight text-[#020b24] outline-none sm:text-4xl">
                Understand your money. Make more confident decisions.
              </h2>
              <p className="mx-auto mt-4 max-w-xl text-base leading-7 text-slate-600">
                See what comes in, where it goes, and what needs your attention through quick daily check-ins, weekly pacing, and monthly reviews.
              </p>
              <p className="mt-5 text-sm text-slate-500">Setup takes about five minutes. Records stay only in this browser, do not automatically follow you to another device, and may be lost if browser data is cleared. You can export backups after setup.</p>
              <div className="mt-8 flex flex-wrap justify-center gap-3">
                <PrimaryButton type="button" onClick={() => goToStep(1)}>Get started</PrimaryButton>
                <SecondaryButton type="button" onClick={onLoadSample}>Explore with sample data</SecondaryButton>
                <SecondaryButton type="button" onClick={onImportBackup}>Import backup</SecondaryButton>
              </div>
            </div>
          )}

          {step === 1 && (
            <SetupStep heading={heading} title="What would you like help with?" description="Choose any areas that matter to you, or continue to your starting balance.">
              <Field label="Your first name (optional)"><TextInput value={values.firstName} onChange={(event) => update("firstName", event.target.value)} placeholder="First name" /></Field>
              <div className="mt-6 grid gap-3 sm:grid-cols-2">
                {priorityOptions.map((option) => {
                  const selected = values.priorities.includes(option.value);
                  return (
                    <button key={option.value} type="button" aria-pressed={selected} onClick={() => update("priorities", selected ? values.priorities.filter((item) => item !== option.value) : [...values.priorities, option.value])} className={`rounded-2xl border p-4 text-left transition ${selected ? "border-sky-600 bg-sky-50 ring-1 ring-sky-600" : "border-slate-200 hover:border-slate-300"}`}>
                      <span className="block font-semibold text-[#020b24]">{option.label}</span>
                      <span className="mt-1 block text-sm text-slate-500">{option.helper}</span>
                    </button>
                  );
                })}
              </div>
            </SetupStep>
          )}

          {step === 2 && (
            <SetupStep heading={heading} title="What money do you have today?" description="Start with your main account balance. Enter 0 if it’s empty. You can add more accounts later.">
              <div className="grid gap-5 sm:grid-cols-2">
                <Field label="Main account name"><TextInput value={values.checkingName} onChange={(event) => update("checkingName", event.target.value)} /></Field>
                <Field label="Available balance"><MoneyTextInput value={values.checkingBalance} onChange={(raw) => update("checkingBalance", raw)} /></Field>
                <Field label="Savings balance (optional)" helper="Leave blank if you do not want to add savings yet."><MoneyTextInput value={values.savingsBalance} onChange={(raw) => update("savingsBalance", raw)} /></Field>
              </div>
            </SetupStep>
          )}

          {step === 3 && (
            <SetupStep heading={heading} title="What money do you expect next?" description="Add a reasonable estimate if you know it. You can leave these fields blank and update them in Plan.">
              <div className="grid gap-5 sm:grid-cols-2">
                <Field label="Source"><TextInput value={values.incomeSource} onChange={(event) => update("incomeSource", event.target.value)} placeholder="Job, scholarship, support…" /></Field>
                <Field label="Expected amount"><MoneyTextInput value={values.expectedIncome} onChange={(raw) => update("expectedIncome", raw)} /></Field>
                <Field label="Expected date"><TextInput type="date" value={values.nextIncomeDate} onChange={(event) => update("nextIncomeDate", event.target.value)} /></Field>
              </div>
            </SetupStep>
          )}

          {step === 4 && (
            <SetupStep heading={heading} title="What does your money need to cover?" description="Add bills and spending you can estimate today. You can fill in the rest in Plan.">
              <div className="rounded-2xl bg-slate-50 p-4">
                <h3 className="font-semibold text-[#020b24]">Housing</h3>
                <div className="mt-4 grid gap-5 sm:grid-cols-2">
                <Field label="Where do you live?"><SelectInput value={values.housingSituation} onChange={(event) => update("housingSituation", event.target.value as OnboardingValues["housingSituation"])}><option value="dorm">Campus dorm</option><option value="off-campus">Apartment or house</option><option value="with-family">With family</option><option value="other">Other</option></SelectInput></Field>
                <Field label={values.housingSituation === "dorm" ? "Monthly housing amount (if paid separately)" : "Monthly rent or housing"}><MoneyTextInput value={values.rent} onChange={(raw) => update("rent", raw)} /></Field>
                <Field label="Rent due day"><SelectInput value={values.rentDueDay} onChange={(event) => update("rentDueDay", event.target.value)}>{Array.from({ length: 31 }, (_, index) => <option key={index + 1} value={index + 1}>Day {index + 1}</option>)}</SelectInput></Field>
                <Field label="Are utilities included?"><SelectInput value={values.utilitiesIncluded} onChange={(event) => update("utilitiesIncluded", event.target.value)}><option value="yes">Yes, included</option><option value="no">No, I pay them</option><option value="some">Some are included</option></SelectInput></Field>
                {values.utilitiesIncluded !== "yes" && <Field label="Usual utilities per month" helper="Electricity, water, internet, or other shared utilities."><MoneyTextInput value={values.utilities} onChange={(raw) => update("utilities", raw)} /></Field>}
                </div>
              </div>

              <div className="mt-5 rounded-2xl bg-slate-50 p-4">
                <h3 className="font-semibold text-[#020b24]">Food</h3>
                <div className="mt-4 grid gap-5 sm:grid-cols-2">
                  <Field label="Do you have a meal plan?"><SelectInput value={values.mealPlanType} onChange={(event) => update("mealPlanType", event.target.value as OnboardingValues["mealPlanType"])}><option value="none">No meal plan</option><option value="declining-balance">Dining dollars / declining balance</option><option value="swipes">Fixed number of swipes</option><option value="unlimited">Unlimited plan</option></SelectInput></Field>
                  {values.mealPlanType !== "none" && <Field label="Meal-plan name"><TextInput value={values.mealPlanName} onChange={(event) => update("mealPlanName", event.target.value)} /></Field>}
                  {values.mealPlanType !== "none" && <Field label="Restricted balance available now" helper="This is food value, not spendable cash."><MoneyTextInput value={values.mealPlanBalance} onChange={(raw) => update("mealPlanBalance", raw)} /></Field>}
                  {values.mealPlanType !== "none" && <Field label="Semester cost (optional)"><MoneyTextInput value={values.mealPlanSemesterCost} onChange={(raw) => update("mealPlanSemesterCost", raw)} /></Field>}
                  {values.mealPlanType === "swipes" && <Field label="Swipes remaining"><TextInput inputMode="numeric" value={values.mealPlanSwipes} onChange={(event) => update("mealPlanSwipes", event.target.value)} placeholder="0" /></Field>}
                  <Field label="Groceries per week"><MoneyTextInput value={values.groceries} onChange={(raw) => update("groceries", raw)} /></Field>
                  <Field label="Dining out per week"><MoneyTextInput value={values.diningOut} onChange={(raw) => update("diningOut", raw)} /></Field>
                </div>
              </div>

              <div className="mt-5 grid gap-5 sm:grid-cols-2">
                <Field label="Transportation per week"><MoneyTextInput value={values.transportation} onChange={(raw) => update("transportation", raw)} /></Field>
                <Field label="Other flexible spending per week"><MoneyTextInput value={values.otherSpending} onChange={(raw) => update("otherSpending", raw)} /></Field>
                <Field label="Savings per month" helper="An amount you want the plan to protect before spending."><MoneyTextInput value={values.plannedSavings} onChange={(raw) => update("plannedSavings", raw)} /></Field>
                <Field label="Cash cushion" helper="Money you prefer to leave available."><MoneyTextInput value={values.safetyBuffer} onChange={(raw) => update("safetyBuffer", raw)} /></Field>
              </div>
            </SetupStep>
          )}

          {step === 5 && (
            <SetupStep heading={heading} title="Review your starting picture" description="Check your balances and estimates before opening Cash Control.">
              <div className="grid gap-3 sm:grid-cols-2">
                <ReviewGroup title="Starting cash" action="Edit balances" onEdit={() => goToStep(2, values)}>
                  <ReviewItem label={values.checkingName.trim() || "Main account"} value={formatCurrency(amount(values.checkingBalance))} />
                  {amount(values.savingsBalance) > 0 && <ReviewItem label="Protected savings" value={formatCurrency(amount(values.savingsBalance))} />}
                </ReviewGroup>
                <ReviewGroup title="Expected income" action="Edit income" onEdit={() => goToStep(3, values)}>
                  <ReviewItem label={values.incomeSource.trim() || "Amount"} value={summarizeAmounts([values.expectedIncome])} />
                  <ReviewItem label="Expected date" value={values.nextIncomeDate ? formatDate(values.nextIncomeDate) : "Not entered"} />
                </ReviewGroup>
                <ReviewGroup title="Spending and reserves" action="Edit spending" onEdit={() => goToStep(4, values)}>
                  <ReviewItem label="Housing and utilities per month" value={summarizeAmounts([values.rent, values.utilitiesIncluded === "yes" ? "" : values.utilities])} />
                  <ReviewItem label="Everyday spending per week" value={summarizeAmounts([values.groceries, values.diningOut, values.transportation, values.otherSpending])} />
                  {values.mealPlanType !== "none" && <ReviewItem label="Restricted meal-plan balance" value={formatCurrency(amount(values.mealPlanBalance))} />}
                  {amount(values.plannedSavings) > 0 && <ReviewItem label="Savings per month" value={formatCurrency(amount(values.plannedSavings))} />}
                  {amount(values.safetyBuffer) > 0 && <ReviewItem label="Cash cushion" value={formatCurrency(amount(values.safetyBuffer))} />}
                </ReviewGroup>
              </div>
              <details className="mt-5 rounded-2xl border border-slate-200 px-4" open={debtDetailsOpen} onToggle={(event) => setDebtDetailsOpen(event.currentTarget.open)}>
                <summary className="min-h-11 cursor-pointer py-3 font-semibold text-slate-950">Debt (optional)</summary>
                <div className="grid gap-4 pb-4 sm:grid-cols-2">
                  <Field label="Debt name"><TextInput value={values.debtName} onChange={(event) => update("debtName", event.target.value)} placeholder="Credit card or loan" /></Field>
                  <Field label="Amount owed"><MoneyTextInput value={values.debtBalance} onChange={(raw) => update("debtBalance", raw)} /></Field>
                  <Field label="Minimum payment"><MoneyTextInput value={values.minimumPayment} onChange={(raw) => update("minimumPayment", raw)} /></Field>
                  <Field label="Payment due day"><SelectInput value={values.debtDueDay} onChange={(event) => update("debtDueDay", event.target.value)}>{Array.from({ length: 31 }, (_, index) => <option key={index + 1} value={index + 1}>Day {index + 1}</option>)}</SelectInput></Field>
                </div>
              </details>
              <label className="mt-5 flex items-start gap-3 rounded-2xl border border-slate-200 p-4 text-sm text-slate-700">
                <input type="checkbox" className="mt-1 size-4 shrink-0 accent-sky-700" checked={values.essentialsReviewed}
                  onChange={(event) => update("essentialsReviewed", event.target.checked)} />
                <span>
                  <span className="block font-semibold text-slate-950">I’ve reviewed my essential spending and upcoming bills.</span>
                  <span className="mt-1 block">Leave this unchecked if you still have spending or bills to add. You can finish them in Plan when you’re ready to see safe-to-spend.</span>
                </span>
              </label>
            </SetupStep>
          )}

          {error && <p role="alert" className="mt-6 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{error}</p>}

          {step > 0 && (
            <div className="mt-8 flex items-center justify-between gap-3 border-t border-slate-100 pt-6">
              {beforeEdit ? <SecondaryButton type="button" className="min-h-11" onClick={() => {
                setValues(beforeEdit);
                goToStep(5);
              }}>Cancel edit</SecondaryButton> : <SecondaryButton type="button" className="min-h-11" onClick={() => goToStep(step - 1)}>Back</SecondaryButton>}
              {step < 5 ? <PrimaryButton type="button" className="min-h-11" onClick={next}>{beforeEdit ? "Return to review" : "Continue"}</PrimaryButton> : <PrimaryButton type="button" className="min-h-11" onClick={finish}>Confirm and open Cash Control</PrimaryButton>}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function SetupStep({ heading, title, description, children }: { heading: Ref<HTMLHeadingElement>; title: string; description: string; children: React.ReactNode }) {
  return <div><h2 ref={heading} tabIndex={-1} className="scroll-mt-24 text-2xl font-semibold tracking-tight text-[#020b24] outline-none sm:text-3xl">{title}</h2><p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">{description}</p><div className="mt-7">{children}</div></div>;
}

function ReviewGroup({ title, action, onEdit, children }: { title: string; action: string; onEdit: () => void; children: React.ReactNode }) {
  return (
    <section className="rounded-2xl bg-slate-50 p-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <h3 className="font-semibold text-slate-950">{title}</h3>
        <button type="button" className="min-h-11 text-sm font-semibold text-sky-800 underline underline-offset-4" onClick={onEdit}>{action}</button>
      </div>
      <dl className="mt-2 space-y-2">{children}</dl>
    </section>
  );
}

function ReviewItem({ label, value }: { label: string; value: string }) {
  return <div className="flex flex-wrap justify-between gap-x-3 text-sm"><dt className="wrap-anywhere text-slate-600">{label}</dt><dd className="wrap-anywhere font-semibold text-[#020b24]">{value}</dd></div>;
}
