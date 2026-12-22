import { addDays } from "./dates.ts";
import {
  assetBalanceChangeCents,
  calculateAssetBalance,
  calculateLiabilityBalance,
  liabilityBalanceChangeCents,
} from "./engine.ts";
import { toCents } from "./format.ts";
import type { AssetAccount, LiabilityAccount, Transaction } from "./types.ts";

export type StatementAccount =
  | { kind: "asset"; account: AssetAccount }
  | { kind: "liability"; account: LiabilityAccount };

export type StatementLine = {
  id: string;
  date: string;
  description: string;
  amountCents: number;
  imported?: boolean;
};

export type StatementDateMatch = { statementId: string; transactionId: string };
export type StatementPurchaseDraft = { cashAccountId: string; line: StatementLine };
const NEARBY_DAYS = 3;

type EntryGroup = {
  date: string;
  amountCents: number;
  posted: Transaction[];
  pending: Transaction[];
  statement: StatementLine[];
};

function probableDuplicates(group: EntryGroup): EntryGroup[] {
  if (group.posted.length < 2) return [];
  if (group.statement.length > 0) {
    return group.posted.length > group.statement.length ? [group] : [];
  }

  const byDescription = new Map<string, Transaction[]>();
  for (const item of group.posted) {
    const description = item.description.trim().toLowerCase().replace(/\s+/g, " ");
    const entries = byDescription.get(description) ?? [];
    entries.push(item);
    byDescription.set(description, entries);
  }
  return [...byDescription.values()].filter((posted) => posted.length > 1).map((posted) => ({ ...group, posted }));
}

function unmatchedEntries(group: EntryGroup) {
  const posted = [...group.posted];
  const statement = group.statement.filter((line) => {
    const description = line.description.trim().toLowerCase();
    const index = description ? posted.findIndex((item) => item.description.trim().toLowerCase() === description) : -1;
    if (index < 0) return true;
    posted.splice(index, 1);
    return false;
  });
  return { posted: posted.slice(statement.length), statement: statement.slice(posted.length) };
}

export function compareAccountStatement(
  selected: StatementAccount,
  transactions: Transaction[],
  startDate: string,
  endDate: string,
  statementBalanceCents: number,
  lines: StatementLine[],
  dateMatches: StatementDateMatch[] = [],
) {
  const boundary = { date: endDate, includeDate: true };
  const postedBalance = selected.kind === "asset"
    ? calculateAssetBalance(selected.account, transactions, boundary)
    : calculateLiabilityBalance(selected.account, transactions, boundary);
  const postedBalanceCents = toCents(postedBalance);
  const groups = new Map<string, EntryGroup>();
  const bucketKey = (date: string, amountCents: number) => `${date}:${amountCents}`;
  const inPeriod = (date: string) => date >= startDate && date <= endDate;
  const groupFor = (date: string, amountCents: number) => {
    const key = bucketKey(date, amountCents);
    const existing = groups.get(key);
    if (existing) return existing;
    const group: EntryGroup = { date, amountCents, posted: [], pending: [], statement: [] };
    groups.set(key, group);
    return group;
  };

  const balanceChange = selected.kind === "asset" ? assetBalanceChangeCents : liabilityBalanceChangeCents;
  const earliestMatch = addDays(startDate, -NEARBY_DAYS);
  const latestMatch = addDays(endDate, NEARBY_DAYS);
  const postedById = new Map<string, { transaction: Transaction; group: EntryGroup }>();
  let pendingCount = 0;
  for (const transaction of transactions) {
    if (transaction.date < earliestMatch || transaction.date > latestMatch) continue;
    const amountCents = balanceChange(transaction, selected.account.id);
    if (amountCents === 0) continue;
    const group = groupFor(transaction.date, amountCents);
    if (transaction.status === "posted") {
      group.posted.push(transaction);
      postedById.set(transaction.id, { transaction, group });
    }
    else {
      group.pending.push(transaction);
      if (inPeriod(transaction.date)) pendingCount += 1;
    }
  }

  const statementLines = lines.filter((line) => inPeriod(line.date));
  for (const line of statementLines) groupFor(line.date, line.amountCents).statement.push(line);

  const statementsById = new Map(statementLines.map((line) => [line.id, line]));
  const confirmed: { line: StatementLine; transaction: Transaction }[] = [];
  for (const { statementId, transactionId } of dateMatches) {
    const line = statementsById.get(statementId);
    const entry = postedById.get(transactionId);
    if (!line || !entry || line.amountCents !== entry.group.amountCents || line.date === entry.transaction.date ||
        entry.transaction.date < addDays(line.date, -NEARBY_DAYS) || entry.transaction.date > addDays(line.date, NEARBY_DAYS)) continue;
    entry.group.posted = entry.group.posted.filter((item) => item.id !== transactionId);
    groupFor(line.date, line.amountCents).posted.push(entry.transaction);
    confirmed.push({ line, transaction: entry.transaction });
    statementsById.delete(statementId);
    postedById.delete(transactionId);
  }

  const ordered = [...groups.values()].sort((a, b) => a.date.localeCompare(b.date) || a.amountCents - b.amountCents);
  const sparePosted = new Map<string, Transaction[]>();
  const spareLines: StatementLine[] = [];
  for (const group of ordered) {
    const unmatched = unmatchedEntries({
      ...group,
      posted: group.posted.filter(({ id }) => postedById.has(id)),
      statement: group.statement.filter(({ id }) => statementsById.has(id)),
    });
    sparePosted.set(bucketKey(group.date, group.amountCents), unmatched.posted);
    spareLines.push(...unmatched.statement);
  }
  const possibleDateMatches = spareLines.flatMap((line) => {
    const candidates: Transaction[] = [];
    for (let offset = 1; offset <= NEARBY_DAYS && candidates.length < 3; offset += 1) {
      for (const days of [-offset, offset]) {
        candidates.push(...(sparePosted.get(bucketKey(addDays(line.date, days), line.amountCents)) ?? []).slice(0, 3 - candidates.length));
      }
    }
    return candidates.length > 0 ? [{ line, candidates }] : [];
  });
  return {
    postedBalanceCents,
    differenceCents: statementBalanceCents - postedBalanceCents,
    pendingCount,
    statementLines,
    confirmed,
    possibleDateMatches,
    possibleMissing: ordered.filter((group) => group.statement.length > group.posted.length).map((group) => {
      const pendingCandidates: Transaction[] = [];
      for (let offset = -NEARBY_DAYS; offset <= NEARBY_DAYS; offset += 1) {
        pendingCandidates.push(...(groups.get(bucketKey(addDays(group.date, offset), group.amountCents))?.pending ?? []));
      }
      return { ...group, pendingCandidates };
    }),
    possibleDuplicates: ordered.filter((group) => inPeriod(group.date)).flatMap(probableDuplicates),
  };
}
