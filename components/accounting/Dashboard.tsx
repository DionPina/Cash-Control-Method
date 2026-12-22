"use client";

import { EXPENSE_CATEGORIES, getLabel } from "@/lib/accounting/constants";
import { endOfMonth, formatDate, shiftMonth, todayIso } from "@/lib/accounting/dates";
import { billOccurrences } from "@/lib/accounting/obligations";
import { currentFinancialPosition, sortTransactionsNewestFirst } from "@/lib/accounting/engine";
import { formatCurrency } from "@/lib/accounting/format";
import { budgetVariances, calculatePlanProgress, calculateSafeToSpend, planForMonth } from "@/lib/accounting/planning";
import { generateMonthlyReport, generateWeeklyReport } from "@/lib/accounting/reports";
import type { TransactionScope } from "@/lib/accounting/transactionSearch";
import type { AccountingData, ExpenseCategory } from "@/lib/accounting/types";

import type { PlanTarget } from "./planNavigation";
import { EmptyState, PrimaryButton, SectionCard, SectionHeading, SecondaryButton, StatusPill } from "./ui";

type DashboardProps = {
  data: AccountingData;
  onNavigate: (area: "record" | "accounts" | "activity" | "plan" | "reviews") => void;
  onOpenPlan: (target: PlanTarget) => void;
  onShowTransactions: (scope: TransactionScope) => void;
  onWeeklyReview: () => void;
};

export default function Dashboard({ data, onNavigate, onOpenPlan, onShowTransactions, onWeeklyReview }: DashboardProps) {
  const today = todayIso();
  const month = today.slice(0, 7);
  const position = currentFinancialPosition(data, today);
  const weekly = generateWeeklyReport(data, today);
  const monthly = generateMonthlyReport(data, today);
  const plan = planForMonth(data, month);
  const progress = calculatePlanProgress(data, today);
  const safe = calculateSafeToSpend(data, today);
  const variances = budgetVariances(plan, monthly);
  const pending = data.transactions.filter((transaction) => transaction.status === "pending");
  const uncategorized = data.transactions.filter((transaction) => transaction.status === "posted" && transaction.type === "expense" && transaction.category === "uncategorized");
  const recent = sortTransactionsNewestFirst(data.transactions).slice(0, 4);
  const hasPlan = safe.isCalculated;
  const name = data.profile?.firstName ? `, ${data.profile.firstName}` : "";
  const topWeekly = weekly.expenseBreakdown.slice(0, 4);
  const upcoming = billOccurrences(data, today, endOfMonth(shiftMonth(today, 1)))
    .filter((bill) => bill.remaining > 0).slice(0, 4);
  const overBudget = variances.filter((item) => item.remaining < 0).length;
  const insight = buildInsight({ available: progress.availableAfterPlan, pending: pending.length, uncategorized: uncategorized.length, overBudget, topCategory: topWeekly[0]?.category, topAmount: topWeekly[0]?.amount, hasPlan });

  return (
    <div className="space-y-6">
      <SectionHeading eyebrow="Today" title={`Here’s what matters now${name}`} />

      <section className="overflow-hidden rounded-[2rem] bg-[#020b24] p-6 text-white shadow-sm sm:p-8">
        <div className="grid gap-5 lg:grid-cols-[1.2fr_0.8fr] lg:items-start">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-sky-300">{safe.isCalculated ? `Safe to spend through ${formatDate(safe.horizonDate)}` : "Cash on hand"}</p>
            {safe.isCalculated ? (
              <p className={`mt-3 text-4xl font-semibold tracking-tight sm:text-5xl ${safe.safeToSpend < 0 ? "text-amber-300" : "text-white"}`}>{formatCurrency(safe.safeToSpend)}</p>
            ) : (
              <div className="mt-3"><p className="text-4xl font-semibold tracking-tight text-white sm:text-5xl">{formatCurrency(safe.cashNow)}</p><p className="mt-2 text-lg font-semibold text-amber-300">Safe to spend: Not yet calculated</p></div>
            )}
            <p className="mt-3 max-w-xl text-sm leading-6 text-slate-300">{safe.isCalculated ? (safe.usesNextIncomeDate
              ? "Based on the cash you have and the bills and spending you’ve recorded through payday."
              : "Uses month-end because there’s no future income date in your plan.") : safe.incompleteReason}</p>
            <button type="button" onClick={() => safe.isCalculated ? onNavigate("plan") : onOpenPlan("essentials")} className="mt-2 min-h-11 text-sm font-semibold text-sky-300 underline decoration-sky-500 underline-offset-4">{safe.isCalculated ? "Open the plan" : "Review my plan"}</button>
          </div>
          {safe.isCalculated && (
            <div>
              <dl className="grid grid-cols-2 gap-3">
                <DarkMetric label="Cash today" value={safe.cashNow} />
                <DarkMetric label="Bills and planned needs" value={safe.upcomingRequiredPayments + safe.plannedNeedsRemaining} />
              </dl>
              <details className="mt-2">
                <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-slate-200">See other reserves</summary>
                <dl className="grid grid-cols-2 gap-3">
                  <DarkMetric label="Protected cash and goals" value={safe.protectedCash} />
                  <DarkMetric label="Card reserve" value={safe.cardPaymentReserve} />
                  <DarkMetric label="Pending cash out" value={safe.pendingCashOutflows} />
                  <DarkMetric label="Debt payments" value={safe.existingDebtPaymentReserve} />
                  <DarkMetric label="Savings and cushion" value={safe.savingsRemaining + safe.safetyBuffer} />
                </dl>
              </details>
            </div>
          )}
        </div>
      </section>

      {!hasPlan && (
        <SectionCard tone="blue">
          <SectionHeading eyebrow="Plan setup" title="What your cash needs to cover" description="Add your essential spending and bills, then confirm your plan to see safe-to-spend." />
          <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <SetupItem label="Cash balances" complete={data.assetAccounts.length > 0} />
            <SetupItem label="Expected income" complete={plan.expectedIncome > 0 || Boolean(data.profile?.nextIncomeAmount)} />
            <SetupItem label="Essential spending reviewed" complete={Boolean(plan.essentialsReviewed)} />
            <SetupItem label="Savings or cushion" complete={plan.plannedSavings > 0 || plan.safetyBuffer > 0 || (data.goals?.length ?? 0) > 0} />
          </div>
        </SectionCard>
      )}

      <SectionCard tone="white">
        <SectionHeading eyebrow="Next step" title="What needs attention" />
        <p className="mt-5 rounded-2xl bg-sky-50 p-4 text-sm leading-6 text-slate-700">{insight}</p>
        <div className="mt-4 grid gap-2 sm:grid-cols-3">
          <AttentionRow label="Pending activity" value={pending.length} action={() => onShowTransactions("pending")} />
          <AttentionRow label="Needs a category" value={uncategorized.length} action={() => onShowTransactions("uncategorized")} />
          <AttentionRow label="Plan categories over amount" value={variances.filter((item) => item.remaining < 0).length} action={() => onNavigate("plan")} />
        </div>
      </SectionCard>

      <SectionCard>
          <SectionHeading eyebrow="This week" title="Your weekly check-in" description={`${formatDate(weekly.startDate)} – ${formatDate(weekly.endDate)}`} action={<SecondaryButton type="button" onClick={onWeeklyReview}>Open weekly review</SecondaryButton>} />
          <div className="mt-5 grid gap-3 sm:grid-cols-3">
            <LightMetric label="External cash received" value={weekly.incomeFunding + weekly.borrowedFunds + weekly.purchaseReturnsReceived}
              detail={`${formatCurrency(weekly.incomeFunding)} income · ${formatCurrency(weekly.borrowedFunds)} borrowed${weekly.purchaseReturnsReceived ? ` · ${formatCurrency(weekly.purchaseReturnsReceived)} money back` : ""}`} />
            <LightMetric label="Money spent" value={weekly.totalExpensesIncurred} />
            <LightMetric label="Cash now" value={position.totalCash} />
          </div>
          {topWeekly.length === 0 ? <p className="mt-5 rounded-2xl bg-white p-4 text-sm text-slate-600">Recorded spending will appear here by category.</p> : <div className="mt-6 space-y-3">{topWeekly.map((item) => <div key={item.category}><div className="flex justify-between gap-4 text-sm"><span className="text-slate-600">{getLabel(EXPENSE_CATEGORIES, item.category)}</span><span className="font-semibold text-[#020b24]">{formatCurrency(item.amount)}</span></div><div className="mt-1.5 h-2 overflow-hidden rounded-full bg-white"><div className="h-full rounded-full bg-sky-600" style={{ width: `${Math.max(4, item.percentage)}%` }} /></div></div>)}</div>}
      </SectionCard>

      <details className="rounded-3xl border border-[#decfb0] bg-[#fdfaf4] p-5 shadow-sm md:p-7">
        <summary className="cursor-pointer font-semibold text-[#020b24]">See detailed financial position and account balances</summary>
        <div className="mt-5"><SectionHeading eyebrow="Accounting foundations" title="Your full financial position" description="Cash, funding, expenses, and debts stay connected to the same transaction ledger." action={<SecondaryButton type="button" onClick={() => onNavigate("accounts")}>Manage accounts</SecondaryButton>} /></div>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <FoundationCard label="Cash & assets" value={position.totalCash + (position.totalRestricted ?? 0) + position.totalCardCredit} detail={`${formatCurrency(position.totalCash)} cash${(position.totalRestricted ?? 0) > 0 ? ` + ${formatCurrency(position.totalRestricted ?? 0)} restricted` : ""}${position.totalCardCredit > 0 ? ` + ${formatCurrency(position.totalCardCredit)} card credit` : ""}`} />
          <FoundationCard label="Income & funding" value={monthly.incomeFunding + monthly.borrowedFunds} detail={`${formatCurrency(monthly.incomeFunding)} income · ${formatCurrency(monthly.borrowedFunds)} borrowed`} />
          <FoundationCard label="Expenses" value={monthly.totalExpensesIncurred} detail="Incurred this month, regardless of payment method" />
          <FoundationCard label="Liabilities" value={position.totalLiabilities} detail="Total owed across your accounts" />
        </div>
        <div className="mt-5 grid gap-4 lg:grid-cols-2">
          <PositionList title="Cash and meal-plan balances" empty="No asset accounts added" items={[...position.assetBalances, ...(position.restrictedBalances ?? [])]} />
          <PositionList title="What you owe" empty="No outstanding balances" items={position.liabilityBalances.filter((account) => account.balance > 0)} />
          {position.totalCardCredit > 0 && <PositionList title="Card credit balances" empty="No card credits" items={position.liabilityBalances.filter((account) => account.balance < 0).map((account) => ({ ...account, balance: -account.balance }))} />}
        </div>
        <div className="mt-4 flex items-center justify-between rounded-2xl bg-[#020b24] px-4 py-3 text-white"><span className="text-sm text-slate-300">Net financial position</span><strong>{formatCurrency(position.netFinancialPosition)}</strong></div>
      </details>

      <div className="grid gap-6 lg:grid-cols-2">
        <SectionCard>
          <SectionHeading eyebrow="Coming up" title="Bills and required payments" action={<SecondaryButton type="button" onClick={() => onOpenPlan("add-bill")}>Add a bill</SecondaryButton>} />
          {upcoming.length === 0 ? <div className="mt-5"><EmptyState title="No unpaid bills in view" description="Add required payments to keep their amounts and due dates visible." /></div> : <div className="mt-5 space-y-2">{upcoming.map((bill) => (
            <div key={bill.key} className="flex items-center justify-between gap-3 rounded-xl bg-white px-4 py-3 text-sm">
              <div className="min-w-0">
                <button type="button" aria-label={`${bill.obligation.name}, due ${formatDate(bill.dueDate)}`}
                  onClick={() => onOpenPlan(`bill-${bill.obligation.id}`)}
                  className="min-h-11 text-left font-medium wrap-anywhere text-sky-800 underline underline-offset-4">{bill.obligation.name}</button>
                <p className="text-xs text-slate-500">{bill.dueDate < today ? "Overdue" : "Due"} {formatDate(bill.dueDate)}{bill.pending > 0 ? ` · ${formatCurrency(bill.pending)} pending` : ""}</p>
              </div>
              <span className="font-semibold text-[#020b24]">{formatCurrency(bill.remaining)}</span>
            </div>
          ))}</div>}
        </SectionCard>

        <SectionCard>
          <SectionHeading eyebrow="Recent activity" title="What you recorded" action={<SecondaryButton type="button" onClick={() => onShowTransactions("all")}>See all</SecondaryButton>} />
          {recent.length === 0 ? <div className="mt-5"><EmptyState title="No activity yet" description="Record your first money event and Cash Control will begin building your weekly picture." action={<PrimaryButton type="button" onClick={() => onNavigate("record")}>Record what happened</PrimaryButton>} /></div> : <div className="mt-5 divide-y divide-[#eadfc9]">{recent.map((transaction) => <div key={transaction.id} className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0"><div className="min-w-0"><p className="truncate text-sm font-medium text-[#020b24]">{transaction.description}</p><div className="mt-1 flex items-center gap-2 text-xs text-slate-500"><span>{formatDate(transaction.date)}</span><StatusPill status={transaction.status} /></div></div><span className="shrink-0 text-sm font-semibold text-[#020b24]">{formatCurrency(transaction.amount)}</span></div>)}</div>}
        </SectionCard>
      </div>
    </div>
  );
}

function DarkMetric({ label, value }: { label: string; value: number }) { return <div className="rounded-2xl bg-white/10 p-3"><dt className="text-xs text-slate-300">{label}</dt><dd className="mt-1 font-semibold text-white">{formatCurrency(value)}</dd></div>; }
function LightMetric({ label, value, detail }: { label: string; value: number; detail?: string }) { return <div className="rounded-2xl bg-white p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-lg font-semibold text-[#020b24]">{formatCurrency(value)}</p>{detail && <p className="mt-1 text-xs text-slate-500">{detail}</p>}</div>; }
function FoundationCard({ label, value, detail }: { label: string; value: number; detail: string }) { return <div className="rounded-2xl border border-slate-200 bg-white p-4"><p className="text-xs font-semibold uppercase tracking-wide text-sky-700">{label}</p><p className="mt-2 text-2xl font-semibold text-[#020b24]">{formatCurrency(value)}</p><p className="mt-1 text-xs leading-5 text-slate-500">{detail}</p></div>; }
function PositionList({ title, empty, items }: { title: string; empty: string; items: Array<{ id: string; name: string; balance: number }> }) { return <div className="rounded-2xl bg-white p-4"><h3 className="text-sm font-semibold text-[#020b24]">{title}</h3>{items.length === 0 ? <p className="mt-3 text-sm text-slate-500">{empty}</p> : <dl className="mt-3 space-y-2">{items.map((item) => <div key={item.id} className="flex items-center justify-between gap-4 text-sm"><dt className="text-slate-600">{item.name}</dt><dd className="font-semibold text-[#020b24]">{formatCurrency(item.balance)}</dd></div>)}</dl>}</div>; }
function SetupItem({ label, complete }: { label: string; complete: boolean }) { return <div className="flex items-center gap-3 rounded-xl bg-white px-4 py-3 text-sm"><span aria-hidden="true" className={`flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold ${complete ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"}`}>{complete ? "✓" : "·"}</span><span className="font-medium text-[#020b24]">{label}<span className="sr-only">{complete ? " complete" : " incomplete"}</span></span></div>; }
function AttentionRow({ label, value, action }: { label: string; value: number; action: () => void }) { return <button type="button" onClick={action} className="flex w-full items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3 text-left text-sm transition hover:border-sky-300"><span className="text-slate-600">{label}</span><span className={`font-semibold ${value > 0 ? "text-amber-800" : "text-[#020b24]"}`}>{value}</span></button>; }

function buildInsight({ available, pending, uncategorized, overBudget, topCategory, topAmount, hasPlan }: { available: number; pending: number; uncategorized: number; overBudget: number; topCategory?: ExpenseCategory; topAmount?: number; hasPlan: boolean }): string {
  if (!hasPlan) return "Build your first monthly plan so Cash Control can show what is available after upcoming needs.";
  const actionable = pending + uncategorized + overBudget;
  if (actionable > 0) return `${actionable} actionable item${actionable === 1 ? "" : "s"}: ${pending} pending, ${uncategorized} uncategorized, and ${overBudget} over plan.`;
  if (available < 0) return "Your current plan assigns more money than is available. Open the plan to adjust the timing or amounts.";
  if (topCategory && topAmount) return `${getLabel(EXPENSE_CATEGORIES, topCategory)} is your largest spending area this week at ${formatCurrency(topAmount)}.`;
  return "Your records are up to date. Keep recording activity so the next weekly check-in stays useful.";
}
