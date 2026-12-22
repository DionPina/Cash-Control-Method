export type AssetAccountType =
  | "checking"
  | "savings"
  | "cash"
  | "other-cash";

export type LiabilityAccountType =
  | "credit-card"
  | "student-loan"
  | "auto-loan"
  | "personal-loan"
  | "buy-now-pay-later"
  | "family-friends"
  | "unpaid-bill"
  | "other-liability";

export type TransactionStatus = "posted" | "pending";
export type TransactionType =
  | "income"
  | "expense"
  | "card-refund"
  | "borrowing"
  | "debt-payment"
  | "transfer"
  | "meal-plan-funding"
  | "meal-plan-use";

export type BudgetCadence = "daily" | "weekly" | "monthly" | "semester" | "one-time";
export type HousingSituation = "dorm" | "off-campus" | "with-family" | "other";
export type MealPlanType = "declining-balance" | "swipes" | "unlimited";

export type IncomeCategory =
  | "wages-salary"
  | "tips"
  | "gig-work"
  | "internship-income"
  | "scholarship"
  | "grant"
  | "family-support"
  | "gift"
  | "refund"
  | "other-non-borrowed";

export type ExpenseCategory =
  | "rent-housing"
  | "utilities"
  | "phone-internet"
  | "insurance"
  | "groceries"
  | "dining-out"
  | "gas-transportation"
  | "tuition-fees"
  | "textbooks-school-supplies"
  | "medical-healthcare"
  | "entertainment"
  | "shopping-clothing"
  | "subscriptions"
  | "interest"
  | "bank-financial-fees"
  | "other-expense"
  | "uncategorized";

export type AssetAccount = {
  id: string;
  name: string;
  type: AssetAccountType;
  openingBalance: number;
  openingBalanceDate: string;
  protectFromSpending?: boolean;
};

export type LiabilityAccount = {
  id: string;
  name: string;
  type: LiabilityAccountType;
  openingBalance: number;
  openingBalanceDate: string;
  interestRate?: number;
  minimumPayment?: number;
  dueDay?: number;
  minimumPaymentStartMonth?: string;
};

export type MealPlanAccount = {
  id: string;
  name: string;
  type: MealPlanType;
  openingBalance: number;
  openingBalanceDate: string;
  semesterCost?: number;
  semesterStart?: string;
  semesterEnd?: string;
  swipesRemaining?: number;
};

type BaseTransaction = {
  id: string;
  date: string;
  description: string;
  amount: number;
  status: TransactionStatus;
  note?: string;
  createdAt: string;
};

export type PurchaseReturn = {
  expenseId: string;
  kind: "refund" | "reimbursement";
  shareId?: string;
};

export type IncomeTransaction = BaseTransaction & {
  type: "income";
  destinationAssetAccountId: string;
  category: IncomeCategory;
  purchaseReturn?: PurchaseReturn;
};

export type ExpenseShare = { id: string; name: string; amount: number };

export type ExpenseTransaction = BaseTransaction & {
  type: "expense";
  paymentAccountType: "asset" | "liability";
  paymentAccountId: string;
  category: ExpenseCategory;
  billPayment?: { obligationId: string; month: string };
  shares?: ExpenseShare[];
};

export type CardRefundTransaction = BaseTransaction & {
  type: "card-refund";
  expenseId: string;
  liabilityAccountId: string;
};

export type BorrowingTransaction = BaseTransaction & {
  type: "borrowing";
  destinationAssetAccountId: string;
  liabilityAccountId: string;
};

export type DebtPaymentTransaction = BaseTransaction & {
  type: "debt-payment";
  cashAccountId: string;
  liabilityAccountId: string;
  principalAmount: number;
  interestAmount: number;
  /** Principal applied to purchases recorded after the account was opened. The remainder pays existing debt. */
  purchasePrincipalAmount?: number;
};

export type TransferTransaction = BaseTransaction & {
  type: "transfer";
  sourceAssetAccountId: string;
  destinationAssetAccountId: string;
};

export type MealPlanFundingTransaction = BaseTransaction & {
  type: "meal-plan-funding";
  paymentAccountType: "asset" | "liability";
  paymentAccountId: string;
  mealPlanAccountId: string;
};

export type MealPlanUseTransaction = BaseTransaction & {
  type: "meal-plan-use";
  mealPlanAccountId: string;
  category: "groceries" | "dining-out";
};

export type Transaction =
  | IncomeTransaction
  | ExpenseTransaction
  | CardRefundTransaction
  | BorrowingTransaction
  | DebtPaymentTransaction
  | TransferTransaction
  | MealPlanFundingTransaction
  | MealPlanUseTransaction;

export type AccountingData = {
  version: 1;
  assetAccounts: AssetAccount[];
  liabilityAccounts: LiabilityAccount[];
  mealPlanAccounts?: MealPlanAccount[];
  transactions: Transaction[];
  profile?: StudentProfile;
  obligations?: Obligation[];
  monthlyPlans?: MonthlyPlan[];
  goals?: SavingsGoal[];
  reviewSnapshots?: ReviewSnapshot[];
};

export type ReviewSnapshot = {
  period: "weekly" | "monthly";
  startDate: string;
  endDate: string;
  completedAt: string;
  incomeCents: number;
  spendingCents: number;
  endingCashCents: number;
  endingDebtCents: number;
  pendingCount: number;
  uncategorizedCount: number;
};

export type StudentPriority =
  | "make-money-last"
  | "stay-ahead-of-bills"
  | "understand-spending"
  | "control-spending"
  | "build-savings"
  | "reduce-debt";

export type StudentProfile = {
  onboardingComplete: boolean;
  /** True after the student has explicitly reviewed and saved the inputs behind safe-to-spend. */
  guardrailReady?: boolean;
  isSampleData?: boolean;
  firstName?: string;
  priorities: StudentPriority[];
  expectedIncomeSource?: string;
  nextIncomeDate?: string;
  nextIncomeAmount?: number;
  housingSituation?: HousingSituation;
};

export type Obligation = {
  id: string;
  name: string;
  amount: number;
  dueDay: number;
  category: ExpenseCategory;
  firstMonth?: string;
};

export type MonthlyPlan = {
  month: string;
  essentialsReviewed?: boolean;
  expectedIncome: number;
  categoryBudgets: Partial<Record<ExpenseCategory, number>>;
  categoryBudgetCadences?: Partial<Record<ExpenseCategory, BudgetCadence>>;
  plannedDebtPayment: number;
  plannedSavings: number;
  safetyBuffer: number;
};

export type SavingsGoal = {
  id: string;
  name: string;
  targetAmount: number;
  currentAmount: number;
  targetDate?: string;
  monthlyContribution: number;
  /** The cash account that actually holds this reserved money. */
  assetAccountId?: string;
};

export type AccountBalance = {
  id: string;
  name: string;
  balance: number;
};

export type FinancialPosition = {
  assetBalances: AccountBalance[];
  liabilityBalances: AccountBalance[];
  totalCash: number;
  restrictedBalances?: AccountBalance[];
  totalRestricted?: number;
  totalLiabilities: number;
  totalCardCredit: number;
  netFinancialPosition: number;
};

export type ExpenseBreakdownItem = {
  category: ExpenseCategory;
  amount: number;
  percentage: number;
};

export type PeriodReport = {
  startDate: string;
  endDate: string;
  beginningPosition: FinancialPosition;
  endingPosition: FinancialPosition;
  transactions: Transaction[];
  incomeFunding: number;
  purchaseReturnsReceived: number;
  cardRefundsReceived: number;
  borrowedFunds: number;
  cashExpensesPaid: number;
  mealPlanFundingCash: number;
  debtPayments: number;
  debtPrincipalPaid: number;
  interestExpensePaid: number;
  transfersIn: number;
  transfersOut: number;
  totalExpensesIncurred: number;
  expenseBreakdown: ExpenseBreakdownItem[];
  largestExpense: { description: string; amount: number } | null;
  postedExpenseCount: number;
  uncategorizedExpenseTotal: number;
  uncategorizedCount: number;
  netCashChange: number;
  liabilityChange: number;
  netPositionChange: number;
  liabilityBorrowing: number;
  liabilityPurchases: number;
  liabilityMealPlanFunding: number;
  observations: string[];
};
