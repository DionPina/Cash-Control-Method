# Cash Control Method

Cash Control is an accounting-first personal finance recordkeeping app for
college students. It uses one transaction ledger to calculate cash,
liabilities, net financial position, and weekly/monthly reports.

The current experience includes guided first-time setup, a connected monthly
plan, a before-payday safe-to-spend guardrail, category budgets with natural
daily/weekly/monthly/semester timing, required-payment reminders, savings
goals, restricted meal-plan balances, budget-versus-actual comparisons, and
separate daily, weekly, and monthly reviews.
See [PRODUCT_VISION.md](./PRODUCT_VISION.md) for the product principles and
decision framework.

## Run it locally

In Terminal, from this project folder:

```bash
npm install
npm run dev
```

Then open [http://localhost:3000](http://localhost:3000). Next.js refreshes the
page as files are saved in VS Code. Stop the server with `Control + C`.

## Verify changes

```bash
npm test
npm run lint
npm run build
```

For the browser regression suite, run `npx playwright install chromium` once, then
`npm run test:e2e`. Use `CASH_CONTROL_BROWSER_CHANNEL=chrome npm run test:e2e`
to run against an installed Chrome instead.

## Data and privacy

The current version stores data in the browser's `localStorage` under the
existing key `cash-control-accounting:v1`. The stored payload and new backups use
schema version 2 with whole cents for monetary amounts. Version 1 backups in
dollars can still be imported. Records are specific to that browser and device.
Use **Export backup** to download a JSON copy and **Import backup** to restore
it. If saved records cannot be read, download the original records or import a
valid backup from the recovery screen. **Import backup** is also available on
the welcome screen. If another tab saves first, reload its records after exporting
any edits you want to keep from the current tab. There are no accounts, cloud
backups, or bank connections yet. Use the sample-data button to
explore the app without making sample records the default.

## Planning model

- Expected monthly income is reduced by income already received, preventing it
  from being counted again inside current cash.
- Required payments supplement category budgets only when the budget does not
  already cover them. In Record, use **Match to a bill** and choose the billing
  month. Linked posted payments reduce that month's outstanding bill. Linked
  pending cash payments stay pending and are reserved once. Existing bills with
  no first billing month begin in the month the records are first opened or restored.
  Use **Edit start month** to include earlier bills, then match their payments.
- Goal contributions supplement planned savings only when they are higher, and
  posted transfers into savings reduce the amount still to save.
- Safe to spend uses cash currently available and protects recorded bills due
  before the next expected income, pending cash outflows, unfinished savings,
  and the selected cash cushion. It falls back to month-end when no future
  income date is saved. Confirm essential spending and bills before using the
  estimate. When the horizon crosses a month boundary, saved future plans take
  priority, and daily or weekly estimates from a reviewed plan can carry forward.
  Without enough future coverage, the app shows which month still needs a review.
  Unpaid tracked debt minimums carry forward until covered by posted payments.
  Existing minimums start tracking in the month they are first opened or imported.
- Weekly grocery, dining, transportation, and other flexible amounts remain
  weekly in the interface and are normalized with `52 ÷ 12` only when a monthly
  comparison needs them.

## Meal plans

Meal-plan value is tracked separately from cash that can be spent anywhere.
Funding a declining-balance plan moves value from cash or a liability into a
restricted meal-plan balance; it is not counted as a food expense at that
moment. Recording meal-plan use reduces the restricted balance and recognizes
groceries or dining-out spending without reducing cash a second time. Swipe
and unlimited plans can also be listed for coverage context, while monetary
usage recording remains optional.

## Accounting model

- Income/funding raises cash and is reported as income.
- Cash expenses lower cash; credit purchases raise a liability.
- Borrowing raises cash and a liability but is not income.
- Debt payments lower cash by principal plus interest, lower the liability by
  principal, and treat interest as an expense.
- Transfers move money between cash accounts without changing total cash.
- Pending transactions stay in the ledger but do not affect balances or reports.
