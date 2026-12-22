import { formatDate } from "@/lib/accounting/dates";
import { formatCurrency } from "@/lib/accounting/format";
import { billOccurrences } from "@/lib/accounting/obligations";
import { calculateSafeToSpend } from "@/lib/accounting/planning";
import type { AccountingData } from "@/lib/accounting/types";

import type { PlanTarget } from "./planNavigation";
import { SecondaryButton, SectionCard } from "./ui";

export default function WeeklyPayday({
  data, today, reviewPending, reviewUncategorized, onOpenPlan, onOpenAccounts,
}: {
  data: AccountingData;
  today: string;
  reviewPending?: () => void;
  reviewUncategorized?: () => void;
  onOpenPlan: (target: PlanTarget) => void;
  onOpenAccounts: () => void;
}) {
  const safe = calculateSafeToSpend(data, today);
  const bills = billOccurrences(data, today, safe.horizonDate).filter((bill) => bill.remaining > 0);
  const firstUncoveredBill = bills.find((bill) => bill.toReserve > 0);
  const nextAction = getNextAction();

  function getNextAction() {
    if (!data.assetAccounts.some((account) => account.openingBalanceDate <= today)) {
      return { label: "Add a cash balance", run: onOpenAccounts };
    }
    if (!safe.isCalculated) return { label: "Review essential spending", run: () => onOpenPlan("essentials") };
    if (safe.safeToSpend < 0) return { label: "Review the shortfall in Plan", run: () => onOpenPlan("guardrail") };
    if (firstUncoveredBill) {
      return { label: `Review ${firstUncoveredBill.obligation.name}`, run: () => onOpenPlan(`bill-${firstUncoveredBill.obligation.id}`) };
    }
    if (reviewPending) return { label: "Check pending activity", run: reviewPending };
    if (reviewUncategorized) return { label: "Categorize this week’s spending", run: reviewUncategorized };
    if (!safe.usesNextIncomeDate) return { label: "Set next income date", run: () => onOpenPlan("income-date") };
    return null;
  }

  return (
    <SectionCard tone="white">
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <div className="rounded-2xl bg-[#020b24] p-5 text-white">
            <h3 className="font-semibold text-sky-200">
              {safe.isCalculated ? `Safe to spend through ${formatDate(safe.horizonDate)}` : "Safe to spend: Not yet calculated"}
            </h3>
            {safe.isCalculated && <p className={`mt-2 wrap-anywhere text-3xl font-semibold ${safe.safeToSpend < 0 ? "text-amber-300" : ""}`}>
              {formatCurrency(safe.safeToSpend)}
            </p>}
            {!safe.isCalculated && <p className="mt-2 text-sm text-slate-300">{safe.incompleteReason}</p>}
            {safe.isCalculated && !safe.usesNextIncomeDate && <p className="mt-2 text-sm text-slate-300">Uses month-end until you add a future income date.</p>}
          </div>
          <div>
            <h4 className="text-sm font-semibold text-slate-950">Next step</h4>
            {nextAction ? (
              <SecondaryButton type="button" className="mt-2 min-h-11 text-left wrap-anywhere" onClick={nextAction.run}>{nextAction.label}</SecondaryButton>
            ) : <p className="mt-1 text-sm text-slate-600">Keep recording activity as it happens.</p>}
          </div>
        </div>
        <div className="min-w-0">
          <h3 className="font-semibold text-slate-950">{safe.usesNextIncomeDate ? "Bills due before payday" : "Bills due through month-end"}</h3>
          <p className="mt-1 text-sm text-slate-600">Unpaid bills through {formatDate(safe.horizonDate)}, including overdue bills.</p>
          {bills.length ? <>
            <BillList bills={bills.slice(0, 3)} today={today} onOpenPlan={onOpenPlan} />
            {bills.length > 3 && <details>
              <summary className="min-h-11 cursor-pointer py-3 text-sm font-semibold text-sky-800">Show {bills.length - 3} more</summary>
              <BillList bills={bills.slice(3)} today={today} onOpenPlan={onOpenPlan} />
            </details>}
          </> : <p className="mt-3 text-sm text-slate-600">No recorded bills are unpaid in this period.</p>}
          {safe.existingDebtPaymentReserve > 0 && <p className="mt-3 text-sm text-slate-700">
            Also reserved for debt payments: <strong>{formatCurrency(safe.existingDebtPaymentReserve)}</strong>
          </p>}
        </div>
      </div>
    </SectionCard>
  );
}

function BillList({ bills, today, onOpenPlan }: {
  bills: ReturnType<typeof billOccurrences>;
  today: string;
  onOpenPlan: (target: PlanTarget) => void;
}) {
  return (
    <ul className="mt-2 divide-y divide-slate-200">
      {bills.map((bill) => <li key={bill.key} className="flex items-start justify-between gap-3 py-2">
        <div className="min-w-0">
          <button type="button" className="min-h-11 text-left text-sm font-semibold wrap-anywhere text-sky-800 underline underline-offset-4"
            aria-label={`${bill.obligation.name}, due ${formatDate(bill.dueDate)}`}
            onClick={() => onOpenPlan(`bill-${bill.obligation.id}`)}>{bill.obligation.name}</button>
          <p className="text-xs text-slate-600">{bill.dueDate < today ? "Overdue since" : "Due"} {formatDate(bill.dueDate)}</p>
        </div>
        <div className="shrink-0 pt-2 text-right text-sm font-semibold text-slate-950">
          <p>{formatCurrency(bill.remaining)}</p>
          {bill.pending > 0 && <p className="text-xs font-normal text-slate-600">{formatCurrency(bill.pending)} pending</p>}
        </div>
      </li>)}
    </ul>
  );
}
