"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, TRANSACTION_TYPE_LABELS, getLabel } from "@/lib/accounting/constants";
import { formatDate, isValidIsoDate, todayIso } from "@/lib/accounting/dates";
import { accountNameForTransaction } from "@/lib/accounting/engine";
import { formatCurrency, toCents } from "@/lib/accounting/format";
import { indexReimbursements, summarizeExpenseShares } from "@/lib/accounting/sharedExpenses";
import {
  DEFAULT_TRANSACTION_FILTERS,
  searchTransactions,
  transactionBillLabel,
  transactionCategoryLabel,
  transactionTypeLabel,
  type TransactionFilters,
  type TransactionScope,
  type TransactionSort,
} from "@/lib/accounting/transactionSearch";
import type { AccountingData, ExpenseCategory, ExpenseTransaction, Transaction } from "@/lib/accounting/types";
import { purchaseReturnExpenseId } from "@/lib/accounting/validation";

import { DangerButton, EmptyState, Field, SecondaryButton, SectionHeading, SelectInput, StatusPill, TextInput } from "./ui";

const scopes: { value: TransactionScope; label: string }[] = [
  { value: "all", label: "All" },
  { value: "posted", label: "Posted" },
  { value: "pending", label: "Pending" },
  { value: "uncategorized", label: "Uncategorized" },
];

type TransactionLedgerProps = {
  data: AccountingData;
  filters: TransactionFilters;
  onFiltersChange: (filters: TransactionFilters) => void;
  onEdit: (transaction: Transaction) => void;
  onDelete: (id: string) => void;
  onRecord: () => void;
  editingId?: string;
  onReviewTransaction: (transaction: Transaction) => boolean;
  saveStatus: "saving" | "saved" | "unsaved";
  changeError: string | null;
  reviewReturnLabel?: string;
  onReturnToReview?: () => void;
  onRecordPurchaseReturn: (purchase: ExpenseTransaction) => void;
  savedPurchaseReturnId: string | null;
  onDismissPurchaseReturnNotice: () => void;
};

type ReviewUndo = { id: string; kind: "posting" } |
  { id: string; kind: "category"; category: ExpenseCategory };

export default function TransactionLedger({
  data, filters, onFiltersChange, onEdit, onDelete, onRecord, editingId,
  onReviewTransaction, saveStatus, changeError, reviewReturnLabel, onReturnToReview,
  onRecordPurchaseReturn, savedPurchaseReturnId, onDismissPurchaseReturnNotice,
}: TransactionLedgerProps) {
  const [reviewFeedback, setReviewFeedback] = useState<{ text: string; accepted: boolean; undo?: ReviewUndo } | null>(null);
  const undo = reviewFeedback?.undo;
  const reviewStatus = useRef<HTMLParagraphElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const today = todayIso();
  const invalidDates = Boolean(filters.startDate && filters.endDate && filters.startDate > filters.endDate);
  const rows = useMemo(() => invalidDates ? [] : searchTransactions(data, filters), [data, filters, invalidDates]);
  const returnsByPurchase = useMemo(() => {
    const totals = new Map<string, number>();
    for (const item of data.transactions) {
      const id = purchaseReturnExpenseId(item);
      if (!id) continue;
      totals.set(id, (totals.get(id) ?? 0) + toCents(item.amount));
    }
    return totals;
  }, [data.transactions]);
  const sharedPurchases = useMemo(() => {
    const reimbursementIndex = indexReimbursements(data.transactions, today);
    const summaries = new Map<string, ReturnType<typeof summarizeExpenseShares>>();
    let outstandingCents = 0;
    for (const item of data.transactions) {
      if (item.type !== "expense" || !item.shares?.length) continue;
      const summary = summarizeExpenseShares(item.shares, reimbursementIndex.get(item.id));
      summaries.set(item.id, summary);
      if (item.status === "posted" && item.date <= today) outstandingCents += summary.outstandingCents;
    }
    return { summaries, outstandingCents };
  }, [data.transactions, today]);
  const advancedCount = [filters.account, filters.type, filters.category, filters.startDate, filters.endDate].filter(Boolean).length;
  const isFiltered = Boolean(filters.query.trim() || filters.scope !== "all" || advancedCount || filters.statementTransactionIds || filters.focusTransactionId);
  const activeDates = invalidDates ? "" : dateRangeLabel(filters.startDate, filters.endDate);
  const replaceFilters = (nextFilters: TransactionFilters) => {
    setReviewFeedback(null);
    onFiltersChange(nextFilters);
  };
  const update = <K extends keyof TransactionFilters>(key: K, value: TransactionFilters[K]) =>
    replaceFilters({ ...filters, [key]: value });

  const clearFilters = () => replaceFilters({ ...DEFAULT_TRANSACTION_FILTERS, sort: filters.sort });

  useEffect(() => {
    if (!reviewFeedback) return;
    reviewStatus.current?.focus();
  }, [reviewFeedback]);

  useEffect(() => {
    if (!filters.focusTransactionId || !results.current) return;
    results.current.focus({ preventScroll: true });
    results.current.scrollIntoView({ block: "start", behavior: "instant" });
  }, [filters.focusTransactionId]);

  const reviewTransaction = (transaction: Transaction, text: string, undo?: ReviewUndo) => {
    const accepted = onReviewTransaction(transaction);
    setReviewFeedback({ accepted, text: accepted ? text : `Could not update “${transaction.description}”.`, undo: accepted ? undo : undefined });
  };

  const undoReview = (undo: ReviewUndo) => {
    const current = data.transactions.find((item) => item.id === undo.id);
    if (current && current.id !== editingId && current.status === "posted") {
      if (undo.kind === "posting") {
        reviewTransaction({ ...current, status: "pending" }, `“${current.description}” returned to pending.`);
        return;
      }
      if (current.type === "expense" && current.category === undo.category && !current.billPayment) {
        reviewTransaction({ ...current, category: "uncategorized" }, `“${current.description}” returned to uncategorized.`);
        return;
      }
    }
    setReviewFeedback({ accepted: false, text: "This entry has changed. Open Edit to make another correction." });
  };

  const requestDelete = (transaction: Transaction) => {
    if (window.confirm(`Delete “${transaction.description}” for ${formatCurrency(transaction.amount)}? Account balances and reports will update immediately.`)) {
      onDelete(transaction.id);
    }
  };

  const actions = (transaction: Transaction) => (
    <div className="space-y-2">
      {transaction.id !== editingId && transaction.status === "pending" && transaction.date <= today && (
        <SecondaryButton type="button" className="min-h-11 !px-3 lg:w-full"
          aria-label={`Mark posted: ${transaction.description}`}
          onClick={() => reviewTransaction(
            { ...transaction, status: "posted" }, `“${transaction.description}” marked posted.`, { id: transaction.id, kind: "posting" },
          )}>Mark posted</SecondaryButton>
      )}
      <div className="flex flex-wrap gap-2 lg:flex-nowrap lg:justify-end">
        <SecondaryButton type="button" className="min-h-11 !px-3" onClick={() => onEdit(transaction)}>{transaction.id === editingId ? "Resume edit" : "Edit"}</SecondaryButton>
        <DangerButton type="button" className="min-h-11 !px-3" onClick={() => requestDelete(transaction)}>Delete</DangerButton>
      </div>
      {transaction.type === "expense" && transaction.status === "posted" &&
        (data.assetAccounts.length > 0 || (transaction.paymentAccountType === "liability" &&
          data.liabilityAccounts.some((account) => account.id === transaction.paymentAccountId && account.type === "credit-card"))) &&
        toCents(transaction.amount) > (returnsByPurchase.get(transaction.id) ?? 0) && (
          <button type="button" className="min-h-11 w-full text-left text-xs font-semibold text-sky-800 underline underline-offset-4 lg:text-right"
            aria-label={`Record money back for ${transaction.description}`}
            onClick={() => onRecordPurchaseReturn(transaction)}>Record money back</button>
        )}
    </div>
  );

  const categoryAction = (transaction: Transaction) =>
    transaction.id !== editingId && transaction.status === "posted" && transaction.type === "expense" &&
    transaction.category === "uncategorized" && !transaction.billPayment && (
      <CategoryReview transaction={transaction} onSave={(category) => reviewTransaction(
        { ...transaction, category },
        `“${transaction.description}” categorized as ${getLabel(EXPENSE_CATEGORIES, category)}.`,
        { id: transaction.id, kind: "category", category },
      )} />
    );

  return (
    <div className="min-w-0 space-y-5">
      <SectionHeading
        eyebrow="Activity"
        title="Transactions"
        description={filters.scope === "pending" ? "Mark an entry posted after it clears. Use Edit if its date or amount changed."
          : filters.scope === "uncategorized" ? "Choose a category for each posted expense."
          : "Find an entry, check its details, or make a correction."}
        action={onReturnToReview && <SecondaryButton type="button" className="min-h-11" onClick={onReturnToReview}>{reviewReturnLabel}</SecondaryButton>}
      />

      {savedPurchaseReturnId && <div className="flex flex-wrap items-center justify-between gap-x-4 rounded-xl bg-emerald-50 px-4 py-2 text-sm text-emerald-900">
        <p role="status">{saveStatus === "saving" ? "Money-back entry added. Saving…" : saveStatus === "unsaved"
          ? "Money-back entry added in this tab. Your browser hasn’t saved it." : "Money-back entry saved."}</p>
        <div className="flex flex-wrap gap-x-4">
          <button type="button" className="min-h-11 font-semibold underline underline-offset-4" onClick={() => {
            replaceFilters({ ...DEFAULT_TRANSACTION_FILTERS, sort: filters.sort, focusTransactionId: savedPurchaseReturnId });
            onDismissPurchaseReturnNotice();
          }}>View entry</button>
          <button type="button" className="min-h-11 font-semibold underline underline-offset-4" onClick={onDismissPurchaseReturnNotice}>Dismiss</button>
        </div>
      </div>}

      {sharedPurchases.summaries.size > 0 && <div className="flex flex-wrap items-center justify-between gap-x-4 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2 text-sm text-slate-900">
        <p><strong>{formatCurrency(sharedPurchases.outstandingCents / 100)}</strong> still owed to you on shared purchases</p>
        {filters.type !== "shared-expense" && <button type="button" className="min-h-11 font-semibold text-sky-800 underline underline-offset-4"
          onClick={() => replaceFilters({ ...DEFAULT_TRANSACTION_FILTERS, sort: filters.sort, type: "shared-expense" })}>Show shared purchases</button>}
      </div>}

      <section aria-label="Search and filter transactions" className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
          <Field label="Search transactions">
            <TextInput type="search" value={filters.query} onChange={(event) => update("query", event.target.value)}
              placeholder="Description, note, account, amount…" />
          </Field>
          <label className="block">
            <span className="sr-only mb-1 text-sm font-medium text-slate-950 sm:not-sr-only sm:block">Sort by</span>
            <SelectInput value={filters.sort} onChange={(event) => update("sort", event.target.value as TransactionSort)}>
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="highest">Highest amount</option>
              <option value="lowest">Lowest amount</option>
            </SelectInput>
          </label>
        </div>

        <div className="mt-4 flex flex-wrap items-start gap-2" role="group" aria-label="Transaction status">
          {scopes.map(({ value, label }) => (
            <button key={value} type="button" aria-pressed={filters.scope === value} onClick={() => update("scope", value)}
              className={`min-h-11 rounded-full border px-2.5 text-xs font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 sm:px-3.5 sm:text-sm ${filters.scope === value
                ? "border-[#020b24] bg-[#020b24] text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
              {label}
            </button>
          ))}
        </div>

        {activeDates && <p className="mt-3 text-sm font-medium text-slate-700">{activeDates}</p>}
        {filters.focusTransactionId && <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 text-sm">
          <p className="text-slate-700">Showing the money-back entry you opened</p>
          <button type="button" className="min-h-11 font-semibold text-sky-800 underline underline-offset-4"
            onClick={() => update("focusTransactionId", undefined)}>Show other entries</button>
        </div>}
        {filters.statementTransactionIds && (
          <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 text-sm">
            <p className="text-slate-700">Entries selected from the statement check</p>
            <button type="button" className="min-h-11 font-semibold text-sky-800 underline underline-offset-4"
              onClick={() => update("statementTransactionIds", undefined)}>Show other entries in this period</button>
          </div>
        )}

        <details className="mt-4 border-t border-slate-200 pt-2">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-slate-800">
            More filters{advancedCount > 0 ? ` (${advancedCount} active)` : ""}
          </summary>
          <div className="grid min-w-0 gap-3 pb-2 sm:grid-cols-2 xl:grid-cols-5">
            <Field label="From date">
              <TextInput type="date" className="min-w-0" value={filters.startDate} aria-invalid={invalidDates || undefined}
                aria-describedby={invalidDates ? "ledger-date-error" : undefined} onChange={(event) => update("startDate", event.target.value)} />
            </Field>
            <Field label="To date">
              <TextInput type="date" className="min-w-0" value={filters.endDate} aria-invalid={invalidDates || undefined}
                aria-describedby={invalidDates ? "ledger-date-error" : undefined} onChange={(event) => update("endDate", event.target.value)} />
            </Field>
            <Field label="Account">
              <SelectInput value={filters.account} onChange={(event) => update("account", event.target.value)}>
                <option value="">All accounts</option>
                {data.assetAccounts.length > 0 && <optgroup label="Cash accounts">{data.assetAccounts.map((account) => <option key={account.id} value={`asset:${account.id}`}>{account.name}</option>)}</optgroup>}
                {data.liabilityAccounts.length > 0 && <optgroup label="Liabilities">{data.liabilityAccounts.map((account) => <option key={account.id} value={`liability:${account.id}`}>{account.name}</option>)}</optgroup>}
                {Boolean(data.mealPlanAccounts?.length) && <optgroup label="Meal plans">{data.mealPlanAccounts?.map((account) => <option key={account.id} value={`meal-plan:${account.id}`}>{account.name}</option>)}</optgroup>}
              </SelectInput>
            </Field>
            <Field label="Type">
              <SelectInput value={filters.type} onChange={(event) => update("type", event.target.value as TransactionFilters["type"])}>
                <option value="">All types</option>
                {Object.entries(TRANSACTION_TYPE_LABELS).filter(([value]) => value !== "card-refund").map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                <option value="purchase-return">Purchase refunds and reimbursements</option>
                <option value="shared-expense">Shared purchases</option>
              </SelectInput>
            </Field>
            <Field label="Category">
              <SelectInput value={filters.category} onChange={(event) => update("category", event.target.value)}>
                <option value="">All categories</option>
                <optgroup label="Income and funding">{INCOME_CATEGORIES.map(({ value, label }) => <option key={value} value={`income:${value}`}>{label}</option>)}</optgroup>
                <optgroup label="Expenses">{EXPENSE_CATEGORIES.map(({ value, label }) => <option key={value} value={`expense:${value}`}>{label}</option>)}</optgroup>
              </SelectInput>
            </Field>
          </div>
        </details>

        <div className="mt-2 flex min-h-11 flex-wrap items-center justify-between gap-x-4 text-sm">
          <p role="status" className="text-slate-600">
            {invalidDates ? <span id="ledger-date-error" className="text-rose-800">From date must be on or before To date.</span>
              : `Showing ${rows.length} of ${data.transactions.length} transactions`}
          </p>
          {isFiltered && <button type="button" onClick={clearFilters} className="min-h-11 font-semibold text-sky-800 underline underline-offset-4">Clear filters</button>}
        </div>
      </section>

      {reviewFeedback && (
        <div className={`flex flex-wrap items-center gap-x-4 rounded-xl px-4 py-3 text-sm ${reviewFeedback.accepted ? "bg-emerald-50 text-emerald-900" : "bg-rose-50 text-rose-900"}`}>
          <p role={reviewFeedback.accepted ? "status" : "alert"} ref={reviewStatus} tabIndex={-1}
            className="min-w-0 scroll-mt-48 wrap-anywhere focus:outline-2 md:scroll-mt-36">
            {reviewFeedback.text}
            {reviewFeedback.accepted ? saveStatus === "saving" ? " Saving…" : saveStatus === "unsaved" ? " Changes are only in this tab." : ""
              : changeError && ` ${changeError}`}
          </p>
          {undo && (
            <button type="button" className="min-h-11 font-semibold underline underline-offset-4"
              onClick={() => undoReview(undo)}>
              {undo.kind === "posting" ? "Undo posting" : "Undo category change"}
            </button>
          )}
        </div>
      )}

      <div ref={results} tabIndex={filters.focusTransactionId ? -1 : undefined} role="region" aria-label="Transaction results"
        className="min-w-0 scroll-mt-48 md:scroll-mt-36">
      {rows.length === 0 ? (
        <EmptyState
          title={invalidDates ? "Check the date range" : data.transactions.length ? noResultsTitle(filters.scope) : "Your ledger is empty"}
          description={invalidDates ? "Update the dates above to see results." : data.transactions.length
            ? "Change the filters to review a different set of transactions." : "Record your first transaction to start tracking activity."}
          action={!data.transactions.length && !invalidDates
            ? <SecondaryButton type="button" onClick={onRecord}>Record transaction</SecondaryButton> : undefined}
        />
      ) : (
        <>
          <ul aria-label="Transactions" className="divide-y divide-slate-200 rounded-2xl border border-slate-200 bg-white lg:hidden">
            {rows.map((transaction) => (
              <li key={transaction.id} className="min-w-0 p-4">
                <div className="flex justify-between gap-3">
                  <div className="min-w-0">
                    <p className="wrap-anywhere text-sm font-semibold text-slate-950">{transaction.description}</p>
                    <p className="mt-1 text-xs text-slate-600">{formatDate(transaction.date)} · {transactionTypeLabel(transaction)}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-semibold tabular-nums text-slate-950">{formatCurrency(transaction.amount)}</p>
                    <div className="mt-1"><StatusPill status={transaction.status} /></div>
                  </div>
                </div>
                <p className="mt-2 wrap-anywhere text-sm text-slate-700">
                  {[accountNameForTransaction(transaction, data), transactionCategoryLabel(transaction)].filter(Boolean).join(" · ")}
                </p>
                {categoryAction(transaction)}
                <TransactionDetails transaction={transaction} data={data} shared={sharedPurchases.summaries.get(transaction.id)} />
                <div className="mt-3">{actions(transaction)}</div>
              </li>
            ))}
          </ul>

          <div className="hidden rounded-2xl border border-slate-200 bg-white lg:block">
            <table className="w-full table-fixed text-left text-sm" aria-label="Transactions">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                <tr>
                  <th scope="col" className="w-28 rounded-tl-2xl p-3">Date</th>
                  <th scope="col" className="p-3">Transaction</th>
                  <th scope="col" className="w-[21%] p-3">Account and category</th>
                  <th scope="col" className="w-24 p-3">Status</th>
                  <th scope="col" className="w-28 p-3 text-right">Amount</th>
                  <th scope="col" className="w-44 rounded-tr-2xl p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rows.map((transaction) => (
                  <tr key={transaction.id} className="align-top hover:bg-slate-50/60">
                    <td className="p-3 text-slate-600">{formatDate(transaction.date)}</td>
                    <td className="p-3">
                      <p className="wrap-anywhere font-semibold text-slate-950">{transaction.description}</p>
                      <p className="mt-0.5 text-xs text-slate-600">{transactionTypeLabel(transaction)}</p>
                      <TransactionDetails transaction={transaction} data={data} shared={sharedPurchases.summaries.get(transaction.id)} />
                    </td>
                    <td className="wrap-anywhere p-3 text-slate-700">
                      {accountNameForTransaction(transaction, data)}
                      <span className="mt-0.5 block text-xs text-slate-600">{transactionCategoryLabel(transaction)}</span>
                      {categoryAction(transaction)}
                    </td>
                    <td className="p-3"><StatusPill status={transaction.status} /></td>
                    <td className="wrap-anywhere p-3 text-right font-semibold tabular-nums text-slate-950">{formatCurrency(transaction.amount)}</td>
                    <td className="p-2.5">{actions(transaction)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      </div>
    </div>
  );
}

function noResultsTitle(scope: TransactionScope) {
  if (scope === "pending") return "No pending entries in this view";
  if (scope === "uncategorized") return "No uncategorized expenses in this view";
  return "No matching transactions";
}

function dateRangeLabel(startDate: string, endDate: string) {
  const start = isValidIsoDate(startDate) ? formatDate(startDate) : "";
  const end = isValidIsoDate(endDate) ? formatDate(endDate) : "";
  if (start && end) return start === end ? start : `${start} – ${end}`;
  if (start) return `From ${start}`;
  if (end) return `Through ${end}`;
  return "";
}

function CategoryReview({ transaction, onSave }: { transaction: Transaction; onSave: (category: ExpenseCategory) => void }) {
  const [category, setCategory] = useState<ExpenseCategory | "">("");
  return (
    <details>
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-sky-800"
        aria-label={`Categorize ${transaction.description}`}>Categorize</summary>
      <form className="space-y-2 pb-2" onSubmit={(event) => {
        event.preventDefault();
        if (category) onSave(category);
      }}>
        <Field label="Expense category">
          <SelectInput className="min-w-0" value={category} onChange={(event) => setCategory(event.target.value as ExpenseCategory | "")}>
            <option value="">Choose category</option>
            {EXPENSE_CATEGORIES.filter(({ value }) => value !== "uncategorized").map(({ value, label }) =>
              <option key={value} value={value}>{label}</option>)}
          </SelectInput>
        </Field>
        <SecondaryButton type="submit" className="min-h-11 !px-3" disabled={!category}>Save category</SecondaryButton>
      </form>
    </details>
  );
}

function TransactionDetails({ transaction, data, shared }: {
  transaction: Transaction;
  data: AccountingData;
  shared?: ReturnType<typeof summarizeExpenseShares>;
}) {
  const bill = transactionBillLabel(transaction, data);
  const originalId = purchaseReturnExpenseId(transaction);
  const original = originalId ? data.transactions.find((item) => item.id === originalId) : undefined;
  const shareId = transaction.type === "income" ? transaction.purchaseReturn?.shareId : undefined;
  const reimbursedBy = original?.type === "expense" && shareId ? original.shares?.find((share) => share.id === shareId)?.name : undefined;
  if (!bill && !original && !shared && !transaction.note && transaction.type !== "debt-payment") return null;
  return (
    <details className="mt-2 text-xs text-slate-600">
      <summary className="min-h-9 cursor-pointer py-2.5 font-medium text-sky-800">{shared ? `Split details · ${formatCurrency(shared.outstandingCents / 100)} owed` : "Details"}</summary>
      {bill && <p className="wrap-anywhere">Bill: {bill}</p>}
      {original && <p className="wrap-anywhere">Original purchase: {original.description} · {formatDate(original.date)} · {formatCurrency(original.amount)}</p>}
      {reimbursedBy && <p className="wrap-anywhere">Reimbursed by {reimbursedBy}</p>}
      {shared && <ul className="space-y-2 pb-2">
        {shared.people.map((person) => <li key={person.id} className="wrap-anywhere">
          <span className="font-semibold text-slate-900">{person.name}</span> · {formatCurrency(person.outstandingCents / 100)} owed of {formatCurrency(person.amount)}
          {person.pendingCents > 0 && <span className="block">{formatCurrency(person.pendingCents / 100)} pending</span>}
        </li>)}
        {shared.unassignedCents > 0 && <li>{formatCurrency(shared.unassignedCents / 100)} received without a person assigned. Edit the reimbursement to assign it.</li>}
      </ul>}
      {transaction.type === "debt-payment" && <p>{formatCurrency(transaction.principalAmount)} principal · {formatCurrency(transaction.interestAmount)} interest</p>}
      {transaction.note && <p className="mt-1 wrap-anywhere whitespace-pre-wrap">{transaction.note}</p>}
    </details>
  );
}
