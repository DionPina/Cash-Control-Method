import assert from "node:assert/strict";
import test from "node:test";

import { createAccountingBackup, parseAccountingBackup } from "../lib/accounting/persistence.ts";
import { comparePreviousMonth, generateMonthlyReport } from "../lib/accounting/reports.ts";
import { createReviewSnapshot } from "../lib/accounting/reviewSnapshots.ts";

const account = { id: "cash", name: "Checking", type: "checking", openingBalance: 300, openingBalanceDate: "2026-01-01" };
const expense = (id, date, amount, status = "posted") => ({
  id, date, amount, status, description: id, createdAt: `${date}T12:00:00.000Z`, type: "expense",
  paymentAccountId: "cash", paymentAccountType: "asset", category: "uncategorized",
});
const data = {
  version: 1, assetAccounts: [account], liabilityAccounts: [],
  transactions: [
    expense("January groceries", "2026-01-07", 30),
    expense("January late spend", "2026-01-25", 50),
    expense("February groceries", "2026-02-08", 42),
    expense("February late spend", "2026-02-24", 60),
    expense("February pending", "2026-02-10", 10, "pending"),
  ],
};

test("review snapshot preserves recorded cents and unresolved counts through backups", () => {
  const snapshot = createReviewSnapshot(data, "monthly", "2026-02-08", "2026-03-01T12:00:00.000Z");
  assert.equal(snapshot.startDate, "2026-02-01");
  assert.equal(snapshot.endDate, "2026-02-28");
  assert.equal(snapshot.spendingCents, 10200);
  assert.equal(snapshot.pendingCount, 1);
  assert.equal(snapshot.uncategorizedCount, 2);
  const backup = createAccountingBackup({ ...data, reviewSnapshots: [snapshot] });
  assert.deepEqual(parseAccountingBackup(backup).data?.reviewSnapshots, [snapshot]);
  assert.equal(parseAccountingBackup({ ...backup, data: { ...backup.data, reviewSnapshots: [snapshot, snapshot] } }).ok, false);
  assert.equal(parseAccountingBackup({ ...backup, data: { ...backup.data, reviewSnapshots: [{ ...snapshot, endDate: "2026-02-27" }] } }).ok, false);
});

test("an ongoing month compares equal elapsed days, while a completed month compares full months", () => {
  const monthly = generateMonthlyReport(data, "2026-02-01");
  const partial = comparePreviousMonth(data, monthly, "2026-02-10");
  assert.equal(partial.current.endDate, "2026-02-10");
  assert.equal(partial.previous.endDate, "2026-01-10");
  assert.equal(partial.current.totalExpensesIncurred, 42);
  assert.equal(partial.previous.totalExpensesIncurred, 30);
  assert.equal(comparePreviousMonth(data, monthly, "2026-03-01").previous.totalExpensesIncurred, 80);
});
