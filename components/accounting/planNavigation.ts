import type { ExpenseCategory } from "@/lib/accounting/types";

export type PlanTarget = "add-bill" | "income-date" | "essentials" | "confirm" | "guardrail" |
  `bill-${string}` | `estimate-${ExpenseCategory}`;

export type PlanFocus = { target: PlanTarget };
