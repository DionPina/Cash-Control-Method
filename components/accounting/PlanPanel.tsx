"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { EXPENSE_CATEGORIES, getLabel } from "@/lib/accounting/constants";
import { formatDate, formatMonth, startOfMonth, todayIso } from "@/lib/accounting/dates";
import { formatCurrency, parseNonNegativeAmount } from "@/lib/accounting/format";
import { createId } from "@/lib/accounting/id";
import { isBillMonth } from "@/lib/accounting/obligations";
import { budgetVariances, calculatePlanProgress, calculateSafeToSpend, planForMonth } from "@/lib/accounting/planning";
import { generatePeriodReport } from "@/lib/accounting/reports";
import type {
  AccountingData,
  BudgetCadence,
  ExpenseCategory,
  MonthlyPlan,
  Obligation,
  SavingsGoal,
  StudentProfile,
} from "@/lib/accounting/types";

import type { PlanFocus, PlanTarget } from "./planNavigation";
import {
  DangerButton,
  Field,
  MoneyTextInput,
  PrimaryButton,
  SecondaryButton,
  SectionCard,
  SectionHeading,
  SelectInput,
  TextInput,
} from "./ui";

const planCategories = EXPENSE_CATEGORIES.filter(
  (category) => !["interest", "uncategorized"].includes(category.value),
);
const coreCategoryValues: ExpenseCategory[] = [
  "rent-housing",
  "utilities",
  "phone-internet",
  "groceries",
  "dining-out",
  "gas-transportation",
  "textbooks-school-supplies",
  "entertainment",
];
const coreCategories = planCategories.filter((category) =>
  coreCategoryValues.includes(category.value),
);
const additionalCategories = planCategories.filter(
  (category) => !coreCategoryValues.includes(category.value),
);
const cadenceOptions: Array<{ value: BudgetCadence; label: string }> = [
  { value: "daily", label: "per day" },
  { value: "weekly", label: "per week" },
  { value: "monthly", label: "per month" },
  { value: "semester", label: "per semester" },
  { value: "one-time", label: "one time" },
];
const essentialEstimates = ["groceries", "gas-transportation", "utilities"] as const;

function focusPlanField(target: PlanTarget) {
  const element = document.getElementById(`plan-${target}`);
  if (!element) return;
  const disclosure = element.closest("details");
  if (disclosure) disclosure.open = true;
  element.focus({ preventScroll: true });
  element.scrollIntoView({ block: "center", behavior: "instant" });
}

export default function PlanPanel({
  data,
  focusRequest,
  onSavePlan,
  saveStatus,
  onSaveObligation,
  onDeleteObligation,
  onSaveGoal,
  onDeleteGoal,
}: {
  data: AccountingData;
  focusRequest: PlanFocus | null;
  onSavePlan: (plan: MonthlyPlan, profile: StudentProfile) => boolean;
  saveStatus: "saved" | "saving" | "unsaved";
  onSaveObligation: (obligation: Obligation) => boolean;
  onDeleteObligation: (id: string) => void;
  onSaveGoal: (goal: SavingsGoal) => boolean;
  onDeleteGoal: (id: string) => void;
}) {
  const today = todayIso();
  const month = today.slice(0, 7);
  const existingPlan = planForMonth(data, month);
  const [plan, setPlan] = useState(existingPlan);
  const [nextIncomeDate, setNextIncomeDate] = useState(data.profile?.nextIncomeDate ?? "");
  const [nextIncomeAmount, setNextIncomeAmount] = useState(data.profile?.nextIncomeAmount ?? 0);
  const [saveRequested, setSaveRequested] = useState(false);
  const [invalidAmounts, setInvalidAmounts] = useState<Record<string, boolean>>({});
  const lastFocus = useRef<PlanFocus | null>(null);
  const missingEstimate = essentialEstimates.find((category) => plan.categoryBudgets[category] === undefined);
  const essentialsTarget = missingEstimate ? `estimate-${missingEstimate}` as const : "confirm";
  useEffect(() => {
    if (!focusRequest || focusRequest === lastFocus.current) return;
    lastFocus.current = focusRequest;
    focusPlanField(focusRequest.target === "essentials" ? essentialsTarget : focusRequest.target);
  }, [focusRequest, essentialsTarget]);
  const monthly = useMemo(
    () => generatePeriodReport(data, startOfMonth(today), today),
    [data, today],
  );
  const variances = budgetVariances(plan, monthly);
  const progress = calculatePlanProgress(data, today, plan);
  const safe = calculateSafeToSpend(data, today);
  const totalResources = progress.totalCash - progress.protectedCash + progress.expectedIncomeRemaining;
  const remainingUses = progress.plannedExpensesRemaining + progress.uncoveredRequiredPayments +
    progress.debtPaymentRemaining + progress.savingsRemaining + progress.safetyBuffer;
  const unassigned = progress.availableAfterPlan;

  const updateMoney = (field: string, raw: string, apply: (amount: number) => void) => {
    const amount = parseNonNegativeAmount(raw);
    setInvalidAmounts((current) => ({ ...current, [field]: amount === null }));
    if (amount !== null) apply(amount);
    setSaveRequested(false);
  };

  const updateAmount = (field: keyof Pick<MonthlyPlan, "expectedIncome" | "plannedDebtPayment" | "plannedSavings" | "safetyBuffer">, raw: string) => updateMoney(field, raw, (amount) => {
    setPlan((current) => ({ ...current, [field]: amount }));
  });

  const updateCategory = (category: ExpenseCategory, raw: string) => updateMoney(category, raw, (amount) => {
    setPlan((current) => ({
      ...current,
      categoryBudgets: {
        ...current.categoryBudgets,
        [category]: amount,
      },
    }));
  });

  const updateCadence = (category: ExpenseCategory, cadence: BudgetCadence) => {
    setPlan((current) => ({
      ...current,
      categoryBudgetCadences: { ...current.categoryBudgetCadences, [category]: cadence },
    }));
    setSaveRequested(false);
  };

  return (
    <div className="space-y-6">
      <SectionHeading
        eyebrow="Your plan"
        title={`Give your money a purpose for ${formatMonth(`${month}-01`)}`}
        description="Plan once, then let recorded transactions update your progress automatically. You can adjust future choices without changing what actually happened."
      />

      <div className="flex flex-wrap gap-2" aria-label="Jump to plan fields" role="group">
        <SecondaryButton type="button" className="min-h-11" onClick={() => focusPlanField("add-bill")}>Add a bill</SecondaryButton>
        <SecondaryButton type="button" className="min-h-11" onClick={() => focusPlanField(essentialsTarget)}>
          {missingEstimate ? `Estimate ${getLabel(EXPENSE_CATEGORIES, missingEstimate).toLowerCase()}` : "Confirm essentials"}
        </SecondaryButton>
        <SecondaryButton type="button" className="min-h-11" onClick={() => focusPlanField("income-date")}>Set next income date</SecondaryButton>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <PlanMetric label="Unprotected cash + expected" value={totalResources} />
        <PlanMetric label="Expenses still planned" value={progress.plannedExpensesRemaining + progress.uncoveredRequiredPayments} />
        <PlanMetric label="Savings and debt left" value={progress.savingsRemaining + progress.debtPaymentRemaining} />
        <PlanMetric label={unassigned >= 0 ? "Left to plan" : "Plan needs attention"} value={Math.abs(unassigned)} warning={unassigned < 0} />
      </div>

      <p className="rounded-2xl bg-sky-50 px-4 py-3 text-sm text-slate-700">
        Remaining uses total {formatCurrency(remainingUses)}. Required payments and goal contributions only add to this amount when your category or savings plan does not already cover them.
      </p>

      <SectionCard tone="navy">
        <p className="text-[0.7rem] font-semibold uppercase tracking-[0.2em] text-sky-300">Near-term guardrail</p>
        <h3 id="plan-guardrail" tabIndex={-1} className="mt-1 text-xl font-semibold text-white md:text-2xl">{safe.isCalculated ? `Safe to spend through ${formatDate(safe.horizonDate)}` : "Safe to spend: Not yet calculated"}</h3>
        <p className="mt-1 text-sm text-slate-300">{safe.isCalculated
          ? (safe.usesNextIncomeDate ? "Uses your plan through your next expected income date." : "No future income date is saved, so this uses the end of the month.")
          : safe.incompleteReason}</p>
        <p className={`mt-5 text-4xl font-semibold ${safe.isCalculated && safe.safeToSpend < 0 ? "text-amber-300" : "text-white"}`}>{safe.isCalculated ? formatCurrency(safe.safeToSpend) : formatCurrency(safe.cashNow)}</p>
        {!safe.isCalculated && <p className="mt-1 text-xs font-semibold uppercase tracking-wide text-slate-300">Cash available</p>}
        <div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <GuardrailItem label="Cash now" value={safe.cashNow} />
          <GuardrailItem label="Protected account balances" value={safe.accountProtectedBalance} subtract />
          <GuardrailItem label="Goals held elsewhere" value={safe.goalReserveOutsideProtected} subtract />
          <GuardrailItem label="Card-payment reserve" value={safe.cardPaymentReserve} subtract />
          <GuardrailItem label="Existing-debt payments" value={safe.existingDebtPaymentReserve} subtract />
          <GuardrailItem label="Upcoming obligations" value={safe.upcomingRequiredPayments} subtract />
          <GuardrailItem label="Other planned needs" value={safe.plannedNeedsRemaining} subtract />
          <GuardrailItem label="Pending cash out" value={safe.pendingCashOutflows} subtract />
          <GuardrailItem label="Savings left" value={safe.savingsRemaining} subtract />
          <GuardrailItem label="Cash cushion" value={safe.safetyBuffer} subtract />
        </div>
        <p className="mt-4 text-xs leading-5 text-slate-300">Goals reserve {formatCurrency(safe.goalReservedBalance)} in their assigned accounts. A goal inside a protected account is included once; {formatCurrency(safe.goalReserveOutsideProtected)} held in everyday accounts is protected in addition. Card purchases reserve cash until their principal is paid. {safe.reserveFundingShortfall > 0 ? `Recorded reserves exceed available unprotected cash by ${formatCurrency(safe.reserveFundingShortfall)}.` : "Recorded reserves are currently funded."}</p>
        <p className="mt-2 text-xs leading-5 text-slate-300">The horizon includes recorded obligations, planned needs, pending cash activity, reserves, savings, and cushion through {formatDate(safe.horizonDate)}. It excludes unrecorded purchases or bills and does not guarantee affordability after that date.</p>
      </SectionCard>

      <SectionCard>
        <SectionHeading eyebrow="Master plan" title="Your monthly plan" description="These connected amounts form one plan. Changing a category updates the total immediately." />
        <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Money expected"><MoneyInput value={plan.expectedIncome} onChange={(value) => updateAmount("expectedIncome", value)} /></Field>
          <Field label="Existing-debt repayment plan" helper="For balances you already owed or borrowed. New card purchases are reserved separately."><MoneyInput value={plan.plannedDebtPayment} onChange={(value) => updateAmount("plannedDebtPayment", value)} /></Field>
          <Field label="Planned savings" helper={`${formatCurrency(progress.savingsContributed)} transferred to savings so far. Goal contributions are covered without being counted twice.`}><MoneyInput value={plan.plannedSavings} onChange={(value) => updateAmount("plannedSavings", value)} /></Field>
          <Field label="Cash cushion" helper="Money you prefer to leave available."><MoneyInput value={plan.safetyBuffer} onChange={(value) => updateAmount("safetyBuffer", value)} /></Field>
        </div>

        <div className="mt-6 grid gap-5 border-t border-[#decfb0] pt-6 sm:grid-cols-2">
          <Field label="Next expected income date" helper="This sets the horizon for the safe-to-spend guardrail."><TextInput id="plan-income-date" type="date" value={nextIncomeDate} onChange={(event) => { setNextIncomeDate(event.target.value); setSaveRequested(false); }} /></Field>
          <Field label="Next expected income amount" helper="For context only; safe-to-spend does not count it before it arrives."><MoneyInput value={nextIncomeAmount} onChange={(value) => updateMoney("nextIncomeAmount", value, setNextIncomeAmount)} /></Field>
        </div>

        <div className="mt-8">
          <h3 className="font-semibold text-[#020b24]">Spending categories</h3>
          <p className="mt-1 text-sm text-slate-600">Use the frequency that is easiest to estimate. Weekly amounts stay weekly here and are converted only when a monthly total needs them.</p>
          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {coreCategories.map((category) => (
              <BudgetField key={category.value} category={category.value} label={category.label} value={plan.categoryBudgets[category.value] ?? 0} cadence={plan.categoryBudgetCadences?.[category.value] ?? "monthly"} onAmount={(value) => updateCategory(category.value, value)} onCadence={(value) => updateCadence(category.value, value)} />
            ))}
          </div>
          <details className="mt-5 rounded-2xl border border-[#decfb0] bg-white p-4">
            <summary className="cursor-pointer text-sm font-semibold text-[#020b24]">Add more spending categories</summary>
            <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {additionalCategories.map((category) => (
                <BudgetField key={category.value} category={category.value} label={category.label} value={plan.categoryBudgets[category.value] ?? 0} cadence={plan.categoryBudgetCadences?.[category.value] ?? "monthly"} onAmount={(value) => updateCategory(category.value, value)} onCadence={(value) => updateCadence(category.value, value)} />
              ))}
            </div>
          </details>
        </div>

        <div className="mt-8 flex flex-wrap items-center gap-3 border-t border-[#decfb0] pt-6">
          <label className="flex w-full items-start gap-2 text-sm text-slate-700">
            <input id="plan-confirm" type="checkbox" className="mt-0.5 h-4 w-4" checked={plan.essentialsReviewed ?? false} onChange={(event) => {
              const essentialsReviewed = event.target.checked;
              setPlan((current) => ({ ...current, essentialsReviewed }));
              setSaveRequested(false);
            }} />
            I reviewed this month’s essential spending and bills and confirmed what I need to reserve.
          </label>
          <PrimaryButton type="button" disabled={Object.values(invalidAmounts).some(Boolean)} onClick={() => {
            setSaveRequested(onSavePlan(plan, {
              ...(data.profile ?? { onboardingComplete: true, priorities: [] }),
              guardrailReady: true,
              nextIncomeDate: nextIncomeDate || undefined,
              nextIncomeAmount: nextIncomeAmount || undefined,
            }));
          }}>Save my plan</PrimaryButton>
          {saveRequested && <span role="status" className="text-sm font-medium text-slate-700">
            {saveStatus === "saved" ? "Plan saved." : saveStatus === "saving" ? "Saving plan…" : "Plan changes are only in this tab."}
          </span>}
          <span className={`ml-auto text-sm font-semibold ${unassigned < 0 ? "text-amber-800" : "text-slate-600"}`}>
            {unassigned >= 0 ? `${formatCurrency(unassigned)} left to assign` : `${formatCurrency(Math.abs(unassigned))} more planned than expected`}
          </span>
        </div>
      </SectionCard>

      <SectionCard>
        <SectionHeading eyebrow="Plan versus actual" title="How the plan is going" description="Purchases count when they happen, including purchases made with a credit card." />
        {variances.length === 0 ? (
          <p className="mt-5 rounded-2xl bg-white p-5 text-sm text-slate-600">Add category amounts above to begin comparing your plan with recorded spending.</p>
        ) : (
          <div className="mt-5 space-y-3">
            {variances.map((item) => {
              const width = item.planned > 0 ? Math.min(100, (item.actual / item.planned) * 100) : item.actual > 0 ? 100 : 0;
              return (
                <div key={item.category} className="rounded-2xl border border-[#decfb0] bg-white p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                    {planCategories.some((category) => category.value === item.category) ? (
                      <button type="button" className="min-h-11 font-medium text-sky-800 underline underline-offset-4"
                        aria-label={`Adjust ${getLabel(EXPENSE_CATEGORIES, item.category)} estimate`}
                        onClick={() => focusPlanField(`estimate-${item.category}`)}>{getLabel(EXPENSE_CATEGORIES, item.category)}</button>
                    ) : <span className="font-medium text-[#020b24]">{getLabel(EXPENSE_CATEGORIES, item.category)}</span>}
                    <span className={item.remaining < 0 ? "font-semibold text-amber-800" : "text-slate-600"}>
                      {formatCurrency(item.actual)} of {formatCurrency(item.planned)} · {item.remaining >= 0 ? `${formatCurrency(item.remaining)} remaining` : `${formatCurrency(Math.abs(item.remaining))} more than planned`}
                    </span>
                  </div>
                  <div className="mt-2 h-2 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${item.remaining < 0 ? "bg-amber-500" : "bg-sky-600"}`} style={{ width: `${width}%` }} /></div>
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>

      <div className="grid gap-6 xl:grid-cols-2">
        <ObligationsCard obligations={data.obligations ?? []} transactions={data.transactions} onSave={onSaveObligation} onDelete={onDeleteObligation} />
        <GoalsCard goals={data.goals ?? []} accounts={data.assetAccounts} onSave={onSaveGoal} onDelete={onDeleteGoal} />
      </div>
    </div>
  );
}

function MoneyInput({ id, value, onChange }: { id?: string; value: number; onChange: (value: string) => void }) {
  const [raw, setRaw] = useState(value ? String(value) : "");
  return <MoneyTextInput id={id} value={raw} onChange={(next) => { setRaw(next); onChange(next); }} />;
}


function BudgetField({ category, label, value, cadence, onAmount, onCadence }: { category: ExpenseCategory; label: string; value: number; cadence: BudgetCadence; onAmount: (value: string) => void; onCadence: (value: BudgetCadence) => void }) {
  return <div><Field label={label}><MoneyInput id={`plan-estimate-${category}`} value={value} onChange={onAmount} /></Field><SelectInput aria-label={`${label} frequency`} className="mt-2" value={cadence} onChange={(event) => onCadence(event.target.value as BudgetCadence)}>{cadenceOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</SelectInput></div>;
}

function PlanMetric({ label, value, warning = false }: { label: string; value: number; warning?: boolean }) {
  return <div className={`rounded-2xl border bg-white p-4 shadow-sm ${warning ? "border-amber-300" : "border-slate-200"}`}><p className="text-sm text-slate-500">{label}</p><p className={`mt-1 text-2xl font-semibold ${warning ? "text-amber-800" : "text-[#020b24]"}`}>{formatCurrency(value)}</p></div>;
}

function GuardrailItem({ label, value, subtract = false }: { label: string; value: number; subtract?: boolean }) {
  return <div className="rounded-2xl bg-white/10 p-3"><p className="text-xs text-slate-300">{subtract ? "− " : ""}{label}</p><p className="mt-1 font-semibold text-white">{formatCurrency(value)}</p></div>;
}

function ObligationsCard({ obligations, transactions, onSave, onDelete }: {
  obligations: Obligation[];
  transactions: AccountingData["transactions"];
  onSave: (item: Obligation) => boolean;
  onDelete: (id: string) => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const earliestMatchedMonth = editingId ? transactions.reduce<string | undefined>((earliest, entry) => {
    if (entry.type !== "expense" || entry.billPayment?.obligationId !== editingId) return earliest;
    const month = entry.billPayment.month;
    return !earliest || month < earliest ? month : earliest;
  }, undefined) : undefined;

  return (
    <SectionCard>
      <SectionHeading eyebrow="Coming up" title="Bills and required payments" description="When recording a purchase, open Purchase details to match it to a bill and billing month." />
      <div className="mt-5 space-y-2">
        {obligations.map((item) => (
          <div key={item.id} id={`plan-bill-${item.id}`} tabIndex={-1} role="group" aria-label={item.name}
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 text-sm focus:outline-2 focus:outline-sky-600">
            <div>
              <p className="font-medium text-[#020b24]">{item.name}</p>
              <p className="text-xs text-slate-500">Day {item.dueDay} · {getLabel(EXPENSE_CATEGORIES, item.category)}{item.firstMonth ? ` · Starts ${item.firstMonth}` : ""}</p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold">{formatCurrency(item.amount)}</span>
              <SecondaryButton type="button" disabled={Boolean(editingId)} onClick={() => setEditingId(item.id)}>Edit bill</SecondaryButton>
              <DangerButton type="button" className="!px-3 !py-1.5" disabled={editingId === item.id} onClick={() => {
                if (window.confirm(`Stop tracking ${item.name}? Transactions will stay in the ledger and their bill links will be removed.`)) onDelete(item.id);
              }}>Remove</DangerButton>
            </div>
            {editingId === item.id && (
              <BillForm item={item} earliestMatchedMonth={earliestMatchedMonth} onSave={onSave} onClose={() => {
                setEditingId(null);
                focusPlanField(`bill-${item.id}`);
              }} />
            )}
          </div>
        ))}
      </div>
      <BillForm onSave={onSave} />
    </SectionCard>
  );
}

function BillForm({ item, earliestMatchedMonth, onSave, onClose }: {
  item?: Obligation;
  earliestMatchedMonth?: string;
  onSave: (item: Obligation) => boolean;
  onClose?: () => void;
}) {
  const [name, setName] = useState(item?.name ?? "");
  const [amount, setAmount] = useState(item ? String(item.amount) : "");
  const [dueDay, setDueDay] = useState(String(item?.dueDay ?? 1));
  const [firstMonth, setFirstMonth] = useState(item?.firstMonth ?? todayIso().slice(0, 7));
  const [category, setCategory] = useState<ExpenseCategory>(item?.category ?? "rent-housing");
  const nameInput = useRef<HTMLInputElement>(null);
  const parsed = parseNonNegativeAmount(amount);
  const skipsPayment = Boolean(earliestMatchedMonth && firstMonth > earliestMatchedMonth);
  const canSave = Boolean(parsed && name.trim() && isBillMonth(firstMonth) && !skipsPayment);

  useEffect(() => {
    if (item) nameInput.current?.focus();
  }, [item]);

  return (
    <form aria-label={item ? `Edit ${item.name}` : "Add bill"} noValidate
      className={item ? "w-full space-y-3 border-t border-slate-200 pt-3" : "mt-5 space-y-4"}
      onSubmit={(event) => {
        event.preventDefault();
        if (!canSave || !parsed) return;
        if (!onSave({ id: item?.id ?? createId("obligation"), name: name.trim(), amount: parsed, dueDay: Number(dueDay), category, firstMonth })) return;
        if (onClose) onClose();
        else { setName(""); setAmount(""); }
      }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Payment name"><TextInput ref={nameInput} id={item ? undefined : "plan-add-bill"} value={name} onChange={(event) => setName(event.target.value)} placeholder="Phone bill" /></Field>
        {earliestMatchedMonth ? (
          <p className="text-sm text-slate-600 sm:col-span-2">Matched payments keep the tracked amount, due day, and category for this bill.</p>
        ) : <>
          <Field label="Amount" helper={item ? "Applies to all tracked months for this bill." : undefined}><MoneyTextInput value={amount} onChange={setAmount} /></Field>
          <Field label="Due day"><SelectInput value={dueDay} onChange={(event) => setDueDay(event.target.value)}>{Array.from({ length: 31 }, (_, index) => <option key={index + 1} value={index + 1}>Day {index + 1}</option>)}</SelectInput></Field>
          <Field label="Category">
            <SelectInput value={category} onChange={(event) => setCategory(event.target.value as ExpenseCategory)}>
              {EXPENSE_CATEGORIES.filter((option) => planCategories.includes(option) || option.value === category).map((option) =>
                <option key={option.value} value={option.value}>{option.label}</option>)}
            </SelectInput>
          </Field>
        </>}
        <Field label="First billing month" helper={item ? "Earlier months count as unpaid until you match their payments." : "Choose the first month you want to track for this bill."}>
          <TextInput type="month" max={earliestMatchedMonth} aria-invalid={skipsPayment || undefined} value={firstMonth} onChange={(event) => setFirstMonth(event.target.value)} />
        </Field>
      </div>
      {skipsPayment && <p role="alert" className="text-sm text-rose-800">Choose a start month that includes the earliest matched payment, {formatMonth(`${earliestMatchedMonth}-01`)}.</p>}
      <div className="flex flex-wrap gap-2">
        <PrimaryButton type="submit" className="min-h-11" disabled={!canSave}>{item ? "Save bill" : "Add payment"}</PrimaryButton>
        {onClose && <SecondaryButton type="button" className="min-h-11" onClick={onClose}>Cancel</SecondaryButton>}
      </div>
    </form>
  );
}

function GoalsCard({ goals, accounts, onSave, onDelete }: { goals: SavingsGoal[]; accounts: AccountingData["assetAccounts"]; onSave: (item: SavingsGoal) => boolean; onDelete: (id: string) => void }) {
  const [editingGoal, setEditingGoal] = useState<SavingsGoal | null>(null);
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [current, setCurrent] = useState("");
  const [contribution, setContribution] = useState("");
  const [targetDate, setTargetDate] = useState("");
  const [assetAccountId, setAssetAccountId] = useState(accounts.find((account) => account.type === "savings")?.id ?? accounts[0]?.id ?? "");
  const targetAmount = parseNonNegativeAmount(target);
  const currentAmount = parseNonNegativeAmount(current);
  const monthlyContribution = parseNonNegativeAmount(contribution);
  const reset = () => {
    setEditingGoal(null);
    setName("");
    setTarget("");
    setCurrent("");
    setContribution("");
    setTargetDate("");
  };

  return (
    <SectionCard>
      <SectionHeading eyebrow="Goals" title="Save for something meaningful" description="Goal money stays part of your cash until the purchase happens; assigning it here helps protect its purpose." />
      <div className="mt-5 space-y-3">
        {goals.map((goal) => { const progress = goal.targetAmount > 0 ? Math.min(100, (goal.currentAmount / goal.targetAmount) * 100) : 0; const accountName = accounts.find((account) => account.id === goal.assetAccountId)?.name ?? "Account not assigned"; return <div key={goal.id} className="rounded-2xl bg-white p-4"><div className="flex items-start justify-between gap-3"><div><p className="font-semibold text-[#020b24]">{goal.name}</p><p className="mt-0.5 text-xs text-slate-500">{formatCurrency(goal.currentAmount)} of {formatCurrency(goal.targetAmount)} · {formatCurrency(goal.monthlyContribution)}/month · held in {accountName}</p></div><div className="flex gap-2"><SecondaryButton type="button" className="!px-3 !py-1.5" onClick={() => { setEditingGoal(goal); setName(goal.name); setTarget(String(goal.targetAmount)); setCurrent(String(goal.currentAmount)); setContribution(String(goal.monthlyContribution)); setTargetDate(goal.targetDate ?? ""); setAssetAccountId(goal.assetAccountId ?? accounts[0]?.id ?? ""); }}>Update</SecondaryButton><DangerButton type="button" className="!px-3 !py-1.5" onClick={() => onDelete(goal.id)}>Remove</DangerButton></div></div><div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-emerald-500" style={{ width: `${progress}%` }} /></div></div>; })}
      </div>
      <div className="mt-5 grid gap-3 sm:grid-cols-2">
        <Field label="Goal"><TextInput value={name} onChange={(event) => setName(event.target.value)} placeholder="Laptop" /></Field>
        <Field label="Target amount"><MoneyTextInput value={target} onChange={setTarget} /></Field>
        <Field label="Already set aside"><MoneyTextInput value={current} onChange={setCurrent} /></Field>
        <Field label="Monthly contribution"><MoneyTextInput value={contribution} onChange={setContribution} /></Field>
        <Field label="Target date (optional)"><TextInput type="date" value={targetDate} onChange={(event) => setTargetDate(event.target.value)} /></Field>
        <Field label="Account holding this goal"><SelectInput value={assetAccountId} onChange={(event) => setAssetAccountId(event.target.value)}><option value="">Select a cash account</option>{accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</SelectInput></Field>
      </div>
      <div className="mt-4 flex gap-2">
        <PrimaryButton type="button" disabled={!name.trim() || !targetAmount || currentAmount === null || monthlyContribution === null || !assetAccountId} onClick={() => {
          if (!targetAmount || currentAmount === null || monthlyContribution === null) return;
          if (onSave({ id: editingGoal?.id ?? createId("goal"), name: name.trim(), targetAmount, currentAmount, monthlyContribution, targetDate: targetDate || undefined, assetAccountId })) reset();
        }}>{editingGoal ? "Save goal" : "Add goal"}</PrimaryButton>
        {editingGoal && <SecondaryButton type="button" onClick={reset}>Cancel</SecondaryButton>}
      </div>
    </SectionCard>
  );
}
