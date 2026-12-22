import assert from "node:assert/strict";
import test from "node:test";

import {
  calculateAssetBalance,
  calculateFinancialPosition,
  calculateLiabilityBalance,
  calculateMealPlanBalance,
} from "../lib/accounting/engine.ts";
import {
  generateMonthlyReport,
  groupIncomeAndFunding,
} from "../lib/accounting/reports.ts";
import {
  budgetVariances,
  budgetAmountForMonth,
  calculateProtectedCash,
  calculateLiabilityReserves,
  calculatePlanProgress,
  calculateSafeToSpend,
  planForMonth,
  totalCategoryBudget,
} from "../lib/accounting/planning.ts";
import {
  createAccountingBackup,
  migrateAndValidate,
  parseAccountingBackup,
} from "../lib/accounting/persistence.ts";
import { buildOnboardingData } from "../lib/accounting/onboarding.ts";
import { createSampleData } from "../lib/accounting/sampleData.ts";
import { billOccurrences } from "../lib/accounting/obligations.ts";
import { indexReimbursements, summarizeExpenseShares } from "../lib/accounting/sharedExpenses.ts";
import { parseNonNegativeAmount, parsePositiveAmount } from "../lib/accounting/format.ts";
import {
  validateAssetAccount,
  validateTransaction,
} from "../lib/accounting/validation.ts";

const checking = {
  id: "checking",
  name: "Checking",
  type: "checking",
  openingBalance: 1_000,
  openingBalanceDate: "2026-01-01",
};
const savings = {
  id: "savings",
  name: "Savings",
  type: "savings",
  openingBalance: 500,
  openingBalanceDate: "2026-01-01",
};
const card = {
  id: "card",
  name: "Credit Card",
  type: "credit-card",
  openingBalance: 300,
  openingBalanceDate: "2026-01-01",
};
const loan = {
  id: "loan",
  name: "Student Loan",
  type: "student-loan",
  openingBalance: 2_000,
  openingBalanceDate: "2026-01-01",
};

test("a posted merchant refund reopens the linked bill without counting a pending refund or personal reimbursement", () => {
  const bill = { id: "phone", name: "Phone", amount: 100, dueDay: 18, firstMonth: "2026-01", category: "phone-internet" };
  const payment = { id: "paid-phone", type: "expense", date: "2026-01-11", createdAt: "2026-01-11T12:00:00Z", description: "Phone payment",
    amount: 100, status: "posted", category: bill.category, paymentAccountType: "asset", paymentAccountId: checking.id,
    billPayment: { obligationId: bill.id, month: "2026-01" } };
  const refund = { id: "refund", type: "income", date: "2026-01-13", createdAt: "2026-01-13T12:00:00Z", description: "Phone refund",
    amount: 25, status: "posted", destinationAssetAccountId: checking.id, category: "refund",
    purchaseReturn: { expenseId: payment.id, kind: "refund" } };
  const pending = { ...refund, id: "pending", amount: 15, status: "pending" };
  const reimbursement = { ...refund, id: "reimbursement", amount: 20, purchaseReturn: { expenseId: payment.id, kind: "reimbursement" } };
  const data = { version: 1, assetAccounts: [checking], liabilityAccounts: [], obligations: [bill], transactions: [payment, refund, pending, reimbursement] };
  assert.equal(billOccurrences(data, "2026-01-12", "2026-01-18")[0].remaining, 0);
  assert.equal(billOccurrences(data, "2026-01-14", "2026-01-18")[0].toReserve, 25);
  const cardPayment = { ...payment, paymentAccountType: "liability", paymentAccountId: card.id };
  const cardRefund = { ...refund, type: "card-refund", purchaseReturn: undefined, expenseId: payment.id, liabilityAccountId: card.id };
  assert.equal(billOccurrences({ ...data, liabilityAccounts: [card], transactions: [cardPayment, cardRefund] }, "2026-01-14", "2026-01-18")[0].remaining, 25);
});

test("shared expenses preserve the full cash outflow and reconcile individual reimbursements", () => {
  const shares = [{ id: "sam", name: "Sam", amount: 15.15 }, { id: "jo", name: "Jo", amount: 20.20 }];
  const purchase = { id: "group", type: "expense", description: "Group outing", date: "2026-01-10", amount: 55.55,
    status: "posted", createdAt: "2026-01-10T12:00:00Z", paymentAccountType: "asset", paymentAccountId: checking.id,
    category: "entertainment", shares };
  const receipt = { id: "jo-receipt", type: "income", description: "Jo’s reimbursement", date: "2026-01-12", amount: 10.10,
    status: "posted", createdAt: "2026-01-12T12:00:00Z", destinationAssetAccountId: checking.id, category: "refund",
    purchaseReturn: { expenseId: purchase.id, kind: "reimbursement", shareId: "jo" } };
  const pending = { ...receipt, id: "sam-receipt", amount: 5.05, status: "pending", purchaseReturn: { ...receipt.purchaseReturn, shareId: "sam" } };
  const earlier = { ...receipt, id: "earlier", amount: 2.02, purchaseReturn: { expenseId: purchase.id, kind: "reimbursement" } };
  const data = { version: 1, assetAccounts: [checking], liabilityAccounts: [], transactions: [purchase, receipt, pending, earlier] };
  const backup = createAccountingBackup(data);
  assert.equal(backup.data.transactions[0].shares[0].amount, 1515);
  const restored = parseAccountingBackup(backup);
  assert.equal(restored.ok, true);
  assert.deepEqual(restored.data.transactions[0].shares, shares);
  const summary = summarizeExpenseShares(shares, indexReimbursements(restored.data.transactions, receipt.date).get(purchase.id));
  assert.equal(summary.outstandingCents, 2323);
  assert.equal(summary.people[0].pendingCents, 505);
  assert.equal(summary.people[1].outstandingCents, 1010);
  const report = generateMonthlyReport(restored.data, receipt.date);
  assert.equal(report.cashExpensesPaid, 55.55);
  assert.equal(report.endingPosition.totalCash, 956.57);
  assert.equal(report.incomeFunding, 0);
  assert.match(migrateAndValidate({ ...data, transactions: [purchase, receipt, { ...pending, amount: 15.16 }] }).error, /Sam’s remaining share/);
  assert.match(migrateAndValidate({ ...data, transactions: [{ ...purchase, shares: [shares[0]] }, receipt] }).error, /keep the share for this reimbursement/i);
  const oversizedRefund = { ...receipt, id: "refund", amount: 20.21, purchaseReturn: { expenseId: purchase.id, kind: "refund" } };
  assert.match(migrateAndValidate({ ...data, transactions: [purchase, receipt, oversizedRefund] }).error, /shared amounts|other shares/);
});

test("linked cash returns post on receipt, survive backups, and stay out of income and funding", () => {
  const purchase = { id: "purchase", type: "expense", description: "Textbook", date: "2026-01-31", amount: 100.01,
    status: "posted", createdAt: "2026-01-31T12:00:00Z", paymentAccountType: "asset", paymentAccountId: "checking", category: "textbooks-school-supplies" };
  const refund = { id: "receipt", type: "income", description: "Textbook return", date: "2026-02-02", amount: 60.01,
    status: "posted", createdAt: "2026-02-02T12:00:00Z", destinationAssetAccountId: "checking", category: "refund",
    purchaseReturn: { expenseId: purchase.id, kind: "refund" } };
  const pending = { ...refund, id: "pending", amount: 40, status: "pending", purchaseReturn: { expenseId: purchase.id, kind: "reimbursement" } };
  const data = { version: 1, assetAccounts: [checking], liabilityAccounts: [], transactions: [purchase, refund, pending] };
  const backup = parseAccountingBackup(createAccountingBackup(data));
  assert.equal(backup.ok, true);
  assert.deepEqual(backup.data.transactions[1].purchaseReturn, refund.purchaseReturn);
  const january = generateMonthlyReport(data, purchase.date);
  const february = generateMonthlyReport(data, refund.date);
  assert.equal(january.totalExpensesIncurred, 100.01);
  assert.equal(january.purchaseReturnsReceived, 0);
  assert.equal(february.purchaseReturnsReceived, 60.01);
  assert.equal(february.endingPosition.totalCash, 960);
  assert.equal(february.incomeFunding, 0);
  assert.equal(groupIncomeAndFunding(february).refundsOther, 0);
  assert.match(migrateAndValidate({ ...data, transactions: [purchase, refund, { ...pending, amount: 40.01 }] }).error, /left to refund or reimburse/);
  assert.match(migrateAndValidate({ ...data, transactions: [refund] }).error, /original posted purchase/);
  assert.match(migrateAndValidate({ ...data, transactions: [{ ...purchase, status: "pending" }, refund] }).error, /original posted purchase/);
  assert.match(migrateAndValidate({ ...data, transactions: [purchase, { ...refund, date: "2026-01-30" }] }).error, /before the original purchase/);
});

test("a card refund releases only its card reserve and can offset future card purchases", () => {
  const originalCard = { ...card, openingBalance: 0 };
  const purchase = { id: "purchase", type: "expense", description: "Textbook", date: "2026-01-10", amount: 100,
    status: "posted", createdAt: "2026-01-10T12:00:00Z", paymentAccountType: "liability", paymentAccountId: card.id, category: "textbooks-school-supplies" };
  const refund = { id: "card-credit", type: "card-refund", description: "Book refund", date: "2026-01-12", amount: 30.10,
    status: "posted", createdAt: "2026-01-12T12:00:00Z", expenseId: purchase.id, liabilityAccountId: card.id };
  const payment = { id: "payoff", type: "debt-payment", description: "Paid original card statement", date: "2026-01-15", amount: 100,
    status: "posted", createdAt: "2026-01-15T12:00:00Z", cashAccountId: checking.id, liabilityAccountId: card.id, principalAmount: 100, interestAmount: 0 };
  const data = { version: 1, assetAccounts: [checking], liabilityAccounts: [originalCard, loan], transactions: [purchase, refund, payment] };
  assert.equal(calculateLiabilityReserves(data, refund.date).cardPaymentReserve, 69.90);
  assert.equal(calculateLiabilityReserves({ ...data, transactions: [purchase, { ...refund, status: "pending" }] }, refund.date).cardPaymentReserve, 100);
  const report = generateMonthlyReport(data, "2026-01-15");
  assert.equal(report.endingPosition.totalCash, 900);
  assert.equal(report.endingPosition.totalLiabilities, 2000);
  assert.equal(report.endingPosition.totalCardCredit, 30.10);
  assert.equal(report.endingPosition.netFinancialPosition, -1069.90);
  assert.equal(report.cardRefundsReceived, 30.10);
  assert.equal(report.purchaseReturnsReceived, 0);
  assert.equal(report.incomeFunding, 0);
  const nextPurchase = { ...purchase, id: "next", date: "2026-02-01", amount: 40.25 };
  const restored = parseAccountingBackup(createAccountingBackup({ ...data, transactions: [...data.transactions, nextPurchase] }));
  assert.equal(restored.ok, true);
  assert.equal(calculateLiabilityReserves(restored.data, nextPurchase.date).cardPaymentReserve, 10.15);
  assert.match(migrateAndValidate({ ...data, transactions: [purchase, { ...refund, liabilityAccountId: loan.id }] }).error, /credit card used for the original/);
  const cashReturn = { ...refund, id: "cash-receipt", type: "income", amount: 70, category: "refund", destinationAssetAccountId: checking.id,
    purchaseReturn: { expenseId: purchase.id, kind: "reimbursement" } };
  assert.match(migrateAndValidate({ ...data, transactions: [purchase, refund, cashReturn] }).error, /left to refund or reimburse/);
});

const transactions = [
  {
    id: "income",
    type: "income",
    date: "2026-01-02",
    description: "Paycheck",
    amount: 1_000,
    destinationAssetAccountId: "checking",
    category: "wages-salary",
    status: "posted",
    createdAt: "2026-01-02T12:00:00.000Z",
  },
  {
    id: "cash-expense",
    type: "expense",
    date: "2026-01-03",
    description: "Groceries",
    amount: 100,
    paymentAccountType: "asset",
    paymentAccountId: "checking",
    category: "groceries",
    status: "posted",
    createdAt: "2026-01-03T12:00:00.000Z",
  },
  {
    id: "card-expense",
    type: "expense",
    date: "2026-01-04",
    description: "Books",
    amount: 200,
    paymentAccountType: "liability",
    paymentAccountId: "card",
    category: "textbooks-school-supplies",
    status: "posted",
    createdAt: "2026-01-04T12:00:00.000Z",
  },
  {
    id: "borrowing",
    type: "borrowing",
    date: "2026-01-05",
    description: "Loan proceeds",
    amount: 1_000,
    destinationAssetAccountId: "checking",
    liabilityAccountId: "loan",
    status: "posted",
    createdAt: "2026-01-05T12:00:00.000Z",
  },
  {
    id: "transfer",
    type: "transfer",
    date: "2026-01-06",
    description: "Move to savings",
    amount: 200,
    sourceAssetAccountId: "checking",
    destinationAssetAccountId: "savings",
    status: "posted",
    createdAt: "2026-01-06T12:00:00.000Z",
  },
  {
    id: "debt-payment",
    type: "debt-payment",
    date: "2026-01-07",
    description: "Card payment",
    amount: 110,
    cashAccountId: "checking",
    liabilityAccountId: "card",
    principalAmount: 100,
    interestAmount: 10,
    status: "posted",
    createdAt: "2026-01-07T12:00:00.000Z",
  },
  {
    id: "pending",
    type: "expense",
    date: "2026-01-08",
    description: "Pending purchase",
    amount: 999,
    paymentAccountType: "asset",
    paymentAccountId: "checking",
    category: "uncategorized",
    status: "pending",
    createdAt: "2026-01-08T12:00:00.000Z",
  },
];

const data = {
  version: 1,
  assetAccounts: [checking, savings],
  liabilityAccounts: [card, loan],
  transactions,
};

test("posted ledger activity produces balanced cash and liability balances", () => {
  const position = calculateFinancialPosition(data, {
    date: "2026-01-31",
    includeDate: true,
  });

  assert.equal(position.totalCash, 3_290);
  assert.equal(position.totalLiabilities, 3_400);
  assert.equal(position.netFinancialPosition, -110);
});

test("credit-card expenses increase liabilities without decreasing cash", () => {
  const cashBefore = calculateAssetBalance(checking, transactions, {
    date: "2026-01-03",
    includeDate: true,
  });
  const cashAfter = calculateAssetBalance(checking, transactions, {
    date: "2026-01-04",
    includeDate: true,
  });
  const cardBalance = calculateLiabilityBalance(card, transactions, {
    date: "2026-01-04",
    includeDate: true,
  });

  assert.equal(cashBefore, 1_900);
  assert.equal(cashAfter, 1_900);
  assert.equal(cardBalance, 500);
});

test("a transfer changes account balances but not total cash", () => {
  const before = calculateFinancialPosition(data, {
    date: "2026-01-05",
    includeDate: true,
  });
  const after = calculateFinancialPosition(data, {
    date: "2026-01-06",
    includeDate: true,
  });

  assert.equal(before.totalCash, after.totalCash);
  assert.equal(after.assetBalances.find((item) => item.id === "checking").balance, 2_700);
  assert.equal(after.assetBalances.find((item) => item.id === "savings").balance, 700);
});

test("debt payment reduces cash by total and liability only by principal", () => {
  const checkingBalance = calculateAssetBalance(checking, transactions, {
    date: "2026-01-07",
    includeDate: true,
  });
  const cardBalance = calculateLiabilityBalance(card, transactions, {
    date: "2026-01-07",
    includeDate: true,
  });

  assert.equal(checkingBalance, 2_590);
  assert.equal(cardBalance, 400);
});

test("pending transactions do not affect official balances or reports", () => {
  const position = calculateFinancialPosition(data, {
    date: "2026-01-31",
    includeDate: true,
  });
  const report = generateMonthlyReport(data, "2026-01-15");

  assert.equal(position.totalCash, 3_290);
  assert.equal(report.transactions.some((transaction) => transaction.id === "pending"), false);
  assert.equal(report.uncategorizedCount, 0);
});

test("monthly report separates income, borrowing, expense, and cash activity", () => {
  const report = generateMonthlyReport(data, "2026-01-15");

  assert.equal(report.beginningPosition.totalCash, 1_500);
  assert.equal(report.endingPosition.totalCash, 3_290);
  assert.equal(report.incomeFunding, 1_000);
  assert.equal(report.borrowedFunds, 1_000);
  assert.equal(report.cashExpensesPaid, 100);
  assert.equal(report.debtPrincipalPaid, 100);
  assert.equal(report.interestExpensePaid, 10);
  assert.equal(report.totalExpensesIncurred, 310);
  assert.equal(report.liabilityPurchases, 200);
  assert.equal(report.netCashChange, 1_790);
  assert.equal(report.transfersIn - report.transfersOut, 0);
});

test("borrowed funding is never included in income subtotal", () => {
  const groups = groupIncomeAndFunding(generateMonthlyReport(data, "2026-01-15"));

  assert.equal(groups.earnedIncome, 1_000);
  assert.equal(groups.borrowedFunding, 1_000);
  assert.equal(groups.earnedIncome + groups.scholarshipsGrants + groups.familyGifts + groups.refundsOther, 1_000);
});

test("monthly plans keep category budgets connected to one total", () => {
  const plannedData = {
    ...data,
    monthlyPlans: [
      {
        month: "2026-01",
        expectedIncome: 1_500,
        categoryBudgets: {
          groceries: 200,
          "textbooks-school-supplies": 300,
        },
        plannedDebtPayment: 200,
        plannedSavings: 100,
        safetyBuffer: 100,
      },
    ],
  };

  const plan = planForMonth(plannedData, "2026-01");
  assert.equal(totalCategoryBudget(plan), 500);
  assert.equal(plan.expectedIncome, 1_500);
});

test("weekly plan amounts retain their cadence and normalize for a monthly view", () => {
  assert.equal(budgetAmountForMonth(75, "weekly"), 325);
  assert.equal(budgetAmountForMonth(40, "daily").toFixed(2), "1216.67");
  assert.equal(budgetAmountForMonth(500, "semester"), 100);
});

test("meal-plan funding moves cash into restricted value and usage records food expense", () => {
  const mealPlan = { id: "meal", name: "Dining Dollars", type: "declining-balance", openingBalance: 100, openingBalanceDate: "2026-01-01" };
  const mealTransactions = [
    { id: "fund", type: "meal-plan-funding", date: "2026-01-10", description: "Dining dollars reload", amount: 50, paymentAccountType: "asset", paymentAccountId: "checking", mealPlanAccountId: "meal", status: "posted", createdAt: "2026-01-10T12:00:00.000Z" },
    { id: "use", type: "meal-plan-use", date: "2026-01-11", description: "Campus cafe", amount: 20, mealPlanAccountId: "meal", category: "dining-out", status: "posted", createdAt: "2026-01-11T12:00:00.000Z" },
  ];
  const mealData = { version: 1, assetAccounts: [checking], liabilityAccounts: [], mealPlanAccounts: [mealPlan], transactions: mealTransactions };
  const position = calculateFinancialPosition(mealData, { date: "2026-01-31", includeDate: true });
  const report = generateMonthlyReport(mealData, "2026-01-15");

  assert.equal(position.totalCash, 950);
  assert.equal(calculateMealPlanBalance(mealPlan, mealTransactions, { date: "2026-01-31", includeDate: true }), 130);
  assert.equal(position.totalRestricted, 130);
  assert.equal(report.mealPlanFundingCash, 50);
  assert.equal(report.totalExpensesIncurred, 20);
});

test("budget variance compares posted expenses with the matching category plan", () => {
  const plan = {
    month: "2026-01",
    expectedIncome: 1_500,
    categoryBudgets: {
      groceries: 200,
      "textbooks-school-supplies": 300,
    },
    plannedDebtPayment: 200,
    plannedSavings: 100,
    safetyBuffer: 100,
  };
  const variances = budgetVariances(plan, generateMonthlyReport(data, "2026-01-15"));

  assert.equal(variances.find((item) => item.category === "groceries").remaining, 100);
  assert.equal(
    variances.find((item) => item.category === "textbooks-school-supplies").remaining,
    100,
  );
  assert.equal(variances.find((item) => item.category === "interest").remaining, -10);
});

test("plan snapshot keeps expected amounts separate from posted activity", () => {
  const plannedData = {
    ...data,
    monthlyPlans: [
      {
        month: "2026-01",
        expectedIncome: 1_500,
        categoryBudgets: {
          groceries: 200,
          "textbooks-school-supplies": 300,
        },
        plannedDebtPayment: 200,
        plannedSavings: 100,
        safetyBuffer: 100,
      },
    ],
  };
  const snapshot = calculatePlanProgress(plannedData, "2026-01-15");

  assert.equal(snapshot.totalCash, 3_290);
  assert.equal(snapshot.expectedIncomeRemaining, 500);
  assert.equal(snapshot.plannedExpensesRemaining, 200);
  assert.equal(snapshot.debtPaymentRemaining, 90);
  assert.equal(snapshot.savingsContributed, 200);
  assert.equal(snapshot.savingsRemaining, 0);
  assert.equal(snapshot.availableAfterPlan, 3_300);
});

test("plan progress counts only expected income that has not arrived", () => {
  const plannedData = {
    ...data,
    monthlyPlans: [{
      month: "2026-01",
      expectedIncome: 1_500,
      categoryBudgets: {},
      plannedDebtPayment: 0,
      plannedSavings: 0,
      safetyBuffer: 0,
    }],
  };
  const progress = calculatePlanProgress(plannedData, "2026-01-15");

  assert.equal(progress.totalCash, 3_290);
  assert.equal(progress.expectedIncomeRemaining, 500);
  assert.equal(progress.availableAfterPlan, 3_690);
});

test("required payments supplement category budgets without being counted twice", () => {
  const basePlan = {
    month: "2026-01",
    expectedIncome: 0,
    categoryBudgets: { "rent-housing": 650 },
    plannedDebtPayment: 0,
    plannedSavings: 0,
    safetyBuffer: 0,
  };
  const covered = calculatePlanProgress({
    ...data,
    obligations: [{ id: "rent", name: "Rent", amount: 650, dueDay: 20, category: "rent-housing" }],
    monthlyPlans: [basePlan],
  }, "2026-01-15");
  const uncovered = calculatePlanProgress({
    ...data,
    obligations: [{ id: "rent", name: "Rent", amount: 800, dueDay: 20, category: "rent-housing" }],
    monthlyPlans: [basePlan],
  }, "2026-01-15");

  assert.equal(covered.uncoveredRequiredPayments, 0);
  assert.equal(uncovered.uncoveredRequiredPayments, 150);
});

test("goal contributions and savings transfers connect to the plan once", () => {
  const progress = calculatePlanProgress({
    ...data,
    goals: [{ id: "goal", name: "Laptop", targetAmount: 1_000, currentAmount: 0, monthlyContribution: 250 }],
    monthlyPlans: [{
      month: "2026-01",
      expectedIncome: 0,
      categoryBudgets: {},
      plannedDebtPayment: 0,
      plannedSavings: 100,
      safetyBuffer: 0,
    }],
  }, "2026-01-15");

  assert.equal(progress.savingsTarget, 250);
  assert.equal(progress.savingsContributed, 200);
  assert.equal(progress.savingsRemaining, 50);
});

test("safe-to-spend stops at next income and protects known bills", () => {
  const snapshot = calculateSafeToSpend({
    ...data,
    profile: { onboardingComplete: true, guardrailReady: true, priorities: [], nextIncomeDate: "2026-01-20" },
    obligations: [{ id: "phone", name: "Phone", amount: 60, dueDay: 18, category: "phone-internet" }],
    monthlyPlans: [{
      month: "2026-01",
      essentialsReviewed: true,
      expectedIncome: 0,
      categoryBudgets: {},
      plannedDebtPayment: 0,
      plannedSavings: 0,
      safetyBuffer: 100,
    }],
  }, "2026-01-15");

  assert.equal(snapshot.horizonDate, "2026-01-20");
  assert.equal(snapshot.upcomingRequiredPayments, 60);
  assert.equal(snapshot.pendingCashOutflows, 999);
  assert.equal(snapshot.safeToSpend, 2_031);
  assert.equal(snapshot.isCalculated, true);
});

test("safe-to-spend is not presented as calculated before needs are planned", () => {
  const snapshot = calculateSafeToSpend({
    ...data,
    transactions: [],
    profile: { onboardingComplete: true, guardrailReady: true, priorities: [] },
    monthlyPlans: [{
      month: "2026-01",
      expectedIncome: 1_000,
      categoryBudgets: {},
      plannedDebtPayment: 0,
      plannedSavings: 0,
      safetyBuffer: 1,
    }],
  }, "2026-01-15");

  assert.equal(snapshot.cashNow, 1_500);
  assert.equal(snapshot.isCalculated, false);
  assert.match(snapshot.incompleteReason, /essential spending/);
});

test("safe-to-spend covers essentials in each month before next income", () => {
  const january = {
    month: "2026-01", essentialsReviewed: true, expectedIncome: 0, categoryBudgets: { groceries: 100 },
    plannedDebtPayment: 0, plannedSavings: 0, safetyBuffer: 10,
  };
  const groceries = { ...transactions.find((item) => item.id === "cash-expense"), date: "2026-01-30" };
  const records = {
    ...data, transactions: [groceries], liabilityAccounts: [],
    profile: { onboardingComplete: true, guardrailReady: true, priorities: [], nextIncomeDate: "2026-02-05" },
  };
  const february = { ...january, month: "2026-02", categoryBudgets: { groceries: 28 }, categoryBudgetCadences: { groceries: "daily" } };
  const withFuturePlan = calculateSafeToSpend({ ...records, monthlyPlans: [january, february] }, "2026-01-31");
  assert.equal(withFuturePlan.plannedNeedsRemaining, 140);
  assert.equal(withFuturePlan.safeToSpend, 1250);
  assert.equal(withFuturePlan.isCalculated, true);

  const withNoFuturePlan = calculateSafeToSpend({ ...records, monthlyPlans: [january] }, "2026-01-31");
  assert.equal(withNoFuturePlan.isCalculated, false);
  assert.match(withNoFuturePlan.incompleteReason, /February 2026/);

  const repeat = { ...january, categoryBudgets: { groceries: 70, entertainment: 60 }, categoryBudgetCadences: { groceries: "weekly", entertainment: "one-time" } };
  const repeated = calculateSafeToSpend({ ...records, monthlyPlans: [repeat] }, "2026-01-31");
  assert.equal(repeated.isCalculated, true);
  assert.equal(repeated.plannedNeedsRemaining, 120);
  const partiallyCovered = {
    ...repeat,
    categoryBudgets: { ...repeat.categoryBudgets, "gas-transportation": 50 },
  };
  assert.equal(calculateSafeToSpend({ ...records, monthlyPlans: [partiallyCovered] }, "2026-01-31").isCalculated, false);
});

test("late minimums carry across months and posted payments settle the oldest first", () => {
  const base = {
    ...data,
    transactions: [],
    liabilityAccounts: [{ ...card, openingBalance: 500, minimumPayment: 50, dueDay: 20, minimumPaymentStartMonth: "2026-01" }],
    profile: { onboardingComplete: true, guardrailReady: true, priorities: [], nextIncomeDate: "2026-02-05" },
  };
  assert.equal(calculateSafeToSpend(base, "2026-01-21").existingDebtPaymentReserve, 50);
  assert.equal(calculateSafeToSpend(base, "2026-02-03").existingDebtPaymentReserve, 50);
  const payment = { ...transactions.find((item) => item.id === "debt-payment"), date: "2026-02-02", principalAmount: 30, amount: 30, interestAmount: 0 };
  const paid = { ...base, transactions: [payment] };
  assert.equal(calculateSafeToSpend(paid, "2026-02-03").existingDebtPaymentReserve, 20);
  assert.equal(calculateSafeToSpend({ ...paid, profile: { ...base.profile, nextIncomeDate: "2026-02-21" } }, "2026-02-03").existingDebtPaymentReserve, 70);
});

test("safe-to-spend protects the share of planned needs before next income", () => {
  const snapshot = calculateSafeToSpend({
    ...data,
    transactions: [],
    profile: { onboardingComplete: true, guardrailReady: true, priorities: [], nextIncomeDate: "2026-01-20" },
    monthlyPlans: [{
      month: "2026-01",
      expectedIncome: 0,
      categoryBudgets: { groceries: 310 },
      essentialsReviewed: true,
      plannedDebtPayment: 0,
      plannedSavings: 0,
      safetyBuffer: 0,
    }],
  }, "2026-01-15");

  assert.equal(snapshot.isCalculated, true);
  assert.equal(snapshot.plannedNeedsRemaining.toFixed(2), "109.41");
  assert.equal(snapshot.safeToSpend.toFixed(2), "1390.59");
});

test("protected accounts and goal reserves are not subtracted twice", () => {
  const protectedData = {
    ...data,
    assetAccounts: [checking, { ...savings, protectFromSpending: true }],
    transactions: [],
    goals: [{ id: "emergency", name: "Emergency fund", targetAmount: 2_000, currentAmount: 350, monthlyContribution: 0 }],
  };
  const protection = calculateProtectedCash(protectedData, "2026-01-15");

  assert.equal(protection.accountProtectedBalance, 500);
  assert.equal(protection.goalReservedBalance, 350);
  assert.equal(protection.protectedCash, 500);
});

test("goal reserves still protect cash when they exceed protected-account balances", () => {
  const protection = calculateProtectedCash({
    ...data,
    assetAccounts: [checking, { ...savings, protectFromSpending: true }],
    transactions: [],
    goals: [{ id: "laptop", name: "Laptop", targetAmount: 1_000, currentAmount: 700, monthlyContribution: 0 }],
  }, "2026-01-15");

  assert.equal(protection.accountProtectedBalance, 500);
  assert.equal(protection.goalReservedBalance, 700);
  assert.equal(protection.protectedCash, 500);
});

test("negative cash never turns protected cash into a negative reserve", () => {
  const protection = calculateProtectedCash({
    version: 1,
    assetAccounts: [
      { ...checking, openingBalance: 0 },
      { ...savings, openingBalance: 50, protectFromSpending: true },
    ],
    liabilityAccounts: [],
    transactions: [{
      id: "overdraft",
      type: "expense",
      date: "2026-01-10",
      description: "Unexpected charge",
      amount: 100,
      paymentAccountType: "asset",
      paymentAccountId: "checking",
      category: "bank-financial-fees",
      status: "posted",
      createdAt: "2026-01-10T12:00:00.000Z",
    }],
  }, "2026-01-15");

  assert.equal(protection.accountProtectedBalance, 50);
  assert.equal(protection.protectedCash, 0);
});

test("safe-to-spend requires an explicit review even when a minimum payment exists", () => {
  const snapshot = calculateSafeToSpend({
    version: 1,
    profile: { onboardingComplete: true, priorities: [] },
    assetAccounts: [{ ...checking, openingBalance: 1_000 }],
    liabilityAccounts: [{ ...card, openingBalance: 100, minimumPayment: 25, dueDay: 20 }],
    transactions: [],
  }, "2026-01-15");

  assert.equal(snapshot.safeToSpend, 975);
  assert.equal(snapshot.isCalculated, false);
});

test("a posted bill paid early is not reserved a second time", () => {
  const records = {
    version: 1,
    profile: { onboardingComplete: true, guardrailReady: true, priorities: [] },
    assetAccounts: [{ ...checking, openingBalance: 1_000 }],
    liabilityAccounts: [],
    transactions: [{
      id: "rent-paid",
      type: "expense",
      date: "2026-01-05",
      description: "January rent",
      amount: 300,
      paymentAccountType: "asset",
      paymentAccountId: "checking",
      category: "rent-housing",
      billPayment: { obligationId: "rent", month: "2026-01" },
      status: "posted",
      createdAt: "2026-01-05T12:00:00.000Z",
    }],
    obligations: [{ id: "rent", name: "Rent", amount: 300, dueDay: 20, category: "rent-housing", firstMonth: "2026-01" }],
  };
  const snapshot = calculateSafeToSpend(records, "2026-01-15");

  assert.equal(snapshot.cashNow, 700);
  assert.equal(snapshot.upcomingRequiredPayments, 0);
  assert.equal(snapshot.safeToSpend, 700);

  const payment = records.transactions[0];
  const unlinked = calculateSafeToSpend({ ...records, transactions: [{ ...payment, billPayment: undefined }] }, "2026-01-15");
  assert.equal(unlinked.upcomingRequiredPayments, 300);
  assert.equal(unlinked.safeToSpend, 400);

  const pending = calculateSafeToSpend({ ...records, transactions: [{ ...payment, amount: 100, status: "pending" }] }, "2026-01-15");
  assert.equal(pending.upcomingRequiredPayments, 200);
  assert.equal(pending.pendingCashOutflows, 100);
  assert.equal(pending.safeToSpend, 700);

  const overdue = calculateSafeToSpend({ ...records, transactions: [{ ...payment, amount: 100 }] }, "2026-02-15");
  assert.equal(overdue.upcomingRequiredPayments, 500);
  assert.equal(overdue.safeToSpend, 400);
});

test("a card reserve cannot satisfy a different liability's minimum payment", () => {
  const snapshot = calculateSafeToSpend({
    version: 1,
    profile: { onboardingComplete: true, guardrailReady: true, priorities: [] },
    assetAccounts: [{ ...checking, openingBalance: 1_000 }],
    liabilityAccounts: [
      { ...card, id: "card-a", openingBalance: 100, minimumPayment: 35, dueDay: 20 },
      { ...card, id: "card-b", openingBalance: 100, minimumPayment: 35, dueDay: 20 },
    ],
    transactions: [{
      id: "card-a-purchase",
      type: "expense",
      date: "2026-01-10",
      description: "Books",
      amount: 50,
      paymentAccountType: "liability",
      paymentAccountId: "card-a",
      category: "textbooks-school-supplies",
      status: "posted",
      createdAt: "2026-01-10T12:00:00.000Z",
    }],
  }, "2026-01-15");

  assert.equal(snapshot.cardPaymentReserve, 50);
  assert.equal(snapshot.existingDebtPaymentReserve, 35);
  assert.equal(snapshot.safeToSpend, 915);
});

test("a budgeted credit purchase moves planned spending into a card-payment reserve", () => {
  const base = {
    version: 1,
    assetAccounts: [{ ...checking, openingBalance: 1_000 }],
    liabilityAccounts: [{ ...card, openingBalance: 300 }],
    transactions: [],
    monthlyPlans: [{ month: "2026-01", expectedIncome: 0, categoryBudgets: { groceries: 100 }, plannedDebtPayment: 0, plannedSavings: 0, safetyBuffer: 0 }],
  };
  const before = calculateSafeToSpend(base, "2026-01-15");
  const purchase = { id: "purchase", type: "expense", date: "2026-01-15", description: "Groceries", amount: 60, paymentAccountType: "liability", paymentAccountId: "card", category: "groceries", status: "posted", createdAt: "2026-01-15T12:00:00.000Z" };
  const afterData = { ...base, transactions: [purchase] };
  const after = calculateSafeToSpend(afterData, "2026-01-15");
  const report = generateMonthlyReport(afterData, "2026-01-15");

  assert.equal(after.cashNow, before.cashNow);
  assert.equal(after.cardPaymentReserve, 60);
  assert.equal(report.totalExpensesIncurred, 60);
  assert.equal(report.endingPosition.totalLiabilities - report.beginningPosition.totalLiabilities, 60);
  assert.ok(after.safeToSpend <= before.safeToSpend);
});

test("an over-budget credit purchase reduces spending capacity and remains visible as a reserve", () => {
  const overBudget = {
    version: 1,
    assetAccounts: [{ ...checking, openingBalance: 1_000 }],
    liabilityAccounts: [{ ...card, openingBalance: 0 }],
    transactions: [{ id: "purchase", type: "expense", date: "2026-01-15", description: "Groceries", amount: 150, paymentAccountType: "liability", paymentAccountId: "card", category: "groceries", status: "posted", createdAt: "2026-01-15T12:00:00.000Z" }],
    monthlyPlans: [{ month: "2026-01", expectedIncome: 0, categoryBudgets: { groceries: 100 }, plannedDebtPayment: 0, plannedSavings: 0, safetyBuffer: 0 }],
  };
  const snapshot = calculateSafeToSpend(overBudget, "2026-01-15");

  assert.equal(snapshot.cardPaymentReserve, 150);
  assert.equal(snapshot.plannedNeedsRemaining, 0);
  assert.equal(snapshot.safeToSpend, 850);
});

test("card principal payment releases the matching reserve without recording another expense", () => {
  const purchase = { id: "purchase", type: "expense", date: "2026-01-10", description: "Books", amount: 80, paymentAccountType: "liability", paymentAccountId: "card", category: "textbooks-school-supplies", status: "posted", createdAt: "2026-01-10T12:00:00.000Z" };
  const payment = { id: "payment", type: "debt-payment", date: "2026-01-15", description: "Pay card", amount: 80, cashAccountId: "checking", liabilityAccountId: "card", principalAmount: 80, interestAmount: 0, purchasePrincipalAmount: 80, status: "posted", createdAt: "2026-01-15T12:00:00.000Z" };
  const paidData = { version: 1, assetAccounts: [{ ...checking, openingBalance: 1_000 }], liabilityAccounts: [{ ...card, openingBalance: 300 }], transactions: [purchase, payment], monthlyPlans: [{ month: "2026-01", expectedIncome: 0, categoryBudgets: { "textbooks-school-supplies": 100 }, plannedDebtPayment: 0, plannedSavings: 0, safetyBuffer: 0 }] };
  const snapshot = calculateSafeToSpend(paidData, "2026-01-15");
  const report = generateMonthlyReport(paidData, "2026-01-15");

  assert.equal(snapshot.cashNow, 920);
  assert.equal(snapshot.cardPaymentReserve, 0);
  assert.equal(report.totalExpensesIncurred, 80);
  assert.equal(report.debtPrincipalPaid, 80);
  assert.equal(report.endingPosition.totalLiabilities, 300);
});

test("interest payment reduces cash and records interest expense separately", () => {
  const interest = { id: "interest", type: "debt-payment", date: "2026-01-15", description: "Card interest", amount: 12, cashAccountId: "checking", liabilityAccountId: "card", principalAmount: 0, interestAmount: 12, purchasePrincipalAmount: 0, status: "posted", createdAt: "2026-01-15T12:00:00.000Z" };
  const interestData = { version: 1, assetAccounts: [{ ...checking, openingBalance: 1_000 }], liabilityAccounts: [card], transactions: [interest] };
  const report = generateMonthlyReport(interestData, "2026-01-15");

  assert.equal(report.endingPosition.totalCash, 988);
  assert.equal(report.interestExpensePaid, 12);
  assert.equal(report.totalExpensesIncurred, 12);
});

test("a transfer into protected savings preserves total cash and lowers everyday availability", () => {
  const protectedSavings = { ...savings, openingBalance: 500, protectFromSpending: true };
  const base = { version: 1, assetAccounts: [{ ...checking, openingBalance: 1_000 }, protectedSavings], liabilityAccounts: [], transactions: [], monthlyPlans: [{ month: "2026-01", expectedIncome: 0, categoryBudgets: {}, plannedDebtPayment: 0, plannedSavings: 0, safetyBuffer: 1 }] };
  const before = calculateSafeToSpend(base, "2026-01-15");
  const moved = { ...base, transactions: [{ id: "move", type: "transfer", date: "2026-01-15", description: "Protect cash", amount: 100, sourceAssetAccountId: "checking", destinationAssetAccountId: "savings", status: "posted", createdAt: "2026-01-15T12:00:00.000Z" }] };
  const after = calculateSafeToSpend(moved, "2026-01-15");

  assert.equal(after.cashNow, before.cashNow);
  assert.equal(after.accountProtectedBalance, before.accountProtectedBalance + 100);
  assert.equal(after.safeToSpend, before.safeToSpend - 100);
});

test("account-linked goals count overlap once and separate reserves in addition", () => {
  const protection = calculateProtectedCash({
    version: 1,
    assetAccounts: [{ ...checking, openingBalance: 1_000 }, { ...savings, openingBalance: 500, protectFromSpending: true }],
    liabilityAccounts: [],
    transactions: [],
    goals: [
      { id: "emergency", name: "Emergency", targetAmount: 1_000, currentAmount: 350, monthlyContribution: 0, assetAccountId: "savings" },
      { id: "laptop", name: "Laptop", targetAmount: 1_000, currentAmount: 200, monthlyContribution: 0, assetAccountId: "checking" },
    ],
  }, "2026-01-15");

  assert.equal(protection.accountProtectedBalance, 500);
  assert.equal(protection.goalReservedBalance, 550);
  assert.equal(protection.goalReserveOutsideProtected, 200);
  assert.equal(protection.protectedCash, 700);
});

test("pending, posted, edited, and reversed card purchases rebuild the reserve once", () => {
  const purchase = { id: "purchase", type: "expense", date: "2026-01-15", description: "Books", amount: 50, paymentAccountType: "liability", paymentAccountId: "card", category: "textbooks-school-supplies", status: "pending", createdAt: "2026-01-15T12:00:00.000Z" };
  const base = { version: 1, assetAccounts: [checking], liabilityAccounts: [card] };

  assert.equal(calculateLiabilityReserves({ ...base, transactions: [purchase] }, "2026-01-31").cardPaymentReserve, 0);
  assert.equal(calculateLiabilityReserves({ ...base, transactions: [{ ...purchase, status: "posted" }] }, "2026-01-31").cardPaymentReserve, 50);
  assert.equal(calculateLiabilityReserves({ ...base, transactions: [{ ...purchase, status: "posted", amount: 70 }] }, "2026-01-31").cardPaymentReserve, 70);
  assert.equal(calculateLiabilityReserves({ ...base, transactions: [] }, "2026-01-31").cardPaymentReserve, 0);
});

test("unpaid purchase reserves carry across month rollover and backup restoration", () => {
  const rolloverData = {
    version: 1,
    assetAccounts: [checking],
    liabilityAccounts: [card],
    transactions: [{ id: "purchase", type: "expense", date: "2026-01-31", description: "Books", amount: 75, paymentAccountType: "liability", paymentAccountId: "card", category: "textbooks-school-supplies", status: "posted", createdAt: "2026-01-31T12:00:00.000Z" }],
  };
  const restored = parseAccountingBackup(createAccountingBackup(rolloverData));

  assert.equal(calculateLiabilityReserves(rolloverData, "2026-02-15").cardPaymentReserve, 75);
  assert.equal(restored.ok, true);
  assert.equal(restored.ok && calculateLiabilityReserves(restored.data, "2026-02-15").cardPaymentReserve, 75);
});

test("opening debt remains separate from newly recorded card purchases", () => {
  const openingData = {
    version: 1,
    assetAccounts: [checking],
    liabilityAccounts: [{ ...card, openingBalance: 300 }],
    transactions: [
      { id: "purchase", type: "expense", date: "2026-01-10", description: "Books", amount: 50, paymentAccountType: "liability", paymentAccountId: "card", category: "textbooks-school-supplies", status: "posted", createdAt: "2026-01-10T12:00:00.000Z" },
      { id: "payment", type: "debt-payment", date: "2026-01-15", description: "Opening debt payment", amount: 100, cashAccountId: "checking", liabilityAccountId: "card", principalAmount: 100, interestAmount: 0, purchasePrincipalAmount: 0, status: "posted", createdAt: "2026-01-15T12:00:00.000Z" },
    ],
  };
  const reserve = calculateLiabilityReserves(openingData, "2026-01-31");

  assert.equal(reserve.cardPaymentReserve, 50);
  assert.equal(reserve.existingDebtBalance, 200);
});

test("pending credit purchases do not reduce pending cash outflows", () => {
  const snapshot = calculateSafeToSpend({
    ...data,
    transactions: [{ ...transactions.find((item) => item.id === "pending"), paymentAccountType: "liability", paymentAccountId: "card" }],
    monthlyPlans: [{
      month: "2026-01",
      expectedIncome: 0,
      categoryBudgets: { groceries: 100 },
      plannedDebtPayment: 0,
      plannedSavings: 0,
      safetyBuffer: 0,
    }],
  }, "2026-01-15");

  assert.equal(snapshot.pendingCashOutflows, 0);
});

test("backup round-trip validates nested accounting records", () => {
  const backup = createAccountingBackup(data, "2026-01-31T00:00:00.000Z");
  const parsed = parseAccountingBackup(JSON.parse(JSON.stringify(backup)));

  assert.equal(parsed.ok, true);
  assert.equal(parsed.ok && parsed.data.transactions.length, transactions.length);
  assert.equal(backup.schemaVersion, 2);
  assert.equal(backup.data.version, 2);
  assert.equal(backup.data.assetAccounts[0].openingBalance, 100_000);
  assert.equal(backup.data.transactions[0].amount, 100_000);
  assert.equal(parsed.ok && parsed.data.assetAccounts[0].openingBalance, 1_000);
  assert.equal(parseAccountingBackup({ ...backup, schemaVersion: 1 }).ok, false);
  assert.equal(parseAccountingBackup({ format: backup.format, schemaVersion: 1, data }).ok, true);
  backup.data.transactions[0].amount = 9.99;
  assert.equal(parseAccountingBackup(backup).ok, false);
});

test("sample data stays labeled and protects emergency savings", () => {
  const sample = createSampleData();
  const emergency = sample.assetAccounts.find((account) => account.id === "sample-savings");

  assert.equal(sample.profile.isSampleData, true);
  assert.equal(emergency.protectFromSpending, true);
  assert.equal(parseAccountingBackup(createAccountingBackup(sample)).ok, true);
});

test("legacy sample records gain the demo label and savings protection", () => {
  const sample = createSampleData();
  delete sample.profile.isSampleData;
  delete sample.assetAccounts.find((account) => account.id === "sample-savings").protectFromSpending;
  const migrated = migrateAndValidate(sample);

  assert.equal(migrated.ok, true);
  assert.equal(migrated.ok && migrated.data.profile.isSampleData, true);
  assert.equal(migrated.ok && migrated.data.assetAccounts.find((account) => account.id === "sample-savings").protectFromSpending, true);
});

test("stored data validation rejects malformed nested records", () => {
  const malformed = {
    ...data,
    transactions: [{ ...transactions[0], amount: "one thousand" }],
  };
  const parsed = migrateAndValidate(malformed);

  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /Transaction 1 is invalid/);
});

test("backup validation rejects duplicate IDs", () => {
  const parsed = migrateAndValidate({
    ...data,
    assetAccounts: [checking, { ...savings, id: checking.id }],
  });

  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /Duplicate cash account ID/);
});

test("backup validation rejects activity before an account opening date", () => {
  const parsed = migrateAndValidate({
    ...data,
    transactions: [{ ...transactions[0], date: "2025-12-31" }],
  });

  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /not accounting-safe|conflicts with its ledger activity/);
});

test("backup validation rejects debt principal above the balance owed", () => {
  const parsed = migrateAndValidate({
    version: 1,
    assetAccounts: [checking],
    liabilityAccounts: [{ ...card, openingBalance: 100 }],
    transactions: [{
      id: "oversized-payment",
      type: "debt-payment",
      date: "2026-01-10",
      description: "Impossible payment",
      amount: 500,
      cashAccountId: "checking",
      liabilityAccountId: "card",
      principalAmount: 500,
      interestAmount: 0,
      status: "posted",
      createdAt: "2026-01-10T12:00:00.000Z",
    }],
  });

  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /posted balance owed/);
});

test("backup validation rejects fractional-cent money", () => {
  const parsed = migrateAndValidate({
    ...data,
    transactions: [{ ...transactions[0], amount: 0.001 }],
  });

  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /Transaction 1 is invalid/);
});

test("money entry accepts cents and rejects hidden fractional cents", () => {
  assert.equal(parsePositiveAmount("$12.34"), 12.34);
  assert.equal(parseNonNegativeAmount("0.00"), 0);
  assert.equal(parsePositiveAmount("0.001"), null);
  assert.equal(parseNonNegativeAmount("12.345"), null);
  assert.equal(parsePositiveAmount("1e3"), null);
  assert.equal(parsePositiveAmount("1,23"), null);
  assert.equal(parsePositiveAmount("999,999,999,999.99"), 999_999_999_999.99);
});

test("ledger balance and financial position aggregate cents exactly", () => {
  const income = { ...transactions[0], amount: 0.1 };
  const anotherIncome = { ...income, id: "another", amount: 0.2 };
  const position = calculateFinancialPosition({
    ...data, assetAccounts: [{ ...checking, openingBalance: 0.03 }],
    liabilityAccounts: [], transactions: [income, anotherIncome],
  }, { date: "2026-01-03", includeDate: true });
  assert.equal(position.totalCash, 0.33);
});

test("onboarding creates one connected opening position and monthly plan", () => {
  const onboarding = buildOnboardingData({
    firstName: "Sam",
    priorities: ["make-money-last", "build-savings"],
    checkingName: "Student Checking",
    checkingBalance: "800",
    savingsBalance: "250",
    incomeSource: "Campus job",
    nextIncomeDate: "2026-01-23",
    expectedIncome: "900",
    housingSituation: "dorm",
    rent: "500",
    rentDueDay: "1",
    utilitiesIncluded: "yes",
    utilities: "",
    mealPlanType: "declining-balance",
    mealPlanName: "Campus Dining",
    mealPlanBalance: "150",
    mealPlanSemesterCost: "600",
    mealPlanSwipes: "",
    groceries: "200",
    diningOut: "25",
    transportation: "80",
    otherSpending: "50",
    plannedSavings: "75",
    safetyBuffer: "100",
    debtName: "Student Card",
    debtBalance: "300",
    minimumPayment: "35",
    debtDueDay: "18",
    essentialsReviewed: true,
  }, "2026-01-15");

  assert.equal(onboarding.profile.onboardingComplete, true);
  assert.equal(onboarding.profile.guardrailReady, true);
  assert.equal(onboarding.assetAccounts.length, 2);
  assert.equal(onboarding.assetAccounts.find((account) => account.type === "savings").protectFromSpending, true);
  assert.equal(onboarding.liabilityAccounts[0].openingBalance, 300);
  assert.equal(onboarding.obligations[0].amount, 500);
  assert.deepEqual(onboarding.monthlyPlans[0].categoryBudgets, {
    "rent-housing": 500,
    groceries: 200,
    "dining-out": 25,
    "gas-transportation": 80,
    "other-expense": 50,
  });
  assert.equal(onboarding.monthlyPlans[0].plannedDebtPayment, 35);
  assert.equal(onboarding.monthlyPlans[0].essentialsReviewed, true);
  assert.equal(onboarding.monthlyPlans[0].plannedSavings, 75);
  assert.equal(onboarding.liabilityAccounts[0].dueDay, 18);
  assert.equal(onboarding.mealPlanAccounts[0].openingBalance, 150);
  assert.equal(onboarding.monthlyPlans[0].categoryBudgetCadences.groceries, "weekly");
});

test("transaction validation rejects a transfer to the same account", () => {
  const invalidTransfer = {
    ...transactions.find((transaction) => transaction.id === "transfer"),
    id: "invalid-transfer",
    sourceAssetAccountId: "checking",
    destinationAssetAccountId: "checking",
  };

  const errors = validateTransaction(invalidTransfer, data);
  assert.ok(errors.some((error) => error.includes("must be different")));
});

test("transaction validation prevents overspending a restricted meal-plan balance", () => {
  const mealPlan = { id: "meal", name: "Dining Dollars", type: "declining-balance", openingBalance: 40, openingBalanceDate: "2026-01-01" };
  const errors = validateTransaction({
    id: "meal-use",
    type: "meal-plan-use",
    date: "2026-01-10",
    description: "Campus cafe",
    amount: 50,
    mealPlanAccountId: "meal",
    category: "dining-out",
    status: "posted",
    createdAt: "2026-01-10T12:00:00.000Z",
  }, { ...data, mealPlanAccounts: [mealPlan] });

  assert.ok(errors.some((error) => error.includes("restricted balance")));
});

test("transaction validation rejects principal greater than the posted balance", () => {
  const invalidPayment = {
    ...transactions.find((transaction) => transaction.id === "debt-payment"),
    id: "invalid-payment",
    amount: 1_001,
    principalAmount: 1_000,
    interestAmount: 1,
    date: "2026-01-04",
  };

  const errors = validateTransaction(invalidPayment, data);
  assert.ok(errors.some((error) => error.includes("posted balance owed")));
});

test("transaction validation rejects activity before an account opening date", () => {
  const invalidIncome = {
    ...transactions.find((transaction) => transaction.id === "income"),
    id: "early-income",
    date: "2025-12-31",
  };

  const errors = validateTransaction(invalidIncome, data);
  assert.ok(errors.some((error) => error.includes("opening balance date")));
});

test("account validation rejects moving an opening date after existing activity", () => {
  const errors = validateAssetAccount(
    { ...checking, openingBalanceDate: "2026-01-03" },
    transactions,
  );

  assert.ok(errors.some((error) => error.includes("after a transaction")));
});
