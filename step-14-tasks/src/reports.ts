import type { Client } from "pg";

import {
  SUMMARY_BY_CUSTOMER_SQL,
  SUMMARY_BY_MONTH_SQL,
  SUMMARY_BY_PRODUCT_SQL,
} from "./orders.js";
import type { TenantEnvelope } from "./tenant.js";

function asNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value);
  if (typeof value === "bigint") return Number(value);
  return Number(value);
}

export const SALES_REPORT_WORKFLOW = "learn-mcp-step-14-sales-report";
export const APPROVAL_EVENT_TYPE = "approval";
export const CONFIRM_SIZE_EVENT_TYPE = "confirm-size";
export const CONFIRM_SIZE_INPUT_KEY = "confirm-size";
export const WAIT_FOR_SIZE_STEP = "wait-for-size-confirm";
export const REPORT_PAGE_SIZE = 100;
export const REPORT_MAX_PAGES = 200;
export const REPORT_SUMMARY_TOP = 20;

const STEP_PROGRESS: Record<string, number> = {
  queued: 0,
  [WAIT_FOR_SIZE_STEP]: 8,
  "record-run": 12,
  "page-orders": 45,
  "compute-summaries": 70,
  "save-report": 82,
  "wait-for-approval": 90,
  "mark-timeout": 90,
  publish: 100,
};

export type SalesReportParams = {
  envelope: TenantEnvelope;
  year: number;
  throughYear: number;
  needsConfirm: boolean;
};

export type ApprovalEvent = {
  approverUserId: string;
};

export type ConfirmSizeEvent = {
  confirmed: boolean;
  answeredBy: string;
};

export type ReportStatus =
  | "running"
  | "awaiting_approval"
  | "published"
  | "refused"
  | "failed"
  | "cancelled";

export type MonthTotal = { month: string; revenue: number; orders: number };
export type ProductTotal = { product_id: string; product: string; revenue: number; units: number };
export type CustomerTotal = {
  customer_id: string;
  customer: string;
  city: string;
  revenue: number;
  orders: number;
};

export type ReportSummary = {
  byMonth: MonthTotal[];
  byProduct: ProductTotal[];
  byCustomer: CustomerTotal[];
};

export type ReportRow = {
  org_id: string;
  report_id: string;
  year: number;
  through_year: number;
  started_by: string;
  status: ReportStatus;
  current_step: string;
  page_count: number;
  order_count: number;
  summary: ReportSummary | null;
  approved_by: string | null;
  published_at: string | null;
  refused_reason: string | null;
  error_text: string | null;
};

export function yearRange(year: number, throughYear: number = year): { from: string; to: string } {
  return { from: `${year}-01-01`, to: `${throughYear}-12-31` };
}

/** More than one calendar year of orders needs a confirm-size elicitation. */
export function needsSizeConfirm(year: number, throughYear: number): boolean {
  return throughYear > year;
}

export function reportMonthSpan(year: number, throughYear: number): number {
  return (throughYear - year + 1) * 12;
}

export function progressPercent(status: ReportStatus, currentStep: string): number {
  if (status === "published" || status === "refused") return 100;
  if (status === "cancelled" || status === "failed") {
    return STEP_PROGRESS[currentStep] ?? 0;
  }
  return STEP_PROGRESS[currentStep] ?? 0;
}

export const INSERT_REPORT_SQL = `
  INSERT INTO sales.reports (
    org_id, report_id, year, through_year, started_by, status, current_step
  )
  VALUES ($1, $2, $3, $4, $5, 'running', 'queued')
  ON CONFLICT (org_id, report_id) DO NOTHING
`;

export const SELECT_REPORT_SQL = `
  SELECT
    org_id::text AS org_id,
    report_id::text AS report_id,
    year,
    through_year,
    started_by,
    status,
    current_step,
    page_count,
    order_count,
    summary,
    approved_by,
    published_at::text AS published_at,
    refused_reason,
    error_text
  FROM sales.reports
  WHERE org_id = $1 AND report_id = $2
`;

export const UPDATE_REPORT_STEP_SQL = `
  UPDATE sales.reports
  SET current_step = $3, updated_at = now()
  WHERE org_id = $1 AND report_id = $2
`;

export const SELECT_MAX_PAGE_SQL = `
  SELECT
    COALESCE(MAX(page_number), 0)::int AS max_page,
    (
      SELECT last_ordered_at::text
      FROM sales.report_pages
      WHERE org_id = $1 AND report_id = $2
      ORDER BY page_number DESC
      LIMIT 1
    ) AS last_ordered_at,
    (
      SELECT last_order_id::text
      FROM sales.report_pages
      WHERE org_id = $1 AND report_id = $2
      ORDER BY page_number DESC
      LIMIT 1
    ) AS last_order_id
  FROM sales.report_pages
  WHERE org_id = $1 AND report_id = $2
`;

export const LIST_ORDERS_PAGE_SQL = `
  SELECT o.order_id::text AS order_id, o.ordered_at::text AS ordered_at
  FROM sales.orders o
  WHERE o.org_id = $1
    AND o.ordered_at >= $2::date
    AND o.ordered_at <= $3::date
    AND (
      $4::date IS NULL OR $5::uuid IS NULL
      OR (o.ordered_at, o.order_id) > ($4::date, $5::uuid)
    )
  ORDER BY o.ordered_at ASC, o.order_id ASC
  LIMIT $6
`;

export const INSERT_REPORT_PAGE_SQL = `
  INSERT INTO sales.report_pages (
    org_id, report_id, page_number, order_count, last_ordered_at, last_order_id
  )
  VALUES ($1, $2, $3, $4, $5, $6)
  ON CONFLICT (org_id, report_id, page_number) DO NOTHING
`;

export const UPDATE_REPORT_PAGES_SQL = `
  UPDATE sales.reports
  SET page_count = $3, order_count = $4, current_step = 'page-orders', updated_at = now()
  WHERE org_id = $1 AND report_id = $2
`;

export const SAVE_REPORT_SUMMARY_SQL = `
  UPDATE sales.reports
  SET
    summary = $3::jsonb,
    current_step = 'compute-summaries',
    updated_at = now()
  WHERE org_id = $1 AND report_id = $2
`;

export const AWAIT_REPORT_APPROVAL_SQL = `
  UPDATE sales.reports
  SET
    status = 'awaiting_approval',
    current_step = 'save-report',
    updated_at = now()
  WHERE org_id = $1 AND report_id = $2 AND status = 'running'
`;

export const PUBLISH_REPORT_SQL = `
  UPDATE sales.reports
  SET
    status = 'published',
    current_step = 'publish',
    approved_by = $3,
    published_at = now(),
    refused_reason = NULL,
    updated_at = now()
  WHERE org_id = $1 AND report_id = $2 AND status NOT IN ('published', 'cancelled')
`;

export const REFUSE_REPORT_SQL = `
  UPDATE sales.reports
  SET
    status = 'refused',
    current_step = 'publish',
    refused_reason = $3,
    updated_at = now()
  WHERE org_id = $1 AND report_id = $2 AND status NOT IN ('published', 'refused', 'cancelled')
`;

export const FAIL_REPORT_SQL = `
  UPDATE sales.reports
  SET
    status = 'failed',
    current_step = $3,
    error_text = $4,
    updated_at = now()
  WHERE org_id = $1 AND report_id = $2 AND status NOT IN ('published', 'refused', 'failed', 'cancelled')
`;

export async function loadReport(
  client: Client,
  orgId: string,
  reportId: string,
): Promise<ReportRow | null> {
  const result = await client.query(SELECT_REPORT_SQL, [orgId, reportId]);
  const row = result.rows[0];
  if (!row) return null;
  return mapReportRow(row);
}

export const CANCEL_REPORT_SQL = `
  UPDATE sales.reports
  SET
    status = 'cancelled',
    current_step = $3,
    error_text = $4,
    updated_at = now()
  WHERE org_id = $1 AND report_id = $2 AND status NOT IN ('published', 'refused', 'failed', 'cancelled')
`;

export async function recordReport(
  client: Client,
  args: { orgId: string; reportId: string; year: number; throughYear: number; startedBy: string },
): Promise<{ created: boolean }> {
  const result = await client.query(INSERT_REPORT_SQL, [
    args.orgId,
    args.reportId,
    args.year,
    args.throughYear,
    args.startedBy,
  ]);
  return { created: (result.rowCount ?? 0) > 0 };
}

export async function setReportStep(
  client: Client,
  orgId: string,
  reportId: string,
  step: string,
): Promise<void> {
  await client.query(UPDATE_REPORT_STEP_SQL, [orgId, reportId, step]);
}

/**
 * Walk a year of orders in pages. Already-saved pages are skipped by cursor, so
 * a retried step continues instead of rewriting. The step returns counts only —
 * never the raw rows — because Workflow step results have a size limit.
 */
export async function pageYearOrders(
  client: Client,
  args: { orgId: string; reportId: string; year: number; throughYear: number },
): Promise<{ pageCount: number; orderCount: number }> {
  const { from, to } = yearRange(args.year, args.throughYear);
  const existing = await client.query(SELECT_MAX_PAGE_SQL, [args.orgId, args.reportId]);
  let pageNumber = Number(existing.rows[0]?.max_page ?? 0);
  let lastOrderedAt = existing.rows[0]?.last_ordered_at == null ? null : String(existing.rows[0].last_ordered_at);
  let lastOrderId = existing.rows[0]?.last_order_id == null ? null : String(existing.rows[0].last_order_id);
  let orderCount = 0;
  if (pageNumber > 0) {
    const counted = await client.query(
      `SELECT COALESCE(SUM(order_count), 0)::int AS n FROM sales.report_pages WHERE org_id = $1 AND report_id = $2`,
      [args.orgId, args.reportId],
    );
    orderCount = Number(counted.rows[0]?.n ?? 0);
  }

  while (pageNumber < REPORT_MAX_PAGES) {
    const page = await client.query(LIST_ORDERS_PAGE_SQL, [
      args.orgId,
      from,
      to,
      lastOrderedAt,
      lastOrderId,
      REPORT_PAGE_SIZE,
    ]);
    if (page.rowCount === 0) break;
    const last = page.rows[page.rows.length - 1];
    pageNumber += 1;
    const inserted = await client.query(INSERT_REPORT_PAGE_SQL, [
      args.orgId,
      args.reportId,
      pageNumber,
      page.rowCount,
      last?.ordered_at ?? null,
      last?.order_id ?? null,
    ]);
    if ((inserted.rowCount ?? 0) > 0) {
      orderCount += page.rowCount ?? 0;
    }
    lastOrderedAt = last?.ordered_at == null ? null : String(last.ordered_at);
    lastOrderId = last?.order_id == null ? null : String(last.order_id);
    if ((page.rowCount ?? 0) < REPORT_PAGE_SIZE) break;
  }

  await client.query(UPDATE_REPORT_PAGES_SQL, [args.orgId, args.reportId, pageNumber, orderCount]);
  return { pageCount: pageNumber, orderCount };
}

export async function computeAndSaveReport(
  client: Client,
  args: { orgId: string; reportId: string; year: number; throughYear: number },
): Promise<ReportSummary> {
  const summary = await computeYearSummary(client, args.orgId, args.year, args.throughYear);
  await client.query(SAVE_REPORT_SUMMARY_SQL, [args.orgId, args.reportId, JSON.stringify(summary)]);
  return summary;
}

export async function markAwaitingApproval(
  client: Client,
  args: { orgId: string; reportId: string },
): Promise<void> {
  await client.query(AWAIT_REPORT_APPROVAL_SQL, [args.orgId, args.reportId]);
}

export async function computeYearSummary(
  client: Client,
  orgId: string,
  year: number,
  throughYear: number = year,
): Promise<ReportSummary> {
  const { from, to } = yearRange(year, throughYear);
  const [months, products, customers] = await Promise.all([
    client.query(SUMMARY_BY_MONTH_SQL, [orgId, from, to]),
    client.query(SUMMARY_BY_PRODUCT_SQL, [orgId, from, to]),
    client.query(SUMMARY_BY_CUSTOMER_SQL, [orgId, from, to]),
  ]);
  return {
    byMonth: months.rows.map((row) => ({
      month: String(row.month),
      revenue: asNumber(row.revenue),
      orders: Number(row.orders),
    })),
    byProduct: products.rows.slice(0, REPORT_SUMMARY_TOP).map((row) => ({
      product_id: String(row.product_id),
      product: String(row.product),
      revenue: asNumber(row.revenue),
      units: Number(row.units),
    })),
    byCustomer: customers.rows.slice(0, REPORT_SUMMARY_TOP).map((row) => ({
      customer_id: String(row.customer_id),
      customer: String(row.customer),
      city: String(row.city),
      revenue: asNumber(row.revenue),
      orders: Number(row.orders),
    })),
  };
}

export async function publishReport(
  client: Client,
  args: { orgId: string; reportId: string; approvedBy: string },
): Promise<void> {
  await client.query(PUBLISH_REPORT_SQL, [args.orgId, args.reportId, args.approvedBy]);
}

export async function refuseReport(
  client: Client,
  args: { orgId: string; reportId: string; reason: string },
): Promise<void> {
  await client.query(REFUSE_REPORT_SQL, [args.orgId, args.reportId, args.reason]);
}

export async function failReport(
  client: Client,
  args: { orgId: string; reportId: string; step: string; error: string },
): Promise<void> {
  await client.query(FAIL_REPORT_SQL, [args.orgId, args.reportId, args.step, args.error]);
}

export async function cancelReport(
  client: Client,
  args: { orgId: string; reportId: string; step: string; reason: string },
): Promise<void> {
  await client.query(CANCEL_REPORT_SQL, [args.orgId, args.reportId, args.step, args.reason]);
}

export function summarizeReportText(row: ReportRow): string {
  const span =
    row.through_year === row.year ? String(row.year) : `${row.year}–${row.through_year}`;
  const bits = [
    `Report ${row.report_id.slice(0, 8)} for ${span}: ${row.status} (step ${row.current_step}).`,
    `${row.order_count} order(s) in ${row.page_count} page(s).`,
  ];
  if (row.refused_reason) bits.push(row.refused_reason);
  if (row.error_text) bits.push(row.error_text);
  if (row.current_step === WAIT_FOR_SIZE_STEP && row.status === "running") {
    bits.push(
      `This report covers ${reportMonthSpan(row.year, row.through_year)} months. Confirm the size before it pages orders.`,
    );
  }
  if (row.status === "awaiting_approval") {
    bits.push("Waiting for an admin to call approve_report. The run uses no CPU while it waits.");
  }
  if (row.status === "cancelled") bits.push("Cancelled. The Workflow run was terminated.");
  if (row.status === "published") bits.push("Published.");
  if (row.summary) {
    const months = row.summary.byMonth.length;
    const top = row.summary.byProduct[0];
    bits.push(
      top
        ? `${months} month(s); top product ${top.product} (${top.revenue}).`
        : `${months} month(s); no product totals.`,
    );
  }
  return bits.join(" ");
}

function mapReportRow(row: Record<string, unknown>): ReportRow {
  return {
    org_id: String(row.org_id),
    report_id: String(row.report_id),
    year: Number(row.year),
    through_year: Number(row.through_year ?? row.year),
    started_by: String(row.started_by),
    status: String(row.status) as ReportStatus,
    current_step: String(row.current_step),
    page_count: Number(row.page_count),
    order_count: Number(row.order_count),
    summary: parseSummary(row.summary),
    approved_by: row.approved_by == null ? null : String(row.approved_by),
    published_at: row.published_at == null ? null : String(row.published_at),
    refused_reason: row.refused_reason == null ? null : String(row.refused_reason),
    error_text: row.error_text == null ? null : String(row.error_text),
  };
}

function parseSummary(value: unknown): ReportSummary | null {
  if (!value) return null;
  const raw = typeof value === "string" ? (JSON.parse(value) as unknown) : value;
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Partial<ReportSummary>;
  if (!Array.isArray(obj.byMonth) || !Array.isArray(obj.byProduct) || !Array.isArray(obj.byCustomer)) {
    return null;
  }
  return obj as ReportSummary;
}
