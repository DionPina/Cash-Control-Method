import { isValidIsoDate } from "./dates.ts";
import { parseSignedAmount, toCents } from "./format.ts";
import type { StatementDateMatch, StatementLine } from "./statementCheck.ts";

type CsvResult = { ok: true; rows: Omit<StatementLine, "id">[] } | { ok: false; error: string };
const MAX_ENTRIES = 2000;

export function replaceStatementImport(
  existing: StatementLine[],
  incoming: StatementLine[],
  dateMatches: StatementDateMatch[],
) {
  const lineKey = (line: StatementLine) => JSON.stringify([line.date, line.amountCents, line.description.trim().toLowerCase().replace(/\s+/g, " ")]);
  const existingByKey = new Map<string, StatementLine[]>();
  const manual = existing.filter((line) => !line.imported);
  // Manual entries count toward the imported multiplicity. Reuse confirmed CSV rows before other CSV rows.
  const confirmedIds = new Set(dateMatches.map(({ statementId }) => statementId));
  const ordered = [
    ...manual,
    ...existing.filter((line) => line.imported && confirmedIds.has(line.id)),
    ...existing.filter((line) => line.imported && !confirmedIds.has(line.id)),
  ];
  for (const line of ordered) {
    const key = lineKey(line);
    const matching = existingByKey.get(key) ?? [];
    matching.push(line);
    existingByKey.set(key, matching);
  }
  const imported: StatementLine[] = [];
  for (const line of incoming) {
    const previous = existingByKey.get(lineKey(line))?.shift();
    if (previous && !previous.imported) continue;
    imported.push({ ...line, id: previous?.id ?? line.id, imported: true });
  }
  const lines = [...manual, ...imported];
  const retainedIds = new Set(lines.map(({ id }) => id));
  return { lines, dateMatches: dateMatches.filter(({ statementId }) => retainedIds.has(statementId)) };
}

function csvDate(value: string) {
  const date = value.trim();
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(date);
  return us ? `${us[3]}-${us[1].padStart(2, "0")}-${us[2].padStart(2, "0")}` : date;
}

export function parseStatementCsv(text: string): CsvResult {
  const source = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const records: string[][] = [];
  let record: string[] = [];
  let field = "";
  let quoted = false;
  let quoteClosed = false;

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (char === '"') {
        quoted = false;
        quoteClosed = true;
      } else field += char;
    } else if (char === "," || char === "\n") {
      record.push(field);
      field = "";
      quoteClosed = false;
      if (char === "\n") {
        if (record.some((value) => value.trim())) records.push(record);
        record = [];
        if (records.length > MAX_ENTRIES + 1) return { ok: false, error: `Import up to ${MAX_ENTRIES.toLocaleString("en-US")} entries at a time.` };
      }
    } else if (char === '"' && !field && !quoteClosed) {
      quoted = true;
    } else if (char === '"' || quoteClosed) {
      return { ok: false, error: "Check the quoted fields in the CSV." };
    } else field += char;
  }

  if (quoted) return { ok: false, error: "A quoted field in the CSV is unfinished." };
  record.push(field);
  if (record.some((value) => value.trim())) records.push(record);
  const [header, ...entries] = records;
  if (entries.length > MAX_ENTRIES) return { ok: false, error: `Import up to ${MAX_ENTRIES.toLocaleString("en-US")} entries at a time.` };
  const columns = header?.map((value) => value.trim().toLowerCase()) ?? [];
  const [dateColumn, descriptionColumn, amountColumn] = ["date", "description", "amount"].map((label) =>
    columns.indexOf(label) === columns.lastIndexOf(label) ? columns.indexOf(label) : -1,
  );
  if (dateColumn < 0 || descriptionColumn < 0 || amountColumn < 0) {
    return { ok: false, error: "Include one Date, Description, and Amount column in the CSV header." };
  }
  if (!entries.length) return { ok: false, error: "The CSV contains no statement entries." };

  const rows: Omit<StatementLine, "id">[] = [];
  for (const [index, entry] of entries.entries()) {
    const date = csvDate(entry[dateColumn] ?? "");
    const amount = parseSignedAmount(entry[amountColumn] ?? "");
    if (entry.length !== columns.length || !isValidIsoDate(date) || amount === null || amount === 0) {
      return { ok: false, error: `Check entry ${index + 1}. Use a valid date and a nonzero signed amount, and put values containing commas in quotes.` };
    }
    rows.push({ date, amountCents: toCents(amount), description: entry[descriptionColumn].trim() });
  }
  return { ok: true, rows };
}
