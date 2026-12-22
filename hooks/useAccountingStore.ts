"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { STORAGE_KEY } from "@/lib/accounting/constants";
import { isValidIsoDate, todayIso } from "@/lib/accounting/dates";
import { createId } from "@/lib/accounting/id";
import { encodeAccountingData, migrateAndValidate } from "@/lib/accounting/persistence";
import { createReviewSnapshot, reviewPeriodBounds } from "@/lib/accounting/reviewSnapshots";
import type {
  AccountingData,
  AssetAccount,
  LiabilityAccount,
  MealPlanAccount,
  MonthlyPlan,
  Obligation,
  ReviewSnapshot,
  SavingsGoal,
  StudentProfile,
  Transaction,
} from "@/lib/accounting/types";

const EMPTY_DATA: AccountingData = {
  version: 1,
  assetAccounts: [],
  liabilityAccounts: [],
  mealPlanAccounts: [],
  transactions: [],
  profile: { onboardingComplete: false, priorities: [] },
  obligations: [],
  monthlyPlans: [],
  goals: [],
};

export function useAccountingStore() {
  const [data, setData] = useState<AccountingData>(EMPTY_DATA);
  const [hydrated, setHydrated] = useState(false);
  const [storageMessage, setStorageMessage] = useState<string | null>(null);
  const [needsRecovery, setNeedsRecovery] = useState(false);
  const [storageConflict, setStorageConflict] = useState(false);
  const [storageFailed, setStorageFailed] = useState(false);
  const [changeError, setChangeError] = useState<string | null>(null);
  const [persistedData, setPersistedData] = useState<AccountingData | null>(null);
  const currentData = useRef<AccountingData>(EMPTY_DATA);
  const persistenceReady = useRef(false);
  const storedSnapshot = useRef<string | null>(null);
  const recoverySource = useRef<string | null>(null);

  /* eslint-disable react-hooks/set-state-in-effect -- localStorage hydration and write failures must update visible client state. */
  useEffect(() => {
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      storedSnapshot.current = stored;
      recoverySource.current = stored;
      if (stored) {
        const parsed: unknown = JSON.parse(stored);
        const result = migrateAndValidate(parsed);
        if (result.ok) {
          currentData.current = result.data;
          setData(result.data);
          persistenceReady.current = true;
          recoverySource.current = null;
          // Persist backfilled start months now so a reload next month cannot reset tracking.
          const source = parsed as Pick<AccountingData, "obligations" | "liabilityAccounts"> & { version: number };
          const hasMissingStarts = source.obligations?.some((bill) => !bill.firstMonth) ||
            source.liabilityAccounts.some((account) =>
              account.minimumPayment && account.dueDay && !account.minimumPaymentStartMonth);
          if (source.version === 2 && !hasMissingStarts) setPersistedData(result.data);
        } else {
          setNeedsRecovery(true);
          setStorageMessage(
            `Saved Cash Control data could not be used. ${result.error} The stored records were left unchanged.`,
          );
        }
      } else {
        persistenceReady.current = true;
        setPersistedData(EMPTY_DATA);
      }
    } catch {
      setStorageFailed(true);
      setNeedsRecovery(recoverySource.current !== null);
      setStorageMessage(
        "Cash Control could not read saved data from this browser. You can still use the app for this session.",
      );
    } finally {
      setHydrated(true);
    }
  }, []);

  useEffect(() => {
    if (!hydrated || !persistenceReady.current || persistedData === data) return;
    let active = true;
    const save = () => {
      if (!active) return;
      try {
        if (window.localStorage.getItem(STORAGE_KEY) !== storedSnapshot.current) {
          setStorageConflict(true);
          return;
        }
        const next = JSON.stringify({ ...encodeAccountingData(data), revision: createId("revision") });
        window.localStorage.setItem(STORAGE_KEY, next);
        storedSnapshot.current = next;
        setPersistedData(data);
        setStorageFailed(false);
        setStorageMessage(null);
      } catch {
        setStorageFailed(true);
        setStorageMessage("Your latest change could not be saved in this browser. Export a backup before closing this tab.");
      }
    };
    if (navigator.locks) {
      void navigator.locks.request(STORAGE_KEY, save).catch(() => {
        if (active) {
          setStorageFailed(true);
          setStorageMessage("Cash Control could not access saved records. Export a backup before closing this tab.");
        }
      });
    } else {
      save();
    }
    return () => { active = false; };
  }, [data, hydrated, persistedData]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    const watch = (event: StorageEvent) => {
      if (event.storageArea !== window.localStorage) return;
      if ((event.key === STORAGE_KEY || event.key === null) &&
        window.localStorage.getItem(STORAGE_KEY) !== storedSnapshot.current) {
        setStorageConflict(true);
      }
    };
    window.addEventListener("storage", watch);
    return () => window.removeEventListener("storage", watch);
  }, []);

  const commit = useCallback((change: (current: AccountingData) => AccountingData) => {
    const result = migrateAndValidate(change(currentData.current));
    if (!result.ok) {
      setChangeError(`Change blocked. ${result.error}`);
      return false;
    }
    currentData.current = result.data;
    setChangeError(null);
    setData(result.data);
    return true;
  }, []);

  const upsertAssetAccount = useCallback((account: AssetAccount) => {
    return commit((current) => ({
      ...current,
      assetAccounts: current.assetAccounts.some((item) => item.id === account.id)
        ? current.assetAccounts.map((item) => (item.id === account.id ? account : item))
        : [...current.assetAccounts, account],
    }));
  }, [commit]);

  const upsertLiabilityAccount = useCallback((account: LiabilityAccount) => {
    return commit((current) => ({
      ...current,
      liabilityAccounts: current.liabilityAccounts.some((item) => item.id === account.id)
        ? current.liabilityAccounts.map((item) =>
            item.id === account.id ? account : item,
          )
        : [...current.liabilityAccounts, account],
    }));
  }, [commit]);

  const upsertTransaction = useCallback((transaction: Transaction) => {
    return commit((current) => ({
      ...current,
      transactions: current.transactions.some((item) => item.id === transaction.id)
        ? current.transactions.map((item) =>
            item.id === transaction.id ? transaction : item,
          )
        : [...current.transactions, transaction],
    }));
  }, [commit]);

  const upsertMealPlanAccount = useCallback((account: MealPlanAccount) => {
    return commit((current) => ({
      ...current,
      mealPlanAccounts: (current.mealPlanAccounts ?? []).some((item) => item.id === account.id)
        ? (current.mealPlanAccounts ?? []).map((item) => item.id === account.id ? account : item)
        : [...(current.mealPlanAccounts ?? []), account],
    }));
  }, [commit]);

  const deleteAssetAccount = useCallback((id: string) => {
    return commit((current) => ({
      ...current,
      assetAccounts: current.assetAccounts.filter((account) => account.id !== id),
    }));
  }, [commit]);

  const deleteLiabilityAccount = useCallback((id: string) => {
    return commit((current) => ({
      ...current,
      liabilityAccounts: current.liabilityAccounts.filter((account) => account.id !== id),
    }));
  }, [commit]);

  const deleteTransaction = useCallback((id: string) => {
    return commit((current) => ({
      ...current,
      transactions: current.transactions.filter((transaction) => transaction.id !== id),
    }));
  }, [commit]);

  const deleteMealPlanAccount = useCallback((id: string) => {
    return commit((current) => ({ ...current, mealPlanAccounts: (current.mealPlanAccounts ?? []).filter((item) => item.id !== id) }));
  }, [commit]);

  const replaceAllData = useCallback((nextData: AccountingData) => {
    const result = migrateAndValidate(nextData);
    if (!result.ok) {
      setStorageMessage(`Cash Control could not use that data. ${result.error}`);
      return false;
    }
    persistenceReady.current = true;
    setNeedsRecovery(false);
    setStorageMessage(null);
    currentData.current = result.data;
    setChangeError(null);
    setData(result.data);
    return true;
  }, []);

  const saveMonthlyPlan = useCallback((plan: MonthlyPlan, profile: StudentProfile) => (
    commit((current) => ({
      ...current,
      profile,
      monthlyPlans: [
        ...(current.monthlyPlans ?? []).filter((item) => item.month !== plan.month),
        plan,
      ],
    }))
  ), [commit]);

  const completeReview = useCallback((period: ReviewSnapshot["period"], date: string) => {
    if (!isValidIsoDate(date) || reviewPeriodBounds(period, date).endDate >= todayIso()) return false;
    const completedAt = new Date().toISOString();
    return commit((current) => {
      const snapshot = createReviewSnapshot(current, period, date, completedAt);
      return {
        ...current,
        reviewSnapshots: [
          ...(current.reviewSnapshots ?? []).filter((item) => item.period !== period || item.startDate !== snapshot.startDate),
          snapshot,
        ],
      };
    });
  }, [commit]);

  const upsertObligation = useCallback((obligation: Obligation) => {
    return commit((current) => ({
      ...current,
      obligations: (current.obligations ?? []).some((item) => item.id === obligation.id)
        ? (current.obligations ?? []).map((item) =>
            item.id === obligation.id ? obligation : item,
          )
        : [...(current.obligations ?? []), obligation],
    }));
  }, [commit]);

  const deleteObligation = useCallback((id: string) => {
    return commit((current) => ({
      ...current,
      obligations: (current.obligations ?? []).filter((item) => item.id !== id),
      transactions: current.transactions.map((entry) =>
        entry.type === "expense" && entry.billPayment?.obligationId === id
          ? { ...entry, billPayment: undefined }
          : entry,
      ),
    }));
  }, [commit]);

  const upsertGoal = useCallback((goal: SavingsGoal) => {
    return commit((current) => ({
      ...current,
      goals: (current.goals ?? []).some((item) => item.id === goal.id)
        ? (current.goals ?? []).map((item) => (item.id === goal.id ? goal : item))
        : [...(current.goals ?? []), goal],
    }));
  }, [commit]);

  const deleteGoal = useCallback((id: string) => {
    return commit((current) => ({
      ...current,
      goals: (current.goals ?? []).filter((item) => item.id !== id),
    }));
  }, [commit]);

  const clearAllData = useCallback(() => {
    persistenceReady.current = true;
    commit(() => ({ ...EMPTY_DATA }));
    setNeedsRecovery(false);
    setStorageMessage(null);
  }, [commit]);

  return {
    data,
    hydrated,
    storageMessage,
    needsRecovery,
    storageConflict,
    changeError,
    saveStatus: persistedData === data ? "saved" as const
      : storageConflict || storageFailed ? "unsaved" as const : "saving" as const,
    readRecoverySource: () => recoverySource.current,
    dismissStorageMessage: () => setStorageMessage(null),
    upsertAssetAccount,
    upsertLiabilityAccount,
    upsertTransaction,
    upsertMealPlanAccount,
    deleteAssetAccount,
    deleteLiabilityAccount,
    deleteTransaction,
    deleteMealPlanAccount,
    replaceAllData,
    clearAllData,
    saveMonthlyPlan,
    completeReview,
    upsertObligation,
    deleteObligation,
    upsertGoal,
    deleteGoal,
  };
}
