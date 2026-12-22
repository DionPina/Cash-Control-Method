import { toCents } from "./format.ts";
import type { ExpenseShare, Transaction } from "./types.ts";

type Reimbursements = { receivedCents: number; pendingCents: number };

export function sumExpenseShares(shares: ExpenseShare[]): number {
  return shares.reduce((sum, share) => sum + toCents(share.amount), 0);
}

export function indexReimbursements(transactions: Transaction[], today: string) {
  const byExpense = new Map<string, Map<string, Reimbursements>>();
  for (const transaction of transactions) {
    if (transaction.type !== "income" || transaction.purchaseReturn?.kind !== "reimbursement") continue;
    const { expenseId, shareId = "" } = transaction.purchaseReturn;
    const byShare = byExpense.get(expenseId) ?? new Map<string, Reimbursements>();
    const totals = byShare.get(shareId) ?? { receivedCents: 0, pendingCents: 0 };
    const posted = transaction.status === "posted" && transaction.date <= today;
    totals[posted ? "receivedCents" : "pendingCents"] += toCents(transaction.amount);
    byShare.set(shareId, totals);
    byExpense.set(expenseId, byShare);
  }
  return byExpense;
}

export function summarizeExpenseShares(shares: ExpenseShare[], reimbursements?: Map<string, Reimbursements>) {
  const people = shares.map((share) => {
    const { receivedCents = 0, pendingCents = 0 } = reimbursements?.get(share.id) ?? {};
    return { ...share, receivedCents, pendingCents, outstandingCents: Math.max(0, toCents(share.amount) - receivedCents) };
  });
  const unassignedCents = reimbursements?.get("")?.receivedCents ?? 0;
  const outstandingCents = Math.max(0, people.reduce((sum, share) => sum + share.outstandingCents, 0) - unassignedCents);
  return { people, unassignedCents, outstandingCents };
}
