import { expect, test } from "@playwright/test";

async function startSetup(page) {
  await page.clock.setFixedTime(new Date(2026, 1, 10, 12));
  await page.goto("/#app");
  await page.getByRole("button", { name: "Get started", exact: true }).click();
  const next = page.getByRole("button", { name: "Continue", exact: true });
  await next.click();
  const heading = page.getByRole("heading", { name: "What money do you have today?" });
  await expect(heading).toBeFocused();
  await page.getByRole("textbox", { name: "Available balance", exact: true }).fill("250");
  return next;
}

test("phone setup can save a starting balance while spending and bills are unknown", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const next = await startSetup(page);
  await next.click();
  await next.click();
  await next.click();
  await expect(page.getByRole("heading", { name: "Review your starting picture" })).toBeFocused();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await expect(page.getByText("Not entered", { exact: true })).toHaveCount(4);
  await expect(page.getByRole("textbox", { name: "Amount owed", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Edit balances" }).click();
  await page.getByRole("textbox", { name: "Available balance", exact: true }).fill("10");
  await page.getByRole("button", { name: "Cancel edit" }).click();
  await expect(page.getByText("$250.00", { exact: true })).toBeVisible();
  await expect(page.getByRole("checkbox", { name: /reviewed my essential spending/ })).not.toBeChecked();
  await page.getByRole("button", { name: "Confirm and open Cash Control" }).click();
  await expect(page.getByRole("region", { name: "Today view" })).toBeFocused();
  await expect(page.getByText("Cash on hand", { exact: true })).toBeVisible();
  await expect(page.getByText("$250.00", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("Safe to spend: Not yet calculated", { exact: true }).filter({ visible: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem("cash-control-accounting:v1"));
    return data?.monthlyPlans?.[0]?.essentialsReviewed;
  })).toBe(false);
});

test("desktop setup lets students correct an estimate and explicitly confirm their plan", async ({ page }) => {
  const next = await startSetup(page);
  await next.click();
  await next.click();
  const groceries = page.getByRole("textbox", { name: "Groceries per week" });
  await groceries.fill("30");
  await next.click();
  const confirmation = page.getByRole("checkbox", { name: /reviewed my essential spending/ });
  await expect(confirmation).not.toBeChecked();
  await confirmation.check();
  await page.getByRole("button", { name: "Edit spending" }).click();
  await expect(page.getByRole("heading", { name: "What does your money need to cover?" })).toBeFocused();
  await expect(groceries).toHaveValue("30");
  await groceries.fill("40");
  await page.getByRole("button", { name: "Return to review" }).click();
  await expect(page.getByText("$40.00", { exact: true })).toBeVisible();
  await expect(confirmation).not.toBeChecked();
  await confirmation.check();
  await page.getByRole("button", { name: "Confirm and open Cash Control" }).click();
  await expect(page.getByText("Safe to spend through Feb 28, 2026", { exact: true }).filter({ visible: true })).toBeVisible();
});
