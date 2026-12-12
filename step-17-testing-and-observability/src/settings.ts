import type { Client } from "pg";

export const DEFAULT_CURRENCY = "PKR";
export const DEFAULT_FISCAL_MONTH = 1;
export const DEFAULT_SALES_THRESHOLD = 0;

export type CompanySettings = {
  currency: string;
  fiscalYearStartMonth: number;
  salesThreshold: number;
};

export const SELECT_SETTINGS_SQL = `
  SELECT currency, fiscal_year_start_month, sales_threshold
  FROM sales.company_settings
  WHERE org_id = $1
`;

export const UPSERT_SETTINGS_SQL = `
  INSERT INTO sales.company_settings (org_id, currency, fiscal_year_start_month, sales_threshold, updated_at)
  VALUES ($1, $2, $3, $4, now())
  ON CONFLICT (org_id) DO UPDATE SET
    currency = EXCLUDED.currency,
    fiscal_year_start_month = EXCLUDED.fiscal_year_start_month,
    sales_threshold = EXCLUDED.sales_threshold,
    updated_at = now()
`;

export const INSERT_DEFAULT_SETTINGS_SQL = `
  INSERT INTO sales.company_settings (org_id, currency, fiscal_year_start_month, sales_threshold)
  VALUES ($1, $2, $3, $4)
  ON CONFLICT (org_id) DO NOTHING
`;

export function settingsFromRow(row: {
  currency?: unknown;
  fiscal_year_start_month?: unknown;
  sales_threshold?: unknown;
}): CompanySettings {
  return {
    currency: String(row.currency ?? DEFAULT_CURRENCY),
    fiscalYearStartMonth: Number(row.fiscal_year_start_month ?? DEFAULT_FISCAL_MONTH),
    salesThreshold: Number(row.sales_threshold ?? DEFAULT_SALES_THRESHOLD),
  };
}

export async function readSettings(client: Client, orgId: string): Promise<CompanySettings> {
  const existing = await client.query(SELECT_SETTINGS_SQL, [orgId]);
  if ((existing.rowCount ?? 0) > 0) {
    return settingsFromRow(existing.rows[0] ?? {});
  }
  await client.query(INSERT_DEFAULT_SETTINGS_SQL, [
    orgId,
    DEFAULT_CURRENCY,
    DEFAULT_FISCAL_MONTH,
    DEFAULT_SALES_THRESHOLD,
  ]);
  return {
    currency: DEFAULT_CURRENCY,
    fiscalYearStartMonth: DEFAULT_FISCAL_MONTH,
    salesThreshold: DEFAULT_SALES_THRESHOLD,
  };
}

export async function writeSettings(
  client: Client,
  orgId: string,
  settings: CompanySettings,
): Promise<void> {
  await client.query(UPSERT_SETTINGS_SQL, [
    orgId,
    settings.currency,
    settings.fiscalYearStartMonth,
    settings.salesThreshold,
  ]);
}
