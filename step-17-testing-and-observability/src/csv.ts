/** CSV travels through the model's context, so keep it small. File uploads come later. */
export const MAX_CSV_CHARS = 80_000;
export const MAX_CSV_ROWS = 2_000;
export const IMPORT_BATCH_SIZE = 50;

export const CSV_COLUMNS = ["customer_email", "product_name", "quantity", "ordered_at"] as const;

export type CsvOrderRow = {
  rowNumber: number;
  customer_email: string;
  product_name: string;
  quantity: number;
  ordered_at: string;
};

export type ParseCsvResult =
  | { ok: true; rows: CsvOrderRow[] }
  | { ok: false; error: string };

function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

function normalizeHeader(value: string): string {
  return value.trim().toLowerCase().replaceAll(" ", "_");
}

export function parseOrderCsv(text: string): ParseCsvResult {
  if (text.length > MAX_CSV_CHARS) {
    return {
      ok: false,
      error: `CSV is too large (${text.length} characters). Keep it under ${MAX_CSV_CHARS} characters for now. Once clients support file uploads, this tool would return a pre-signed R2 URL under org:<orgId>: instead of taking the file through the model.`,
    };
  }

  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim().length > 0);
  if (lines.length < 2) {
    return { ok: false, error: "CSV needs a header row and at least one data row." };
  }

  const header = splitCsvLine(lines[0] ?? "").map(normalizeHeader);
  const expected = [...CSV_COLUMNS];
  if (header.length !== expected.length || expected.some((col, i) => header[i] !== col)) {
    return {
      ok: false,
      error: `CSV header must be exactly ${expected.join(",")}.`,
    };
  }

  const dataLines = lines.slice(1);
  if (dataLines.length > MAX_CSV_ROWS) {
    return {
      ok: false,
      error: `CSV has ${dataLines.length} data rows. Keep it at ${MAX_CSV_ROWS} or fewer for now.`,
    };
  }

  const rows: CsvOrderRow[] = [];
  for (let i = 0; i < dataLines.length; i += 1) {
    const fields = splitCsvLine(dataLines[i] ?? "");
    rows.push({
      rowNumber: i + 1,
      customer_email: fields[0] ?? "",
      product_name: fields[1] ?? "",
      quantity: Number(fields[2]),
      ordered_at: fields[3] ?? "",
    });
  }
  return { ok: true, rows };
}

export function chunkRows<T>(rows: T[], size: number = IMPORT_BATCH_SIZE): T[][] {
  const batches: T[][] = [];
  for (let i = 0; i < rows.length; i += size) {
    batches.push(rows.slice(i, i + size));
  }
  return batches;
}
