import { expect, test } from "@playwright/test";

const account = {
  id: "cash", name: "Campus Checking", type: "checking",
  openingBalance: 250, openingBalanceDate: "2026-02-01",
};
const fixtures = [
  { id: "market", description: "Campus Market", note: "Club reimbursement receipt", amount: 18.50, category: "groceries", status: "posted", date: "2026-02-09" },
  { id: "transit", description: "Bus pass", amount: 40, category: "gas-transportation", status: "pending", date: "2026-02-10" },
  { id: "book", description: "Bookstore", amount: 12, category: "uncategorized", status: "posted", date: "2026-02-10" },
];

async function openWorkspace(page, path = "/", options = {}) {
  await page.clock.setFixedTime(new Date(2026, 1, 10, 12));
  await page.addInitScript(({ account, liabilityAccounts, transactions, monthlyPlans, obligations, profile }) => {
    if (sessionStorage.getItem("activitySeeded")) return;
    sessionStorage.setItem("activitySeeded", "true");
    localStorage.setItem("cash-control-accounting:v1", JSON.stringify({
      version: 1,
      profile: { onboardingComplete: true, priorities: [], ...profile },
      assetAccounts: [account],
      liabilityAccounts,
      monthlyPlans,
      obligations,
      transactions: transactions.map((entry) => ({
        type: "expense",
        paymentAccountId: account.id,
        paymentAccountType: "asset",
        createdAt: `${entry.date}T12:00:00Z`,
        ...entry,
      })),
    }));
  }, { account: options.account ?? account, transactions: options.transactions ?? fixtures, monthlyPlans: options.monthlyPlans ?? [],
    obligations: options.obligations ?? [], profile: options.profile ?? {}, liabilityAccounts: options.liabilityAccounts ?? [] });
  await page.goto(path);
}

test("desktop search finds notes, categories, account names, and amounts", async ({ page }) => {
  await openWorkspace(page, "/?view=activity#app");
  const table = page.getByRole("table", { name: "Transactions" });
  await expect(table.getByRole("row")).toHaveCount(4);
  const search = page.getByRole("searchbox", { name: "Search transactions" });
  for (const query of ["reimbursement", "groceries", "campus checking receipt", "$18.50"]) {
    await search.fill(query);
    await expect(table.getByRole("row")).toHaveCount(2);
    await expect(table.getByRole("row", { name: /Campus Market/ })).toBeVisible();
    expect(page.url()).not.toContain(encodeURIComponent(query));
  }
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.getByLabel("Sort by").selectOption("highest");
  await expect(table.getByRole("row").nth(1)).toContainText("Bus pass");
  await page.getByText("More filters", { exact: true }).click();
  await page.getByLabel("From date").fill("2026-02-10");
  await expect(table.getByRole("row")).toHaveCount(3);
  await page.getByLabel("To date").fill("2026-02-08");
  await expect(page.getByText("From date must be on or before To date.")).toBeVisible();
});

test("amount search never matches a larger transaction that contains the same digits", async ({ page }) => {
  await openWorkspace(page, "/?view=activity#app", {
    transactions: [...fixtures, { ...fixtures[0], id: "large", description: "Campus Market Bulk Order", amount: 118.50 }],
  });
  const search = page.getByRole("searchbox", { name: "Search transactions" });
  const table = page.getByRole("table", { name: "Transactions" });
  for (const query of ["$18.50", "18.5", "campus market $ 18.50"]) {
    await search.fill(query);
    await expect(table.getByRole("row")).toHaveCount(2);
    await expect(table.getByRole("cell", { name: "Campus Market", exact: false }).first()).toBeVisible();
    await expect(table.getByRole("row", { name: /Bulk Order/ })).toHaveCount(0);
  }
  await search.fill("feb 9 2026");
  await expect(table.getByRole("row")).toHaveCount(3);
});

test("mobile keeps navigation visible and uses transaction cards without horizontal scrolling", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await openWorkspace(page);
  const siteMenu = page.getByRole("button", { name: "Menu", exact: true });
  await siteMenu.click();
  await expect(page.getByRole("navigation", { name: "More website links" })).toBeVisible();
  await siteMenu.press("Escape");
  await expect(siteMenu).toBeFocused();
  await expect(page.getByRole("navigation", { name: "More website links" })).toHaveCount(0);
  await page.getByRole("link", { name: "Open app", exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Cash Control application" });
  await nav.getByRole("link", { name: "Activity" }).click();
  await expect(page).toHaveURL(/view=activity#app/);
  await expect(nav.getByRole("link", { name: "Activity" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("region", { name: "Activity view" })).toBeFocused();
  const cards = page.getByRole("list", { name: "Transactions" });
  await expect(cards.getByRole("listitem")).toHaveCount(3);
  await expect(page.getByRole("table", { name: "Transactions" })).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.evaluate(() => window.scrollBy({ top: 575, behavior: "instant" }));
  const navBounds = await nav.boundingBox();
  expect(navBounds?.y).toBeGreaterThanOrEqual(63);
  expect(navBounds?.y).toBeLessThan(120);
  const search = page.getByRole("searchbox", { name: "Search transactions" });
  await search.fill("club reimbursement");
  await expect(cards.getByRole("listitem")).toHaveCount(1);
  await cards.getByText("Details", { exact: true }).click();
  await expect(cards.getByText("Club reimbursement receipt")).toBeVisible();
  await nav.getByRole("link", { name: "Plan" }).click();
  await page.goBack();
  await expect(search).toHaveValue("club reimbursement");
  await expect(cards.getByRole("listitem")).toHaveCount(1);
});

test("dashboard and weekly review open the relevant transaction scope", async ({ page }) => {
  await openWorkspace(page);
  await page.getByRole("button", { name: /Pending activity/ }).click();
  await expect(page.getByRole("button", { name: "Pending", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("row", { name: /Bus pass/ })).toBeVisible();
  await page.getByRole("link", { name: "Today", exact: true }).click();
  await page.getByRole("button", { name: "Open weekly review" }).click();
  await expect(page).toHaveURL(/view=reviews&period=weekly#app/);
  await expect(page.getByRole("button", { name: "Weekly", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: /Review uncategorized/ }).click();
  await expect(page.getByRole("row", { name: /Bookstore/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /Bus pass/ })).toHaveCount(0);
});

test("weekly review resolves earlier pending activity without a new ledger entry", async ({ page }) => {
  const earlier = { ...fixtures[1], id: "earlier", date: "2026-02-08", description: "Parking charge", amount: 15 };
  await openWorkspace(page, "/?view=reviews&period=weekly#app", { transactions: [...fixtures, earlier] });
  await page.getByRole("button", { name: "Review earlier pending (1)" }).click();
  const activity = page.getByRole("region", { name: "Activity view" });
  await expect(activity.getByRole("row", { name: /Parking charge/ })).toBeVisible();
  await expect(activity.getByRole("row", { name: /Bus pass/ })).toHaveCount(0);
  await expect(activity.getByText("Through Feb 8, 2026", { exact: true })).toBeVisible();
  const post = activity.getByRole("button", { name: "Mark posted: Parking charge" });
  await post.click();
  await expect(activity.getByText("No pending entries in this view", { exact: true })).toBeVisible();
  await expect(activity.getByRole("status").filter({ hasText: "Parking charge” marked posted." })).toBeFocused();
  await activity.getByRole("button", { name: "Undo posting" }).click();
  await expect(post).toBeVisible();
  await expect(activity.getByRole("status").filter({ hasText: "Parking charge” returned to pending." })).toBeFocused();
  await post.click();
  await activity.getByRole("button", { name: "Back to weekly review" }).click();
  await expect(page.getByRole("heading", { name: "Weekly review", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Review earlier pending (1)" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Review pending (1)" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const { transactions } = JSON.parse(localStorage.getItem("cash-control-accounting:v1"));
    return transactions.filter(({ id }) => id === "earlier").map(({ status }) => status);
  })).toEqual(["posted"]);
});

test("phone review lets an expense be categorized from Activity and reflected in Weekly Review", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await openWorkspace(page, "/?view=reviews&period=weekly#app");
  await page.getByRole("button", { name: "Review uncategorized (1)" }).click();
  const activity = page.getByRole("region", { name: "Activity view" });
  await expect(activity.getByRole("region", { name: "Search and filter transactions" })
    .getByText("Feb 9, 2026 – Feb 15, 2026", { exact: true })).toBeVisible();
  const entry = activity.getByRole("listitem").filter({ hasText: "Bookstore" });
  await entry.getByText("Categorize", { exact: true }).click();
  await entry.getByRole("combobox", { name: "Expense category" }).selectOption("textbooks-school-supplies");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await entry.getByRole("button", { name: "Save category" }).click();
  await expect(activity.getByText("No uncategorized expenses in this view", { exact: true })).toBeVisible();
  await expect(activity.getByRole("status").filter({ hasText: "categorized as Textbooks and school supplies" })).toBeFocused();
  await activity.getByRole("button", { name: "Undo category change" }).click();
  await entry.getByText("Categorize", { exact: true }).click();
  await entry.getByRole("combobox", { name: "Expense category" }).selectOption("textbooks-school-supplies");
  await entry.getByRole("button", { name: "Save category" }).click();
  await activity.getByRole("button", { name: "Back to weekly review" }).click();
  await expect(page.getByRole("button", { name: /Review uncategorized/ })).toHaveCount(0);
  await expect(page.getByText("Textbooks and school supplies", { exact: true }).filter({ visible: true })).toBeVisible();
});

test("a phone statement check finds candidate discrepancies and updates after reviewing pending activity", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await openWorkspace(page, "/?view=accounts#app", {
    transactions: [...fixtures, { ...fixtures[0], id: "market-copy" }],
  });
  await page.getByText("Compare an account statement", { exact: true }).click();
  const statement = page.getByRole("form", { name: "Statement dates and balance" });
  await statement.getByRole("textbox", { name: /^Statement ending balance/ }).fill("179.50");
  await statement.getByRole("button", { name: "Compare balances" }).click();
  await expect(page.getByRole("heading", { name: "Statement is $21.50 lower" })).toBeVisible();
  await expect(page.getByText("$201.00", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByRole("heading", { name: "Possible duplicate transactions" })).toBeVisible();
  const entry = page.getByRole("form", { name: "Add a statement entry" });
  await entry.getByLabel("Entry date").fill("2026-02-09");
  await entry.getByRole("textbox", { name: "Entry description (optional)" }).fill("Campus Market");
  await entry.getByRole("textbox", { name: "Entry amount" }).fill("18.50");
  await entry.getByRole("button", { name: "Add statement entry" }).click();
  await entry.getByLabel("Entry date").fill("2026-02-10");
  await entry.getByRole("textbox", { name: "Entry description (optional)" }).fill("Bus pass");
  await entry.getByRole("textbox", { name: "Entry amount" }).fill("40");
  await entry.getByRole("button", { name: "Add statement entry" }).click();
  await expect(page.getByRole("heading", { name: "Possible missing entries" })).toBeVisible();
  await expect(page.getByText("1 statement entry · 0 posted matches · 1 still pending", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);

  await page.getByRole("button", { name: "Review possible duplicates" }).click();
  const activity = page.getByRole("region", { name: "Activity view" });
  await expect(activity.getByRole("listitem")).toHaveCount(2);
  await expect(activity.getByText("Entries selected from the statement check")).toBeVisible();
  await expect(activity.getByRole("listitem").filter({ hasText: "Bookstore" })).toHaveCount(0);
  await activity.getByRole("button", { name: "Back to statement check" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Statement is $21.50 lower" })).toBeFocused();

  await page.getByRole("button", { name: "Review pending candidates (1)" }).click();
  await expect(activity.getByRole("listitem")).toHaveCount(1);
  await activity.getByRole("button", { name: "Mark posted: Bus pass" }).click();
  await activity.getByRole("button", { name: "Back to statement check" }).click();
  await expect(statement.getByRole("textbox", { name: /^Statement ending balance/ })).toHaveValue("179.50");
  await expect(page.getByRole("heading", { name: "Statement is $18.50 higher" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Possible missing entries" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Possible duplicate transactions" })).toBeVisible();
});

test("a statement purchase draft prefills the transaction and preserves an unrelated Record draft", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openWorkspace(page, "/?view=record#app", { account: { ...account, id: "campus:checking" } });
  const record = page.getByRole("region", { name: "Record view" });
  await record.getByRole("textbox", { name: "Description", exact: true }).fill("Unfinished personal expense");
  await page.getByRole("link", { name: "Accounts", exact: true }).click();
  await page.getByText("Compare an account statement", { exact: true }).click();
  const statement = page.getByRole("form", { name: "Statement dates and balance" });
  await statement.getByRole("textbox", { name: /^Statement ending balance/ }).fill("209.50");
  await statement.getByRole("button", { name: "Compare balances" }).click();
  const entry = page.getByRole("form", { name: "Add a statement entry" });
  await entry.getByLabel("Entry date").fill("2026-02-07");
  await entry.getByRole("textbox", { name: "Entry description (optional)" }).fill("Campus café");
  await entry.getByRole("textbox", { name: "Entry amount" }).fill("10");
  await entry.getByRole("button", { name: "Add statement entry" }).click();
  await page.getByRole("button", { name: "Start purchase draft" }).click();
  await expect(record.getByRole("heading", { name: "Record a statement purchase" })).toBeVisible();
  await expect(record.getByRole("textbox", { name: "Description", exact: true })).toHaveValue("Campus café");
  await expect(record.getByRole("textbox", { name: "Amount", exact: true })).toHaveValue("10");
  await expect(record.getByLabel("Date", { exact: true }).filter({ visible: true })).toHaveValue("2026-02-07");
  await expect(record.getByRole("combobox", { name: "Payment account", exact: true })).toHaveValue("asset:campus:checking");
  const beforeSave = await page.evaluate(() => JSON.parse(localStorage.getItem("cash-control-accounting:v1")).transactions.length);
  expect(beforeSave).toBe(3);
  await record.getByRole("button", { name: "Add to ledger", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Ending balances match" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Ending balances match" })).toBeFocused();
  await expect(page.getByRole("heading", { name: "Possible missing entries" })).toHaveCount(0);
  await page.getByRole("link", { name: "Record", exact: true }).click();
  await expect(record.getByRole("textbox", { name: "Description", exact: true })).toHaveValue("Unfinished personal expense");
});

for (const width of [1280, 320]) {
  test(`a student can link and review a partial cash reimbursement at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openWorkspace(page, "/?view=activity#app");
    await page.getByRole("button", { name: "Record money back for Campus Market" }).click();
    const record = page.getByRole("region", { name: "Record view" });
    await expect(record.getByRole("heading", { name: "Record money back" })).toBeVisible();
    await expect(record.getByText(/Campus Market on Feb 9, 2026.*\$18.50 available/)).toBeVisible();
    await expect(record.getByRole("combobox", { name: "Destination cash account" })).toHaveValue("cash");
    await record.getByRole("combobox", { name: "Money-back type" }).selectOption("reimbursement");
    await record.getByRole("textbox", { name: "Amount", exact: true }).fill("18.51");
    await record.getByRole("button", { name: "Add to ledger" }).click();
    await expect(record.getByRole("alert")).toContainText("$18.50 left to refund or reimburse");
    await record.getByRole("textbox", { name: "Amount", exact: true }).fill("8.25");
    await record.getByRole("button", { name: "Add to ledger" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Money-back entry saved." })).toBeVisible();
    const activity = page.getByRole("region", { name: "Activity view" });
    await activity.getByText("More filters", { exact: true }).click();
    await activity.getByRole("combobox", { name: "Type", exact: true }).selectOption("purchase-return");
    const item = activity.getByRole(width < 1024 ? "listitem" : "row").filter({ hasText: "Purchase reimbursement" });
    await expect(item).toHaveCount(1);
    await item.getByText("Details", { exact: true }).click();
    await expect(item.getByText(/Original purchase: Campus Market/)).toBeVisible();
    await item.getByRole("button", { name: "Edit", exact: true }).click();
    await expect(record.getByRole("heading", { name: "Edit money back" })).toBeVisible();
    await expect(record.getByRole("combobox", { name: "Money-back type" })).toHaveValue("reimbursement");
    await record.getByRole("button", { name: "Update transaction" }).click();
    await activity.getByRole("button", { name: "Clear filters" }).click();
    await activity.getByRole("button", { name: "Record money back for Campus Market" }).click();
    await expect(record.getByRole("combobox", { name: "Money-back type" })).toHaveValue("refund");
    await record.getByRole("textbox", { name: "Description", exact: true }).fill("Market refund");
    await record.getByRole("textbox", { name: "Amount", exact: true }).fill("5");
    await record.getByRole("button", { name: "Add to ledger" }).click();
    await expect(activity.getByRole("status").filter({ hasText: "Money-back entry saved." })).toBeVisible();
    await activity.getByRole("button", { name: "View entry", exact: true }).click();
    const exactResult = activity.getByRole("region", { name: "Transaction results" });
    await expect(exactResult).toBeFocused();
    await expect(exactResult.getByText("Market refund", { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(exactResult.getByText("Purchase reimbursement", { exact: true })).toHaveCount(0);
    await page.goto("/?view=reviews&period=monthly#app");
    const summary = page.getByRole("heading", { name: "Money back on purchases" });
    await expect(summary).toBeVisible();
    await expect(page.getByText("$17.25", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });

  test(`a posted card refund matches a statement credit at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openWorkspace(page, "/?view=activity#app", {
      liabilityAccounts: [{ id: "card", name: "Student Card", type: "credit-card", openingBalance: 0, openingBalanceDate: "2026-02-01" }],
      transactions: [{ ...fixtures[0], paymentAccountType: "liability", paymentAccountId: "card" }],
    });
    await page.getByRole("button", { name: "Record money back for Campus Market" }).click();
    const record = page.getByRole("region", { name: "Record view" });
    await expect(record.getByRole("combobox", { name: "Money-back type" })).toHaveValue("card-refund");
    await expect(record.getByRole("textbox", { name: /^Original credit card/ })).toHaveValue("Student Card");
    await record.getByRole("textbox", { name: "Description", exact: true }).fill("Campus Market return");
    await record.getByRole("textbox", { name: "Amount", exact: true }).fill("8.25");
    await record.getByRole("combobox", { name: /^Status/ }).selectOption("pending");
    await record.getByRole("button", { name: "Add to ledger" }).click();
    await page.getByRole("button", { name: "Mark posted: Campus Market return" }).click();
    await expect(page.getByRole("status").filter({ hasText: /marked posted/ })).toHaveText("“Campus Market return” marked posted.");

    await page.goto("/?view=accounts#app");
    const accounts = page.getByRole("region", { name: "Accounts view" });
    await expect(accounts.getByRole("article").filter({ hasText: "Campus Checking" })).toContainText("$250.00");
    await expect(accounts.getByRole("article").filter({ hasText: "Student Card" })).toContainText("$10.25");
    await page.getByText("Compare an account statement", { exact: true }).click();
    await page.getByRole("combobox", { name: "Statement account" }).selectOption("liability:card");
    const comparison = page.getByRole("form", { name: "Statement dates and balance" });
    await comparison.getByRole("textbox", { name: /^Statement ending balance/ }).fill("10.25");
    await comparison.getByRole("button", { name: "Compare balances" }).click();
    const entry = page.getByRole("form", { name: "Add a statement entry" });
    await entry.getByRole("combobox", { name: "Direction" }).selectOption("out");
    await entry.getByRole("textbox", { name: "Entry description (optional)" }).fill("Campus Market return");
    await entry.getByRole("textbox", { name: /^Entry amount/ }).fill("8.25");
    await entry.getByRole("button", { name: "Add statement entry" }).click();
    await expect(page.getByRole("heading", { name: "Ending balances match" })).toBeVisible();
    await expect(page.getByText("All statement entries in this period are matched.")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });

  test(`a student can split an upfront purchase and track a partial reimbursement at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await openWorkspace(page, "/?view=record#app", { transactions: [] });
    const record = page.getByRole("region", { name: "Record view" });
    await record.getByRole("textbox", { name: "Description", exact: true }).fill("Groceries for the apartment");
    await record.getByRole("textbox", { name: "Amount", exact: true }).fill("48");
    await record.getByText(/^Purchase details/).click();
    await record.getByText("Split with others", { exact: true }).click();
    for (const [index, name, amount] of [[1, "Sam", "15"], [2, "Jo", "20"]]) {
      await record.getByRole("button", { name: "Add person", exact: true }).click();
      await record.getByRole("textbox", { name: `Person ${index}`, exact: true }).fill(name);
      await record.getByRole("textbox", { name: `Share for person ${index}`, exact: true }).fill(amount);
    }
    await expect(record.getByText("Your share before refunds · $13.00")).toBeVisible();
    await record.getByRole("button", { name: "Add to ledger", exact: true }).click();
    await expect(record.getByText("Transaction added to the ledger.")).toBeVisible();
    await page.getByRole("link", { name: "Activity", exact: true }).click();
    const activity = page.getByRole("region", { name: "Activity view" });
    await expect(activity.getByText(/\$35.00 still owed to you/)).toBeVisible();
    await activity.getByRole("button", { name: "Show shared purchases" }).click();
    const purchase = activity.getByRole(width < 1024 ? "listitem" : "row").filter({ hasText: "Groceries for the apartment" });
    await purchase.getByText("Split details · $35.00 owed", { exact: true }).click();
    await expect(purchase.getByText(/Sam.*\$15.00 owed/)).toBeVisible();
    await purchase.getByRole("button", { name: "Record money back for Groceries for the apartment" }).click();
    await expect(record.getByRole("combobox", { name: "Money-back type" })).toHaveValue("reimbursement");
    await expect(record.getByText(/\$35.00 available to reimburse/)).toBeVisible();
    const sender = record.getByRole("combobox", { name: "Reimbursed by" });
    await sender.selectOption({ label: "Sam · $15.00 left to record" });
    await expect(record.getByText(/\$15.00 available to reimburse/)).toBeVisible();
    await record.getByRole("textbox", { name: "Amount", exact: true }).fill("6");
    await record.getByRole("combobox", { name: /^Status/ }).selectOption("pending");
    await record.getByRole("button", { name: "Add to ledger", exact: true }).click();
    await expect(activity.getByText(/\$35.00 still owed to you/)).toBeVisible();
    await purchase.getByText("Split details · $35.00 owed", { exact: true }).click();
    await expect(purchase.getByText("$6.00 pending", { exact: true })).toBeVisible();
    await activity.getByRole("button", { name: "View entry", exact: true }).click();
    await expect(activity.getByRole("region", { name: "Transaction results" })).toBeFocused();
    await activity.getByRole("button", { name: "Mark posted: Groceries for the apartment" }).click();
    await expect(activity.getByRole("status").filter({ hasText: /marked posted/ })).toHaveText("“Groceries for the apartment” marked posted.");
    await page.reload();
    await expect(activity.getByText(/\$29.00 still owed to you/)).toBeVisible();
    await activity.getByRole("button", { name: "Show shared purchases" }).click();
    await purchase.getByText("Split details · $29.00 owed", { exact: true }).click();
    await expect(purchase.getByText(/Sam.*\$9.00 owed/)).toBeVisible();
    await expect(purchase.getByText(/Jo.*\$20.00 owed/)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
  });
}

test("statement CSV rows can be matched to posted activity from a nearby date", async ({ page }) => {
  await openWorkspace(page, "/?view=accounts#app");
  await page.getByText("Compare an account statement", { exact: true }).click();
  const statement = page.getByRole("form", { name: "Statement dates and balance" });
  await statement.getByRole("textbox", { name: /^Statement ending balance/ }).fill("219.50");
  await statement.getByRole("button", { name: "Compare balances" }).click();
  const fileInput = page.getByLabel("Statement CSV file");
  await fileInput.setInputFiles({
    name: "bank.csv", mimeType: "text/csv",
    buffer: Buffer.from("Date,Description,Amount\n2026-02-10,Campus Market,-18.50\n"),
  });
  await expect(page.getByRole("heading", { name: "Possible matches on nearby dates" })).toBeVisible();
  await page.getByRole("button", { name: "Match Campus Market on Feb 9, 2026" }).click();
  await expect(page.getByRole("heading", { name: "Confirmed date matches" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Possible missing entries" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Ending balances match" })).toBeVisible();
  await fileInput.setInputFiles({
    name: "bank.csv", mimeType: "text/csv",
    buffer: Buffer.from("Date,Description,Amount\n2026-02-10,Campus Market,-18.50\n2026-02-10,Fee,(1.00)\n"),
  });
  await expect(page.getByRole("status").filter({ hasText: "Read 2 statement entries." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Confirmed date matches" })).toBeVisible();
  const { transactions } = await page.evaluate(() => JSON.parse(localStorage.getItem("cash-control-accounting:v1")));
  expect(transactions.find(({ id }) => id === "market").date).toBe("2026-02-09");
  await page.getByRole("button", { name: "Undo match" }).click();
  await expect(page.getByRole("heading", { name: "Possible matches on nearby dates" })).toBeVisible();
});

test("monthly review compares elapsed days, opens a plan estimate, and saves a dated snapshot", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openWorkspace(page, "/?view=reviews&period=monthly#app", {
    account: { ...account, openingBalanceDate: "2026-01-01" },
    transactions: [
      { ...fixtures[0], id: "january", description: "January groceries", date: "2026-01-08", amount: 10 },
      { ...fixtures[0], id: "late-january", date: "2026-01-20", amount: 55 },
      { ...fixtures[0], date: "2026-02-09", amount: 30 },
      { ...fixtures[0], id: "future", date: "2026-02-20", amount: 99 },
    ],
  });
  await expect(page.getByRole("heading", { name: /had \$30\.00 in expenses/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Compared with the previous month" })).toBeVisible();
  await expect(page.getByText("$30.00 vs. $10.00", { exact: false })).toBeVisible();
  await page.getByRole("button", { name: "Review groceries estimate" }).click();
  await expect(page.getByRole("region", { name: "Plan view" }).getByRole("textbox", { name: "Groceries", exact: true })).toBeFocused();
  await page.getByRole("link", { name: "Review", exact: true }).click();
  await page.getByRole("button", { name: "Monthly", exact: true }).click();
  await page.getByRole("button", { name: "← Previous", exact: true }).click();
  await expect(page.getByLabel("Choose a month")).toHaveValue("2026-01");
  await page.getByRole("button", { name: "Complete review and save snapshot" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Snapshot saved Feb 10, 2026." })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "← Previous", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Snapshot saved Feb 10, 2026." })).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("cash-control-accounting:v1")).reviewSnapshots[0].spendingCents)).toBe(6500);
  await page.getByRole("link", { name: "Activity", exact: true }).click();
  await page.getByRole("listitem").filter({ hasText: "January groceries" }).getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("region", { name: "Record view" }).getByRole("textbox", { name: "Amount", exact: true }).fill("12.50");
  await page.getByRole("button", { name: "Update transaction", exact: true }).click();
  await page.getByRole("link", { name: "Review", exact: true }).click();
  await page.getByRole("button", { name: "Monthly", exact: true }).click();
  await expect(page.getByText(/Ledger totals have changed since this snapshot/)).toBeVisible();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("cash-control-accounting:v1")).reviewSnapshots[0].spendingCents)).toBe(6500);
  await page.getByRole("button", { name: "Update snapshot", exact: true }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("cash-control-accounting:v1")).reviewSnapshots[0].spendingCents)).toBe(6750);
});

test("switching views preserves new transaction, edit, and plan drafts", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openWorkspace(page, "/?view=record#app");
  const nav = page.getByRole("navigation", { name: "Cash Control application" });
  const description = page.getByRole("textbox", { name: "Description", exact: true });
  await description.fill("New expense draft");
  await nav.getByRole("link", { name: "Plan" }).click();
  const cushion = page.getByRole("textbox", { name: /^Cash cushion/ });
  await cushion.fill("25.001");
  await nav.getByRole("link", { name: "Activity" }).click();
  const card = page.getByRole("list", { name: "Transactions" }).getByRole("listitem").filter({ hasText: "Campus Market" });
  await card.getByText("Details", { exact: true }).click();
  await card.getByRole("button", { name: "Edit" }).click();
  await description.fill("Expense edit draft");
  await nav.getByRole("link", { name: "Today" }).click();
  await page.goBack();
  await expect(description).toHaveValue("Expense edit draft");
  await page.getByRole("button", { name: "Cancel editing" }).click();
  await nav.getByRole("link", { name: "Record" }).click();
  await expect(description).toHaveValue("New expense draft");
  await nav.getByRole("link", { name: "Plan" }).click();
  await expect(cushion).toHaveValue("25.001");
  await expect(cushion).toHaveAttribute("aria-invalid", "true");
});

test("monthly comparison fits a phone and keeps the selected month across views", async ({ page }) => {
  await openWorkspace(page, "/?view=reviews&period=monthly#app", {
    monthlyPlans: [{
      month: "2026-02", expectedIncome: 0, plannedDebtPayment: 0, plannedSavings: 0, safetyBuffer: 0,
      categoryBudgets: { groceries: 40 },
    }],
  });
  const table = page.getByRole("table", { name: "Plan versus actual" });
  await expect(table.getByRole("row", { name: /Groceries.*\$40\.00.*\$18\.50.*\$21\.50 remaining/ })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 700 });
  const list = page.getByRole("list", { name: "Plan versus actual" });
  const groceries = list.getByRole("listitem").filter({ hasText: "Groceries" });
  await expect(groceries).toContainText("$40.00");
  await expect(groceries).toContainText("$18.50");
  await expect(groceries).toContainText("$21.50 remaining");
  await expect(table).toHaveCount(0);
  expect(await list.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  const month = page.getByLabel("Choose a month");
  await month.fill("");
  await expect(month).toHaveValue("2026-02");
  await page.getByRole("button", { name: "← Previous", exact: true }).click();
  await expect(month).toHaveValue("2026-01");
  await page.getByRole("link", { name: "Activity", exact: true }).click();
  await page.goBack();
  await expect(month).toHaveValue("2026-01");
  await page.getByRole("button", { name: "Next →", exact: true }).click();
  await expect(groceries).toBeVisible();
});

test("Plan shortcuts focus the estimate, new bill field, or exact existing bill", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openWorkspace(page, "/", {
    obligations: [{ id: "phone", name: "Phone bill", amount: 30, dueDay: 15, category: "phone-internet", firstMonth: "2026-02" }],
  });
  await page.getByRole("button", { name: "Review my plan" }).click();
  const plan = page.getByRole("region", { name: "Plan view" });
  const groceries = plan.getByRole("textbox", { name: "Groceries", exact: true });
  await expect(groceries).toBeFocused();
  await groceries.fill("25");
  await plan.getByRole("button", { name: "Add a bill", exact: true }).click();
  await expect(plan.getByRole("textbox", { name: "Payment name" })).toBeFocused();
  await page.getByRole("link", { name: "Today", exact: true }).click();
  await page.getByRole("button", { name: "Phone bill, due Feb 15, 2026", exact: true }).click();
  const bill = plan.getByRole("group", { name: "Phone bill", exact: true });
  await expect(bill).toBeFocused();
  await expect(groceries).toHaveValue("25");
  await bill.getByRole("button", { name: "Edit bill" }).click();
  const editBill = bill.getByRole("form", { name: "Edit Phone bill" });
  await expect(editBill.getByRole("textbox", { name: "Payment name", exact: true })).toBeFocused();
  await editBill.getByRole("textbox", { name: /^Amount/ }).fill("36.50");
  await editBill.getByRole("button", { name: "Save bill" }).click();
  await expect(bill).toContainText("$36.50");
  await plan.getByRole("button", { name: "Set next income date" }).click();
  await expect(plan.getByLabel(/^Next expected income date/)).toBeFocused();
});

test("a phone purchase can be recorded without opening the extra fields", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await openWorkspace(page, "/?view=record#app");
  const record = page.getByRole("region", { name: "Record view" });
  await expect(record.getByRole("combobox", { name: "Transaction type" })).toHaveValue("expense");
  await expect(record.getByRole("combobox", { name: "Payment account" })).toHaveValue("asset:cash");
  await expect(record.getByRole("textbox", { name: "Note (optional)" })).toHaveCount(0);
  await record.getByRole("textbox", { name: "Description", exact: true }).fill("Campus coffee");
  const amount = record.getByRole("textbox", { name: "Amount", exact: true });
  await amount.fill("3.25");
  const details = record.locator("summary").filter({ hasText: /^Purchase details/ });
  await details.click();
  const date = record.getByLabel("Date", { exact: true });
  await date.fill("");
  await details.click();
  await amount.press("Enter");
  await expect(record.getByRole("alert")).toContainText("Enter a valid transaction date.");
  await expect(date).toBeVisible();
  await date.fill("2026-02-10");
  await amount.press("Enter");
  await expect(record.getByRole("status")).toHaveText("Transaction added to the ledger.");
  await page.getByRole("link", { name: "Activity", exact: true }).click();
  await expect(page.getByRole("list", { name: "Transactions" }).getByRole("listitem").filter({ hasText: "Campus coffee" })).toContainText("$3.25");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test("weekly review puts current cash and due bills first and links to the bill in Plan", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openWorkspace(page, "/?view=reviews&period=weekly#app", {
    profile: { guardrailReady: true, nextIncomeDate: "2026-02-20" },
    transactions: [fixtures[0], {
      ...fixtures[1], id: "phone-payment", amount: 10, category: "phone-internet",
      billPayment: { obligationId: "phone", month: "2026-02" },
    }],
    monthlyPlans: [{ month: "2026-02", essentialsReviewed: true, expectedIncome: 0, categoryBudgets: {}, plannedDebtPayment: 0, plannedSavings: 0, safetyBuffer: 0 }],
    obligations: [
      { id: "phone", name: "Phone bill", amount: 30, dueDay: 15, category: "phone-internet", firstMonth: "2026-02" },
      { id: "internet", name: "Internet bill", amount: 40, dueDay: 25, category: "phone-internet", firstMonth: "2026-02" },
    ],
  });
  const review = page.getByRole("region", { name: "Review view" });
  await expect(review.getByRole("heading", { name: "Safe to spend through Feb 20, 2026" })).toBeVisible();
  await expect(review.getByText("$201.50", { exact: true }).filter({ visible: true })).toBeVisible();
  await expect(review.getByText("$10.00 pending", { exact: true })).toBeVisible();
  await expect(review.getByRole("button", { name: /^Internet bill,/ })).toHaveCount(0);
  await review.getByRole("button", { name: "← Previous", exact: true }).click();
  await expect(review.getByRole("heading", { name: "Bills due before payday" })).toHaveCount(0);
  await review.getByRole("button", { name: "Next →", exact: true }).click();
  await review.getByRole("button", { name: "Review Phone bill" }).click();
  await expect(page.getByRole("group", { name: "Phone bill", exact: true })).toBeFocused();
});
