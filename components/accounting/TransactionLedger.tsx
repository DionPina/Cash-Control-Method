"use client";

import { useMemo } from "react";

import { EXPENSE_CATEGORIES, INCOME_CATEGORIES, TRANSACTION_TYPE_LABELS } from "@/lib/accounting/constants";
import { formatDate } from "@/lib/accounting/dates";
import { accountNameForTransaction } from "@/lib/accounting/engine";
import { formatCurrency } from "@/lib/accounting/format";
import {
  DEFAULT_TRANSACTION_FILTERS,
  searchTransactions,
  transactionBillLabel,
  transactionCategoryLabel,
  type TransactionFilters,
  type TransactionScope,
  type TransactionSort,
} from "@/lib/accounting/transactionSearch";
import type { AccountingData, Transaction } from "@/lib/accounting/types";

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
};

export default function TransactionLedger({ data, filters, onFiltersChange, onEdit, onDelete, onRecord }: TransactionLedgerProps) {
  const invalidDates = Boolean(filters.startDate && filters.endDate && filters.startDate > filters.endDate);
  const rows = useMemo(() => invalidDates ? [] : searchTransactions(data, filters), [data, filters, invalidDates]);
  const advancedCount = [filters.account, filters.type, filters.category, filters.startDate, filters.endDate].filter(Boolean).length;
  const isFiltered = Boolean(filters.query.trim() || filters.scope !== "all" || advancedCount);
  const update = <K extends keyof TransactionFilters>(key: K, value: TransactionFilters[K]) =>
    onFiltersChange({ ...filters, [key]: value });

  const clearFilters = () => onFiltersChange({ ...DEFAULT_TRANSACTION_FILTERS, sort: filters.sort });

  const requestDelete = (transaction: Transaction) => {
    if (window.confirm(`Delete “${transaction.description}” for ${formatCurrency(transaction.amount)}? Account balances and reports will update immediately.`)) {
      onDelete(transaction.id);
    }
  };

  const actions = (transaction: Transaction) => (
    <div className="flex flex-wrap gap-2 lg:flex-nowrap lg:justify-end">
      <SecondaryButton type="button" className="min-h-11 !px-3" onClick={() => onEdit(transaction)}>Edit</SecondaryButton>
      <DangerButton type="button" className="min-h-11 !px-3" onClick={() => requestDelete(transaction)}>Delete</DangerButton>
    </div>
  );

  return (
    <div className="min-w-0 space-y-5">
      <SectionHeading
        eyebrow="Activity"
        title="Transactions"
        description="Find an entry, check its details, or make a correction."
      />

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
                {Object.entries(TRANSACTION_TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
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

      {rows.length === 0 ? (
        <EmptyState
          title={invalidDates ? "Check the date range" : data.transactions.length ? "No matching transactions" : "Your ledger is empty"}
          description={invalidDates ? "Update the dates above to see results." : data.transactions.length
            ? "Try a shorter search or remove a filter." : "Record your first transaction to start tracking activity."}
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
                    <p className="mt-1 text-xs text-slate-600">{formatDate(transaction.date)} · {TRANSACTION_TYPE_LABELS[transaction.type]}</p>
                  </div>
                  <div className="shrink-0 text-right">
                    <p className="text-sm font-semibold tabular-nums text-slate-950">{formatCurrency(transaction.amount)}</p>
                    <div className="mt-1"><StatusPill status={transaction.status} /></div>
                  </div>
                </div>
                <p className="mt-2 wrap-anywhere text-sm text-slate-700">
                  {[accountNameForTransaction(transaction, data), transactionCategoryLabel(transaction)].filter(Boolean).join(" · ")}
                </p>
                <TransactionDetails transaction={transaction} data={data} />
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
                      <p className="mt-0.5 text-xs text-slate-600">{TRANSACTION_TYPE_LABELS[transaction.type]}</p>
                      <TransactionDetails transaction={transaction} data={data} />
                    </td>
                    <td className="wrap-anywhere p-3 text-slate-700">
                      {accountNameForTransaction(transaction, data)}
                      <span className="mt-0.5 block text-xs text-slate-600">{transactionCategoryLabel(transaction)}</span>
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
  );
}

function TransactionDetails({ transaction, data }: { transaction: Transaction; data: AccountingData }) {
  const bill = transactionBillLabel(transaction, data);
  if (!bill && !transaction.note && transaction.type !== "debt-payment") return null;
  return (
    <details className="mt-2 text-xs text-slate-600">
      <summary className="min-h-9 cursor-pointer py-2.5 font-medium text-sky-800">Details</summary>
      {bill && <p className="wrap-anywhere">Bill: {bill}</p>}
      {transaction.type === "debt-payment" && <p>{formatCurrency(transaction.principalAmount)} principal · {formatCurrency(transaction.interestAmount)} interest</p>}
      {transaction.note && <p className="mt-1 wrap-anywhere whitespace-pre-wrap">{transaction.note}</p>}
    </details>
  );
}
