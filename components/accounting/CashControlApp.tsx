"use client";

import { Activity, useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from "react";

import { useAccountingStore } from "@/hooks/useAccountingStore";
import { todayIso } from "@/lib/accounting/dates";
import { createSampleData } from "@/lib/accounting/sampleData";
import { createAccountingBackup, parseAccountingBackup } from "@/lib/accounting/persistence";
import type { StatementPurchaseDraft } from "@/lib/accounting/statementCheck";
import { DEFAULT_TRANSACTION_FILTERS, type TransactionScope } from "@/lib/accounting/transactionSearch";
import type { Transaction } from "@/lib/accounting/types";

import AccountsPanel from "./AccountsPanel";
import Dashboard from "./Dashboard";
import OnboardingFlow from "./OnboardingFlow";
import PlanPanel from "./PlanPanel";
import type { PlanFocus, PlanTarget } from "./planNavigation";
import ReportsPanel, { type ReportView } from "./ReportsPanel";
import type { OpenStatementActivity } from "./StatementCheck";
import TransactionForm from "./TransactionForm";
import TransactionLedger from "./TransactionLedger";
import { DangerButton, PrimaryButton, SecondaryButton } from "./ui";

type AppArea = "home" | "record" | "plan" | "activity" | "reviews" | "accounts" | "settings";
type RecordSource = "statement" | "purchase-return";

const areas: Array<{ id: AppArea; label: string }> = [
  { id: "home", label: "Today" },
  { id: "activity", label: "Activity" },
  { id: "record", label: "Record" },
  { id: "plan", label: "Plan" },
  { id: "reviews", label: "Review" },
];
const utilities: Array<{ id: AppArea; label: string }> = [
  { id: "accounts", label: "Accounts" },
  { id: "settings", label: "Data & backups" },
];
const LAST_BACKUP_KEY = "cash-control-last-backup-at";
const NAVIGATION_EVENT = "cash-control:navigation";

function subscribeToNavigation(callback: () => void) {
  window.addEventListener("popstate", callback);
  window.addEventListener(NAVIGATION_EVENT, callback);
  return () => {
    window.removeEventListener("popstate", callback);
    window.removeEventListener(NAVIGATION_EVENT, callback);
  };
}

const readLocation = () => window.location.search;
const serverLocation = () => "";

export default function CashControlApp() {
  const store = useAccountingStore();
  const location = useSyncExternalStore(subscribeToNavigation, readLocation, serverLocation);
  const params = new URLSearchParams(location);
  const requestedArea = params.get("view");
  const activeArea = [...areas, ...utilities].find(({ id }) => id === requestedArea)?.id ?? "home";
  const requestedReview = params.get("period");
  const reviewView = requestedReview === "weekly" || requestedReview === "monthly" ? requestedReview : "daily";
  const [filters, setFilters] = useState({ ...DEFAULT_TRANSACTION_FILTERS });
  const [reviewOrigin, setReviewOrigin] = useState<ReportView | "statement" | null>(null);
  const [planFocus, setPlanFocus] = useState<PlanFocus | null>(null);
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [statementPurchase, setStatementPurchase] = useState<StatementPurchaseDraft | null>(null);
  const [returnPurchaseId, setReturnPurchaseId] = useState<string | null>(null);
  const [savedPurchaseReturnId, setSavedPurchaseReturnId] = useState<string | null>(null);
  const returnPurchase = returnPurchaseId ? store.data.transactions.find((item) => item.id === returnPurchaseId && item.type === "expense") : undefined;
  const recordSource = params.get("source");
  const recordingFromStatement = activeArea === "record" && recordSource === "statement" && statementPurchase !== null;
  const recordingPurchaseReturn = activeArea === "record" && recordSource === "purchase-return" && returnPurchase !== undefined;
  const recordingRegularEntry = activeArea === "record" && !recordingFromStatement && !recordingPurchaseReturn;
  const [workspaceVersion, setWorkspaceVersion] = useState(0);
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(null);
  const isOnboarded = Boolean(store.data.profile?.onboardingComplete);
  const importInput = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const focusPanel = useRef(false);
  const focusStatementResult = useRef(false);

  useEffect(() => {
    try {
      const lastExport = window.localStorage.getItem(LAST_BACKUP_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only metadata
      setLastBackupAt(lastExport);
    } catch {
      // Backup files are available even if browser storage is blocked.
    }
  }, []);

  useEffect(() => {
    if (!focusPanel.current || !panel.current) return;
    focusPanel.current = false;
    const result = focusStatementResult.current ? panel.current.querySelector<HTMLElement>("#statement-check-result") : null;
    focusStatementResult.current = false;
    const target = result ?? panel.current;
    target.focus({ preventScroll: true });
    target.scrollIntoView({ block: result ? "center" : "start", behavior: "instant" });
  }, [activeArea, recordSource, isOnboarded, store.hydrated]);

  if (!store.hydrated) {
    return (
      <div className="mx-auto max-w-7xl px-4 py-16 text-center text-sm text-slate-600">
        Loading your Cash Control records…
      </div>
    );
  }

  const areaHref = (area: AppArea, period: ReportView = "daily", source?: RecordSource) => {
    const next = new URLSearchParams(location);
    if (area === "home") next.delete("view");
    else next.set("view", area);
    if (area === "reviews" && period !== "daily") next.set("period", period);
    else next.delete("period");
    if (area === "record" && source) next.set("source", source);
    else next.delete("source");
    const query = next.toString();
    return query ? `/?${query}#app` : "/#app";
  };

  const navigate = (area: AppArea, period: ReportView = "daily", source?: RecordSource) => {
    if (area === activeArea && (area !== "reviews" || reviewView === period) && (area !== "record" || (source ?? null) === recordSource)) return;
    if (area !== activeArea || area === "record") focusPanel.current = true;
    window.history.pushState(null, "", areaHref(area, period, source));
    window.dispatchEvent(new Event(NAVIGATION_EVENT));
  };

  const navigateLink = (event: MouseEvent<HTMLAnchorElement>, area: AppArea) => {
    if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    event.preventDefault();
    if (area === activeArea) {
      panel.current?.focus({ preventScroll: true });
      panel.current?.scrollIntoView({ block: "start", behavior: "instant" });
      return;
    }
    navigate(area);
  };

  const showTransactions = (scope: TransactionScope, startDate = "", endDate = "") => {
    setFilters({ ...DEFAULT_TRANSACTION_FILTERS, scope, startDate, endDate });
    setReviewOrigin(activeArea === "reviews" ? reviewView : null);
    navigate("activity");
  };

  const openStatementActivity: OpenStatementActivity = (selected, startDate, endDate, scope = "all", statementTransactionIds) => {
    setFilters({ ...DEFAULT_TRANSACTION_FILTERS, scope, startDate, endDate, account: `${selected.kind}:${selected.account.id}`, statementTransactionIds });
    setReviewOrigin("statement");
    navigate("activity");
  };

  const startStatementPurchase = (draft: StatementPurchaseDraft) => {
    if (statementPurchase?.line.id !== draft.line.id) {
      if (statementPurchase && !window.confirm("Replace the unfinished statement draft with this purchase?")) return;
      setStatementPurchase(draft);
    }
    navigate("record", "daily", "statement");
  };

  const returnToStatementCheck = () => {
    focusStatementResult.current = true;
    navigate("accounts");
  };

  const returnFromStatementPurchase = () => {
    setStatementPurchase(null);
    returnToStatementCheck();
  };

  const openPlan = (target: PlanTarget) => {
    navigate("plan");
    focusPanel.current = false;
    setPlanFocus({ target });
  };

  const resetWorkspace = () => {
    setEditingTransaction(null);
    setStatementPurchase(null);
    setReturnPurchaseId(null);
    setSavedPurchaseReturnId(null);
    setFilters({ ...DEFAULT_TRANSACTION_FILTERS });
    setReviewOrigin(null);
    setPlanFocus(null);
    setWorkspaceVersion((version) => version + 1);
    navigate("home");
  };

  const loadSampleData = () => {
    const hasData =
      store.data.assetAccounts.length > 0 ||
      store.data.liabilityAccounts.length > 0 ||
      (store.data.mealPlanAccounts ?? []).length > 0 ||
      store.data.transactions.length > 0;
    if (
      !hasData ||
      window.confirm(
        "Loading sample data will replace the accounts and transactions currently saved in this browser. Continue?",
      )
    ) {
      if (store.replaceAllData(createSampleData())) resetWorkspace();
    }
  };

  const clearAllData = () => {
    if (
      window.confirm(
        "Clear every Cash Control account and transaction saved in this browser? This cannot be undone.",
      )
    ) {
      store.clearAllData();
      resetWorkspace();
    }
  };

  const downloadJson = (content: string, name: string) => {
    const blob = new Blob([content], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = name;
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportBackup = () => {
    try {
      const exportedAt = new Date().toISOString();
      const backup = createAccountingBackup(store.data, exportedAt);
      downloadJson(JSON.stringify(backup, null, 2), `cash-control-backup-${exportedAt.slice(0, 10)}.json`);
      try { window.localStorage.setItem(LAST_BACKUP_KEY, exportedAt); } catch { /* Download is independent of storage. */ }
      setLastBackupAt(exportedAt);
      setBackupMessage("Backup exported. Keep the JSON file somewhere you trust.");
    } catch {
      setBackupMessage("Backup could not be exported. Review the amounts in your records and retry.");
    }
  };

  const startPersonalRecords = () => {
    if (!window.confirm("Leave sample data and start your own records? The sample will be removed from this browser.")) return;
    store.clearAllData();
    resetWorkspace();
  };

  const importBackup = async (file?: File) => {
    if (!file) return;
    if (file.size > 5_000_000) {
      setBackupMessage("That backup is larger than 5 MB and was not opened.");
      if (importInput.current) importInput.current.value = "";
      return;
    }
    try {
      const parsed: unknown = JSON.parse(await file.text());
      const result = parseAccountingBackup(parsed);
      if (!result.ok) {
        setBackupMessage(`Import stopped: ${result.error}`);
        return;
      }
      if (!window.confirm("Import this backup and replace the records currently saved in this browser?")) return;
      if (!store.replaceAllData(result.data)) return;
      resetWorkspace();
      setBackupMessage("Backup opened.");
    } catch {
      setBackupMessage("Import stopped: the selected file is not valid JSON.");
    } finally {
      if (importInput.current) importInput.current.value = "";
    }
  };

  const conflictNotice = store.storageConflict && (
    <div role="alert" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
      <p>Another tab changed the saved records. Changes in this tab cannot overwrite them. Export any edits you want to keep before reloading.</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {store.data.profile?.onboardingComplete && <SecondaryButton type="button" onClick={exportBackup}>Export this tab’s records</SecondaryButton>}
        <SecondaryButton type="button" onClick={() => window.location.reload()}>Reload saved records</SecondaryButton>
      </div>
    </div>
  );
  const backupPicker = (
    <input
      ref={importInput}
      type="file"
      accept="application/json,.json"
      className="sr-only"
      tabIndex={-1}
      aria-label="Choose a Cash Control JSON backup"
      onChange={(event) => void importBackup(event.target.files?.[0])}
    />
  );

  if (!isOnboarded) {
    return (
      <>
        {conflictNotice}
        {backupPicker}
        {(store.needsRecovery || store.storageMessage) && (
          <section className="bg-[#f5f7fa] px-4 pt-8">
            <div role="alert" className="mx-auto max-w-3xl rounded-2xl border border-amber-300 bg-amber-50 px-4 py-4 text-sm text-amber-950">
              <p className="font-semibold">{store.needsRecovery ? "Your saved records need recovery" : "Browser storage is unavailable"}</p>
              <p className="mt-1 leading-6">{store.storageMessage}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                {store.needsRecovery && (
                  <>
                    <SecondaryButton type="button" disabled={store.storageConflict} onClick={() => importInput.current?.click()}>Import a valid backup</SecondaryButton>
                    <SecondaryButton type="button" onClick={() => {
                      const raw = store.readRecoverySource();
                      if (raw !== null) downloadJson(raw, "cash-control-recovery.json");
                    }}>Download saved records</SecondaryButton>
                    <DangerButton type="button" disabled={store.storageConflict} onClick={clearAllData}>Start over</DangerButton>
                  </>
                )}
              </div>
            </div>
          </section>
        )}
        {backupMessage && (
          <section className="bg-[#f5f7fa] px-4 pt-4">
            <div role="status" className="mx-auto max-w-3xl rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-slate-700">{backupMessage}</div>
          </section>
        )}
        {!store.needsRecovery && <OnboardingFlow
          onComplete={(data) => {
            if (!store.replaceAllData(data)) return;
            focusPanel.current = true;
            navigate("home");
          }}
          onLoadSample={loadSampleData}
          onImportBackup={() => importInput.current?.click()}
        />}
      </>
    );
  }

  return (
    <section className="border-y border-slate-200 bg-[#f5f7fa] pb-12 sm:pb-16">
      <div className="sticky top-16 z-20 border-b border-slate-200 bg-white shadow-sm">
        <div className="mx-auto max-w-7xl px-3 sm:px-6 lg:px-8 md:flex md:items-center md:justify-between md:gap-4">
          <nav className="grid grid-cols-5 gap-0.5 py-2 md:flex md:gap-1" aria-label="Cash Control application">
            {areas.map(({ id, label }) => (
              <a key={id} href={areaHref(id, reviewView)} aria-current={activeArea === id ? "page" : undefined}
                onClick={(event) => navigateLink(event, id)}
                className={`flex min-h-11 items-center justify-center rounded-lg px-1 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-600 sm:px-4 ${activeArea === id ? "bg-[#020b24] text-white" : "text-slate-700 hover:bg-slate-100"}`}>
                {label}
              </a>
            ))}
          </nav>
          <nav aria-label="Workspace settings" className="flex items-center justify-end gap-1 border-t border-slate-100 md:border-0">
            {utilities.map(({ id, label }) => (
              <a key={id} href={areaHref(id)} aria-current={activeArea === id ? "page" : undefined}
                onClick={(event) => navigateLink(event, id)}
                className={`inline-flex min-h-11 items-center rounded-lg px-3 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-sky-600 sm:text-sm ${activeArea === id ? "bg-slate-100 text-slate-950 underline underline-offset-4" : "text-slate-600 hover:bg-slate-50"}`}>
                {label}
              </a>
            ))}
          </nav>
        </div>
      </div>
      <div className="mx-auto max-w-7xl px-4 pt-5 sm:px-6 sm:pt-7 lg:px-8">
        {conflictNotice}
        {store.data.profile?.isSampleData && (
          <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-violet-200 bg-violet-50 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div><p className="text-sm font-semibold text-violet-950">Sample data — explore freely</p><p className="mt-0.5 text-xs text-violet-800">Nothing here is your personal financial record.</p></div>
            <SecondaryButton type="button" onClick={startPersonalRecords}>Start my personal records</SecondaryButton>
          </div>
        )}

        {store.storageMessage && (
          <div role="alert" className="mt-4 flex items-start justify-between gap-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
            <p>{store.storageMessage}</p>
            <button type="button" onClick={store.dismissStorageMessage} className="font-semibold underline underline-offset-4">Dismiss</button>
          </div>
        )}
        {store.changeError && (
          <div role="alert" className="mt-4 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
            {store.changeError}
          </div>
        )}

        {backupMessage && (
          <div role="status" className="mt-4 flex items-start justify-between gap-4 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-slate-700">
            <p>{backupMessage}</p>
            <button type="button" onClick={() => setBackupMessage(null)} className="font-semibold text-sky-900">Dismiss</button>
          </div>
        )}

        <div ref={panel} tabIndex={-1} role="region" aria-label={`${[...areas, ...utilities].find(({ id }) => id === activeArea)?.label ?? "Cash Control"} view`}
          className="min-w-0 scroll-mt-[10.625rem] pt-3 outline-none md:scroll-mt-[7.8125rem]">
          {activeArea === "home" && (
            <Dashboard
              data={store.data}
              onNavigate={(area) => navigate(area)}
              onOpenPlan={openPlan}
              onShowTransactions={showTransactions}
              onWeeklyReview={() => navigate("reviews", "weekly")}
            />
          )}
          <Activity key={`record-${workspaceVersion}`} mode={recordingRegularEntry && !editingTransaction ? "visible" : "hidden"}>
            <TransactionForm data={store.data} onSave={store.upsertTransaction} onCreateAccount={() => navigate("accounts")} />
          </Activity>
          {editingTransaction && (
            <Activity mode={recordingRegularEntry ? "visible" : "hidden"}>
              <TransactionForm
                key={editingTransaction.id}
                data={store.data}
                editingTransaction={editingTransaction}
                onSave={(transaction) => {
                  if (!store.upsertTransaction(transaction)) return false;
                  setEditingTransaction(null);
                  navigate("activity");
                  return true;
                }}
                onCancelEdit={() => {
                  setEditingTransaction(null);
                  navigate("activity");
                }}
                onCreateAccount={() => navigate("accounts")}
              />
            </Activity>
          )}
          {statementPurchase && (
            <Activity mode={recordingFromStatement ? "visible" : "hidden"}>
              <TransactionForm key={statementPurchase.line.id} data={store.data} statementPurchase={statementPurchase}
                onSave={(transaction) => {
                  if (!store.upsertTransaction(transaction)) return false;
                  returnFromStatementPurchase();
                  return true;
                }}
                onCancelEdit={returnFromStatementPurchase} onCreateAccount={() => navigate("accounts")} />
            </Activity>
          )}
          {returnPurchase?.type === "expense" && (
            <Activity mode={recordingPurchaseReturn ? "visible" : "hidden"}>
              <TransactionForm key={returnPurchase.id} data={store.data} returningPurchase={returnPurchase}
                onSave={(transaction) => {
                  if (!store.upsertTransaction(transaction)) return false;
                  setReturnPurchaseId(null);
                  setSavedPurchaseReturnId(transaction.id);
                  navigate("activity");
                  return true;
                }}
                onCancelEdit={() => {
                  setReturnPurchaseId(null);
                  navigate("activity");
                }}
                onCreateAccount={() => navigate("accounts")} />
            </Activity>
          )}
          <Activity key={`plan-${workspaceVersion}-${todayIso().slice(0, 7)}`} mode={activeArea === "plan" ? "visible" : "hidden"}>
            <PlanPanel
              data={store.data}
              focusRequest={planFocus}
              onSavePlan={store.saveMonthlyPlan}
              saveStatus={store.saveStatus}
              onSaveObligation={store.upsertObligation}
              onDeleteObligation={store.deleteObligation}
              onSaveGoal={store.upsertGoal}
              onDeleteGoal={store.deleteGoal}
            />
          </Activity>
          {activeArea === "activity" && (
            <TransactionLedger
              data={store.data}
              filters={filters}
              onFiltersChange={setFilters}
              editingId={editingTransaction?.id}
              onReviewTransaction={store.upsertTransaction}
              saveStatus={store.saveStatus}
              changeError={store.changeError}
              reviewReturnLabel={reviewOrigin === "statement" ? "Back to statement check" : reviewOrigin ? `Back to ${reviewOrigin} review` : undefined}
              onReturnToReview={reviewOrigin === "statement" ? returnToStatementCheck : reviewOrigin ? () => navigate("reviews", reviewOrigin) : undefined}
              onEdit={(transaction) => {
                if (editingTransaction && editingTransaction.id !== transaction.id &&
                    !window.confirm(`Discard the edit to “${editingTransaction.description}” and edit “${transaction.description}” instead?`)) return;
                setEditingTransaction(transaction);
                navigate("record");
              }}
              onDelete={(id) => {
                if (!store.deleteTransaction(id)) return;
                if (editingTransaction?.id === id) setEditingTransaction(null);
                if (returnPurchaseId === id) setReturnPurchaseId(null);
                if (savedPurchaseReturnId === id) setSavedPurchaseReturnId(null);
                if (filters.focusTransactionId === id) setFilters({ ...filters, focusTransactionId: undefined });
              }}
              onRecordPurchaseReturn={(purchase) => {
                if (returnPurchaseId && returnPurchaseId !== purchase.id && !window.confirm("Replace the unfinished money-back draft?")) return;
                setSavedPurchaseReturnId(null);
                setReturnPurchaseId(purchase.id);
                navigate("record", "daily", "purchase-return");
              }}
              savedPurchaseReturnId={savedPurchaseReturnId}
              onDismissPurchaseReturnNotice={() => setSavedPurchaseReturnId(null)}
              onRecord={() => navigate("record")}
            />
          )}
          <Activity key={`accounts-${workspaceVersion}`} mode={activeArea === "accounts" ? "visible" : "hidden"}>
            <AccountsPanel
              data={store.data}
              onOpenStatementActivity={openStatementActivity}
              onRecordStatementPurchase={startStatementPurchase}
              onSaveAsset={store.upsertAssetAccount}
              onSaveLiability={store.upsertLiabilityAccount}
              onDeleteAsset={store.deleteAssetAccount}
              onDeleteLiability={store.deleteLiabilityAccount}
              onSaveMealPlan={store.upsertMealPlanAccount}
              onDeleteMealPlan={store.deleteMealPlanAccount}
            />
          </Activity>
          <Activity key={`reviews-${workspaceVersion}`} mode={activeArea === "reviews" ? "visible" : "hidden"}>
            <ReportsPanel data={store.data} view={reviewView}
              onViewChange={(view) => navigate("reviews", view)} onShowTransactions={showTransactions}
              onOpenPlan={openPlan} onOpenAccounts={() => navigate("accounts")}
              onCompleteReview={store.completeReview} saveStatus={store.saveStatus} />
          </Activity>
          {activeArea === "settings" && (
            <div className="max-w-3xl space-y-5">
              <h2 className="text-2xl font-semibold text-slate-950">Data & backups</h2>
              <section className="rounded-2xl border border-slate-200 bg-white p-5">
                <h3 className="font-semibold text-slate-950">Browser storage</h3>
                <p className="mt-2 text-sm leading-6 text-slate-600">Records stay in this browser. Export a backup to move them to another device or recover them if browser data is cleared.</p>
                <p className="mt-2 text-sm text-slate-600">{lastBackupAt ? `Last export: ${formatBackupTime(lastBackupAt)}.` : "No backup exported yet."}</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <PrimaryButton type="button" onClick={exportBackup}>Export backup</PrimaryButton>
                  <SecondaryButton type="button" onClick={() => importInput.current?.click()}>Import backup</SecondaryButton>
                  {backupPicker}
                </div>
              </section>
              <section className="rounded-2xl border border-slate-200 bg-white p-5">
                <h3 className="font-semibold text-slate-950">Replace browser records</h3>
                <p className="mt-2 text-sm leading-6 text-slate-600">These actions replace or remove your current records. Export a copy first if you want to keep them.</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <SecondaryButton type="button" onClick={loadSampleData}>Load sample data</SecondaryButton>
                  <DangerButton type="button" onClick={clearAllData}>Clear all data</DangerButton>
                </div>
              </section>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function formatBackupTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "previously";
  return date.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}
