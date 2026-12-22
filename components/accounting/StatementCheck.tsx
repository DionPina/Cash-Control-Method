"use client";

import { useRef, useState } from "react";

import { formatDate, isValidIsoDate, startOfMonth, todayIso } from "@/lib/accounting/dates";
import { formatCurrency, formatSignedCurrency, parsePositiveAmount, parseSignedAmount, toCents } from "@/lib/accounting/format";
import { createId } from "@/lib/accounting/id";
import { compareAccountStatement, type StatementAccount, type StatementDateMatch, type StatementLine, type StatementPurchaseDraft } from "@/lib/accounting/statementCheck";
import { parseStatementCsv, replaceStatementImport } from "@/lib/accounting/statementCsv";
import type { TransactionScope } from "@/lib/accounting/transactionSearch";
import type { AccountingData, Transaction } from "@/lib/accounting/types";

import { Field, PrimaryButton, SecondaryButton, SectionCard, SelectInput, TextInput } from "./ui";

export type OpenStatementActivity = (
  account: StatementAccount,
  startDate: string,
  endDate: string,
  scope?: TransactionScope,
  transactionIds?: string[],
) => void;

type StatementDraft = {
  startDate: string;
  endDate: string;
  balance: string;
  lines: StatementLine[];
  dateMatches: StatementDateMatch[];
  compared: boolean;
};

const accountKey = ({ kind, account }: StatementAccount) => `${kind}:${account.id}`;

export default function StatementCheck({ data, onOpenActivity, onRecordPurchase }: {
  data: AccountingData;
  onOpenActivity: OpenStatementActivity;
  onRecordPurchase: (draft: StatementPurchaseDraft) => void;
}) {
  const [selectedKey, setSelectedKey] = useState("");
  const [drafts, setDrafts] = useState<Record<string, StatementDraft>>({});
  const today = todayIso();
  const accounts: StatementAccount[] = [
    ...data.assetAccounts.map((account) => ({ kind: "asset" as const, account })),
    ...data.liabilityAccounts.map((account) => ({ kind: "liability" as const, account })),
  ].filter(({ account }) => account.openingBalanceDate <= today);
  const selected = accounts.find((item) => accountKey(item) === selectedKey) ?? accounts[0];

  if (!selected) return null;

  const key = accountKey(selected);
  const monthStart = startOfMonth(today);
  const draft = drafts[key] ?? {
    startDate: selected.account.openingBalanceDate > monthStart ? selected.account.openingBalanceDate : monthStart,
    endDate: today,
    balance: "",
    lines: [],
    dateMatches: [],
    compared: false,
  };

  return (
    <SectionCard tone="white">
      <details>
        <summary className="min-h-11 cursor-pointer py-2 text-lg font-semibold text-slate-950">Compare an account statement</summary>
        <div className="mt-2 max-w-4xl space-y-4">
          <p className="text-sm text-slate-600">Compare the statement’s closing balance with posted transactions in Cash Control. You can also check individual statement entries.</p>
          <div className="max-w-sm">
            <Field label="Statement account">
              <SelectInput value={key} onChange={(event) => setSelectedKey(event.target.value)}>
                {(["asset", "liability"] as const).map((kind) => {
                  const options = accounts.filter((item) => item.kind === kind);
                  return options.length > 0 && <optgroup key={kind} label={kind === "asset" ? "Cash accounts" : "Amounts owed"}>
                    {options.map((item) => <option key={accountKey(item)} value={accountKey(item)}>{item.account.name}</option>)}
                  </optgroup>;
                })}
              </SelectInput>
            </Field>
          </div>
          <StatementForm key={key} selected={selected} draft={draft} today={today} data={data} onOpenActivity={onOpenActivity}
            onRecordPurchase={onRecordPurchase}
            onChange={(update) => setDrafts((current) => ({ ...current, [key]: update(current[key] ?? draft) }))} />
          <p className="text-xs text-slate-600">Statement checks stay in this tab. Use Activity or Record to correct your ledger.</p>
        </div>
      </details>
    </SectionCard>
  );
}

function StatementForm({ selected, draft, today, data, onChange, onOpenActivity, onRecordPurchase }: {
  selected: StatementAccount;
  draft: StatementDraft;
  today: string;
  data: AccountingData;
  onChange: (update: (current: StatementDraft) => StatementDraft) => void;
  onOpenActivity: OpenStatementActivity;
  onRecordPurchase: (draft: StatementPurchaseDraft) => void;
}) {
  const [error, setError] = useState("");
  const { startDate, endDate, balance, compared, lines } = draft;
  const amount = parseSignedAmount(balance);
  const earliest = selected.account.openingBalanceDate;
  const errorMessage = !isValidIsoDate(startDate) || !isValidIsoDate(endDate) || startDate > endDate || endDate > today
    ? "Enter a statement date range that ends today or earlier."
    : startDate < earliest ? `Start on or after ${formatDate(earliest)}, when this account begins in Cash Control.`
      : amount === null ? "Enter the ending balance, with up to two decimal places." : "";
  const results = compared && !errorMessage && amount !== null
    ? compareAccountStatement(selected, data.transactions, startDate, endDate, toCents(amount), lines, draft.dateMatches)
    : null;
  const update = (field: "startDate" | "endDate" | "balance", value: string) => {
    setError("");
    onChange((current) => ({ ...current, [field]: value, compared: false }));
  };
  const openSelectedEntries = (entries: Transaction[]) => {
    const dates = entries.map(({ date }) => date).sort();
    onOpenActivity(selected, dates[0], dates[dates.length - 1], "all", entries.map(({ id }) => id));
  };

  return <>
    <form aria-label="Statement dates and balance" noValidate className="space-y-3" onSubmit={(event) => {
      event.preventDefault();
      setError(errorMessage);
      if (!errorMessage) onChange((current) => ({ ...current, compared: true }));
    }}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Statement starts"><TextInput type="date" className="min-w-0" min={earliest} max={today} value={startDate} onChange={(event) => update("startDate", event.target.value)} /></Field>
        <Field label="Statement ends"><TextInput type="date" className="min-w-0" min={earliest} max={today} value={endDate} onChange={(event) => update("endDate", event.target.value)} /></Field>
        <Field label="Statement ending balance" helper={selected.kind === "asset" ? "Use a minus sign for a negative balance." : "Enter the amount owed. Use a minus sign for a credit balance."}>
          <TextInput value={balance} placeholder="0.00" onChange={(event) => update("balance", event.target.value)} />
        </Field>
      </div>
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
      <PrimaryButton type="submit" className="min-h-11">Compare balances</PrimaryButton>
    </form>

    {results && amount !== null && <>
      <div id="statement-check-result" tabIndex={-1} role="status" className="rounded-2xl bg-sky-50 p-4 text-slate-900">
        <h3 className="font-semibold">{results.differenceCents === 0 ? "Ending balances match" : `Statement is ${formatCurrency(Math.abs(results.differenceCents) / 100)} ${results.differenceCents > 0 ? "higher" : "lower"}`}</h3>
        <dl className="mt-2 grid gap-2 text-sm sm:grid-cols-2">
          <div><dt className="text-slate-600">Statement balance</dt><dd className="wrap-anywhere font-semibold">{formatCurrency(amount)}</dd></div>
          <div><dt className="text-slate-600">Posted balance on {formatDate(endDate)}</dt><dd className="wrap-anywhere font-semibold">{formatCurrency(results.postedBalanceCents / 100)}</dd></div>
        </dl>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SecondaryButton type="button" className="min-h-11" onClick={() => onOpenActivity(selected, startDate, endDate)}>View period in Activity</SecondaryButton>
        {results.pendingCount > 0 && <SecondaryButton type="button" className="min-h-11"
          onClick={() => onOpenActivity(selected, startDate, endDate, "pending")}>Review pending entries ({results.pendingCount})</SecondaryButton>}
      </div>
      <CsvImport onImport={(imported) => onChange((current) => ({
        ...current, ...replaceStatementImport(current.lines, imported, current.dateMatches),
      }))} />
      <EntryForm selected={selected} startDate={startDate} endDate={endDate}
        onAdd={(line) => onChange((current) => ({ ...current, lines: [...current.lines, line] }))} />
      <StatementFindings results={results} lines={lines} startDate={startDate} endDate={endDate}
        onReviewEntries={openSelectedEntries}
        onRecordPurchase={selected.kind === "asset" ? (line) => onRecordPurchase({ cashAccountId: selected.account.id, line }) : undefined}
        onRemove={(id) => onChange((current) => ({ ...current, lines: current.lines.filter((line) => line.id !== id),
          dateMatches: current.dateMatches.filter((match) => match.statementId !== id) }))}
        onMatch={(match) => onChange((current) => ({ ...current, dateMatches: [...current.dateMatches.filter((item) =>
          item.statementId !== match.statementId && item.transactionId !== match.transactionId), match] }))}
        onUnmatch={(id) => onChange((current) => ({ ...current, dateMatches: current.dateMatches.filter((match) => match.statementId !== id) }))} />
    </>}
  </>;
}

function CsvImport({ onImport }: { onImport: (lines: StatementLine[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const importRequest = useRef(0);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  async function importFile(file: File) {
    const request = ++importRequest.current;
    if (file.size > 1_000_000) {
      setMessage({ ok: false, text: "Choose a CSV smaller than 1 MB." });
      return;
    }
    try {
      const result = parseStatementCsv(await file.text());
      if (request !== importRequest.current) return;
      if (!result.ok) {
        setMessage({ ok: false, text: result.error });
        return;
      }
      onImport(result.rows.map((row) => ({ ...row, id: createId("statement"), imported: true })));
      setMessage({ ok: true, text: `Read ${result.rows.length} statement ${result.rows.length === 1 ? "entry" : "entries"}.` });
    } catch {
      if (request === importRequest.current) setMessage({ ok: false, text: "This file couldn’t be read. Try opening it again." });
    }
  }

  return (
    <div className="space-y-2 rounded-xl border border-slate-200 p-4">
      <h3 className="font-semibold text-slate-950">Import statement entries</h3>
      <p className="text-sm text-slate-600">Use a CSV with Date, Description, and Amount columns. Dates can use YYYY-MM-DD or M/D/YYYY. Use negative amounts when the account balance or amount owed goes down.</p>
      <p className="text-sm text-slate-600">A new CSV replaces the previous file. Unchanged rows keep their confirmed matches, and manual entries stay.</p>
      <input ref={input} type="file" accept=".csv,text/csv" aria-label="Statement CSV file" tabIndex={-1} className="sr-only" onChange={(event) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) void importFile(file);
      }} />
      <SecondaryButton type="button" className="min-h-11" onClick={() => input.current?.click()}>Choose CSV file</SecondaryButton>
      {message && <p role={message.ok ? "status" : "alert"} className={`text-sm ${message.ok ? "text-slate-700" : "text-rose-800"}`}>{message.text}</p>}
    </div>
  );
}

function EntryForm({ selected, startDate, endDate, onAdd }: {
  selected: StatementAccount;
  startDate: string;
  endDate: string;
  onAdd: (line: StatementLine) => void;
}) {
  const [date, setDate] = useState(endDate);
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [direction, setDirection] = useState<"in" | "out">("out");
  const [error, setError] = useState("");

  return (
    <form aria-label="Add a statement entry" noValidate className="space-y-3 rounded-xl border border-slate-200 p-4" onSubmit={(event) => {
      event.preventDefault();
      const value = parsePositiveAmount(amount);
      if (!isValidIsoDate(date) || date < startDate || date > endDate || value === null) {
        setError("Choose a date within the period and enter a positive amount with up to two decimal places.");
        return;
      }
      onAdd({ id: createId("statement"), date, description: description.trim(), amountCents: toCents(value) * (direction === "in" ? 1 : -1) });
      setError("");
      setDescription("");
      setAmount("");
    }}>
      <div>
        <h3 className="font-semibold text-slate-950">Check individual statement entries</h3>
        <p className="mt-1 text-sm text-slate-600">Add any lines you want to check. Cash Control compares each date and amount with the posted ledger.</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Entry date"><TextInput type="date" className="min-w-0" min={startDate} max={endDate} value={date} onChange={(event) => setDate(event.target.value)} /></Field>
        <Field label="Direction">
          <SelectInput value={direction} onChange={(event) => setDirection(event.target.value as "in" | "out")}>
            <option value="out">{selected.kind === "asset" ? "Money out" : "Payment or credit"}</option>
            <option value="in">{selected.kind === "asset" ? "Money in" : "Charge or borrowing"}</option>
          </SelectInput>
        </Field>
        <Field label="Entry description (optional)"><TextInput value={description} onChange={(event) => setDescription(event.target.value)} /></Field>
        <Field label="Entry amount" helper={selected.kind === "liability" ? "For loan payments, enter the portion that reduced what you owed." : undefined}>
          <TextInput inputMode="decimal" value={amount} placeholder="0.00" onChange={(event) => setAmount(event.target.value)} />
        </Field>
      </div>
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
      <SecondaryButton type="submit" className="min-h-11">Add statement entry</SecondaryButton>
    </form>
  );
}

function StatementFindings({ results, lines, startDate, endDate, onRemove, onMatch, onUnmatch, onReviewEntries, onRecordPurchase }: {
  results: ReturnType<typeof compareAccountStatement>;
  lines: StatementLine[];
  startDate: string;
  endDate: string;
  onRemove: (id: string) => void;
  onMatch: (match: StatementDateMatch) => void;
  onUnmatch: (id: string) => void;
  onReviewEntries: (entries: Transaction[]) => void;
  onRecordPurchase?: (line: StatementLine) => void;
}) {
  const { statementLines, possibleMissing, possibleDuplicates, possibleDateMatches, confirmed } = results;
  const possibleMatchIds = new Set(possibleDateMatches.map(({ line }) => line.id));
  return (
    <div className="space-y-4">
      {lines.length > 0 && (
        <details className="rounded-xl border border-slate-200 px-4">
          <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold">Statement entries added ({lines.length})</summary>
          <ul className="divide-y divide-slate-200">
            {lines.map((line, index) => <li key={line.id} className="flex flex-wrap items-center justify-between gap-x-3 py-2 text-sm">
              <p className="min-w-0 wrap-anywhere">{line.description || "Statement entry"} · {formatDate(line.date)} · {formatSignedCurrency(line.amountCents / 100)}
                {(line.date < startDate || line.date > endDate) && " · Outside this period"}</p>
              <button type="button" className="min-h-11 font-semibold text-sky-800 underline underline-offset-4"
                aria-label={`Remove statement entry ${index + 1}`} onClick={() => onRemove(line.id)}>Remove</button>
            </li>)}
          </ul>
        </details>
      )}
      {possibleDateMatches.length > 0 && (
        <div className="space-y-3 rounded-xl border border-slate-200 p-4">
          <h3 className="font-semibold text-slate-950">Possible matches on nearby dates</h3>
          <p className="text-sm text-slate-600">These posted entries have the same amount within three days. Confirm a match after checking the statement description and ledger entry.</p>
          <ul className="divide-y divide-slate-200">
            {possibleDateMatches.map(({ line, candidates }) => <li key={line.id} className="space-y-2 py-3">
              <p className="wrap-anywhere text-sm font-semibold">{line.description || "Statement entry"} · {formatDate(line.date)} · {formatSignedCurrency(line.amountCents / 100)}</p>
              {candidates.map((transaction) => <SecondaryButton key={transaction.id} type="button" className="min-h-11 max-w-full wrap-anywhere"
                onClick={() => onMatch({ statementId: line.id, transactionId: transaction.id })}>
                Match {transaction.description} on {formatDate(transaction.date)}
              </SecondaryButton>)}
              <button type="button" className="min-h-11 font-semibold text-sky-800 underline underline-offset-4"
                onClick={() => onReviewEntries(candidates)}>Review date candidates</button>
            </li>)}
          </ul>
        </div>
      )}
      {confirmed.length > 0 && (
        <div className="space-y-2 rounded-xl border border-slate-200 p-4">
          <h3 className="font-semibold text-slate-950">Confirmed date matches</h3>
          <p className="text-sm text-slate-600">These matches apply to this check. Balances still use the dates recorded in Activity.</p>
          <ul className="divide-y divide-slate-200">
            {confirmed.map(({ line, transaction }) => <li key={line.id} className="flex flex-wrap items-center justify-between gap-x-3 py-2 text-sm">
              <p className="min-w-0 wrap-anywhere">{line.description || "Statement entry"} on {formatDate(line.date)} matched to {transaction.description} on {formatDate(transaction.date)}</p>
              <div className="flex flex-wrap gap-x-3">
                <button type="button" className="min-h-11 font-semibold text-sky-800 underline underline-offset-4" onClick={() => onReviewEntries([transaction])}>View matched entry</button>
                <button type="button" className="min-h-11 font-semibold text-sky-800 underline underline-offset-4" onClick={() => onUnmatch(line.id)}>Undo match</button>
              </div>
            </li>)}
          </ul>
        </div>
      )}
      {possibleMissing.length > 0 && (
        <div className="rounded-xl border border-slate-200 p-4">
          <h3 className="font-semibold text-slate-950">{possibleDateMatches.length > 0 ? "Entries without a same-date match" : "Possible missing entries"}</h3>
          <ul className="mt-2 space-y-3 text-sm">
            {possibleMissing.map((group) => <li key={`${group.date}:${group.amountCents}`}>
              <p className="font-semibold">{formatDate(group.date)} · {formatSignedCurrency(group.amountCents / 100)}</p>
              <p>{group.statement.length} statement {group.statement.length === 1 ? "entry" : "entries"} · {group.posted.length} posted {group.posted.length === 1 ? "match" : "matches"}{group.pending.length > 0 ? ` · ${group.pending.length} still pending` : ""}</p>
              {group.statement.some((line) => line.description) && <p className="wrap-anywhere text-slate-600">{group.statement.map((line) => line.description).filter(Boolean).join(" · ")}</p>}
              {group.pendingCandidates.length > 0 && <button type="button" className="min-h-11 font-semibold text-sky-800 underline underline-offset-4"
                onClick={() => onReviewEntries(group.pendingCandidates)}>Review pending candidates ({group.pendingCandidates.length})</button>}
              {onRecordPurchase && group.amountCents < 0 && group.posted.length === 0 && group.pendingCandidates.length === 0 &&
                group.statement.length === 1 && !possibleMatchIds.has(group.statement[0].id) && (
                  <SecondaryButton type="button" className="mt-2 min-h-11" onClick={() => onRecordPurchase(group.statement[0])}>Start purchase draft</SecondaryButton>
                )}
            </li>)}
          </ul>
        </div>
      )}
      {possibleDuplicates.length > 0 && (
        <div className="rounded-xl border border-slate-200 p-4">
          <h3 className="font-semibold text-slate-950">Possible duplicate transactions</h3>
          <p className="mt-1 text-sm text-slate-600">Compare these entries with your statement before editing or deleting anything.</p>
          <ul className="mt-2 space-y-3 text-sm">
            {possibleDuplicates.map((group) => <li key={group.posted[0].id}>
              <p className="font-semibold">{formatDate(group.date)} · {formatSignedCurrency(group.amountCents / 100)}</p>
              <p className="wrap-anywhere">{group.posted.map((item) => item.description).join(" · ")}</p>
              {group.statement.length > 0 && <p className="text-slate-600">{group.posted.length} posted entries · {group.statement.length} statement {group.statement.length === 1 ? "entry" : "entries"} entered</p>}
              <button type="button" className="min-h-11 font-semibold text-sky-800 underline underline-offset-4"
                onClick={() => onReviewEntries(group.posted)}>Review possible duplicates</button>
            </li>)}
          </ul>
        </div>
      )}
      {statementLines.length > 0 && possibleMissing.length === 0 && possibleDuplicates.length === 0 && (
        <p className="text-sm text-slate-600">All statement entries in this period are matched.</p>
      )}
    </div>
  );
}
