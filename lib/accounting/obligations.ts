import { endOfMonth, isValidIsoDate, shiftMonth } from "./dates.ts";
import { toCents } from "./format.ts";
import type { AccountingData, Obligation } from "./types.ts";

export function isBillMonth(value: unknown): value is string {
  return typeof value === "string" && isValidIsoDate(`${value}-01`);
}

export function billDueDate(obligation: Pick<Obligation, "dueDay">, month: string): string {
  const lastDay = Number(endOfMonth(`${month}-01`).slice(-2));
  return `${month}-${String(Math.min(lastDay, obligation.dueDay)).padStart(2, "0")}`;
}

export function billOccurrences(data: AccountingData, today: string, through: string) {
  const paid = new Map<string, number>();
  const pending = new Map<string, number>();
  const refunded = new Map<string, number>();
  for (const entry of data.transactions) {
    if (entry.status !== "posted" || entry.date > today) continue;
    const parentId = entry.type === "card-refund" ? entry.expenseId
      : entry.type === "income" && entry.purchaseReturn?.kind === "refund" ? entry.purchaseReturn.expenseId : undefined;
    if (parentId) refunded.set(parentId, (refunded.get(parentId) ?? 0) + toCents(entry.amount));
  }
  for (const entry of data.transactions) {
    if (entry.type !== "expense" || !entry.billPayment) continue;
    const target = entry.status === "posted" && entry.date <= today
      ? paid
      : entry.status === "pending" && entry.paymentAccountType === "asset" && entry.date <= through
        ? pending
        : null;
    if (!target) continue;
    const key = billKey(entry.billPayment.obligationId, entry.billPayment.month);
    const appliedCents = toCents(entry.amount) - (target === paid ? (refunded.get(entry.id) ?? 0) : 0);
    target.set(key, (target.get(key) ?? 0) + appliedCents);
  }

  return (data.obligations ?? []).flatMap((obligation) => {
    const occurrences = [];
    const firstMonth = obligation.firstMonth ?? today.slice(0, 7);
    const lastMonth = through.slice(0, 7);
    for (let month = firstMonth; month <= lastMonth; month = shiftMonth(`${month}-01`, 1).slice(0, 7)) {
      const dueDate = billDueDate(obligation, month);
      if (dueDate > through) break;
      const key = billKey(obligation.id, month);
      const remaining = Math.max(0, Math.round(obligation.amount * 100) - (paid.get(key) ?? 0));
      const pendingAmount = Math.min(remaining, pending.get(key) ?? 0);
      occurrences.push({
        key, month, dueDate, obligation,
        remaining: remaining / 100,
        pending: pendingAmount / 100,
        toReserve: (remaining - pendingAmount) / 100,
      });
      if (month === lastMonth) break;
    }
    return occurrences;
  }).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

function billKey(id: string, month: string): string {
  return `${month}:${id}`;
}
