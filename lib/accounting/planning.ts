import { endOfMonth, formatMonth, shiftMonth, startOfMonth } from "./dates.ts";
import { calculateLiabilityBalance, currentFinancialPosition, transactionReferencesLiability } from "./engine.ts";
import { toCents } from "./format.ts";
import { billDueDate, billOccurrences } from "./obligations.ts";
import { generatePeriodReport } from "./reports.ts";
import type { AccountingData, BudgetCadence, ExpenseCategory, MonthlyPlan, PeriodReport } from "./types.ts";

export const EMPTY_MONTHLY_PLAN = (month: string): MonthlyPlan => ({
  month,
  expectedIncome: 0,
  categoryBudgets: {},
  plannedDebtPayment: 0,
  plannedSavings: 0,
  safetyBuffer: 0,
});

export function planForMonth(data: AccountingData, month: string): MonthlyPlan {
  return data.monthlyPlans?.find((plan) => plan.month === month) ?? EMPTY_MONTHLY_PLAN(month);
}

const everydayEssentials: ExpenseCategory[] = ["groceries", "gas-transportation", "medical-healthcare"];

export function totalCategoryBudget(plan: MonthlyPlan): number {
  return (Object.entries(plan.categoryBudgets) as Array<[ExpenseCategory, number | undefined]>).reduce(
    (sum, [category, value]) => sum + budgetAmountForMonth(value ?? 0, plan.categoryBudgetCadences?.[category]),
    0,
  );
}

export function budgetAmountForMonth(amount: number, cadence: BudgetCadence = "monthly"): number {
  if (cadence === "daily") return amount * (365 / 12);
  if (cadence === "weekly") return amount * (52 / 12);
  if (cadence === "semester") return amount / 5;
  return amount;
}

export function budgetAmountForWeek(amount: number, cadence: BudgetCadence = "monthly"): number {
  if (cadence === "daily") return amount * 7;
  if (cadence === "weekly") return amount;
  if (cadence === "semester") return amount / 21.7;
  if (cadence === "one-time") return amount;
  return amount * (12 / 52);
}

export type BudgetVariance = {
  category: ExpenseCategory;
  planned: number;
  actual: number;
  remaining: number;
};

export function budgetVariances(plan: MonthlyPlan, report: PeriodReport): BudgetVariance[] {
  const categories = new Set<ExpenseCategory>([
    ...(Object.keys(plan.categoryBudgets) as ExpenseCategory[]),
    ...report.expenseBreakdown.map((item) => item.category),
  ]);
  return [...categories]
    .map((category) => {
      const planned = budgetAmountForMonth(
        plan.categoryBudgets[category] ?? 0,
        plan.categoryBudgetCadences?.[category],
      );
      const actual = report.expenseBreakdown.find((item) => item.category === category)?.amount ?? 0;
      return { category, planned, actual, remaining: planned - actual };
    })
    .filter((item) => item.planned > 0 || item.actual > 0)
    .sort((a, b) => b.planned - a.planned || b.actual - a.actual);
}

export type PlanProgress = {
  totalCash: number;
  accountProtectedBalance: number;
  goalReservedBalance: number;
  goalReserveOutsideProtected: number;
  protectedCash: number;
  cardPaymentReserve: number;
  existingDebtBalance: number;
  expectedIncomeRemaining: number;
  plannedExpensesRemaining: number;
  uncoveredRequiredPayments: number;
  debtPaymentRemaining: number;
  savingsTarget: number;
  savingsContributed: number;
  savingsRemaining: number;
  safetyBuffer: number;
  availableAfterPlan: number;
  totalPlanned: number;
};

/** One shared calculation for current-month plan progress. */
export function calculatePlanProgress(
  data: AccountingData,
  today: string,
  planOverride?: MonthlyPlan,
): PlanProgress {
  const plan = planOverride ?? planForMonth(data, today.slice(0, 7));
  const periodToDate = generatePeriodReport(data, startOfMonth(today), today);
  const position = currentFinancialPosition(data, today);
  const protection = calculateProtectedCash(data, today);
  const liabilityReserves = calculateLiabilityReserves(data, today);
  const variances = budgetVariances(plan, periodToDate);
  const plannedExpensesRemaining = variances.reduce(
    (sum, item) => sum + Math.max(0, item.remaining),
    0,
  );
  const requiredByCategory = billTotalsByCategory(
    billOccurrences(data, today, endOfMonth(today)),
  );
  const uncoveredRequiredPayments = [...requiredByCategory.entries()].reduce(
    (sum, [category, required]) => {
      const actual = periodToDate.expenseBreakdown.find((item) => item.category === category)?.amount ?? 0;
      const budgetRemaining = Math.max(0, budgetAmountForMonth(
        plan.categoryBudgets[category] ?? 0,
        plan.categoryBudgetCadences?.[category],
      ) - actual);
      return sum + Math.max(0, required - budgetRemaining);
    },
    0,
  );
  const expectedIncomeRemaining = Math.max(0, plan.expectedIncome - periodToDate.incomeFunding);
  const rawDebtPaymentRemaining = Math.max(0, plan.plannedDebtPayment - periodToDate.debtPayments);
  const debtPaymentRemaining = Math.min(liabilityReserves.existingDebtBalance, rawDebtPaymentRemaining);
  const goalContributionTarget = (data.goals ?? []).reduce(
    (sum, goal) => sum + goal.monthlyContribution,
    0,
  );
  const savingsTarget = Math.max(plan.plannedSavings, goalContributionTarget);
  const savingsContributed = netSavingsTransfers(data, startOfMonth(today), today);
  const savingsRemaining = Math.max(0, savingsTarget - savingsContributed);
  const availableAfterPlan =
    position.totalCash - protection.protectedCash - liabilityReserves.cardPaymentReserve + expectedIncomeRemaining - plannedExpensesRemaining -
    uncoveredRequiredPayments - debtPaymentRemaining - savingsRemaining - plan.safetyBuffer;

  return {
    totalCash: position.totalCash,
    ...protection,
    cardPaymentReserve: liabilityReserves.cardPaymentReserve,
    existingDebtBalance: liabilityReserves.existingDebtBalance,
    expectedIncomeRemaining,
    plannedExpensesRemaining,
    uncoveredRequiredPayments,
    debtPaymentRemaining,
    savingsTarget,
    savingsContributed,
    savingsRemaining,
    safetyBuffer: plan.safetyBuffer,
    availableAfterPlan,
    totalPlanned: totalCategoryBudget(plan) + uncoveredRequiredPayments +
      plan.plannedDebtPayment + savingsTarget + plan.safetyBuffer,
  };
}

export type SafeToSpendSnapshot = {
  isCalculated: boolean;
  incompleteReason?: string;
  cashNow: number;
  accountProtectedBalance: number;
  goalReservedBalance: number;
  goalReserveOutsideProtected: number;
  protectedCash: number;
  cardPaymentReserve: number;
  existingDebtBalance: number;
  existingDebtPaymentReserve: number;
  reserveFundingShortfall: number;
  horizonDate: string;
  usesNextIncomeDate: boolean;
  upcomingRequiredPayments: number;
  plannedNeedsRemaining: number;
  pendingCashOutflows: number;
  savingsRemaining: number;
  safetyBuffer: number;
  safeToSpend: number;
};

/** A near-term guardrail using known bills, pending cash activity, savings, and buffer. */
export function calculateSafeToSpend(
  data: AccountingData,
  today: string,
  planOverride?: MonthlyPlan,
): SafeToSpendSnapshot {
  const plan = planOverride ?? planForMonth(data, today.slice(0, 7));
  const progress = calculatePlanProgress(data, today, plan);
  const nextIncomeDate = data.profile?.nextIncomeDate;
  const usesNextIncomeDate = Boolean(nextIncomeDate && nextIncomeDate > today);
  const horizonDate = usesNextIncomeDate ? nextIncomeDate! : endOfMonth(today);
  const bills = billOccurrences(data, today, horizonDate);
  const upcomingRequiredPayments = bills.reduce((sum, bill) => sum + bill.toReserve, 0);
  const needs = plannedNeedsThrough(data, plan, bills, today, horizonDate);
  const incompleteReason = !data.assetAccounts.some((account) => account.openingBalanceDate <= today)
    ? "Add a current cash balance to calculate safe-to-spend."
    : !data.profile?.guardrailReady
      ? "Review and save your plan before relying on a safe-to-spend amount."
      : needs.incompleteReason;
  const existingDebtPaymentReserve = existingDebtPaymentsDueThrough(data, progress, today, horizonDate);
  const pendingCashOutflows = data.transactions.reduce((sum, transaction) => {
    // An older item that is still pending can still settle against cash today.
    // Future pending items count only when they fall inside this guardrail's horizon.
    if (transaction.status !== "pending" || transaction.date > horizonDate) return sum;
    if (transaction.type === "expense" && transaction.paymentAccountType === "asset") return sum + transaction.amount;
    if (transaction.type === "debt-payment") return sum + transaction.amount;
    if (transaction.type === "meal-plan-funding" && transaction.paymentAccountType === "asset") return sum + transaction.amount;
    return sum;
  }, 0);

  return {
    isCalculated: !incompleteReason,
    incompleteReason,
    cashNow: progress.totalCash,
    accountProtectedBalance: progress.accountProtectedBalance,
    goalReservedBalance: progress.goalReservedBalance,
    goalReserveOutsideProtected: progress.goalReserveOutsideProtected,
    protectedCash: progress.protectedCash,
    cardPaymentReserve: progress.cardPaymentReserve,
    existingDebtBalance: progress.existingDebtBalance,
    existingDebtPaymentReserve,
    reserveFundingShortfall: Math.max(0, progress.protectedCash + progress.cardPaymentReserve - progress.totalCash),
    horizonDate,
    usesNextIncomeDate,
    upcomingRequiredPayments,
    plannedNeedsRemaining: needs.reserve,
    pendingCashOutflows,
    savingsRemaining: progress.savingsRemaining,
    safetyBuffer: plan.safetyBuffer,
    safeToSpend: progress.totalCash - progress.protectedCash - progress.cardPaymentReserve - existingDebtPaymentReserve - upcomingRequiredPayments - needs.reserve - pendingCashOutflows -
      progress.savingsRemaining - plan.safetyBuffer,
  };
}

export function calculateProtectedCash(
  data: AccountingData,
  today: string,
): { accountProtectedBalance: number; goalReservedBalance: number; goalReserveOutsideProtected: number; protectedCash: number } {
  const position = currentFinancialPosition(data, today);
  const protectedAccountIds = new Set(
    data.assetAccounts.filter((account) => account.protectFromSpending).map((account) => account.id),
  );
  const accountProtectedBalance = position.assetBalances.reduce(
    (sum, account) => sum + (protectedAccountIds.has(account.id) ? Math.max(0, account.balance) : 0),
    0,
  );
  const goalReservedBalance = (data.goals ?? []).reduce(
    (sum, goal) => sum + Math.max(0, goal.currentAmount),
    0,
  );
  const balances = new Map(position.assetBalances.map((account) => [account.id, Math.max(0, account.balance)]));
  const goalsByAccount = new Map<string, number>();
  for (const goal of data.goals ?? []) {
    const accountId = goal.assetAccountId ?? data.assetAccounts.find((account) => account.type === "savings")?.id ?? data.assetAccounts[0]?.id;
    if (!accountId) continue;
    goalsByAccount.set(accountId, (goalsByAccount.get(accountId) ?? 0) + Math.max(0, goal.currentAmount));
  }
  let goalReserveOutsideProtected = 0;
  for (const [accountId, reserved] of goalsByAccount) {
    if (protectedAccountIds.has(accountId)) continue;
    goalReserveOutsideProtected += Math.min(balances.get(accountId) ?? 0, reserved);
  }
  const protectedCash = Math.max(
    0,
    Math.min(Math.max(0, position.totalCash), accountProtectedBalance + goalReserveOutsideProtected),
  );
  return { accountProtectedBalance, goalReservedBalance, goalReserveOutsideProtected, protectedCash };
}

export type LiabilityReserveItem = {
  liabilityAccountId: string;
  liabilityName: string;
  cardPaymentReserve: number;
  existingDebtBalance: number;
};

/** Rebuilds unpaid card-purchase reserves from posted ledger activity so edits, reloads, and rollovers stay consistent. */
export function calculateLiabilityReserves(
  data: AccountingData,
  today: string,
): { items: LiabilityReserveItem[]; cardPaymentReserve: number; existingDebtBalance: number } {
  const activity = data.transactions
    .filter((transaction) => transaction.status === "posted" && transaction.date <= today)
    .sort((a, b) => a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt));
  const items = data.liabilityAccounts.filter((liability) => liability.openingBalanceDate <= today).map((liability) => {
    let purchaseReserveCents = 0;
    let otherBalanceCents = toCents(liability.openingBalance);

    for (const transaction of activity) {
      if (!transactionReferencesLiability(transaction, liability.id)) continue;
      if (transaction.type === "expense" || transaction.type === "meal-plan-funding") {
        const amountCents = toCents(transaction.amount);
        const creditUsed = Math.min(amountCents, Math.max(0, -otherBalanceCents));
        otherBalanceCents += creditUsed;
        purchaseReserveCents += amountCents - creditUsed;
      } else if (transaction.type === "borrowing") {
        otherBalanceCents += toCents(transaction.amount);
      } else if (transaction.type === "debt-payment" || transaction.type === "card-refund") {
        const principal = toCents(transaction.type === "card-refund" ? transaction.amount : transaction.principalAmount);
        const preferred = transaction.type === "card-refund" ? principal : toCents(transaction.purchasePrincipalAmount ?? transaction.principalAmount);
        // Any remainder after existing debt is paid also reduces purchases. A surplus carries forward as card credit.
        const minimumForPurchases = principal - Math.max(0, otherBalanceCents);
        const appliedToPurchases = Math.min(purchaseReserveCents, Math.max(preferred, minimumForPurchases), principal);
        purchaseReserveCents -= appliedToPurchases;
        otherBalanceCents -= principal - appliedToPurchases;
      }
    }

    return {
      liabilityAccountId: liability.id,
      liabilityName: liability.name,
      cardPaymentReserve: purchaseReserveCents / 100,
      existingDebtBalance: Math.max(0, otherBalanceCents) / 100,
    };
  });
  return {
    items,
    cardPaymentReserve: items.reduce((sum, item) => sum + item.cardPaymentReserve, 0),
    existingDebtBalance: items.reduce((sum, item) => sum + item.existingDebtBalance, 0),
  };
}

function plannedNeedsThrough(
  data: AccountingData,
  plan: MonthlyPlan,
  bills: ReturnType<typeof billOccurrences>,
  today: string,
  horizonDate: string,
): { reserve: number; incompleteReason?: string } {
  const currentMonth = today.slice(0, 7);
  const horizonMonth = horizonDate.slice(0, 7);
  const report = generatePeriodReport(data, startOfMonth(today), today);
  let reserve = 0;
  let incompleteReason: string | undefined;
  let activePlan = plan;
  for (let month = currentMonth; ; month = shiftMonth(`${month}-01`, 1).slice(0, 7)) {
    const monthStart = `${month}-01`;
    if (month !== currentMonth) {
      const saved = data.monthlyPlans?.find((item) => item.month === month);
      const recurringBudgets = Object.fromEntries(Object.entries(activePlan.categoryBudgets).filter(([category]) => {
        const cadence = activePlan.categoryBudgetCadences?.[category as ExpenseCategory];
        return cadence === "daily" || cadence === "weekly";
      }));
      activePlan = saved ?? {
        ...EMPTY_MONTHLY_PLAN(month),
        categoryBudgets: recurringBudgets,
        categoryBudgetCadences: activePlan.categoryBudgetCadences,
        essentialsReviewed: activePlan.essentialsReviewed &&
          everydayEssentials.some((category) => (recurringBudgets[category] ?? 0) > 0) &&
          everydayEssentials.every((category) => (activePlan.categoryBudgets[category] ?? 0) === 0 ||
            activePlan.categoryBudgetCadences?.[category] === "one-time" ||
            (recurringBudgets[category] ?? 0) > 0),
      };
    }
    if (!activePlan.essentialsReviewed && !incompleteReason) {
      incompleteReason = month === currentMonth
        ? "Review your essential spending and required bills, then confirm and save your plan."
        : `Essential spending for ${formatMonth(monthStart)} is missing. Add daily or weekly estimates to cover the next income date.`;
    }
    const monthEnd = endOfMonth(monthStart);
    const start = month === currentMonth ? today : monthStart;
    const end = horizonDate < monthEnd ? horizonDate : monthEnd;
    const fraction = daysInclusive(start, end) / daysInclusive(start, monthEnd);
    const requiredByCategory = billTotalsByCategory(bills.filter((bill) => bill.month === month));
    for (const [name, amount] of Object.entries(activePlan.categoryBudgets)) {
      const category = name as ExpenseCategory;
      const cadence = activePlan.categoryBudgetCadences?.[category];
      const monthlyAmount = cadence === "daily" ? (amount ?? 0) * daysInclusive(monthStart, monthEnd)
        : cadence === "weekly" ? (amount ?? 0) * daysInclusive(monthStart, monthEnd) / 7
          : budgetAmountForMonth(amount ?? 0, cadence);
      const actual = month === currentMonth
        ? report.expenseBreakdown.find((item) => item.category === category)?.amount ?? 0 : 0;
      const remaining = Math.max(0, monthlyAmount - actual);
      const planned = cadence === "daily" || cadence === "weekly"
        ? Math.min(remaining, monthlyAmount * daysInclusive(start, end) / daysInclusive(monthStart, monthEnd))
        : remaining * (cadence === "one-time" ? 1 : fraction);
      reserve += Math.max(0, planned - (requiredByCategory.get(category) ?? 0));
    }
    if (month === horizonMonth) break;
  }
  return { reserve, incompleteReason };
}

function existingDebtPaymentsDueThrough(
  data: AccountingData,
  progress: PlanProgress,
  today: string,
  horizonDate: string,
): number {
  const monthEnd = endOfMonth(today);
  const clippedHorizon = horizonDate < monthEnd ? horizonDate : monthEnd;
  const remainingDays = daysInclusive(today, monthEnd);
  const horizonDays = daysInclusive(today, clippedHorizon);
  const fraction = remainingDays > 0 ? Math.min(1, horizonDays / remainingDays) : 1;
  const reserves = calculateLiabilityReserves(data, today);
  const reserveByLiability = new Map(
    reserves.items.map((item) => [item.liabilityAccountId, item]),
  );
  const paymentsByMonth = new Map<string, Array<{ date: string; total: number; principal: number }>>();
  for (const transaction of data.transactions) {
    if (transaction.status !== "posted" || transaction.type !== "debt-payment" ||
      transaction.date > today) continue;
    const key = `${transaction.date.slice(0, 7)}:${transaction.liabilityAccountId}`;
    const payments = paymentsByMonth.get(key) ?? [];
    payments.push({ date: transaction.date, total: toCents(transaction.amount), principal: toCents(transaction.principalAmount) });
    paymentsByMonth.set(key, payments);
  }
  const incrementalMinimum = data.liabilityAccounts.reduce((sum, liability) => {
    const reserve = reserveByLiability.get(liability.id);
    if (!liability.minimumPayment || !liability.dueDay || !reserve) return sum;
    const firstTrackedMonth = liability.minimumPaymentStartMonth ?? today.slice(0, 7);
    const horizonMonth = horizonDate.slice(0, 7);
    let outstanding = 0;
    for (let month = firstTrackedMonth; month <= horizonMonth; month = shiftMonth(`${month}-01`, 1).slice(0, 7)) {
      const dueDate = billDueDate({ dueDay: liability.dueDay }, month);
      const payments = paymentsByMonth.get(`${month}:${liability.id}`) ?? [];
      if (dueDate >= liability.openingBalanceDate && dueDate <= horizonDate) {
        const cutoff = dueDate < today ? dueDate : today;
        const balance = calculateLiabilityBalance(liability, data.transactions, { date: cutoff, includeDate: true });
        const principalAlreadyPaid = payments.reduce((sum, payment) =>
          sum + (payment.date <= cutoff ? payment.principal : 0), 0);
        // A cycle with no debt cannot create a minimum. Include early principal to avoid applying it twice.
        const debtForCycle = Math.max(0, toCents(balance) + principalAlreadyPaid - outstanding);
        outstanding += Math.min(toCents(liability.minimumPayment), debtForCycle);
      }
      const paid = payments.reduce((sum, payment) => sum + payment.total, 0);
      outstanding = Math.max(0, outstanding - paid);
      if (month === horizonMonth) break;
    }
    const stillUnfunded = Math.max(0, outstanding - toCents(reserve.cardPaymentReserve)) / 100;
    return sum + Math.min(reserve.existingDebtBalance, stillUnfunded);
  }, 0);
  return Math.min(progress.existingDebtBalance, Math.max(incrementalMinimum, progress.debtPaymentRemaining * fraction));
}

function daysInclusive(startDate: string, endDate: string): number {
  const start = new Date(`${startDate}T12:00:00Z`).getTime();
  const end = new Date(`${endDate}T12:00:00Z`).getTime();
  return end < start ? 0 : Math.floor((end - start) / 86_400_000) + 1;
}

export function planPeriod(month: string): { startDate: string; endDate: string } {
  return { startDate: startOfMonth(`${month}-01`), endDate: endOfMonth(`${month}-01`) };
}

function billTotalsByCategory(bills: ReturnType<typeof billOccurrences>): Map<ExpenseCategory, number> {
  const totals = new Map<ExpenseCategory, number>();
  for (const { obligation, remaining } of bills) {
    totals.set(obligation.category, (totals.get(obligation.category) ?? 0) + remaining);
  }
  return totals;
}

function netSavingsTransfers(data: AccountingData, startDate: string, endDate: string): number {
  const savingsIds = new Set(
    data.assetAccounts.filter((account) => account.type === "savings").map((account) => account.id),
  );
  return Math.max(0, data.transactions.reduce((sum, transaction) => {
    if (transaction.status !== "posted" || transaction.type !== "transfer" ||
      transaction.date < startDate || transaction.date > endDate) return sum;
    if (savingsIds.has(transaction.destinationAssetAccountId)) sum += transaction.amount;
    if (savingsIds.has(transaction.sourceAssetAccountId)) sum -= transaction.amount;
    return sum;
  }, 0));
}
