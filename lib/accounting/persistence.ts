import {
  ASSET_ACCOUNT_TYPES,
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  LIABILITY_ACCOUNT_TYPES,
} from "./constants.ts";
import { isValidIsoDate, todayIso } from "./dates.ts";
import { isMoneyAmount, MAX_MONEY_CENTS, toCents } from "./format.ts";
import { isBillMonth } from "./obligations.ts";
import { reviewPeriodBounds } from "./reviewSnapshots.ts";
import type { AccountingData, StudentProfile, Transaction } from "./types.ts";
import {
  validateAssetAccount,
  validateLiabilityAccount,
  validateTransaction,
} from "./validation.ts";

export const BACKUP_FORMAT = "cash-control-backup";
export const CURRENT_SCHEMA_VERSION = 2;

type BackupEnvelope = {
  format: typeof BACKUP_FORMAT;
  schemaVersion: number;
  exportedAt: string;
  data: ReturnType<typeof encodeAccountingData>;
};

export type DataParseResult =
  | { ok: true; data: AccountingData }
  | { ok: false; error: string };

export function createAccountingBackup(data: AccountingData, exportedAt = new Date().toISOString()): BackupEnvelope {
  return { format: BACKUP_FORMAT, schemaVersion: CURRENT_SCHEMA_VERSION, exportedAt, data: encodeAccountingData(data) };
}

export function parseAccountingBackup(value: unknown): DataParseResult {
  if (isRecord(value) && value.format === BACKUP_FORMAT) {
    if (value.schemaVersion !== 1 && value.schemaVersion !== CURRENT_SCHEMA_VERSION) {
      return { ok: false, error: `This backup uses unsupported schema version ${String(value.schemaVersion)}.` };
    }
    if (!isRecord(value.data) || value.data.version !== value.schemaVersion) {
      return { ok: false, error: "The backup header and data version do not match." };
    }
    return migrateAndValidate(value.data);
  }
  return migrateAndValidate(value);
}

/** All stored and imported records pass through this explicit migration boundary. */
export function migrateAndValidate(value: unknown): DataParseResult {
  if (!isRecord(value) || (value.version !== 1 && value.version !== CURRENT_SCHEMA_VERSION)) {
    return { ok: false, error: "The file is not recognized as Cash Control data." };
  }
  return validateDollarData(value.version === 1 ? value : {
    ...mapMoneyFields(value, (cents) =>
      Number.isSafeInteger(cents) && cents >= 0 && cents <= MAX_MONEY_CENTS ? cents / 100 : NaN),
    version: 1,
  });
}

export function encodeAccountingData(data: AccountingData) {
  const fields: Record<string, unknown> = { ...data };
  delete fields.revision;
  return {
    ...mapMoneyFields(fields, (dollars) => {
      if (!isMoneyAmount(dollars)) throw new Error("A monetary amount cannot be stored as cents.");
      return toCents(dollars);
    }),
    version: CURRENT_SCHEMA_VERSION,
  };
}

// Version 2 stores integer cents. Forms and the existing accounting APIs use dollars.
function mapMoneyFields(data: Record<string, unknown>, convert: (amount: number) => number) {
  const money = (value: unknown) => typeof value === "number" ? convert(value) : value;
  const fields = (record: unknown, names: string[]) => {
    if (!isRecord(record)) return record;
    const mapped = { ...record };
    for (const name of names) if (name in record) mapped[name] = money(record[name]);
    return mapped;
  };
  const list = (key: string, names: string[]) => Array.isArray(data[key])
    ? data[key].map((record: unknown) => fields(record, names))
    : data[key];
  const plans = list("monthlyPlans", ["expectedIncome", "plannedDebtPayment", "plannedSavings", "safetyBuffer"]);
  const transactions = list("transactions", ["amount", "principalAmount", "interestAmount", "purchasePrincipalAmount"]);
  return {
    ...data,
    profile: fields(data.profile, ["nextIncomeAmount"]),
    assetAccounts: list("assetAccounts", ["openingBalance"]),
    liabilityAccounts: list("liabilityAccounts", ["openingBalance", "minimumPayment"]),
    mealPlanAccounts: list("mealPlanAccounts", ["openingBalance", "semesterCost"]),
    transactions: Array.isArray(transactions) ? transactions.map((transaction: unknown) => {
      if (!isRecord(transaction) || !Array.isArray(transaction.shares)) return transaction;
      return { ...transaction, shares: transaction.shares.map((share: unknown) => fields(share, ["amount"])) };
    }) : transactions,
    obligations: list("obligations", ["amount"]),
    goals: list("goals", ["targetAmount", "currentAmount", "monthlyContribution"]),
    monthlyPlans: Array.isArray(plans) ? plans.map((plan: unknown) => {
      if (!isRecord(plan) || !isRecord(plan.categoryBudgets)) return plan;
      return { ...plan, categoryBudgets: Object.fromEntries(
        Object.entries(plan.categoryBudgets).map(([key, amount]) => [key, money(amount)]),
      ) };
    }) : plans,
  };
}

function validateDollarData(value: Record<string, unknown>): DataParseResult {
  const errors: string[] = [];
  const assetAccounts = arrayOrError(value.assetAccounts, "cash accounts", errors);
  const liabilityAccounts = arrayOrError(value.liabilityAccounts, "liability accounts", errors);
  const transactions = arrayOrError(value.transactions, "transactions", errors);
  const mealPlanAccounts = optionalArray(value.mealPlanAccounts, "meal plans", errors);
  const obligations = optionalArray(value.obligations, "required payments", errors);
  const monthlyPlans = optionalArray(value.monthlyPlans, "monthly plans", errors);
  const goals = optionalArray(value.goals, "goals", errors);
  const snapshots = optionalArray(value.reviewSnapshots, "review snapshots", errors);

  assetAccounts.forEach((item, index) => {
    if (!isRecord(item) || !isText(item.id) || !isText(item.name) ||
      !hasValue(ASSET_ACCOUNT_TYPES, item.type) || !isMoney(item.openingBalance) ||
      !isDate(item.openingBalanceDate) ||
      !(item.protectFromSpending === undefined || typeof item.protectFromSpending === "boolean")) errors.push(`Cash account ${index + 1} is invalid.`);
  });
  liabilityAccounts.forEach((item, index) => {
    if (!isRecord(item) || !isText(item.id) || !isText(item.name) ||
      !hasValue(LIABILITY_ACCOUNT_TYPES, item.type) || !isMoney(item.openingBalance) ||
      !isDate(item.openingBalanceDate) || !isOptionalNonNegativeNumber(item.interestRate) ||
      !isOptionalMoney(item.minimumPayment) || !isOptionalDueDay(item.dueDay) ||
      !(item.minimumPaymentStartMonth === undefined || isBillMonth(item.minimumPaymentStartMonth))) {
      errors.push(`Liability account ${index + 1} is invalid.`);
    }
  });

  const assetIds = new Set(assetAccounts.filter(isRecord).map((item) => item.id));
  const liabilityIds = new Set(liabilityAccounts.filter(isRecord).map((item) => item.id));
  mealPlanAccounts.forEach((item, index) => {
    if (!isRecord(item) || !isText(item.id) || !isText(item.name) ||
      !["declining-balance", "swipes", "unlimited"].includes(String(item.type)) ||
      !isMoney(item.openingBalance) || !isDate(item.openingBalanceDate) ||
      !isOptionalMoney(item.semesterCost) || !isOptionalWholeNumber(item.swipesRemaining)) errors.push(`Meal plan ${index + 1} is invalid.`);
  });
  const mealPlanIds = new Set(mealPlanAccounts.filter(isRecord).map((item) => item.id));
  transactions.forEach((item, index) => {
    if (!isTransaction(item, assetIds, liabilityIds, mealPlanIds)) errors.push(`Transaction ${index + 1} is invalid.`);
  });
  obligations.forEach((item, index) => {
    if (!isRecord(item) || !isText(item.id) || !isText(item.name) || !isPositiveMoney(item.amount) ||
      !isDueDay(item.dueDay) || !hasValue(EXPENSE_CATEGORIES, item.category) ||
      !(item.firstMonth === undefined || isBillMonth(item.firstMonth))) {
      errors.push(`Required payment ${index + 1} is invalid.`);
    }
  });
  monthlyPlans.forEach((item, index) => {
    if (!isRecord(item) || !isBillMonth(item.month) ||
      !(item.essentialsReviewed === undefined || typeof item.essentialsReviewed === "boolean") ||
      !isMoney(item.expectedIncome) || !isRecord(item.categoryBudgets) ||
      !Object.entries(item.categoryBudgets).every(([category, amount]) =>
        hasValue(EXPENSE_CATEGORIES, category) && isMoney(amount)) ||
      !(item.categoryBudgetCadences === undefined || (isRecord(item.categoryBudgetCadences) && Object.entries(item.categoryBudgetCadences).every(([category, cadence]) => hasValue(EXPENSE_CATEGORIES, category) && ["daily", "weekly", "monthly", "semester", "one-time"].includes(String(cadence))))) ||
      !isMoney(item.plannedDebtPayment) || !isMoney(item.plannedSavings) ||
      !isMoney(item.safetyBuffer)) errors.push(`Monthly plan ${index + 1} is invalid.`);
  });
  goals.forEach((item, index) => {
    if (!isRecord(item) || !isText(item.id) || !isText(item.name) || !isPositiveMoney(item.targetAmount) ||
      !isMoney(item.currentAmount) || !isMoney(item.monthlyContribution) ||
      !(item.targetDate === undefined || isDate(item.targetDate)) ||
      !(item.assetAccountId === undefined || assetIds.has(item.assetAccountId))) errors.push(`Goal ${index + 1} is invalid.`);
  });
  if (value.profile !== undefined && !isProfile(value.profile)) errors.push("The student profile is invalid.");

  requireUniqueIds(assetAccounts, "cash account", errors);
  requireUniqueIds(liabilityAccounts, "liability account", errors);
  requireUniqueIds(mealPlanAccounts, "meal plan", errors);
  requireUniqueIds(transactions, "transaction", errors);
  requireUniqueIds(obligations, "required payment", errors);
  requireUniqueIds(goals, "goal", errors);
  requireUniqueValues(monthlyPlans, "month", "monthly plan month", errors);
  const snapshotKeys = new Set<string>();
  snapshots.forEach((item, index) => {
    if (!isReviewSnapshot(item)) {
      errors.push(`Review snapshot ${index + 1} is invalid.`);
      return;
    }
    const key = `${item.period}:${item.startDate}`;
    if (snapshotKeys.has(key)) errors.push(`A review snapshot from ${item.startDate} is duplicated.`);
    snapshotKeys.add(key);
  });

  if (errors.length) return { ok: false, error: errors.slice(0, 3).join(" ") };
  const data = value as unknown as AccountingData;
  data.assetAccounts.forEach((account, index) => {
    if (validateAssetAccount(account, data.transactions).length) errors.push(`Cash account ${index + 1} conflicts with its ledger activity.`);
  });
  data.liabilityAccounts.forEach((account, index) => {
    if (validateLiabilityAccount(account, data.transactions).length) errors.push(`Liability account ${index + 1} conflicts with its ledger activity.`);
  });
  data.transactions.forEach((transaction, index) => {
    const transactionErrors = validateTransaction(transaction, data);
    if (transactionErrors.length) {
      errors.push(`Check “${transaction.description}” dated ${transaction.date} (transaction ${index + 1}). ${transactionErrors[0]}`);
    }
  });
  if (errors.length) return { ok: false, error: errors.slice(0, 3).join(" ") };
  const legacySampleData = data.assetAccounts.some((account) => account.id === "sample-checking") &&
    data.assetAccounts.some((account) => account.id === "sample-savings") &&
    data.transactions.some((transaction) => transaction.id === "sample-income");
  const profile = data.profile ?? {
    onboardingComplete: data.assetAccounts.length > 0 || data.transactions.length > 0,
    priorities: [],
  };
  return {
    ok: true,
    data: {
      ...data,
      assetAccounts: data.assetAccounts.map((account) => account.id === "sample-savings" && legacySampleData && account.protectFromSpending === undefined
        ? { ...account, protectFromSpending: true }
        : account),
      profile: profile.isSampleData === undefined && legacySampleData
        ? { ...profile, isSampleData: true }
        : profile,
      obligations: (data.obligations ?? []).map((bill) => {
        if (bill.firstMonth) return bill;
        const firstMonth = data.transactions.reduce((first, entry) =>
          entry.type === "expense" && entry.billPayment?.obligationId === bill.id &&
          entry.billPayment.month < first ? entry.billPayment.month : first, todayIso().slice(0, 7));
        return { ...bill, firstMonth };
      }),
      liabilityAccounts: data.liabilityAccounts.map((account) =>
        account.minimumPayment && account.dueDay && !account.minimumPaymentStartMonth
          ? { ...account, minimumPaymentStartMonth: todayIso().slice(0, 7) }
          : account,
      ),
      monthlyPlans: data.monthlyPlans ?? [],
      reviewSnapshots: data.reviewSnapshots ?? [],
      goals: (data.goals ?? []).map((goal) => goal.assetAccountId ? goal : {
        ...goal,
        assetAccountId: data.assetAccounts.find((account) => account.type === "savings")?.id ?? data.assetAccounts[0]?.id,
      }),
      mealPlanAccounts: data.mealPlanAccounts ?? [],
    },
  };
}

function isReviewSnapshot(value: unknown): value is Record<string, unknown> {
  if (!isRecord(value) || (value.period !== "weekly" && value.period !== "monthly") ||
      !isDate(value.startDate) || !isDate(value.endDate) || typeof value.completedAt !== "string") return false;
  const completedAt = new Date(value.completedAt);
  if (!Number.isFinite(completedAt.getTime()) || completedAt.toISOString() !== value.completedAt) return false;
  const range = reviewPeriodBounds(value.period, value.startDate);
  return range.startDate === value.startDate && range.endDate === value.endDate &&
    ["incomeCents", "spendingCents", "endingCashCents", "endingDebtCents"].every((field) => Number.isSafeInteger(value[field])) &&
    ["pendingCount", "uncategorizedCount"].every((field) => {
      const count = value[field];
      return typeof count === "number" && Number.isSafeInteger(count) && count >= 0;
    });
}

function isTransaction(value: unknown, assetIds: Set<unknown>, liabilityIds: Set<unknown>, mealPlanIds: Set<unknown>): value is Transaction {
  if (!isRecord(value) || !isText(value.id) || !isDate(value.date) || !isText(value.description) ||
    !isPositiveMoney(value.amount) || !["posted", "pending"].includes(String(value.status)) ||
    !isText(value.createdAt) || !(value.note === undefined || typeof value.note === "string")) return false;
  if (value.type !== "expense" && value.shares !== undefined) return false;
  if (value.type === "income") {
    const link = value.purchaseReturn;
    return assetIds.has(value.destinationAssetAccountId) && hasValue(INCOME_CATEGORIES, value.category) &&
      (link === undefined || (value.category === "refund" && isRecord(link) && isText(link.expenseId) &&
        (link.kind === "refund" || link.kind === "reimbursement") &&
        (link.shareId === undefined || (link.kind === "reimbursement" && isText(link.shareId)))));
  }
  if (value.purchaseReturn !== undefined) return false;
  if (value.type === "card-refund") return isText(value.expenseId) && liabilityIds.has(value.liabilityAccountId);
  if (value.type === "expense") {
    const accountExists = value.paymentAccountType === "asset"
      ? assetIds.has(value.paymentAccountId)
      : value.paymentAccountType === "liability" && liabilityIds.has(value.paymentAccountId);
    const link = value.billPayment;
    const shares = value.shares;
    return accountExists && hasValue(EXPENSE_CATEGORIES, value.category) &&
      (link === undefined || (isRecord(link) && isText(link.obligationId) && isBillMonth(link.month))) &&
      (shares === undefined || (Array.isArray(shares) && shares.every((share: unknown) =>
        isRecord(share) && isText(share.id) && isText(share.name) && isPositiveMoney(share.amount))));
  }
  if (value.type === "borrowing") return assetIds.has(value.destinationAssetAccountId) && liabilityIds.has(value.liabilityAccountId);
  if (value.type === "debt-payment") return assetIds.has(value.cashAccountId) && liabilityIds.has(value.liabilityAccountId) &&
    isMoney(value.principalAmount) && isMoney(value.interestAmount) &&
    (value.purchasePrincipalAmount === undefined || (isMoney(value.purchasePrincipalAmount) && Number(value.purchasePrincipalAmount) <= Number(value.principalAmount))) &&
    Math.abs(Number(value.amount) - Number(value.principalAmount) - Number(value.interestAmount)) <= 0.005;
  if (value.type === "transfer") return assetIds.has(value.sourceAssetAccountId) &&
    assetIds.has(value.destinationAssetAccountId) && value.sourceAssetAccountId !== value.destinationAssetAccountId;
  if (value.type === "meal-plan-funding") return mealPlanIds.has(value.mealPlanAccountId) &&
    (value.paymentAccountType === "asset" ? assetIds.has(value.paymentAccountId) : value.paymentAccountType === "liability" && liabilityIds.has(value.paymentAccountId));
  if (value.type === "meal-plan-use") return mealPlanIds.has(value.mealPlanAccountId) && ["groceries", "dining-out"].includes(String(value.category));
  return false;
}

function isProfile(value: unknown): value is StudentProfile {
  if (!isRecord(value) || typeof value.onboardingComplete !== "boolean" || !Array.isArray(value.priorities)) return false;
  const priorities = new Set(["make-money-last", "stay-ahead-of-bills", "understand-spending", "control-spending", "build-savings", "reduce-debt"]);
  return value.priorities.every((item) => priorities.has(String(item))) &&
    (value.guardrailReady === undefined || typeof value.guardrailReady === "boolean") &&
    (value.isSampleData === undefined || typeof value.isSampleData === "boolean") &&
    (value.firstName === undefined || typeof value.firstName === "string") &&
    (value.expectedIncomeSource === undefined || typeof value.expectedIncomeSource === "string") &&
    (value.nextIncomeDate === undefined || isDate(value.nextIncomeDate)) &&
    (value.nextIncomeAmount === undefined || isMoney(value.nextIncomeAmount)) &&
    (value.housingSituation === undefined || ["dorm", "off-campus", "with-family", "other"].includes(String(value.housingSituation)));
}

function arrayOrError(value: unknown, label: string, errors: string[]): unknown[] {
  if (Array.isArray(value)) return value;
  errors.push(`The ${label} list is missing.`);
  return [];
}
function optionalArray(value: unknown, label: string, errors: string[]): unknown[] {
  return value === undefined ? [] : arrayOrError(value, label, errors);
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
function isText(value: unknown): value is string { return typeof value === "string" && value.trim().length > 0; }
function isDate(value: unknown): value is string { return typeof value === "string" && isValidIsoDate(value); }
function isNonNegativeNumber(value: unknown): value is number { return typeof value === "number" && Number.isFinite(value) && value >= 0; }
function isMoney(value: unknown): value is number {
  return isMoneyAmount(value);
}
function isPositiveMoney(value: unknown): value is number { return isMoney(value) && value > 0; }
function isOptionalMoney(value: unknown): boolean { return value === undefined || isMoney(value); }
function isOptionalNonNegativeNumber(value: unknown): boolean { return value === undefined || isNonNegativeNumber(value); }
function isOptionalWholeNumber(value: unknown): boolean {
  return value === undefined || (isNonNegativeNumber(value) && Number.isInteger(value));
}
function isDueDay(value: unknown): value is number { return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 31; }
function isOptionalDueDay(value: unknown): boolean { return value === undefined || isDueDay(value); }
function hasValue(options: Array<{ value: string }>, value: unknown): value is string {
  return typeof value === "string" && options.some((option) => option.value === value);
}

function requireUniqueIds(items: unknown[], label: string, errors: string[]): void {
  requireUniqueValues(items, "id", `${label} ID`, errors);
}

function requireUniqueValues(items: unknown[], key: string, label: string, errors: string[]): void {
  const seen = new Set<unknown>();
  for (const item of items) {
    if (!isRecord(item) || item[key] === undefined) continue;
    if (seen.has(item[key])) {
      errors.push(`Duplicate ${label} ${String(item[key])} is not allowed.`);
      return;
    }
    seen.add(item[key]);
  }
}
