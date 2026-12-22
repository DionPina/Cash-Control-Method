import { endOfMonth, endOfWeek, startOfMonth, startOfWeek } from "./dates.ts";
import { toCents } from "./format.ts";
import { generatePeriodReport } from "./reports.ts";
import type { AccountingData, PeriodReport, ReviewSnapshot, Transaction } from "./types.ts";

export function reviewPeriodBounds(period: ReviewSnapshot["period"], date: string) {
  return period === "weekly"
    ? { startDate: startOfWeek(date), endDate: endOfWeek(date) }
    : { startDate: startOfMonth(date), endDate: endOfMonth(date) };
}

export function reviewTotals(report: PeriodReport, transactions: Transaction[]) {
  return {
    incomeCents: toCents(report.incomeFunding),
    spendingCents: toCents(report.totalExpensesIncurred),
    endingCashCents: toCents(report.endingPosition.totalCash),
    endingDebtCents: toCents(report.endingPosition.totalLiabilities),
    pendingCount: transactions.filter((item) => item.status === "pending" &&
      item.date >= report.startDate && item.date <= report.endDate).length,
    uncategorizedCount: report.uncategorizedCount,
  };
}

export function createReviewSnapshot(
  data: AccountingData,
  period: ReviewSnapshot["period"],
  date: string,
  completedAt: string,
): ReviewSnapshot {
  const { startDate, endDate } = reviewPeriodBounds(period, date);
  const report = generatePeriodReport(data, startDate, endDate);
  return {
    period, startDate, endDate, completedAt,
    ...reviewTotals(report, data.transactions),
  };
}
