import {
  calculateLiabilityBalance,
  calculateMealPlanBalance,
  transactionReferencesAsset,
  transactionReferencesLiability,
} from "./engine.ts";
import { isValidIsoDate } from "./dates.ts";
import { formatCurrency, isMoneyAmount, toCents } from "./format.ts";
import { isBillMonth } from "./obligations.ts";
import { sumExpenseShares } from "./sharedExpenses.ts";
import type {
  AccountingData,
  AssetAccount,
  ExpenseTransaction,
  LiabilityAccount,
  Transaction,
} from "./types.ts";

function isValidAmount(value: number): boolean {
  return isValidNonNegativeAmount(value) && value > 0;
}

function isValidNonNegativeAmount(value: number): boolean {
  return isMoneyAmount(value);
}

export function validateAssetAccount(
  account: AssetAccount,
  transactions: Transaction[] = [],
): string[] {
  const errors: string[] = [];
  if (!account.name.trim()) errors.push("Enter an account name.");
  if (!isValidNonNegativeAmount(account.openingBalance)) {
    errors.push("Opening balance must be zero or a positive number.");
  }
  if (!isValidIsoDate(account.openingBalanceDate)) {
    errors.push("Enter a valid opening balance date.");
  }
  if (
    transactions.some(
      (transaction) =>
        transaction.date < account.openingBalanceDate &&
        transactionReferencesAsset(transaction, account.id),
    )
  ) {
    errors.push(
      "Opening balance date cannot be after a transaction assigned to this account.",
    );
  }
  return errors;
}

export function validateLiabilityAccount(
  account: LiabilityAccount,
  transactions: Transaction[] = [],
): string[] {
  const errors: string[] = [];
  if (!account.name.trim()) errors.push("Enter a liability name.");
  if (!isValidNonNegativeAmount(account.openingBalance)) {
    errors.push("Opening balance owed must be zero or a positive number.");
  }
  if (!isValidIsoDate(account.openingBalanceDate)) {
    errors.push("Enter a valid opening balance date.");
  }
  if (
    account.interestRate !== undefined &&
    (!Number.isFinite(account.interestRate) || account.interestRate < 0)
  ) {
    errors.push("Interest rate must be zero or a positive number.");
  }
  if (
    account.minimumPayment !== undefined &&
    !isValidNonNegativeAmount(account.minimumPayment)
  ) {
    errors.push("Minimum payment must be zero or a positive number.");
  }
  if (
    account.dueDay !== undefined &&
    (!Number.isInteger(account.dueDay) || account.dueDay < 1 || account.dueDay > 31)
  ) {
    errors.push("Due day must be a whole number from 1 through 31.");
  }
  if (
    transactions.some(
      (transaction) =>
        transaction.date < account.openingBalanceDate &&
        transactionReferencesLiability(transaction, account.id),
    )
  ) {
    errors.push(
      "Opening balance date cannot be after a transaction assigned to this liability.",
    );
  }
  return errors;
}

function assetAccount(data: AccountingData, id: string): AssetAccount | undefined {
  return data.assetAccounts.find((account) => account.id === id);
}

function liabilityAccount(
  data: AccountingData,
  id: string,
): LiabilityAccount | undefined {
  return data.liabilityAccounts.find((account) => account.id === id);
}

function mealPlanAccount(data: AccountingData, id: string) {
  return data.mealPlanAccounts?.find((account) => account.id === id);
}

function validateAccountDate(
  errors: string[],
  transactionDate: string,
  account: AssetAccount | LiabilityAccount | undefined,
): void {
  if (account && transactionDate < account.openingBalanceDate) {
    errors.push(
      `The transaction date cannot be before ${account.name}'s opening balance date.`,
    );
  }
}

export function purchaseReturnExpenseId(transaction: Transaction): string | undefined {
  if (transaction.type === "card-refund") return transaction.expenseId;
  if (transaction.type === "income") return transaction.purchaseReturn?.expenseId;
}

function sharedReturnTotals(expenseId: string, transactions: Transaction[], editingId?: string) {
  let reimbursed = 0;
  let refunded = 0;
  const byShare = new Map<string, number>();
  for (const item of transactions) {
    if (item.id === editingId || purchaseReturnExpenseId(item) !== expenseId) continue;
    const cents = toCents(item.amount);
    if (item.type === "income" && item.purchaseReturn?.kind === "reimbursement") {
      reimbursed += cents;
      const shareId = item.purchaseReturn.shareId;
      if (shareId) byShare.set(shareId, (byShare.get(shareId) ?? 0) + cents);
    } else {
      refunded += cents;
    }
  }
  return { reimbursed, refunded, byShare };
}

export function purchaseReturnCapacity(purchase: ExpenseTransaction, transactions: Transaction[], editingId?: string) {
  const totals = sharedReturnTotals(purchase.id, transactions, editingId);
  const remainingCents = Math.max(0, toCents(purchase.amount) - totals.refunded - totals.reimbursed);
  const shares = purchase.shares ?? [];
  const reimbursementByShare = new Map<string, number>();
  if (!shares.length) return { remainingCents, refundCents: remainingCents, reimbursementCents: remainingCents, reimbursementByShare };

  const planned = sumExpenseShares(shares);
  const reimbursementCents = Math.max(0, Math.min(remainingCents, planned - totals.reimbursed));
  const refundCents = Math.max(0, Math.min(remainingCents, toCents(purchase.amount) - planned - totals.refunded));
  for (const share of shares) {
    reimbursementByShare.set(share.id, Math.max(0, Math.min(reimbursementCents, toCents(share.amount) - (totals.byShare.get(share.id) ?? 0))));
  }
  return { remainingCents, refundCents, reimbursementCents, reimbursementByShare };
}

export function validateTransaction(
  transaction: Transaction,
  data: AccountingData,
): string[] {
  const errors: string[] = [];
  if (!transaction.description.trim()) errors.push("Enter a description.");
  if (!isValidIsoDate(transaction.date)) errors.push("Enter a valid transaction date.");
  if (!isValidAmount(transaction.amount)) {
    errors.push("Amount must be greater than zero.");
  }

  switch (transaction.type) {
    case "income": {
      const destination = assetAccount(data, transaction.destinationAssetAccountId);
      if (!destination) errors.push("Select a valid destination cash account.");
      if (!transaction.category) errors.push("Select an income or funding category.");
      validateAccountDate(errors, transaction.date, destination);
      break;
    }
    case "card-refund": {
      const card = liabilityAccount(data, transaction.liabilityAccountId);
      if (card?.type !== "credit-card") errors.push("Select the credit card used for the original purchase.");
      validateAccountDate(errors, transaction.date, card);
      break;
    }
    case "expense": {
      const paymentAccount =
        transaction.paymentAccountType === "asset"
          ? assetAccount(data, transaction.paymentAccountId)
          : liabilityAccount(data, transaction.paymentAccountId);
      if (!paymentAccount) errors.push("Select a valid payment account.");
      if (!transaction.category) errors.push("Select an expense category.");
      if (transaction.shares?.length) {
        const shares = transaction.shares;
        if (shares.some((share) => !share.name.trim() || !isValidAmount(share.amount))) {
          errors.push("Enter a name and an amount greater than zero for each person sharing this purchase.");
        }
        if (new Set(shares.map((share) => share.id)).size !== shares.length) errors.push("Each share needs a unique ID.");
        const planned = sumExpenseShares(shares);
        const { refunded, reimbursed } = sharedReturnTotals(transaction.id, data.transactions);
        if (planned > toCents(transaction.amount) - refunded) errors.push("The other shares cannot add up to more than the purchase amount after refunds.");
        if (planned < reimbursed) errors.push("The other shares must cover the reimbursements already recorded for this purchase.");
      }
      if (transaction.billPayment) {
        const { obligationId, month } = transaction.billPayment;
        const bill = data.obligations?.find((item) => item.id === obligationId);
        if (!bill || !isBillMonth(month) || (bill.firstMonth && month < bill.firstMonth)) {
          errors.push("Select an existing bill and a valid billing month.");
        } else if (bill.category !== transaction.category) {
          errors.push("Use the same category as the linked bill.");
        }
      }
      validateAccountDate(errors, transaction.date, paymentAccount);
      break;
    }
    case "borrowing": {
      const destination = assetAccount(data, transaction.destinationAssetAccountId);
      const liability = liabilityAccount(data, transaction.liabilityAccountId);
      if (!destination) errors.push("Select a valid destination cash account.");
      if (!liability) errors.push("Select a valid liability account.");
      validateAccountDate(errors, transaction.date, destination);
      validateAccountDate(errors, transaction.date, liability);
      break;
    }
    case "debt-payment": {
      const cash = assetAccount(data, transaction.cashAccountId);
      const liability = liabilityAccount(data, transaction.liabilityAccountId);
      if (!cash) errors.push("Select a valid cash account for the payment.");
      if (!liability) errors.push("Select a valid liability account to pay.");
      if (!isValidNonNegativeAmount(transaction.principalAmount)) {
        errors.push("Principal must be zero or a positive number.");
      }
      if (!isValidNonNegativeAmount(transaction.interestAmount)) {
        errors.push("Interest must be zero or a positive number.");
      }
      if (transaction.purchasePrincipalAmount !== undefined &&
        (!isValidNonNegativeAmount(transaction.purchasePrincipalAmount) || transaction.purchasePrincipalAmount > transaction.principalAmount)) {
        errors.push("The recent-purchase portion must be between zero and the principal amount.");
      }
      if (transaction.principalAmount + transaction.interestAmount <= 0) {
        errors.push("Enter a principal or interest amount greater than zero.");
      }
      if (
        Math.abs(
          transaction.amount -
            (transaction.principalAmount + transaction.interestAmount),
        ) > 0.005
      ) {
        errors.push("Total payment must equal principal plus interest.");
      }
      validateAccountDate(errors, transaction.date, cash);
      validateAccountDate(errors, transaction.date, liability);
      if (liability && transaction.status === "posted") {
        const boundary = { date: transaction.date, includeDate: true };
        // A refund can leave a credit balance when a student still pays the original statement amount.
        const balanceBeforeRefunds = calculateLiabilityBalance(
          liability,
          data.transactions.filter((item) => item.type !== "card-refund"),
          boundary,
          transaction.id,
        );
        if (transaction.principalAmount > balanceBeforeRefunds + 0.005) {
          errors.push(`Principal cannot exceed the ${formatCurrency(balanceBeforeRefunds)} posted balance owed before card refunds.`);
        }
      }
      break;
    }
    case "transfer": {
      const source = assetAccount(data, transaction.sourceAssetAccountId);
      const destination = assetAccount(data, transaction.destinationAssetAccountId);
      if (!source) errors.push("Select a valid source cash account.");
      if (!destination) errors.push("Select a valid destination cash account.");
      if (
        transaction.sourceAssetAccountId &&
        transaction.sourceAssetAccountId === transaction.destinationAssetAccountId
      ) {
        errors.push("Source and destination accounts must be different.");
      }
      validateAccountDate(errors, transaction.date, source);
      validateAccountDate(errors, transaction.date, destination);
      break;
    }
    case "meal-plan-funding": {
      const source = transaction.paymentAccountType === "asset"
        ? assetAccount(data, transaction.paymentAccountId)
        : liabilityAccount(data, transaction.paymentAccountId);
      const mealPlan = mealPlanAccount(data, transaction.mealPlanAccountId);
      if (!source) errors.push("Select a valid account used to fund the meal plan.");
      if (!mealPlan) errors.push("Select a valid meal plan.");
      validateAccountDate(errors, transaction.date, source);
      if (mealPlan && transaction.date < mealPlan.openingBalanceDate) errors.push(`The transaction date cannot be before ${mealPlan.name}'s opening balance date.`);
      break;
    }
    case "meal-plan-use": {
      const mealPlan = mealPlanAccount(data, transaction.mealPlanAccountId);
      if (!mealPlan) errors.push("Select a valid meal plan.");
      if (!['groceries', 'dining-out'].includes(transaction.category)) errors.push("Choose groceries or dining out for meal-plan use.");
      if (mealPlan && transaction.status === "posted") {
        const balance = calculateMealPlanBalance(mealPlan, data.transactions, { date: transaction.date, includeDate: true }, transaction.id);
        if (transaction.amount > balance + 0.005) errors.push(`Meal-plan use cannot exceed the ${balance.toLocaleString("en-US", { style: "currency", currency: "USD" })} restricted balance.`);
      }
      break;
    }
  }

  const expenseId = purchaseReturnExpenseId(transaction);
  if (expenseId) {
    const original = data.transactions.find((item) => item.id === expenseId);
    if (original?.type !== "expense" || original.status !== "posted") {
      errors.push("A linked refund or reimbursement needs its original posted purchase.");
    } else if (transaction.type === "card-refund" &&
      (original.paymentAccountType !== "liability" || original.paymentAccountId !== transaction.liabilityAccountId)) {
      errors.push("The refund must go to the credit card used for the original purchase.");
    } else if (transaction.date < original.date) {
      errors.push("Money back cannot be dated before the original purchase.");
    } else {
      const capacity = purchaseReturnCapacity(original, data.transactions, transaction.id);
      const cents = toCents(transaction.amount);
      const reimbursement = transaction.type === "income" && transaction.purchaseReturn?.kind === "reimbursement"
        ? transaction.purchaseReturn : undefined;
      const shares = original.shares ?? [];
      if (cents > capacity.remainingCents) {
        errors.push(`The purchase has ${formatCurrency(capacity.remainingCents / 100)} left to refund or reimburse after other linked entries.`);
      } else if (reimbursement && cents > capacity.reimbursementCents) {
        errors.push("This reimbursement exceeds the remaining amount for the shared purchase.");
      } else if (reimbursement?.shareId) {
        const person = shares.find((share) => share.id === reimbursement.shareId);
        if (!person) errors.push("Keep the share for this reimbursement or edit the linked reimbursement first.");
        else if (cents > (capacity.reimbursementByShare.get(person.id) ?? 0)) {
          errors.push(`This reimbursement exceeds ${person.name}’s remaining share.`);
        }
      } else if (!reimbursement && cents > capacity.refundCents) {
        errors.push("Update the shared amounts on the original purchase before recording this refund.");
      }
    }
  }
  return [...new Set(errors)];
}

export function assetAccountHasTransactions(
  accountId: string,
  transactions: Transaction[],
): boolean {
  return transactions.some((transaction) =>
    transactionReferencesAsset(transaction, accountId),
  );
}

export function liabilityAccountHasTransactions(
  accountId: string,
  transactions: Transaction[],
): boolean {
  return transactions.some((transaction) =>
    transactionReferencesLiability(transaction, accountId),
  );
}
