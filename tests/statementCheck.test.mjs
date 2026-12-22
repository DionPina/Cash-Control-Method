import assert from "node:assert/strict";
import test from "node:test";

import { parseSignedAmount } from "../lib/accounting/format.ts";
import { compareAccountStatement } from "../lib/accounting/statementCheck.ts";
import { parseStatementCsv, replaceStatementImport } from "../lib/accounting/statementCsv.ts";

const selected = {
  kind: "asset",
  account: { id: "checking", name: "Checking", type: "checking", openingBalance: 100, openingBalanceDate: "2026-03-01" },
};

function expense(id, date, amount, description = id, status = "posted", paymentAccountId = "checking") {
  return {
    id, date, amount, description, status, type: "expense", paymentAccountType: "asset", paymentAccountId,
    category: "groceries", createdAt: `${date}T12:00:00Z`,
  };
}

test("statement check uses the posted closing balance and separates duplicate and missing candidates", () => {
  const transactions = [
    expense("before", "2026-03-02", 10),
    expense("market-one", "2026-03-05", 12.50, "Campus Market"),
    expense("market-two", "2026-03-05", 12.50, "campus  MARKET"),
    expense("related-pending", "2026-03-07", 7, "Transit", "pending"),
    expense("after", "2026-03-11", 10),
    expense("other-account", "2026-03-05", 99, "Other account", "posted", "savings"),
    { ...expense("transfer-in", "2026-03-05", 8), type: "transfer", sourceAssetAccountId: "savings", destinationAssetAccountId: "checking" },
  ];
  const lines = [
    { id: "market-statement", date: "2026-03-05", amountCents: -1250, description: "Campus Market" },
    { id: "transit-statement", date: "2026-03-07", amountCents: -700, description: "Transit" },
    { id: "opposite-direction", date: "2026-03-05", amountCents: -800, description: "Other debit" },
    { id: "outside", date: "2026-03-02", amountCents: -1000, description: "Previous period" },
  ];
  const result = compareAccountStatement(selected, transactions, "2026-03-04", "2026-03-10", 7900, lines);

  assert.equal(result.postedBalanceCents, 7300);
  assert.equal(result.differenceCents, 600);
  assert.equal(result.pendingCount, 1);
  assert.equal(result.statementLines.length, 3);
  assert.deepEqual(result.possibleMissing.map((group) => [group.statement[0].id, group.pending.length]), [
    ["opposite-direction", 0],
    ["transit-statement", 1],
  ]);
  assert.deepEqual(result.possibleDuplicates.map((group) => group.posted.map(({ id }) => id)), [["market-one", "market-two"]]);
});

test("repeat purchases match one-for-one when both statement entries are present", () => {
  const transactions = [expense("first", "2026-03-05", 12.50, "Campus Market"), expense("second", "2026-03-05", 12.50, "Campus Market")];
  const line = { id: "one", date: "2026-03-05", amountCents: -1250, description: "Campus Market" };
  const check = (lines) => compareAccountStatement(selected, transactions, "2026-03-01", "2026-03-10", 7500, lines);
  assert.equal(check([]).possibleDuplicates.length, 1);
  assert.equal(check([line]).possibleDuplicates.length, 1);
  assert.equal(check([line, { ...line, id: "two" }]).possibleDuplicates.length, 0);
  assert.equal(check([line, { ...line, id: "two" }, { ...line, id: "three" }]).possibleMissing.length, 1);
});

test("amount owed comparison matches principal while cash comparison matches the whole payment", () => {
  const payment = {
    id: "loan-payment", type: "debt-payment", date: "2026-03-10", amount: 45.25, principalAmount: 40, interestAmount: 5.25,
    cashAccountId: "checking", liabilityAccountId: "loan", status: "posted", description: "Loan payment",
    createdAt: "2026-03-10T12:00:00Z",
  };
  const loan = {
    kind: "liability",
    account: { id: "loan", name: "Loan", type: "student-loan", openingBalance: 300, openingBalanceDate: "2026-03-01" },
  };
  const line = { id: "loan-statement", date: "2026-03-10", description: "Payment", amountCents: -4000 };
  const loanResult = compareAccountStatement(loan, [payment], "2026-03-01", "2026-03-10", 26000, [line]);
  const cashResult = compareAccountStatement(selected, [payment], "2026-03-01", "2026-03-10", 5475, [{ ...line, amountCents: -4525 }]);
  for (const result of [loanResult, cashResult]) {
    assert.equal(result.differenceCents, 0);
    assert.equal(result.possibleMissing.length, 0);
  }
  assert.equal(parseSignedAmount("-$1,234.56"), -1234.56);
  assert.equal(parseSignedAmount("($1,234.56)"), -1234.56);
  assert.equal(parseSignedAmount("$−12.50"), -12.5);
  assert.equal(parseSignedAmount("0"), 0);
  assert.equal(parseSignedAmount("-"), null);
  assert.equal(parseSignedAmount(""), null);
  assert.equal(parseSignedAmount("12.001"), null);
});

test("a repeat import retains confirmed row IDs while keeping repeated entries one-for-one", () => {
  const market = { date: "2026-03-05", amountCents: -1250, description: "Campus   market" };
  const previous = [
    { ...market, id: "market-old", imported: true },
    { ...market, id: "market-confirmed", imported: true },
    { ...market, id: "manual", date: "2026-03-07" },
  ];
  const incoming = [
    { ...market, id: "new", description: "Campus Market" },
    { ...market, id: "manual-already-entered", date: "2026-03-07" },
  ];
  const result = replaceStatementImport(previous, incoming, [{ statementId: "market-confirmed", transactionId: "posted-market" }]);
  assert.deepEqual(result.lines.map(({ id }) => id), ["manual", "market-confirmed"]);
  assert.deepEqual(result.dateMatches, [{ statementId: "market-confirmed", transactionId: "posted-market" }]);
});

test("statement CSV accepts quoted descriptions, signed amounts and common dates", () => {
  const result = parseStatementCsv('\uFEFFDescription,Amount,Date,Reference\r\n"Market, West","-$1,234.50",3/5/2026,abc\r\n"Work ""Campus""",30.25,2026-03-07,def\r\n');
  assert.deepEqual(result, { ok: true, rows: [
    { date: "2026-03-05", amountCents: -123450, description: "Market, West" },
    { date: "2026-03-07", amountCents: 3025, description: 'Work "Campus"' },
  ] });
  assert.equal(parseStatementCsv("Date,Date,Amount\n2026-03-05,2026-03-06,0").ok, false);
  assert.equal(parseStatementCsv("Date,Description,Amount\n2026-02-30,Market,-12.50").ok, false);
});

test("nearby-date suggestions reserve exact matches first and confirmation stays one-to-one", () => {
  const exact = expense("exact", "2026-03-05", 12.50);
  const near = expense("near", "2026-03-07", 12.50);
  const transactions = [exact, near, expense("other-account", "2026-03-06", 12.50, "Other", "posted", "savings")];
  const lines = [
    { id: "same-date", date: "2026-03-05", amountCents: -1250, description: "Exact" },
    { id: "shifted", date: "2026-03-06", amountCents: -1250, description: "Shifted" },
  ];
  const check = (matches) => compareAccountStatement(selected, transactions, "2026-03-05", "2026-03-06", 7500, lines, matches);
  const suggested = check([]);
  assert.deepEqual(suggested.possibleDateMatches[0].candidates.map(({ id }) => id), ["near"]);
  const confirmed = check([{ statementId: "shifted", transactionId: "near" }]);
  assert.equal(confirmed.possibleMissing.length, 0);
  assert.equal(confirmed.possibleDateMatches.length, 0);
  assert.equal(confirmed.confirmed.length, 1);
  assert.equal(confirmed.postedBalanceCents, suggested.postedBalanceCents);
});

test("a nearby pending purchase is a review candidate across the statement boundary", () => {
  const pending = expense("pending", "2026-03-03", 7, "Transit", "pending");
  const line = { id: "statement", date: "2026-03-05", amountCents: -700, description: "Transit fare" };
  const result = compareAccountStatement(selected, [pending], "2026-03-04", "2026-03-10", 9300, [line]);
  assert.equal(result.pendingCount, 0);
  assert.deepEqual(result.possibleMissing[0].pendingCandidates.map(({ id }) => id), ["pending"]);
  assert.equal(result.possibleDateMatches.length, 0);
});
