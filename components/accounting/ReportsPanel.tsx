"use client";

import { useMemo, useState } from "react";

import { EXPENSE_CATEGORIES, getLabel } from "@/lib/accounting/constants";
import { addDays, formatDate, formatMonth, isValidIsoDate, shiftMonth, startOfWeek, todayIso } from "@/lib/accounting/dates";
import { accountNameForTransaction } from "@/lib/accounting/engine";
import { formatCurrency, formatSignedCurrency, toCents } from "@/lib/accounting/format";
import { isBillMonth } from "@/lib/accounting/obligations";
import { budgetAmountForWeek, budgetVariances, planForMonth } from "@/lib/accounting/planning";
import { comparePreviousMonth, generateMonthlyReport, generatePeriodReport, generateWeeklyReport, groupIncomeAndFunding } from "@/lib/accounting/reports";
import { reviewTotals } from "@/lib/accounting/reviewSnapshots";
import { transactionTypeLabel, type TransactionScope } from "@/lib/accounting/transactionSearch";
import type { AccountingData, ExpenseBreakdownItem, PeriodReport, ReviewSnapshot } from "@/lib/accounting/types";

import type { PlanTarget } from "./planNavigation";
import ReviewCompletion from "./ReviewCompletion";
import { EmptyState, SecondaryButton, SectionCard, SectionHeading, TextInput } from "./ui";
import WeeklyPayday from "./WeeklyPayday";

export type ReportView = "daily" | "weekly" | "monthly";

type ShowTransactions = (scope: TransactionScope, startDate: string, endDate: string) => void;

export default function ReportsPanel({ data, view, onViewChange, onShowTransactions, onOpenPlan, onOpenAccounts, onCompleteReview, saveStatus }: {
  data: AccountingData;
  view: ReportView;
  onViewChange: (view: ReportView) => void;
  onShowTransactions: ShowTransactions;
  onOpenPlan: (target: PlanTarget) => void;
  onOpenAccounts: () => void;
  onCompleteReview: (period: ReviewSnapshot["period"], date: string) => boolean;
  saveStatus: "saving" | "saved" | "unsaved";
}) {
  const today = todayIso();
  const [dayDate, setDayDate] = useState(today);
  const [weekDate, setWeekDate] = useState(today);
  const [monthDate, setMonthDate] = useState(today.slice(0, 7));
  const weekly = useMemo(() => generateWeeklyReport(data, weekDate), [data, weekDate]);
  const daily = useMemo(() => generatePeriodReport(data, dayDate, dayDate), [data, dayDate]);
  const monthly = useMemo(() => generateMonthlyReport(data, `${monthDate}-01`), [data, monthDate]);
  const completionReport = view === "weekly" ? weekly : monthly;
  const snapshot = view !== "daily" ? data.reviewSnapshots?.find((item) =>
    item.period === view && item.startDate === completionReport.startDate) : undefined;

  return (
    <div className="space-y-6">
      <SectionHeading title={view === "daily" ? "Daily review" : view === "weekly" ? "Weekly review" : "Monthly review"} />
      <div className="inline-flex rounded-full border border-slate-200 bg-white p-1" role="group" aria-label="Review period">
        {(["daily", "weekly", "monthly"] as ReportView[]).map((option) => <button key={option} type="button" aria-pressed={view === option} onClick={() => onViewChange(option)} className={`min-h-11 rounded-full px-4 py-2 text-sm font-semibold transition ${view === option ? "bg-[#020b24] text-white" : "text-slate-600 hover:text-[#020b24]"}`}>{option === "daily" ? "Daily" : option === "weekly" ? "Weekly" : "Monthly"}</button>)}
      </div>
      {view === "daily"
        ? <DailyReview data={data} report={daily} date={dayDate} onDate={(value) => {
          if (isValidIsoDate(value)) setDayDate(value);
        }} onShowTransactions={onShowTransactions} />
        : view === "weekly"
          ? <WeeklyReview data={data} report={weekly} today={today} weekDate={weekDate} onDate={(value) => {
            if (isValidIsoDate(value)) setWeekDate(value);
          }} onShowTransactions={onShowTransactions} onOpenPlan={onOpenPlan} onOpenAccounts={onOpenAccounts} />
          : <MonthlyReview data={data} report={monthly} month={monthDate} onMonth={(value) => {
            if (isBillMonth(value)) setMonthDate(value);
          }} today={today} onOpenPlan={onOpenPlan} />}
      {view !== "daily" && <ReviewCompletion period={view} today={today} startDate={completionReport.startDate} endDate={completionReport.endDate}
        snapshot={snapshot} currentTotals={snapshot ? reviewTotals(completionReport, data.transactions) : undefined}
        onComplete={() => onCompleteReview(view, completionReport.startDate)} saveStatus={saveStatus} />}
    </div>
  );
}

function DailyReview({ data, report, date, onDate, onShowTransactions }: { data: AccountingData; report: PeriodReport; date: string; onDate: (value: string) => void; onShowTransactions: ShowTransactions }) {
  const pending = data.transactions.filter((item) => item.status === "pending" && item.date === date);
  const plan = planForMonth(data, date.slice(0, 7));
  const week = generateWeeklyReport(data, date);
  const groceries = week.expenseBreakdown.find((item) => item.category === "groceries")?.amount ?? 0;
  const dining = week.expenseBreakdown.find((item) => item.category === "dining-out")?.amount ?? 0;
  const groceryPlan = budgetAmountForWeek(plan.categoryBudgets.groceries ?? 0, plan.categoryBudgetCadences?.groceries);
  const diningPlan = budgetAmountForWeek(plan.categoryBudgets["dining-out"] ?? 0, plan.categoryBudgetCadences?.["dining-out"]);
  const top = report.expenseBreakdown[0];
  const summary = report.transactions.length === 0 ? "Nothing posted today yet. Record purchases as they happen to keep this view useful." : `You spent ${formatCurrency(report.totalExpensesIncurred)} today${top ? `, led by ${getLabel(EXPENSE_CATEGORIES, top.category)}` : ""}.`;
  return <div className="space-y-6">
    <PeriodNavigator title={formatDate(date)} input={<TextInput aria-label="Choose a day" type="date" value={date} onChange={(event) => onDate(event.target.value)} />} onPrevious={() => onDate(addDays(date, -1))} onNext={() => onDate(addDays(date, 1))} />
    <section className="rounded-[2rem] bg-[#020b24] p-6 text-white sm:p-8"><p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-300">Today in one sentence</p><h3 className="mt-3 max-w-3xl text-2xl font-semibold leading-snug sm:text-3xl">{summary}</h3></section>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"><Metric label="Spent today" value={report.totalExpensesIncurred} /><Metric label="Cash used today" value={report.cashExpensesPaid + report.debtPayments + report.mealPlanFundingCash} /><Metric label="External cash received" value={report.incomeFunding + report.borrowedFunds + report.purchaseReturnsReceived} /><Metric label="Pending today" value={pending.length} count /></div>
    <PurchaseReturnsSummary report={report} />
    <div className="grid gap-6 lg:grid-cols-2"><SectionCard><SectionHeading eyebrow="Weekly pace" title="Food spending that moves quickly" /><div className="mt-5 space-y-3"><PaceRow label="Groceries" actual={groceries} planned={groceryPlan} /><PaceRow label="Dining out" actual={dining} planned={diningPlan} /></div></SectionCard><SectionCard><SectionHeading eyebrow="Today’s detail" title="What needs attention" />{report.transactions.length === 0 && pending.length === 0 ? <div className="mt-5"><EmptyState title="Nothing to review" description="Today’s posted and pending activity will appear here." /></div> : <ul className="mt-5 space-y-2"><li className="rounded-xl bg-white px-4 py-3 text-sm text-slate-700">{report.transactions.length} posted entr{report.transactions.length === 1 ? "y" : "ies"}</li><li className="rounded-xl bg-white px-4 py-3 text-sm text-slate-700">{pending.length} pending item{pending.length === 1 ? "" : "s"}</li><li className="rounded-xl bg-white px-4 py-3 text-sm text-slate-700">{report.uncategorizedCount} needing a category</li></ul>}</SectionCard></div>
    <ActivityDetails data={data} report={report} />
    <ReviewLinks report={report} pending={pending.length} onShowTransactions={onShowTransactions} />
  </div>;
}

function PaceRow({ label, actual, planned }: { label: string; actual: number; planned: number }) { const remaining = planned - actual; return <div className="rounded-xl bg-white px-4 py-3"><div className="flex items-center justify-between gap-4"><span className="text-sm text-slate-600">{label}</span><span className="font-semibold text-[#020b24]">{formatCurrency(actual)}{planned > 0 ? ` of ${formatCurrency(planned)}` : ""}</span></div><p className={`mt-1 text-xs ${remaining < 0 ? "text-amber-800" : "text-slate-500"}`}>{planned > 0 ? remaining >= 0 ? `${formatCurrency(remaining)} remaining this week` : `${formatCurrency(Math.abs(remaining))} over this week` : "No weekly amount planned"}</p></div>; }

function WeeklyReview({ data, report, today, weekDate, onDate, onShowTransactions, onOpenPlan, onOpenAccounts }: {
  data: AccountingData;
  report: PeriodReport;
  today: string;
  weekDate: string;
  onDate: (value: string) => void;
  onShowTransactions: ShowTransactions;
  onOpenPlan: (target: PlanTarget) => void;
  onOpenAccounts: () => void;
}) {
  const start = startOfWeek(weekDate);
  const pending = data.transactions.filter((item) => item.status === "pending" && item.date >= report.startDate && item.date <= report.endDate).length;
  const isCurrentWeek = today >= report.startDate && today <= report.endDate;
  const earlierPending = isCurrentWeek
    ? data.transactions.filter((item) => item.status === "pending" && item.date < report.startDate).length
    : 0;
  const reviewEarlierPending = () => onShowTransactions("pending", "", addDays(report.startDate, -1));
  const daily = Array.from({ length: 7 }, (_, index) => {
    const date = addDays(report.startDate, index);
    const amount = report.transactions.reduce((sum, transaction) => sum + (transaction.type === "expense" && transaction.date === date ? transaction.amount : transaction.type === "debt-payment" && transaction.date === date ? transaction.interestAmount : 0), 0);
    return { date, amount };
  });
  const maxDaily = Math.max(1, ...daily.map((item) => item.amount));
  const largest = report.expenseBreakdown[0];
  const cashSummary = report.netCashChange === 0 ? "Cash stayed the same."
    : `Cash ${report.netCashChange > 0 ? "increased" : "decreased"} by ${formatCurrency(Math.abs(report.netCashChange))}.`;
  const summary = report.transactions.length === 0
    ? "There is no posted activity for this week yet."
    : `You spent ${formatCurrency(report.totalExpensesIncurred)}. ${largest ? `${getLabel(EXPENSE_CATEGORIES, largest.category)} was your largest spending category. ` : ""}${cashSummary}`;

  return <div className="space-y-6">
    {isCurrentWeek && (
      <WeeklyPayday data={data} today={today} onOpenPlan={onOpenPlan} onOpenAccounts={onOpenAccounts}
        reviewPending={earlierPending > 0 ? reviewEarlierPending : pending > 0 ? () => onShowTransactions("pending", report.startDate, report.endDate) : undefined}
        reviewUncategorized={report.uncategorizedCount > 0 ? () => onShowTransactions("uncategorized", report.startDate, report.endDate) : undefined} />
    )}
    <PeriodNavigator title={`${formatDate(report.startDate)} – ${formatDate(report.endDate)}`} input={<TextInput aria-label="Choose a week" type="date" value={weekDate} onChange={(event) => onDate(event.target.value)} />} onPrevious={() => onDate(addDays(start, -7))} onNext={() => onDate(addDays(start, 7))} />
    <SectionCard tone="white">
      <SectionHeading title="Transactions to review" />
      <div className="mt-3">
        {earlierPending || pending || report.uncategorizedCount ? (
          <ReviewLinks report={report} pending={pending} onShowTransactions={onShowTransactions}
            earlier={earlierPending > 0 ? { count: earlierPending, onReview: reviewEarlierPending } : undefined} />
        ) : <p className="text-sm text-slate-600">No pending or uncategorized transactions for this review.</p>}
      </div>
    </SectionCard>
    <section className="rounded-[2rem] bg-[#020b24] p-6 text-white sm:p-8"><p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-300">Week at a glance</p><h3 className="mt-3 max-w-3xl text-2xl font-semibold leading-snug sm:text-3xl">{summary}</h3></section>
    <div className="grid gap-4 sm:grid-cols-3"><Metric label="Cash at week end" value={report.endingPosition.totalCash} /><Metric label="External cash received" value={report.incomeFunding + report.borrowedFunds + report.purchaseReturnsReceived} /><Metric label="Money spent" value={report.totalExpensesIncurred} /></div>
    <PurchaseReturnsSummary report={report} />
    <CashMovement report={report} periodLabel="week" />
    <FinancialPositionChange report={report} periodLabel="week" />
    <div className="grid gap-6 lg:grid-cols-2">
      <SectionCard><SectionHeading eyebrow="Where it went" title="Spending by category" /> <CategoryBars breakdown={report.expenseBreakdown.slice(0, 5)} /></SectionCard>
      <SectionCard><SectionHeading eyebrow="Daily view" title="When spending happened" /><div className="mt-6 flex min-h-48 items-end gap-1 sm:gap-2">{daily.map((item) => <div key={item.date} className="flex min-w-0 flex-1 flex-col items-center justify-end gap-2"><span className="max-w-full wrap-anywhere text-center text-[0.65rem] font-medium text-slate-600">{item.amount > 0 ? formatCurrency(item.amount).replace(/\.00$/, "") : ""}</span><div className="w-full rounded-t-lg bg-sky-500" style={{ height: `${Math.max(item.amount > 0 ? 8 : 2, (item.amount / maxDaily) * 120)}px` }} /><span className="text-xs text-slate-600">{new Date(`${item.date}T12:00:00`).toLocaleDateString("en-US", { weekday: "short" })}</span></div>)}</div></SectionCard>
    </div>
    <ActivityDetails data={data} report={report} />
  </div>;
}

function ReviewLinks({ report, pending, onShowTransactions, earlier }: {
  report: PeriodReport;
  pending: number;
  onShowTransactions: ShowTransactions;
  earlier?: { count: number; onReview: () => void };
}) {
  if (!pending && !report.uncategorizedCount && !earlier) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {earlier && <SecondaryButton type="button" className="min-h-11" onClick={earlier.onReview}>Review earlier pending ({earlier.count})</SecondaryButton>}
      {pending > 0 && <SecondaryButton type="button" className="min-h-11" onClick={() => onShowTransactions("pending", report.startDate, report.endDate)}>Review pending ({pending})</SecondaryButton>}
      {report.uncategorizedCount > 0 && <SecondaryButton type="button" className="min-h-11" onClick={() => onShowTransactions("uncategorized", report.startDate, report.endDate)}>Review uncategorized ({report.uncategorizedCount})</SecondaryButton>}
    </div>
  );
}

function MonthlyReview({ data, report: fullMonth, month, today, onMonth, onOpenPlan }: {
  data: AccountingData;
  report: PeriodReport;
  month: string;
  today: string;
  onMonth: (value: string) => void;
  onOpenPlan: (target: PlanTarget) => void;
}) {
  const inProgress = fullMonth.startDate <= today && today <= fullMonth.endDate;
  const report = inProgress ? generatePeriodReport(data, fullMonth.startDate, today) : fullMonth;
  const plan = planForMonth(data, month);
  const variances = budgetVariances(plan, report);
  const groups = groupIncomeAndFunding(report);
  const comparison = comparePreviousMonth(data, fullMonth, today);
  const largest = report.expenseBreakdown[0];
  const story = `You received ${formatCurrency(report.incomeFunding)} and had ${formatCurrency(report.totalExpensesIncurred)} in expenses. ${report.netCashChange === 0 ? "Cash stayed the same." : `Cash ${report.netCashChange > 0 ? "increased" : "decreased"} by ${formatCurrency(Math.abs(report.netCashChange))}.`}${largest ? ` ${getLabel(EXPENSE_CATEGORIES, largest.category)} was the largest spending area.` : ""}`;

  return <div className="space-y-6">
    <PeriodNavigator title={formatMonth(`${month}-01`)} input={<TextInput aria-label="Choose a month" type="month" value={month} onChange={(event) => onMonth(event.target.value)} />} onPrevious={() => onMonth(shiftMonth(`${month}-01`, -1).slice(0, 7))} onNext={() => onMonth(shiftMonth(`${month}-01`, 1).slice(0, 7))} />
    <section className="rounded-[2rem] bg-[#020b24] p-6 text-white sm:p-8"><p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-300">{inProgress ? `Month to date through ${formatDate(today)}` : "Month at a glance"}</p><h3 className="mt-3 max-w-4xl text-2xl font-semibold leading-snug sm:text-3xl">{story}</h3></section>
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5"><Metric label={inProgress ? "Cash to date" : "Ending cash"} value={report.endingPosition.totalCash} /><Metric label="Meal-plan value" value={report.endingPosition.totalRestricted ?? 0} /><Metric label="Total expenses" value={report.totalExpensesIncurred} /><Metric label={inProgress ? "Debt to date" : "Ending debt"} value={report.endingPosition.totalLiabilities} /><Metric label="Net position" value={report.endingPosition.netFinancialPosition} /></div>

    <PurchaseReturnsSummary report={report} />
    <MonthChange comparison={comparison} />
    <CashMovement report={report} periodLabel="month" />
    <FinancialPositionChange report={report} periodLabel="month" />

    <div className="grid gap-6 lg:grid-cols-2">
      <SectionCard><SectionHeading eyebrow="Spending" title="Where money went" description="Credit-card purchases count when the purchase happens, not again when the card is paid." /><CategoryBars breakdown={report.expenseBreakdown} /></SectionCard>
      <SectionCard><SectionHeading eyebrow="Money received" title="Where it came from" description="Borrowed money is shown separately from income." /><dl className="mt-5 space-y-2"><MoneyRow label="Work and earned income" value={groups.earnedIncome} /><MoneyRow label="Scholarships and grants" value={groups.scholarshipsGrants} /><MoneyRow label="Family support and gifts" value={groups.familyGifts} /><MoneyRow label="Refunds and other" value={groups.refundsOther} /><MoneyRow label="Borrowed money" value={groups.borrowedFunding} /></dl></SectionCard>
    </div>

    <PlanComparison variances={variances} />
    <CarryIntoPlan variances={variances} comparison={comparison} onOpenPlan={onOpenPlan} />

    <div className="grid gap-6 lg:grid-cols-2">
      <SectionCard><SectionHeading eyebrow="Debt" title="How money owed changed" /><dl className="mt-5 space-y-2"><MoneyRow label="Starting debt" value={report.beginningPosition.totalLiabilities} /><MoneyRow label="New borrowing" value={report.liabilityBorrowing} /><MoneyRow label="New credit purchases" value={report.liabilityPurchases} /><MoneyRow label="Meal plan charged to debt" value={report.liabilityMealPlanFunding} /><MoneyRow label="Principal paid" value={report.debtPrincipalPaid} /><MoneyRow label="Cost of borrowing (interest)" value={report.interestExpensePaid} /><MoneyRow label="Ending debt" value={report.endingPosition.totalLiabilities} /></dl></SectionCard>
      <SectionCard><SectionHeading title="What the records show" /><ul className="mt-5 space-y-2">{report.observations.slice(0, 4).map((item) => <li key={item} className="rounded-xl bg-white px-4 py-3 text-sm text-slate-700">{item}</li>)}</ul></SectionCard>
    </div>
    <ActivityDetails data={data} report={report} />
  </div>;
}

function MonthChange({ comparison }: { comparison: ReturnType<typeof comparePreviousMonth> }) {
  return (
    <SectionCard tone="white">
      <SectionHeading title="Compared with the previous month" />
      {comparison ? <>
        <p className="mt-2 text-sm text-slate-600">{comparison.partial
          ? `${formatMonth(comparison.current.startDate)} through ${formatDate(comparison.current.endDate)} compared with the same number of days through ${formatDate(comparison.previous.endDate)}.`
          : `${formatMonth(comparison.current.startDate)} compared with ${formatMonth(comparison.previous.startDate)}.`}</p>
        <dl className="mt-4 grid gap-3 sm:grid-cols-3">
          {([
            ["Income and funding", "incomeFunding"],
            ["Spending", "totalExpensesIncurred"],
            ["Net cash change", "netCashChange"],
          ] as const).map(([label, key]) => {
            const currentCents = toCents(comparison.current[key]);
            const previousCents = toCents(comparison.previous[key]);
            return <div key={key} className="min-w-0 rounded-xl bg-slate-50 p-4 text-sm">
              <dt className="font-semibold text-slate-950">{label}</dt>
              <dd className="mt-1 wrap-anywhere text-slate-700">
                {formatCurrency(currentCents / 100)} vs. {formatCurrency(previousCents / 100)}
                <span className="mt-1 block font-semibold">{formatSignedCurrency((currentCents - previousCents) / 100)} change</span>
              </dd>
            </div>;
          })}
        </dl>
      </> : <p className="mt-2 text-sm text-slate-600">A comparison appears when both months have opening balances in Cash Control.</p>}
    </SectionCard>
  );
}

function CarryIntoPlan({ variances, comparison, onOpenPlan }: {
  variances: ReturnType<typeof budgetVariances>;
  comparison: ReturnType<typeof comparePreviousMonth>;
  onOpenPlan: (target: PlanTarget) => void;
}) {
  const canPlan = (category: string) => category !== "interest" && category !== "uncategorized";
  const overPlan = variances.filter((item) => canPlan(item.category) && item.planned > 0 && item.remaining < 0)
    .sort((a, b) => a.remaining - b.remaining)[0];
  const largestIncrease = comparison?.current.expenseBreakdown
    .filter((item) => canPlan(item.category))
    .map((item) => ({
      category: item.category,
      increase: toCents(item.amount) - toCents(comparison.previous.expenseBreakdown.find((previous) => previous.category === item.category)?.amount ?? 0),
    }))
    .filter((item) => item.increase > 0)
    .sort((a, b) => b.increase - a.increase)[0];
  const category = overPlan?.category ?? largestIncrease?.category;
  const label = category ? getLabel(EXPENSE_CATEGORIES, category) : "";
  const description = overPlan ? `${label} was ${formatCurrency(-overPlan.remaining)} above the plan for this month.`
    : largestIncrease ? `${label} increased by ${formatCurrency(largestIncrease.increase / 100)} compared with the previous period.`
      : "Check when you expect money next so your current plan covers the time until then.";
  return (
    <SectionCard tone="blue">
      <SectionHeading title="Carry into your next plan" description={description}
        action={<SecondaryButton type="button" className="min-h-11" onClick={() => onOpenPlan(category ? `estimate-${category}` : "income-date")}>
          {category ? `Review ${label.toLowerCase()} estimate` : "Review next income date"}
        </SecondaryButton>} />
    </SectionCard>
  );
}

function PlanComparison({ variances }: { variances: ReturnType<typeof budgetVariances> }) {
  return (
    <SectionCard>
      <SectionHeading eyebrow="Plan versus actual" title="How your plan compared with real life" />
      {variances.length === 0 ? <div className="mt-5">
        <EmptyState title="No plan to compare" description="Create a monthly plan to see category-by-category differences here." />
      </div> : <>
        <ul aria-label="Plan versus actual" className="mt-4 divide-y divide-[#eadfc9] md:hidden">
          {variances.map((item) => (
            <li key={item.category} className="py-3">
              <h4 className="font-semibold text-[#020b24]">{getLabel(EXPENSE_CATEGORIES, item.category)}</h4>
              <dl className="mt-2 grid grid-cols-2 gap-2 text-sm tabular-nums">
                <div><dt className="text-xs text-slate-600">Planned</dt><dd className="wrap-anywhere">{formatCurrency(item.planned)}</dd></div>
                <div><dt className="text-xs text-slate-600">Actual</dt><dd className="wrap-anywhere">{formatCurrency(item.actual)}</dd></div>
                <div className="col-span-2"><dt className="sr-only">Difference</dt><dd><PlanDifference amount={item.remaining} /></dd></div>
              </dl>
            </li>
          ))}
        </ul>
        <table aria-label="Plan versus actual" className="mt-5 hidden w-full text-left text-sm tabular-nums md:table">
          <thead className="border-b border-[#decfb0] text-xs uppercase tracking-wide text-slate-600">
            <tr><th scope="col" className="pb-3">Category</th><th scope="col" className="pb-3 text-right">Planned</th><th scope="col" className="pb-3 text-right">Actual</th><th scope="col" className="pb-3 text-right">Difference</th></tr>
          </thead>
          <tbody>
            {variances.map((item) => (
              <tr key={item.category} className="border-b border-[#eadfc9] last:border-0">
                <th scope="row" className="py-3 font-medium text-[#020b24]">{getLabel(EXPENSE_CATEGORIES, item.category)}</th>
                <td className="py-3 text-right">{formatCurrency(item.planned)}</td>
                <td className="py-3 text-right">{formatCurrency(item.actual)}</td>
                <td className="py-3 text-right"><PlanDifference amount={item.remaining} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </>}
    </SectionCard>
  );
}

function PlanDifference({ amount }: { amount: number }) {
  return <span className={`font-semibold ${amount < 0 ? "text-amber-800" : "text-slate-700"}`}>
    {formatCurrency(Math.abs(amount))} {amount < 0 ? "over budget" : "remaining"}
  </span>;
}

function PeriodNavigator({ title, input, onPrevious, onNext }: { title: string; input: React.ReactNode; onPrevious: () => void; onNext: () => void }) {
  return (
    <SectionCard className="!p-4">
      <div className="grid grid-cols-2 items-center gap-3 sm:grid-cols-[auto_1fr_auto]">
        <p className="col-span-full text-center font-semibold text-[#020b24] sm:col-span-1 sm:col-start-2 sm:row-start-1">{title}</p>
        <SecondaryButton type="button" className="min-h-11 sm:col-start-1 sm:row-start-1" onClick={onPrevious}>← Previous</SecondaryButton>
        <SecondaryButton type="button" className="min-h-11 sm:col-start-3 sm:row-start-1" onClick={onNext}>Next →</SecondaryButton>
        <div className="col-span-full mx-auto w-full max-w-xs">{input}</div>
      </div>
    </SectionCard>
  );
}
function Metric({ label, value, count = false }: { label: string; value: number; count?: boolean }) { return <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><p className="text-sm text-slate-500">{label}</p><p className="mt-1 text-2xl font-semibold text-[#020b24]">{count ? value : formatCurrency(value)}</p></div>; }
function FlowStep({ label, value, plus = false, minus = false }: { label: string; value: number; plus?: boolean; minus?: boolean }) { return <div className="rounded-2xl bg-white p-4"><p className="text-xs text-slate-500">{plus ? "+ " : minus ? "− " : ""}{label}</p><p className="mt-1 font-semibold text-[#020b24]">{formatCurrency(value)}</p></div>; }
function MoneyRow({ label, value }: { label: string; value: number }) { return <div className="flex items-center justify-between gap-4 rounded-xl bg-white px-4 py-3 text-sm"><dt className="text-slate-600">{label}</dt><dd className="font-semibold text-[#020b24]">{formatCurrency(value)}</dd></div>; }

function PurchaseReturnsSummary({ report }: { report: PeriodReport }) {
  if (!report.purchaseReturnsReceived && !report.cardRefundsReceived) return null;
  const netCents = toCents(report.totalExpensesIncurred) - toCents(report.purchaseReturnsReceived) - toCents(report.cardRefundsReceived);
  return <SectionCard>
    <SectionHeading title="Money back on purchases" description="Refunds and reimbursements appear when they post. Spending by category uses the original purchase dates and amounts." />
    <dl className="mt-4 space-y-2">
      {report.purchaseReturnsReceived > 0 && <MoneyRow label="Refunds and reimbursements received in cash" value={report.purchaseReturnsReceived} />}
      {report.cardRefundsReceived > 0 && <MoneyRow label="Refunds credited to cards" value={report.cardRefundsReceived} />}
      <MoneyRow label="Spending after money back this period" value={netCents / 100} />
    </dl>
  </SectionCard>;
}

function CashMovement({ report, periodLabel }: { report: PeriodReport; periodLabel: string }) {
  const cashInflows = report.incomeFunding + report.borrowedFunds + report.purchaseReturnsReceived;
  const cashOutflows = report.cashExpensesPaid + report.mealPlanFundingCash + report.debtPayments;
  return <SectionCard><SectionHeading eyebrow="Cash movement" title={`How cash changed this ${periodLabel}`} description="Internal transfers move cash between your accounts but do not change total cash. Expenses can differ from cash outflows when a purchase uses credit or meal-plan value." /><div className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-6"><FlowStep label="Starting cash" value={report.beginningPosition.totalCash} /><FlowStep label="Cash inflows" value={cashInflows} plus /><FlowStep label="Cash outflows" value={cashOutflows} minus /><FlowStep label="Internal transfers" value={report.transfersOut} /><FlowStep label="Expenses incurred" value={report.totalExpensesIncurred} /><FlowStep label="Ending cash" value={report.endingPosition.totalCash} /></div></SectionCard>;
}

function FinancialPositionChange({ report, periodLabel }: { report: PeriodReport; periodLabel: string }) {
  const start = report.beginningPosition;
  const end = report.endingPosition;
  return <SectionCard>
    <SectionHeading eyebrow="Financial position" title={`What changed this ${periodLabel}`} description="This view connects what you own, what you owe, and the resulting net position." />
    <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <FlowStep label="Assets at start" value={start.totalCash + (start.totalRestricted ?? 0) + start.totalCardCredit} />
      <FlowStep label="Assets at end" value={end.totalCash + (end.totalRestricted ?? 0) + end.totalCardCredit} />
      <FlowStep label="Liability change" value={report.liabilityChange} />
      <FlowStep label="Net-position change" value={report.netPositionChange} />
    </div>
    <p className="mt-4 rounded-2xl bg-sky-50 p-4 text-sm leading-6 text-slate-700">
      You ended with {formatCurrency(end.totalCash)} in cash, {formatCurrency(end.totalRestricted ?? 0)} in restricted value{end.totalCardCredit > 0 &&
        `, ${formatCurrency(end.totalCardCredit)} in credit on your cards`}, and {formatCurrency(end.totalLiabilities)} owed.
      {` Your net financial position ${report.netPositionChange >= 0 ? "improved" : "declined"} by ${formatCurrency(Math.abs(report.netPositionChange))}.`}
    </p>
  </SectionCard>;
}

function CategoryBars({ breakdown }: { breakdown: ExpenseBreakdownItem[] }) {
  if (!breakdown.length) return <div className="mt-5"><EmptyState title="No posted spending" description="Spending will appear after transactions are recorded and posted." /></div>;
  return <div className="mt-5 space-y-3">{breakdown.map((item) => <div key={item.category}><div className="flex items-center justify-between gap-4 text-sm"><span className="text-slate-600">{getLabel(EXPENSE_CATEGORIES, item.category)}</span><span className="font-semibold text-[#020b24]">{formatCurrency(item.amount)} · {item.percentage.toFixed(0)}%</span></div><div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white"><div className="h-full rounded-full bg-sky-600" style={{ width: `${Math.max(3, item.percentage)}%` }} /></div></div>)}</div>;
}

function ActivityDetails({ data, report }: { data: AccountingData; report: PeriodReport }) {
  const count = report.transactions.length;
  return (
    <details className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
      <summary className="min-h-11 cursor-pointer py-2 font-semibold text-[#020b24]">
        {count} posted transaction{count === 1 ? "" : "s"} in this review
      </summary>
      {count === 0 ? <p className="mt-2 text-sm text-slate-600">No posted activity in this period.</p> : (
        <ul className="mt-2 divide-y divide-slate-200">
          {report.transactions.map((transaction) => (
            <li key={transaction.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1 py-3 text-sm sm:grid-cols-[8rem_minmax(0,2fr)_minmax(0,1fr)_auto]">
              <span className="col-span-2 text-xs text-slate-600 sm:col-span-1 sm:text-sm">{formatDate(transaction.date)}</span>
              <div className="min-w-0">
                <p className="wrap-anywhere font-semibold text-slate-950">{transaction.description}</p>
                <p className="text-xs text-slate-600">{transactionTypeLabel(transaction)}</p>
              </div>
              <p className="wrap-anywhere text-xs text-slate-600 max-sm:col-start-1 max-sm:row-start-3 sm:text-sm">{accountNameForTransaction(transaction, data)}</p>
              <p className="text-right font-semibold tabular-nums text-slate-950 max-sm:col-start-2 max-sm:row-start-2">{formatCurrency(transaction.amount)}</p>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-4 text-xs text-slate-600">Net cash change: {formatSignedCurrency(report.netCashChange)}. Pending activity is not included.</p>
    </details>
  );
}
