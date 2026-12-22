import { expect, test } from "@playwright/test";

const storageKey = "cash-control-accounting:v1";
const today = "2026-02-10";
const month = today.slice(0, 7);
const legacy = {
  version: 1,
  profile: { onboardingComplete: true, priorities: [], nextIncomeDate: "2026-02-22" },
  assetAccounts: [
    { id: "checking", type: "checking", name: "Campus Checking", openingBalance: 1000, openingBalanceDate: "2026-02-01" },
    { id: "savings", type: "savings", name: "Laptop Savings", openingBalance: 50.25, openingBalanceDate: "2026-02-01", protectFromSpending: true },
  ],
  liabilityAccounts: [],
  transactions: [],
  obligations: [{ id: "phone", name: "Phone bill", category: "phone-internet", amount: 80, dueDay: 20, firstMonth: month }],
  goals: [{ id: "laptop", name: "Laptop", currentAmount: 50, monthlyContribution: 0, targetAmount: 300, assetAccountId: "savings" }],
};

async function openWithRecords(page, records) {
  await page.clock.setFixedTime(new Date(2026, 1, 10, 12));
  // Session storage ensures reload tests do not reseed local storage.
  await page.addInitScript(({ key, value }) => {
    if (!sessionStorage.getItem("e2eSeeded")) {
      localStorage.setItem(key, value);
      sessionStorage.setItem("e2eSeeded", "true");
    }
  }, { key: storageKey, value: records });
  await page.goto("/");
}

test("recover invalid storage and restore a legacy backup", async ({ page }) => {
  await openWithRecords(page, "{broken");
  await expect(page.getByRole("alert").filter({ hasText: "Your saved records need recovery" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Explore with sample data" })).toHaveCount(0);
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download saved records" }).click();
  expect((await download).suggestedFilename()).toBe("cash-control-recovery.json");

  page.once("dialog", (dialog) => dialog.accept());
  await page.getByLabel("Choose a Cash Control JSON backup").setInputFiles({
    name: "legacy.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(legacy)),
  });
  await expect(page.getByRole("heading", { name: /what matters now/i })).toBeVisible();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), storageKey)).toContain('"version":2');
  await page.reload();
  await expect(page.getByRole("heading", { name: /what matters now/i })).toBeVisible();
});

test("starting over from recovery saves an empty snapshot", async ({ page }) => {
  await openWithRecords(page, "{broken");
  await expect(page.getByRole("alert").filter({ hasText: "Your saved records need recovery" })).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), storageKey)).toBe("{broken");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Start over" }).click();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), storageKey)).toContain('"version":2');
  await page.reload();
  await expect(page.getByRole("button", { name: "Explore with sample data" })).toBeVisible();
});

test("an account holding a goal stays saved after an attempted deletion", async ({ page }) => {
  await openWithRecords(page, JSON.stringify(legacy));
  await page.getByRole("link", { name: "Accounts", exact: true }).click();
  const account = page.getByRole("article").filter({ hasText: "Laptop Savings" });
  await account.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("status")).toContainText("a savings goal uses it");
  await page.reload();
  await page.getByRole("link", { name: "Accounts", exact: true }).click();
  await expect(account).toBeVisible();
});

test("confirm a plan, match a partial payment and verify the guardrail after reload", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openWithRecords(page, JSON.stringify(legacy));
  const dashboard = page.getByRole("region", { name: "Today view" });
  await expect(dashboard.getByText("Safe to spend: Not yet calculated", { exact: true }).filter({ visible: true })).toBeVisible();
  await page.getByRole("navigation", { name: "Cash Control application" })
    .getByRole("link", { name: "Plan", exact: true }).click();
  const cushion = page.getByRole("textbox", { name: /^Cash cushion/ });
  await cushion.fill("40.001");
  await expect(cushion).toHaveValue("40.001");
  await expect(cushion).toHaveAttribute("aria-invalid", "true");
  await expect(cushion).toHaveAccessibleDescription("Enter a nonnegative amount with up to two decimal places.");
  await expect(page.getByRole("button", { name: "Save my plan" })).toBeDisabled();
  await cushion.fill("40.25");
  await page.getByRole("button", { name: "Save my plan" }).click();
  await expect(page.getByText("Plan saved.", { exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Safe to spend: Not yet calculated" })).toBeVisible();
  await page.getByRole("checkbox", { name: /I reviewed this month’s essential spending/ }).check();
  await page.getByRole("button", { name: "Save my plan" }).click();
  await expect(page.getByRole("heading", { name: "Safe to spend through Feb 22, 2026" })).toBeVisible();
  await page.getByRole("link", { name: "Record", exact: true }).click();
  await page.getByRole("textbox", { name: "Description", exact: true }).fill("Partial phone payment");
  await page.getByRole("textbox", { name: "Amount", exact: true }).fill("30.50");
  await page.getByRole("combobox", { name: "Payment account" }).selectOption("asset:checking");
  await page.getByRole("region", { name: "Record view" }).locator("summary").filter({ hasText: /^Purchase details/ }).click();
  await page.getByRole("combobox", { name: /^Match to a bill/ }).selectOption("phone");
  await page.getByRole("button", { name: "Add to ledger" }).click();
  await expect(page.getByText("Transaction added to the ledger.")).toBeVisible();
  const stored = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), storageKey);
  await expect.poll(async () => (await stored()).transactions[0]?.amount).toBe(3050);
  expect((await stored()).monthlyPlans[0].safetyBuffer).toBe(4025);
  await page.reload();
  await expect(page.getByRole("link", { name: "Record", exact: true })).toHaveAttribute("aria-current", "page");
  await page.getByRole("link", { name: "Today", exact: true }).click();
  await expect(dashboard.getByText("Safe to spend through Feb 22, 2026", { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(dashboard.getByText("$879.75", { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(dashboard.getByText("$49.50", { exact: true }).filter({ visible: true }).first()).toBeVisible();
});

test("a stale tab cannot overwrite a new revision", async ({ page, context }) => {
  await openWithRecords(page, JSON.stringify(legacy));
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)).version, storageKey)).toBe(2);
  const stale = await context.newPage();
  await stale.clock.setFixedTime(new Date(2026, 1, 10, 12));
  await stale.goto("/");
  for (const tab of [page, stale]) await tab.getByRole("link", { name: "Plan", exact: true }).click();
  await page.getByRole("textbox", { name: /^Cash cushion/ }).fill("100");
  await page.getByRole("button", { name: "Save my plan" }).click();
  await expect(stale.getByRole("alert").filter({ hasText: "Another tab changed the saved records" })).toBeVisible();
  await stale.getByRole("textbox", { name: /^Cash cushion/ }).fill("200");
  await stale.getByRole("button", { name: "Save my plan" }).click();
  await expect(stale.getByText("Plan changes are only in this tab.")).toBeVisible();
  await expect(stale.getByText("Plan saved.", { exact: true })).toHaveCount(0);
  await stale.getByRole("button", { name: "Reload saved records" }).click();
  await stale.getByRole("link", { name: "Plan", exact: true }).click();
  await expect(stale.getByRole("textbox", { name: /^Cash cushion/ })).toHaveValue("100");
});

test("restore a backup from the first-run welcome screen", async ({ page }) => {
  await page.clock.setFixedTime(new Date(2026, 1, 10, 12));
  await page.goto("/");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import backup", exact: true }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await (await chooser).setFiles({
    name: "legacy.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(legacy)),
  });
  await expect(page.getByRole("heading", { name: /what matters now/i })).toBeVisible();
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), storageKey)).toContain('"version":2');
});

test("opening an older version 2 snapshot saves the debt tracking start month", async ({ page }) => {
  await openWithRecords(page, JSON.stringify({
    version: 2,
    profile: legacy.profile,
    assetAccounts: [{ ...legacy.assetAccounts[0], openingBalance: 100_000 }],
    liabilityAccounts: [{
      id: "card", type: "credit-card", name: "Card", openingBalance: 50_000,
      openingBalanceDate: "2026-02-01", minimumPayment: 5_000, dueDay: 8,
    }],
    transactions: [],
  }));
  await expect.poll(() => page.evaluate((key) =>
    JSON.parse(localStorage.getItem(key)).liabilityAccounts[0].minimumPaymentStartMonth, storageKey,
  )).toBe("2026-02");
  await page.clock.setFixedTime(new Date(2026, 2, 2, 12));
  await page.reload();
  await expect(page.getByRole("heading", { name: /what matters now/i })).toBeVisible();
  expect(await page.evaluate((key) =>
    JSON.parse(localStorage.getItem(key)).liabilityAccounts[0].minimumPaymentStartMonth, storageKey,
  )).toBe("2026-02");
});

test("a rejected purchase deletion preserves the ledger on reload", async ({ page }) => {
  const purchase = {
    id: "purchase", type: "expense", description: "Course materials", amount: 100,
    date: "2026-02-02", createdAt: "2026-02-02T12:00:00Z", status: "posted",
    paymentAccountType: "liability", paymentAccountId: "card", category: "textbooks-school-supplies",
  };
  const payoff = {
    id: "payoff", type: "debt-payment", description: "Card payoff", amount: 100,
    date: "2026-02-03", createdAt: "2026-02-03T12:00:00Z", status: "posted",
    cashAccountId: "checking", liabilityAccountId: "card", principalAmount: 100, interestAmount: 0,
  };
  await openWithRecords(page, JSON.stringify({
    ...legacy,
    liabilityAccounts: [{ id: "card", type: "credit-card", name: "Card", openingBalance: 0, openingBalanceDate: "2026-02-01" }],
    transactions: [purchase, payoff],
  }));
  const openLedger = async () => {
    await page.getByRole("link", { name: "Activity", exact: true }).click();
  };
  await openLedger();
  const purchaseRow = page.getByRole("row").filter({ hasText: "Course materials" });
  page.once("dialog", (dialog) => dialog.accept());
  await purchaseRow.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Change blocked." })).toContainText("Card payoff");
  await expect(purchaseRow).toBeVisible();
  await purchaseRow.getByRole("button", { name: "Edit" }).click();
  await page.getByRole("textbox", { name: "Amount", exact: true }).fill("90");
  await page.getByRole("button", { name: "Update transaction" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Change blocked." })).toContainText("Card payoff");
  await expect(page.getByRole("textbox", { name: "Amount", exact: true })).toHaveValue("90");
  await page.reload();
  await openLedger();
  await expect(purchaseRow).toContainText("$100.00");
});

test("a migrated bill can start in an earlier month for reconciliation", async ({ page }) => {
  const bill = { ...legacy.obligations[0], firstMonth: undefined };
  const priorPayment = {
    id: "jan-phone", type: "expense", description: "January phone payment", amount: 80,
    date: "2026-01-20", createdAt: "2026-01-20T12:00:00Z", status: "posted",
    paymentAccountType: "asset", paymentAccountId: "checking", category: "phone-internet",
  };
  await openWithRecords(page, JSON.stringify({
    ...legacy, obligations: [bill], transactions: [priorPayment],
    assetAccounts: [{ ...legacy.assetAccounts[0], openingBalanceDate: "2026-01-01" }, legacy.assetAccounts[1]],
  }));
  await page.getByRole("link", { name: "Plan", exact: true }).click();
  await page.getByRole("button", { name: "Edit bill" }).click();
  await page.getByRole("form", { name: "Edit Phone bill" }).getByLabel(/First billing month/).fill("2026-01");
  await page.getByRole("button", { name: "Save bill" }).click();
  await expect(page.getByText(/Starts 2026-01/)).toBeVisible();
  await page.getByRole("link", { name: "Activity", exact: true }).click();
  await page.getByRole("row").filter({ hasText: "January phone payment" }).getByRole("button", { name: "Edit" }).click();
  await page.getByRole("combobox", { name: /^Match to a bill/ }).selectOption("phone");
  await expect(page.getByLabel(/Billing month/)).toHaveValue("2026-01");
  await page.getByRole("button", { name: "Update transaction" }).click();
  await expect.poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key)).transactions[0]?.billPayment?.month, storageKey)).toBe("2026-01");
  await page.getByRole("link", { name: "Plan", exact: true }).click();
  await page.getByRole("button", { name: "Edit bill" }).click();
  const editBill = page.getByRole("form", { name: "Edit Phone bill" });
  await expect(editBill.getByRole("textbox", { name: /^Amount/ })).toHaveCount(0);
  await editBill.getByLabel(/First billing month/).fill("2026-02");
  await expect(editBill.getByRole("button", { name: "Save bill" })).toBeDisabled();
  await expect(editBill.getByRole("alert")).toContainText("January 2026");
});

test("storage write failures never display Plan saved", async ({ page }) => {
  await openWithRecords(page, JSON.stringify(legacy));
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), storageKey)).toContain('"version":2');
  await page.evaluate((key) => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException("Test write failure", "QuotaExceededError");
      return original.call(this, name, value);
    };
  }, storageKey);
  await page.getByRole("link", { name: "Plan", exact: true }).click();
  await page.getByRole("textbox", { name: /^Cash cushion/ }).fill("100");
  await page.getByRole("button", { name: "Save my plan" }).click();
  await expect(page.getByText("Plan changes are only in this tab.")).toBeVisible();
  await expect(page.getByText("Plan saved.", { exact: true })).toHaveCount(0);
  expect(await page.evaluate((key) => JSON.parse(localStorage.getItem(key)).monthlyPlans.length, storageKey)).toBe(0);
});
