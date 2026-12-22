"use client";

import { useRef, useState } from "react";

import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  RECORD_CHOICES,
} from "@/lib/accounting/constants";
import { formatDate, isValidIsoDate, todayIso } from "@/lib/accounting/dates";
import { billDueDate, isBillMonth } from "@/lib/accounting/obligations";
import { formatCurrency, parseNonNegativeAmount, parsePositiveAmount, toCents } from "@/lib/accounting/format";
import { createId } from "@/lib/accounting/id";
import type { StatementPurchaseDraft } from "@/lib/accounting/statementCheck";
import { sumExpenseShares } from "@/lib/accounting/sharedExpenses";
import type {
  AccountingData,
  ExpenseCategory,
  ExpenseShare,
  ExpenseTransaction,
  IncomeCategory,
  Transaction,
  TransactionStatus,
  TransactionType,
} from "@/lib/accounting/types";
import { purchaseReturnCapacity, purchaseReturnExpenseId, validateTransaction } from "@/lib/accounting/validation";

import {
  EmptyState,
  Field,
  MoneyTextInput,
  PrimaryButton,
  SecondaryButton,
  SectionCard,
  SectionHeading,
  SelectInput,
  TextArea,
  TextInput,
} from "./ui";

type TransactionFormProps = {
  data: AccountingData;
  editingTransaction?: Transaction | null;
  statementPurchase?: StatementPurchaseDraft;
  returningPurchase?: ExpenseTransaction;
  onSave: (transaction: Transaction) => boolean;
  onCancelEdit?: () => void;
  onCreateAccount: () => void;
};

function parsePaymentAccount(value: string): Pick<Extract<Transaction, { type: "expense" }>, "paymentAccountType" | "paymentAccountId"> {
  const separator = value.indexOf(":");
  return {
    paymentAccountType: value.startsWith("liability:") ? "liability" : "asset",
    paymentAccountId: separator === -1 ? "" : value.slice(separator + 1),
  };
}

export default function TransactionForm({
  data,
  editingTransaction,
  statementPurchase,
  returningPurchase,
  onSave,
  onCancelEdit,
  onCreateAccount,
}: TransactionFormProps) {
  const existingReturn = editingTransaction?.type === "income" ? editingTransaction.purchaseReturn : undefined;
  const purchaseId = returningPurchase?.id ?? (editingTransaction ? purchaseReturnExpenseId(editingTransaction) : undefined);
  const parent = returningPurchase ?? (purchaseId ? data.transactions.find((item) => item.id === purchaseId) : undefined);
  const originalCard = parent?.type === "expense" && parent.paymentAccountType === "liability"
    ? data.liabilityAccounts.find((account) => account.id === parent.paymentAccountId && account.type === "credit-card") : undefined;
  const people = parent?.type === "expense" ? parent.shares : undefined;
  const noCashAccounts = data.assetAccounts.length === 0;
  const [returnKind, setReturnKind] = useState<"refund" | "reimbursement" | "card-refund">(
    existingReturn?.kind ?? (people?.length && !editingTransaction && !noCashAccounts ? "reimbursement" : originalCard ? "card-refund" : "refund"),
  );
  const [returnShareId, setReturnShareId] = useState(existingReturn?.shareId ?? (!editingTransaction && people?.length === 1 ? people[0].id : ""));
  const [shareDrafts, setShareDrafts] = useState(() => editingTransaction?.type === "expense"
    ? (editingTransaction.shares ?? []).map((share) => ({ ...share, amount: String(share.amount) })) : []);
  const refundToCard = Boolean(purchaseId && returnKind === "card-refund");
  const [type, setType] = useState<TransactionType>(purchaseId ? "income" : editingTransaction?.type ?? "expense");
  const [date, setDate] = useState(editingTransaction?.date ?? statementPurchase?.line.date ?? todayIso());
  const [description, setDescription] = useState(editingTransaction?.description ?? statementPurchase?.line.description ?? returningPurchase?.description ?? "");
  const [amount, setAmount] = useState(
    editingTransaction && editingTransaction.type !== "debt-payment"
      ? String(editingTransaction.amount)
      : statementPurchase ? String(Math.abs(statementPurchase.line.amountCents) / 100) : "",
  );
  const [status, setStatus] = useState<TransactionStatus>(editingTransaction?.status ?? "posted");
  const [note, setNote] = useState(editingTransaction?.note ?? "");
  const [assetAccountId, setAssetAccountId] = useState(statementPurchase?.cashAccountId ??
    (returningPurchase?.paymentAccountType === "asset" ? returningPurchase.paymentAccountId
      : returningPurchase && data.assetAccounts.length === 1 ? data.assetAccounts[0].id : initialAssetId(editingTransaction)));
  const [secondAssetAccountId, setSecondAssetAccountId] = useState(
    editingTransaction?.type === "transfer" ? editingTransaction.destinationAssetAccountId : "",
  );
  const [liabilityAccountId, setLiabilityAccountId] = useState(initialLiabilityId(editingTransaction));
  const [paymentAccount, setPaymentAccount] = useState(statementPurchase ? `asset:${statementPurchase.cashAccountId}` : initialPaymentAccount(editingTransaction));
  const [mealPlanAccountId, setMealPlanAccountId] = useState(
    editingTransaction?.type === "meal-plan-funding" || editingTransaction?.type === "meal-plan-use" ? editingTransaction.mealPlanAccountId : "",
  );
  const [incomeCategory, setIncomeCategory] = useState<IncomeCategory>(
    editingTransaction?.type === "income" ? editingTransaction.category : "wages-salary",
  );
  const [expenseCategory, setExpenseCategory] = useState<ExpenseCategory>(
    editingTransaction?.type === "expense" ? editingTransaction.category : "uncategorized",
  );
  const initialBill = editingTransaction?.type === "expense" ? editingTransaction.billPayment : undefined;
  const [billId, setBillId] = useState(initialBill?.obligationId ?? "");
  const [billMonth, setBillMonth] = useState(initialBill?.month ?? "");
  const linkedBill = data.obligations?.find((bill) => bill.id === billId);
  const [principalAmount, setPrincipalAmount] = useState(
    editingTransaction?.type === "debt-payment" ? String(editingTransaction.principalAmount) : "",
  );
  const [interestAmount, setInterestAmount] = useState(
    editingTransaction?.type === "debt-payment" ? String(editingTransaction.interestAmount) : "",
  );
  const [purchasePrincipalAmount, setPurchasePrincipalAmount] = useState(
    editingTransaction?.type === "debt-payment" && editingTransaction.purchasePrincipalAmount !== undefined
      ? String(editingTransaction.purchasePrincipalAmount)
      : "",
  );
  const [errors, setErrors] = useState<string[]>([]);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);
  const purchaseDetails = useRef<HTMLDetailsElement>(null);
  const shareDetails = useRef<HTMLDetailsElement>(null);

  const hasAssets = data.assetAccounts.length > 0;
  const hasLiabilities = data.liabilityAccounts.length > 0;
  const hasMealPlans = (data.mealPlanAccounts ?? []).length > 0;
  const quickPurchase = type === "expense" && !editingTransaction && !statementPurchase;
  const defaultPaymentAccount = quickPurchase && data.assetAccounts.length === 1 && !hasLiabilities &&
    data.assetAccounts[0].openingBalanceDate <= date ? `asset:${data.assetAccounts[0].id}` : "";
  const selectedPaymentAccount = paymentAccount || defaultPaymentAccount;
  const shares: ExpenseShare[] = shareDrafts.map((share) => ({ ...share, name: share.name.trim(), amount: parsePositiveAmount(share.amount) ?? Number.NaN }));
  const capacity = parent?.type === "expense" ? purchaseReturnCapacity(parent, data.transactions, editingTransaction?.id) : undefined;
  const availableCents = returnKind === "reimbursement"
    ? (capacity?.reimbursementByShare.get(returnShareId) ?? capacity?.reimbursementCents ?? 0)
    : (capacity?.refundCents ?? 0);

  const chooseType = (nextType: TransactionType) => {
    setType(nextType);
    setErrors([]);
    setSavedMessage(null);
  };

  const buildTransaction = (): Transaction => {
    const id = editingTransaction?.id ?? createId("transaction");
    const createdAt = editingTransaction?.createdAt ?? new Date().toISOString();
    const common = {
      id,
      date,
      description: description.trim(),
      status,
      note: note.trim() || undefined,
      createdAt,
    };

    if (purchaseId) {
      const parsedAmount = parsePositiveAmount(amount) ?? Number.NaN;
      if (returnKind === "card-refund") {
        return { ...common, type: "card-refund", amount: parsedAmount, expenseId: purchaseId, liabilityAccountId: originalCard?.id ?? "" };
      }
      return {
        ...common,
        type: "income",
        amount: parsedAmount,
        destinationAssetAccountId: assetAccountId,
        category: "refund",
        purchaseReturn: { expenseId: purchaseId, kind: returnKind, shareId: returnKind === "reimbursement" ? returnShareId || undefined : undefined },
      };
    }
    if (type === "income") {
      return {
        ...common,
        type,
        amount: parsePositiveAmount(amount) ?? Number.NaN,
        destinationAssetAccountId: assetAccountId,
        category: incomeCategory,
      };
    }
    if (type === "expense") {
      return {
        ...common,
        type,
        amount: parsePositiveAmount(amount) ?? Number.NaN,
        ...parsePaymentAccount(selectedPaymentAccount),
        category: expenseCategory,
        billPayment: billId ? { obligationId: billId, month: billMonth } : undefined,
        shares: shares.length ? shares : undefined,
      };
    }
    if (type === "borrowing") {
      return {
        ...common,
        type,
        amount: parsePositiveAmount(amount) ?? Number.NaN,
        destinationAssetAccountId: assetAccountId,
        liabilityAccountId,
      };
    }
    if (type === "debt-payment") {
      const principal = parseNonNegativeAmount(principalAmount) ?? Number.NaN;
      const interest = parseNonNegativeAmount(interestAmount) ?? Number.NaN;
      return {
        ...common,
        type,
        amount: principal + interest,
        cashAccountId: assetAccountId,
        liabilityAccountId,
        principalAmount: principal,
        interestAmount: interest,
        purchasePrincipalAmount: purchasePrincipalAmount === "" ? undefined : (parseNonNegativeAmount(purchasePrincipalAmount) ?? Number.NaN),
      };
    }
    if (type === "meal-plan-funding") {
      return { ...common, type, amount: parsePositiveAmount(amount) ?? Number.NaN, ...parsePaymentAccount(paymentAccount), mealPlanAccountId };
    }
    if (type === "meal-plan-use") {
      return { ...common, type, amount: parsePositiveAmount(amount) ?? Number.NaN, mealPlanAccountId, category: expenseCategory === "groceries" ? "groceries" : "dining-out" };
    }
    return {
      ...common,
      type: "transfer",
      amount: parsePositiveAmount(amount) ?? Number.NaN,
      sourceAssetAccountId: assetAccountId,
      destinationAssetAccountId: secondAssetAccountId,
    };
  };

  const submit = () => {
    const transaction = buildTransaction();
    const nextErrors = validateTransaction(transaction, data);
    if (people?.length && returnKind === "reimbursement" && !returnShareId &&
      !(existingReturn?.kind === "reimbursement" && !existingReturn.shareId)) {
      nextErrors.push("Choose who sent the reimbursement.");
    }
    if (nextErrors.length) {
      const invalidBillMonth = billId && (!linkedBill || !isBillMonth(billMonth) || billMonth < (linkedBill.firstMonth ?? ""));
      if (purchaseDetails.current && (!isValidIsoDate(date) || invalidBillMonth || shares.length)) purchaseDetails.current.open = true;
      if (shareDetails.current && shares.length) shareDetails.current.open = true;
      setErrors(nextErrors);
      setSavedMessage(null);
      return;
    }

    if (!onSave(transaction)) {
      setSavedMessage(null);
      return;
    }
    setErrors([]);
    setSavedMessage(editingTransaction ? "Transaction updated." : "Transaction added to the ledger.");
    if (!editingTransaction) {
      setDescription("");
      setAmount("");
      setNote("");
      setPrincipalAmount("");
      setInterestAmount("");
      setPurchasePrincipalAmount("");
      if (transaction.type === "expense" && transaction.billPayment) setExpenseCategory("uncategorized");
      setBillId("");
      setBillMonth("");
      setShareDrafts([]);
    }
  };

  if (!hasAssets && !refundToCard) {
    return (
      <EmptyState
        title="Create a cash account before recording transactions"
        description="Transactions need an account so Cash Control can maintain accurate balances."
        action={<PrimaryButton type="button" onClick={onCreateAccount}>Go to Accounts</PrimaryButton>}
      />
    );
  }

  const dateField = <Field label="Date"><TextInput type="date" min={purchaseId ? parent?.date : undefined} value={date} onChange={(event) => setDate(event.target.value)} /></Field>;
  const statusField = <Field label="Status" helper="Only posted transactions affect balances and reports."><SelectInput value={status} onChange={(event) => setStatus(event.target.value as TransactionStatus)}><option value="posted">Posted</option><option value="pending">Pending</option></SelectInput></Field>;
  const noteField = <Field label="Note (optional)"><TextArea rows={3} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Add context for your records" /></Field>;
  const ownShareCents = toCents(parsePositiveAmount(amount) ?? 0) - sumExpenseShares(shares);
  const splitFields = type === "expense" && (
    <details ref={shareDetails} className="rounded-xl border border-[#decfb0] bg-white/70 px-3 md:col-span-2"
      open={editingTransaction?.type === "expense" && Boolean(editingTransaction.shares?.length) ? true : undefined}>
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-slate-800">Split with others{shares.length > 0 && ` (${shares.length})`}</summary>
      <div className="space-y-3 pb-3">
        <p className="text-sm text-slate-600">Enter what each person owes you. Keep the full amount you paid in Amount.</p>
        {shareDrafts.map((share, index) => (
          <div key={share.id} className="grid items-end gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <Field label={`Person ${index + 1}`}><TextInput value={share.name} onChange={(event) => setShareDrafts((items) => items.map((item) => item.id === share.id ? { ...item, name: event.target.value } : item))} /></Field>
            <Field label={`Share for person ${index + 1}`}><MoneyTextInput value={share.amount} onChange={(value) => setShareDrafts((items) => items.map((item) => item.id === share.id ? { ...item, amount: value } : item))} /></Field>
            <SecondaryButton type="button" aria-label={`Remove person ${index + 1}`} onClick={() => setShareDrafts((items) => items.filter((item) => item.id !== share.id))}>Remove</SecondaryButton>
          </div>
        ))}
        {shares.length > 0 && ownShareCents >= 0 && <p className="text-sm font-semibold text-slate-950">Your share before refunds · {formatCurrency(ownShareCents / 100)}</p>}
        <SecondaryButton type="button" onClick={() => {
          const share = { id: createId("share"), name: "", amount: "" };
          setShareDrafts((items) => [...items, share]);
        }}>Add person</SecondaryButton>
      </div>
    </details>
  );
  const billFields = type === "expense" && Boolean(data.obligations?.length) && (
    <>
      <Field label="Match to a bill" helper="Choose the bill this transaction pays.">
        <SelectInput value={billId} onChange={(event) => {
          const id = event.target.value;
          setBillId(id);
          const bill = data.obligations?.find((item) => item.id === id);
          if (bill) {
            setExpenseCategory(bill.category);
            const paymentMonth = date.slice(0, 7);
            setBillMonth(bill.firstMonth && bill.firstMonth > paymentMonth ? bill.firstMonth : paymentMonth);
          }
        }}>
          <option value="">No bill matched</option>
          {data.obligations?.map((bill) => <option key={bill.id} value={bill.id}>{bill.name}</option>)}
        </SelectInput>
      </Field>
      {linkedBill && (
        <Field label="Billing month" helper={isBillMonth(billMonth) ? `Bill due ${billDueDate(linkedBill, billMonth)}` : "Choose the month this payment covers."}>
          <TextInput type="month" value={billMonth} min={linkedBill.firstMonth} onChange={(event) => setBillMonth(event.target.value)} />
        </Field>
      )}
    </>
  );

  return (
    <div className="space-y-4 md:space-y-6">
      <SectionHeading
        eyebrow={editingTransaction ? "Edit ledger entry" : "Record"}
        title={purchaseId ? (editingTransaction ? "Edit money back" : "Record money back")
          : editingTransaction ? "Correct what happened" : statementPurchase ? "Record a statement purchase" : "What happened?"}
        description={parent?.type === "expense" ? `For ${parent.description} on ${formatDate(parent.date)}. ${formatCurrency(availableCents / 100)} available to ${people?.length && returnKind === "reimbursement" ? "reimburse" : "return"}.`
          : statementPurchase ? "Check the statement details and choose the transaction type before saving." : undefined}
      />

      {!purchaseId && <><div className="md:hidden">
        <Field label="Transaction type">
          <SelectInput value={type} onChange={(event) => chooseType(event.target.value as TransactionType)}>
            {RECORD_CHOICES.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
          </SelectInput>
        </Field>
      </div>
      <div className="hidden gap-2 md:grid md:grid-cols-2 lg:grid-cols-4" role="group" aria-label="Transaction type">
        {RECORD_CHOICES.map((choice) => (
          <button
            key={choice.value}
            type="button"
            aria-pressed={type === choice.value}
            onClick={() => chooseType(choice.value)}
            className={`rounded-2xl border px-4 py-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${
              type === choice.value
                ? "border-[#020b24] bg-[#020b24] text-white"
                : "border-[#decfb0] bg-white text-[#020b24] hover:bg-[#fdfaf4]"
            }`}
          >
            <span className="block text-sm font-semibold">{choice.label}</span>
            <span className={`mt-1 block text-xs ${type === choice.value ? "text-slate-300" : "text-slate-500"}`}>
              {choice.helper}
            </span>
          </button>
        ))}
      </div></>}

      <SectionCard className={quickPurchase ? "max-sm:p-4!" : ""}>
        <form noValidate onSubmit={(event) => { event.preventDefault(); submit(); }}>
          <div className="grid gap-3 sm:gap-4 md:grid-cols-2">
            {!quickPurchase && dateField}
            <Field label="Description"><TextInput value={description} onChange={(event) => setDescription(event.target.value)} placeholder="What happened?" /></Field>

            {type !== "debt-payment" && (
              <Field label="Amount"><MoneyTextInput value={amount} onChange={setAmount} /></Field>
            )}

            {purchaseId ? (
              <>
                <Field label="Money-back type"><SelectInput value={returnKind} onChange={(event) => setReturnKind(event.target.value as typeof returnKind)}>
                  {originalCard && <option value="card-refund">Refund to original card</option>}
                  {hasAssets && <><option value="refund">Refund to cash account</option><option value="reimbursement">Reimbursement to cash account</option></>}
                </SelectInput></Field>
                {refundToCard ? <Field label="Original credit card" helper="A posted refund reduces the card balance.">
                  <TextInput value={originalCard?.name ?? ""} readOnly />
                </Field> : <AssetSelect label="Destination cash account" value={assetAccountId} onChange={setAssetAccountId} data={data} />}
                {returnKind === "reimbursement" && Boolean(people?.length) && <Field label="Reimbursed by">
                  <SelectInput value={returnShareId} onChange={(event) => setReturnShareId(event.target.value)}>
                    <option value="">{existingReturn?.kind === "reimbursement" && !existingReturn.shareId ? "Unassigned reimbursement" : "Choose a person"}</option>
                    {people?.map((share) => <option key={share.id} value={share.id}>
                      {share.name} · {formatCurrency((capacity?.reimbursementByShare.get(share.id) ?? 0) / 100)} left to record
                    </option>)}
                  </SelectInput>
                </Field>}
              </>
            ) : type === "income" && (
              <>
                <AssetSelect label="Destination cash account" value={assetAccountId} onChange={setAssetAccountId} data={data} />
                <Field label="Income or funding category"><SelectInput value={incomeCategory} onChange={(event) => setIncomeCategory(event.target.value as IncomeCategory)}>{INCOME_CATEGORIES.map((category) => <option key={category.value} value={category.value}>{category.label}</option>)}</SelectInput></Field>
              </>
            )}

            {type === "expense" && (
              <>
                <Field label="Payment account"><SelectInput value={selectedPaymentAccount} onChange={(event) => setPaymentAccount(event.target.value)}><option value="" disabled={Boolean(defaultPaymentAccount)}>Select an account</option><optgroup label="Cash accounts">{data.assetAccounts.map((account) => <option key={account.id} value={`asset:${account.id}`}>{account.name}</option>)}</optgroup><optgroup label="Credit cards and liabilities">{data.liabilityAccounts.map((account) => <option key={account.id} value={`liability:${account.id}`}>{account.name}</option>)}</optgroup></SelectInput></Field>
                <Field label="Expense category" helper="You can leave this uncategorized and review it later."><SelectInput value={expenseCategory} onChange={(event) => setExpenseCategory(event.target.value as ExpenseCategory)}>{EXPENSE_CATEGORIES.map((category) => <option key={category.value} value={category.value}>{category.label}</option>)}</SelectInput></Field>
                {!quickPurchase && billFields}
              </>
            )}

            {type === "borrowing" && (
              <>
                <AssetSelect label="Destination cash account" value={assetAccountId} onChange={setAssetAccountId} data={data} />
                <LiabilitySelect label="Liability account" value={liabilityAccountId} onChange={setLiabilityAccountId} data={data} />
              </>
            )}

            {type === "debt-payment" && (
              <>
                <AssetSelect label="Cash account used" value={assetAccountId} onChange={setAssetAccountId} data={data} />
                <LiabilitySelect label="Liability being paid" value={liabilityAccountId} onChange={setLiabilityAccountId} data={data} />
                <Field label="Principal amount" helper="This portion reduces the balance owed."><MoneyTextInput value={principalAmount} onChange={setPrincipalAmount} /></Field>
                <Field label="Interest amount" helper="Interest is recorded as an expense."><MoneyTextInput value={interestAmount} onChange={setInterestAmount} /></Field>
                <Field label="Principal covering recent purchases" helper="Leave blank to apply principal to unpaid recorded purchases first. Any remainder pays the balance you already owed."><MoneyTextInput value={purchasePrincipalAmount} onChange={setPurchasePrincipalAmount} placeholder="Automatic" /></Field>
                <div className="rounded-xl border border-[#decfb0] bg-sky-50 px-4 py-3 text-sm md:col-span-2">
                  Total payment: <span className="font-semibold">{formatCurrency((parseNonNegativeAmount(principalAmount) ?? 0) + (parseNonNegativeAmount(interestAmount) ?? 0))}</span>
                </div>
              </>
            )}

            {type === "transfer" && (
              <>
                <AssetSelect label="Source cash account" value={assetAccountId} onChange={setAssetAccountId} data={data} />
                <AssetSelect label="Destination cash account" value={secondAssetAccountId} onChange={setSecondAssetAccountId} data={data} />
              </>
            )}

            {type === "meal-plan-funding" && (
              <>
                <Field label="Account used"><SelectInput value={paymentAccount} onChange={(event) => setPaymentAccount(event.target.value)}><option value="">Select an account</option><optgroup label="Cash accounts">{data.assetAccounts.map((account) => <option key={account.id} value={`asset:${account.id}`}>{account.name}</option>)}</optgroup><optgroup label="Credit or student account">{data.liabilityAccounts.map((account) => <option key={account.id} value={`liability:${account.id}`}>{account.name}</option>)}</optgroup></SelectInput></Field>
                <MealPlanSelect value={mealPlanAccountId} onChange={setMealPlanAccountId} data={data} />
              </>
            )}

            {type === "meal-plan-use" && (
              <>
                <MealPlanSelect value={mealPlanAccountId} onChange={setMealPlanAccountId} data={data} />
                <Field label="Food category"><SelectInput value={expenseCategory === "groceries" ? "groceries" : "dining-out"} onChange={(event) => setExpenseCategory(event.target.value as ExpenseCategory)}><option value="groceries">Groceries</option><option value="dining-out">Dining out</option></SelectInput></Field>
              </>
            )}

            {!quickPurchase && <>{statusField}{noteField}</>}
          </div>

          {quickPurchase ? (
            <details ref={purchaseDetails} className="mt-4 border-t border-[#decfb0]">
              <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-slate-800">
                Purchase details <span className="font-normal text-slate-600">· {isValidIsoDate(date) ? formatDate(date) : "Date needed"} · {status === "posted" ? "Posted" : "Pending"}{linkedBill ? ` · ${linkedBill.name}` : ""}</span>
              </summary>
              <div className="grid gap-4 pt-2 md:grid-cols-2">
                {dateField}{statusField}{billFields}{noteField}{splitFields}
              </div>
            </details>
          ) : !purchaseId && <EducationNote type={type} hasLiabilities={hasLiabilities} hasMealPlans={hasMealPlans} />}
          {!quickPurchase && splitFields}

          {errors.length > 0 && (
            <div role="alert" className="mt-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
              <p className="font-semibold">Please fix the following:</p>
              <ul className="mt-1 list-disc pl-5">{errors.map((error) => <li key={error}>{error}</li>)}</ul>
            </div>
          )}
          {savedMessage && <p role="status" className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">{savedMessage}</p>}

          <div className="mt-6 flex flex-wrap gap-2">
            <PrimaryButton type="submit" className="min-h-11">{editingTransaction ? "Update transaction" : "Add to ledger"}</PrimaryButton>
            {onCancelEdit && <SecondaryButton type="button" onClick={onCancelEdit}>{statementPurchase ? "Cancel statement draft" : returningPurchase ? "Cancel money-back draft" : "Cancel editing"}</SecondaryButton>}
          </div>
        </form>
      </SectionCard>
    </div>
  );
}

function initialAssetId(transaction?: Transaction | null): string {
  if (!transaction) return "";
  if (transaction.type === "income" || transaction.type === "borrowing") return transaction.destinationAssetAccountId;
  if (transaction.type === "debt-payment") return transaction.cashAccountId;
  if (transaction.type === "transfer") return transaction.sourceAssetAccountId;
  return "";
}

function initialLiabilityId(transaction?: Transaction | null): string {
  if (transaction?.type === "borrowing" || transaction?.type === "debt-payment") return transaction.liabilityAccountId;
  return "";
}

function initialPaymentAccount(transaction?: Transaction | null): string {
  return transaction?.type === "expense" || transaction?.type === "meal-plan-funding" ? `${transaction.paymentAccountType}:${transaction.paymentAccountId}` : "";
}

function AssetSelect({ label, value, onChange, data }: { label: string; value: string; onChange: (value: string) => void; data: AccountingData }) {
  return <Field label={label}><SelectInput value={value} onChange={(event) => onChange(event.target.value)}><option value="">Select a cash account</option>{data.assetAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</SelectInput></Field>;
}

function LiabilitySelect({ label, value, onChange, data }: { label: string; value: string; onChange: (value: string) => void; data: AccountingData }) {
  return <Field label={label}><SelectInput value={value} onChange={(event) => onChange(event.target.value)}><option value="">Select a liability</option>{data.liabilityAccounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</SelectInput></Field>;
}

function MealPlanSelect({ value, onChange, data }: { value: string; onChange: (value: string) => void; data: AccountingData }) {
  return <Field label="Meal plan"><SelectInput value={value} onChange={(event) => onChange(event.target.value)}><option value="">Select a meal plan</option>{(data.mealPlanAccounts ?? []).map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}</SelectInput></Field>;
}

function EducationNote({ type, hasLiabilities, hasMealPlans }: { type: TransactionType; hasLiabilities: boolean; hasMealPlans: boolean }) {
  const messages: Record<TransactionType, string> = {
    "card-refund": "A posted card refund reduces the balance on the original credit card.",
    income: "Income and non-borrowed funding increases cash. Borrowed money belongs under borrowing instead.",
    expense: "A credit-card purchase records the expense now and increases what you owe. It does not reduce cash until you pay the card.",
    borrowing: hasLiabilities ? "Borrowed money increases your cash, but it also increases what you owe." : "Create a liability account before recording borrowed money.",
    "debt-payment": "A credit-card payment reduces cash and debt. The original purchase is the expense; only interest is a new expense here.",
    transfer: "Moving money between your accounts is a transfer, not income or an expense.",
    "meal-plan-funding": hasMealPlans ? "Funding a meal plan lowers spendable cash or increases a student-account balance, but it creates restricted food value rather than an immediate food expense." : "Create a meal plan under Accounts & setup before funding it.",
    "meal-plan-use": hasMealPlans ? "Using dining dollars records food spending and reduces restricted meal-plan value without lowering cash again." : "Create a meal plan under Accounts & setup before recording meal-plan use.",
  };
  return <p className="mt-5 rounded-2xl bg-sky-50 px-4 py-3 text-sm leading-relaxed text-slate-700">{messages[type]}</p>;
}
