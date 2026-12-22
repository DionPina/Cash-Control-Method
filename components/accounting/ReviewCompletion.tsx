import { formatDate } from "@/lib/accounting/dates";
import { formatCurrency } from "@/lib/accounting/format";
import type { reviewTotals } from "@/lib/accounting/reviewSnapshots";
import type { ReviewSnapshot } from "@/lib/accounting/types";

import { PrimaryButton, SectionCard, SectionHeading } from "./ui";

export default function ReviewCompletion({ period, startDate, endDate, today, snapshot, currentTotals, saveStatus, onComplete }: {
  period: ReviewSnapshot["period"];
  startDate: string;
  endDate: string;
  today: string;
  snapshot?: ReviewSnapshot;
  currentTotals?: ReturnType<typeof reviewTotals>;
  saveStatus: "saving" | "saved" | "unsaved";
  onComplete: () => void;
}) {
  const metrics = snapshot ? [
    { label: "Income and funding", cents: snapshot.incomeCents },
    { label: "Spending", cents: snapshot.spendingCents },
    { label: "Ending cash", cents: snapshot.endingCashCents },
    { label: "Ending debt", cents: snapshot.endingDebtCents },
  ] : [];
  const changed = snapshot && currentTotals && (Object.keys(currentTotals) as (keyof typeof currentTotals)[])
    .some((key) => snapshot[key] !== currentTotals[key]);
  return (
    <SectionCard tone="white">
      <SectionHeading title={`Complete the ${period} review`}
        description={`Save the posted totals and unresolved entries for ${formatDate(startDate)} – ${formatDate(endDate)}.`} />
      {snapshot && (
        <div className="mt-4 rounded-2xl bg-slate-50 p-4">
          <p role="status" className="text-sm font-semibold text-slate-900">
            {saveStatus === "saving" ? "Saving review snapshot…" : saveStatus === "unsaved" ? "Review snapshot is only in this tab."
              : `Snapshot saved ${new Date(snapshot.completedAt).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}.`}
          </p>
          <dl className="mt-3 grid grid-cols-2 gap-3 text-sm lg:grid-cols-4">
            {metrics.map(({ label, cents }) => <div key={label} className="min-w-0">
              <dt className="text-slate-600">{label}</dt>
              <dd className="wrap-anywhere font-semibold text-slate-900">{formatCurrency(cents / 100)}</dd>
            </div>)}
          </dl>
          <p className="mt-3 text-sm text-slate-600">{snapshot.pendingCount} pending and {snapshot.uncategorizedCount} uncategorized at completion.</p>
          {changed && <p className="mt-2 text-sm font-semibold text-slate-700">Ledger totals have changed since this snapshot. Update it to save the latest totals.</p>}
        </div>
      )}
      {endDate < today ? (
        <PrimaryButton type="button" className="mt-4 min-h-11" onClick={onComplete}>{snapshot ? "Update snapshot" : "Complete review and save snapshot"}</PrimaryButton>
      ) : <p className="mt-3 text-sm text-slate-600">You can complete this review after {formatDate(endDate)}.</p>}
    </SectionCard>
  );
}
