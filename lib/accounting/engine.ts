import type {
  AccountingData,
  AssetAccount,
  FinancialPosition,
  LiabilityAccount,
  MealPlanAccount,
  Transaction,
} from "./types.ts";
import { toCents } from "./format.ts";

type Boundary = {
  date: string;
  includeDate: boolean;
};

function transactionIsIncluded(transaction: Transaction, boundary: Boundary): boolean {
  if (transaction.status !== "posted") return false;
  return boundary.includeDate
    ? transaction.date <= boundary.date
    : transaction.date < boundary.date;
}

function accountIsOpen(openingDate: string, boundary: Boundary): boolean {
  return openingDate <= boundary.date;
}

export function transactionReferencesAsset(
  transaction: Transaction,
  accountId: string,
): boolean {
  switch (transaction.type) {
    case "income":
      return transaction.destinationAssetAccountId === accountId;
    case "expense":
      return transaction.paymentAccountType === "asset" && transaction.paymentAccountId === accountId;
    case "borrowing":
      return transaction.destinationAssetAccountId === accountId;
    case "debt-payment":
      return transaction.cashAccountId === accountId;
    case "transfer":
      return (
        transaction.sourceAssetAccountId === accountId ||
        transaction.destinationAssetAccountId === accountId
      );
    case "meal-plan-funding":
      return transaction.paymentAccountType === "asset" && transaction.paymentAccountId === accountId;
    case "meal-plan-use":
    case "card-refund":
      return false;
  }
}

export function transactionReferencesLiability(
  transaction: Transaction,
  accountId: string,
): boolean {
  switch (transaction.type) {
    case "expense":
      return transaction.paymentAccountType === "liability" && transaction.paymentAccountId === accountId;
    case "borrowing":
    case "debt-payment":
    case "card-refund":
      return transaction.liabilityAccountId === accountId;
    case "meal-plan-funding":
      return transaction.paymentAccountType === "liability" && transaction.paymentAccountId === accountId;
    default:
      return false;
  }
}

export function assetBalanceChangeCents(transaction: Transaction, accountId: string): number {
  if (!transactionReferencesAsset(transaction, accountId)) return 0;
  const amount = toCents(transaction.amount);
  switch (transaction.type) {
    case "income":
    case "borrowing":
      return amount;
    case "transfer":
      return transaction.sourceAssetAccountId === accountId ? -amount : amount;
    default:
      return -amount;
  }
}

export function liabilityBalanceChangeCents(transaction: Transaction, accountId: string): number {
  if (!transactionReferencesLiability(transaction, accountId)) return 0;
  if (transaction.type === "debt-payment") return -toCents(transaction.principalAmount);
  return toCents(transaction.amount) * (transaction.type === "card-refund" ? -1 : 1);
}

export function calculateAssetBalance(
  account: AssetAccount,
  transactions: Transaction[],
  boundary: Boundary,
  excludedTransactionId?: string,
): number {
  if (!accountIsOpen(account.openingBalanceDate, boundary)) return 0;

  const cents = transactions.reduce((balance, transaction) => {
    if (
      transaction.id === excludedTransactionId ||
      !transactionIsIncluded(transaction, boundary)
    ) {
      return balance;
    }

    return balance + assetBalanceChangeCents(transaction, account.id);
  }, toCents(account.openingBalance));
  return cents / 100;
}

export function calculateLiabilityBalance(
  account: LiabilityAccount,
  transactions: Transaction[],
  boundary: Boundary,
  excludedTransactionId?: string,
): number {
  if (!accountIsOpen(account.openingBalanceDate, boundary)) return 0;

  const cents = transactions.reduce((balance, transaction) => {
    if (
      transaction.id === excludedTransactionId ||
      !transactionIsIncluded(transaction, boundary)
    ) {
      return balance;
    }

    return balance + liabilityBalanceChangeCents(transaction, account.id);
  }, toCents(account.openingBalance));
  return cents / 100;
}

export function transactionReferencesMealPlan(transaction: Transaction, accountId: string): boolean {
  return (transaction.type === "meal-plan-funding" || transaction.type === "meal-plan-use") &&
    transaction.mealPlanAccountId === accountId;
}

export function calculateMealPlanBalance(
  account: MealPlanAccount,
  transactions: Transaction[],
  boundary: Boundary,
  excludedTransactionId?: string,
): number {
  if (!accountIsOpen(account.openingBalanceDate, boundary)) return 0;
  const cents = transactions.reduce((balance, transaction) => {
    if (transaction.id === excludedTransactionId || !transactionIsIncluded(transaction, boundary)) return balance;
    if (transaction.type === "meal-plan-funding" && transaction.mealPlanAccountId === account.id) return balance + toCents(transaction.amount);
    if (transaction.type === "meal-plan-use" && transaction.mealPlanAccountId === account.id) return balance - toCents(transaction.amount);
    return balance;
  }, toCents(account.openingBalance));
  return cents / 100;
}

export function calculateFinancialPosition(
  data: AccountingData,
  boundary: Boundary,
): FinancialPosition {
  const assetBalances = data.assetAccounts
    .filter((account) => account.openingBalanceDate <= boundary.date)
    .map((account) => ({
      id: account.id,
      name: account.name,
      balance: calculateAssetBalance(account, data.transactions, boundary),
    }));
  const liabilityBalances = data.liabilityAccounts
    .filter((account) => account.openingBalanceDate <= boundary.date)
    .map((account) => ({
      id: account.id,
      name: account.name,
      balance: calculateLiabilityBalance(account, data.transactions, boundary),
    }));
  const cashCents = assetBalances.reduce((sum, account) => sum + toCents(account.balance), 0);
  const liabilityCents = liabilityBalances.reduce(
    (sum, account) => sum + Math.max(0, toCents(account.balance)),
    0,
  );
  const cardCreditCents = liabilityBalances.reduce((sum, account) => sum + Math.max(0, -toCents(account.balance)), 0);
  const restrictedBalances = (data.mealPlanAccounts ?? [])
    .filter((account) => account.openingBalanceDate <= boundary.date)
    .map((account) => ({ id: account.id, name: account.name, balance: calculateMealPlanBalance(account, data.transactions, boundary) }));
  const restrictedCents = restrictedBalances.reduce((sum, account) => sum + toCents(account.balance), 0);

  return {
    assetBalances,
    liabilityBalances,
    totalCash: cashCents / 100,
    restrictedBalances,
    totalRestricted: restrictedCents / 100,
    totalLiabilities: liabilityCents / 100,
    totalCardCredit: cardCreditCents / 100,
    netFinancialPosition: (cashCents + restrictedCents + cardCreditCents - liabilityCents) / 100,
  };
}

export function currentFinancialPosition(data: AccountingData, today: string): FinancialPosition {
  return calculateFinancialPosition(data, { date: today, includeDate: true });
}

export function accountNameForTransaction(
  transaction: Transaction,
  data: AccountingData,
): string {
  const assetName = (id: string) =>
    data.assetAccounts.find((account) => account.id === id)?.name ?? "Missing account";
  const liabilityName = (id: string) =>
    data.liabilityAccounts.find((account) => account.id === id)?.name ?? "Missing account";

  switch (transaction.type) {
    case "income":
      return assetName(transaction.destinationAssetAccountId);
    case "expense":
      return transaction.paymentAccountType === "asset"
        ? assetName(transaction.paymentAccountId)
        : liabilityName(transaction.paymentAccountId);
    case "borrowing":
      return `${liabilityName(transaction.liabilityAccountId)} → ${assetName(transaction.destinationAssetAccountId)}`;
    case "debt-payment":
      return `${assetName(transaction.cashAccountId)} → ${liabilityName(transaction.liabilityAccountId)}`;
    case "card-refund":
      return liabilityName(transaction.liabilityAccountId);
    case "transfer":
      return `${assetName(transaction.sourceAssetAccountId)} → ${assetName(transaction.destinationAssetAccountId)}`;
    case "meal-plan-funding": {
      const source = transaction.paymentAccountType === "asset" ? assetName(transaction.paymentAccountId) : liabilityName(transaction.paymentAccountId);
      const mealPlan = data.mealPlanAccounts?.find((account) => account.id === transaction.mealPlanAccountId)?.name ?? "Missing meal plan";
      return `${source} → ${mealPlan}`;
    }
    case "meal-plan-use":
      return data.mealPlanAccounts?.find((account) => account.id === transaction.mealPlanAccountId)?.name ?? "Missing meal plan";
  }
}

export function sortTransactionsNewestFirst(transactions: Transaction[]): Transaction[] {
  return [...transactions].sort((a, b) => {
    const dateComparison = b.date.localeCompare(a.date);
    return dateComparison || b.createdAt.localeCompare(a.createdAt);
  });
}
