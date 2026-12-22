import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, TRANSACTION_TYPE_LABELS, getLabel } from "./constants.ts";
import { formatDate } from "./dates.ts";
import {
  accountNameForTransaction,
  sortTransactionsNewestFirst,
  transactionReferencesAsset,
  transactionReferencesLiability,
  transactionReferencesMealPlan,
} from "./engine.ts";
import { parsePositiveAmount, toCents } from "./format.ts";
import type { AccountingData, Transaction, TransactionType } from "./types.ts";
import { purchaseReturnExpenseId } from "./validation.ts";

export type TransactionScope = "all" | "posted" | "pending" | "uncategorized";
export type TransactionSort = "newest" | "oldest" | "highest" | "lowest";

export type TransactionFilters = {
  query: string;
  startDate: string;
  endDate: string;
  account: string;
  category: string;
  type: "" | Exclude<TransactionType, "card-refund"> | "purchase-return" | "shared-expense";
  scope: TransactionScope;
  sort: TransactionSort;
  statementTransactionIds?: string[];
  focusTransactionId?: string;
};

export const DEFAULT_TRANSACTION_FILTERS: TransactionFilters = {
  query: "",
  startDate: "",
  endDate: "",
  account: "",
  category: "",
  type: "",
  scope: "all",
  sort: "newest",
};

export function transactionTypeLabel(transaction: Transaction): string {
  const kind = transaction.type === "income" ? transaction.purchaseReturn?.kind : undefined;
  if (kind) return kind === "refund" ? "Purchase refund" : "Purchase reimbursement";
  return TRANSACTION_TYPE_LABELS[transaction.type];
}

export function transactionCategoryLabel(transaction: Transaction): string {
  if (transaction.type === "income") return transaction.purchaseReturn ? "" : getLabel(INCOME_CATEGORIES, transaction.category);
  if (transaction.type === "expense" || transaction.type === "meal-plan-use") return getLabel(EXPENSE_CATEGORIES, transaction.category);
  if (transaction.type === "debt-payment" && transaction.interestAmount > 0) return "Interest";
  return "";
}

function transactionCategoryValue(transaction: Transaction): string {
  if (transaction.type === "income") return `income:${transaction.category}`;
  if (transaction.type === "expense" || transaction.type === "meal-plan-use") return `expense:${transaction.category}`;
  if (transaction.type === "debt-payment" && transaction.interestAmount > 0) return "expense:interest";
  return "";
}

export function transactionBillLabel(transaction: Transaction, data: AccountingData): string {
  if (transaction.type !== "expense" || !transaction.billPayment) return "";
  const { obligationId, month } = transaction.billPayment;
  const bill = data.obligations?.find((item) => item.id === obligationId);
  return bill ? `${bill.name} · ${month}` : month;
}

function normalizeSearch(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
    .replace(/(\d),(?=\d{3}(?:\D|$))/g, "$1")
    .replace(/\s+/g, " ").trim();
}

export function searchTransactions(data: AccountingData, filters: TransactionFilters): Transaction[] {
  const selectedIds = filters.statementTransactionIds ? new Set(filters.statementTransactionIds) : null;
  const terms = filters.query.trim().replace(/\$\s+(?=[\d.])/g, "$").split(/\s+/).filter(Boolean).map((term) => {
    const amount = parsePositiveAmount(term);
    const currencyOnly = amount !== null && /[$.,]/.test(term);
    return { text: currencyOnly ? null : normalizeSearch(term), cents: amount === null ? null : toCents(amount) };
  });
  const rows = sortTransactionsNewestFirst(data.transactions).filter((transaction) => {
    if (selectedIds && !selectedIds.has(transaction.id)) return false;
    if (filters.focusTransactionId && transaction.id !== filters.focusTransactionId) return false;
    if (filters.startDate && transaction.date < filters.startDate) return false;
    if (filters.endDate && transaction.date > filters.endDate) return false;
    const type = purchaseReturnExpenseId(transaction) ? "purchase-return" : transaction.type;
    if (filters.type === "shared-expense") {
      if (transaction.type !== "expense" || !transaction.shares?.length) return false;
    } else if (filters.type && type !== filters.type) return false;
    if (filters.scope === "pending" || filters.scope === "posted") {
      if (transaction.status !== filters.scope) return false;
    }
    if (filters.scope === "uncategorized" &&
      !(transaction.status === "posted" && transaction.type === "expense" && transaction.category === "uncategorized")) return false;
    if (filters.category && transactionCategoryValue(transaction) !== filters.category) return false;
    if (filters.account) {
      const separator = filters.account.indexOf(":");
      const kind = filters.account.slice(0, separator);
      const id = filters.account.slice(separator + 1);
      const matches = kind === "asset" ? transactionReferencesAsset(transaction, id)
        : kind === "liability" ? transactionReferencesLiability(transaction, id)
          : kind === "meal-plan" && transactionReferencesMealPlan(transaction, id);
      if (!matches) return false;
    }
    if (terms.length === 0) return true;
    const searchText = normalizeSearch([
      transaction.description, transaction.note, transaction.status, transaction.date, formatDate(transaction.date),
      transactionTypeLabel(transaction), accountNameForTransaction(transaction, data),
      transactionCategoryLabel(transaction), transactionBillLabel(transaction, data),
      transaction.type === "expense" ? transaction.shares?.map((share) => share.name).join(" ") : "",
    ].join(" "));
    const amount = toCents(transaction.amount);
    return terms.every((term) => term.cents === amount || (term.text !== null && searchText.includes(term.text)));
  });
  if (filters.sort === "oldest") return rows.reverse();
  if (filters.sort === "highest") return rows.sort((a, b) => b.amount - a.amount);
  if (filters.sort === "lowest") return rows.sort((a, b) => a.amount - b.amount);
  return rows;
}
