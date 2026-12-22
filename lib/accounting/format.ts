export function formatCurrency(value: number): string {
  const safeValue = Number.isFinite(value) ? value : 0;
  return safeValue.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatSignedCurrency(value: number): string {
  if (value === 0) return formatCurrency(0);
  const sign = value > 0 ? "+" : "−";
  return `${sign}${formatCurrency(Math.abs(value))}`;
}

export function formatPercentage(value: number): string {
  return `${(Number.isFinite(value) ? value : 0).toFixed(1)}%`;
}

export function parsePositiveAmount(raw: string): number | null {
  const amount = parseCurrencyAmount(raw);
  return amount !== null && amount > 0 ? amount : null;
}

export function parseNonNegativeAmount(raw: string): number | null {
  return parseCurrencyAmount(raw, true);
}

export function parseSignedAmount(raw: string): number | null {
  const cleaned = raw.trim().replace(/−/g, "-").replace(/^\$\s*([+-])\s*/, (_match, sign: string) => `${sign}$`);
  const parenthesized = cleaned.startsWith("(") && cleaned.endsWith(")");
  const sign = parenthesized || cleaned.startsWith("-") ? -1 : 1;
  const unsigned = parenthesized ? cleaned.slice(1, -1) : cleaned.replace(/^[+-]\s*/, "");
  const amount = parseCurrencyAmount(unsigned);
  return amount === null ? null : amount === 0 ? 0 : sign * amount;
}

function parseCurrencyAmount(raw: string, emptyIsZero = false): number | null {
  const cleaned = raw.trim().replace(/^\$\s*/, "");
  if (!cleaned) return emptyIsZero ? 0 : null;
  if (!/^(?:(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{0,2})?|\.\d{1,2})$/.test(cleaned)) return null;
  const [whole, fraction = ""] = cleaned.replaceAll(",", "").split(".");
  const cents = Number(whole || "0") * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents <= MAX_MONEY_CENTS ? cents / 100 : null;
}

// Keep enough floating-point resolution to round-trip every cent at the UI boundary.
export const MAX_MONEY_CENTS = 100_000_000_000_000;

export function toCents(dollars: number): number {
  return Math.round(dollars * 100);
}

export function isMoneyAmount(value: unknown): value is number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return false;
  const cents = toCents(value);
  return cents <= MAX_MONEY_CENTS &&
    Math.abs(value - cents / 100) <= Number.EPSILON * value;
}
