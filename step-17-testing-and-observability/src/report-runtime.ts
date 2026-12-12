import type { Client } from "pg";

import { forTenant } from "./db.js";
import { decidePublishAction, decideSizeConfirmAction } from "./report-authority.js";
import {
  cancelReport,
  computeAndSaveReport,
  failReport,
  loadReport,
  markAwaitingApproval,
  needsSizeConfirm,
  pageYearOrders,
  publishReport,
  recordReport,
  refuseReport,
  setReportStep,
  WAIT_FOR_SIZE_STEP,
  type ApprovalEvent,
  type ReportSummary,
} from "./reports.js";
import {
  resolveTenant,
  runWithTenant,
  tenantEnvelope,
  type IsolationTier,
  type Tenant,
  type TenantEnvelope,
} from "./tenant.js";
import { withSpan } from "./tracing.js";

async function companyTier(db: D1Database, orgId: string): Promise<IsolationTier> {
  const row = await db
    .prepare(`SELECT tier FROM tenant_directory WHERE organizationId = ? LIMIT 1`)
    .bind(orgId)
    .first<{ tier: string | null }>();
  return row?.tier === "enterprise" ? "enterprise" : "shared";
}

/**
 * Company and user come from the Workflow params envelope (copied from the
 * D1 member row when the tool started the run), not from a raw session id.
 * Membership is re-read from D1 before every consequential write.
 */
export async function tenantForEnvelope(
  workerEnv: Env,
  envelope: TenantEnvelope,
): Promise<{ tenant: Tenant; membership: Tenant | null }> {
  const membershipOrError = await resolveTenant(workerEnv.AUTH, {
    sub: envelope.userId,
    org_id: envelope.orgId,
  });
  const membership = "error" in membershipOrError ? null : membershipOrError;
  const tenant: Tenant = membership ?? {
    userId: envelope.userId,
    orgId: envelope.orgId,
    role: "member",
    tier: await companyTier(workerEnv.AUTH, envelope.orgId),
  };
  return { tenant, membership };
}

export async function withReportTenant<T>(
  workerEnv: Env,
  envelope: TenantEnvelope,
  fn: (args: { tenant: Tenant; membership: Tenant | null; client: Client }) => Promise<T>,
): Promise<T> {
  const { tenant, membership } = await tenantForEnvelope(workerEnv, envelope);
  return runWithTenant(tenant, () =>
    forTenant((client) => fn({ tenant, membership, client })),
  );
}

export async function startSalesReport(
  workerEnv: Env,
  tenant: Pick<Tenant, "orgId" | "userId">,
  year: number,
  throughYear: number,
): Promise<{ runId: string; year: number; throughYear: number; needsConfirm: boolean }> {
  const runId = crypto.randomUUID();
  const envelope = tenantEnvelope({ orgId: tenant.orgId, userId: tenant.userId });
  const needsConfirm = needsSizeConfirm(year, throughYear);
  await forTenant((client) =>
    recordReport(client, {
      orgId: tenant.orgId,
      reportId: runId,
      year,
      throughYear,
      startedBy: tenant.userId,
    }),
  );
  await withSpan("workflow.start", { "workflow.name": "sales-report", "workflow.run_id": runId }, () =>
    workerEnv.SALES_REPORT.create({
      id: runId,
      params: { envelope, year, throughYear, needsConfirm },
    }),
  );
  return { runId, year, throughYear, needsConfirm };
}

export async function runRecordReport(
  workerEnv: Env,
  envelope: TenantEnvelope,
  reportId: string,
  year: number,
  throughYear: number,
): Promise<{ created: boolean }> {
  return withReportTenant(workerEnv, envelope, ({ client }) =>
    recordReport(client, {
      orgId: envelope.orgId,
      reportId,
      year,
      throughYear,
      startedBy: envelope.userId,
    }),
  );
}

export async function runMarkAwaitingSize(
  workerEnv: Env,
  envelope: TenantEnvelope,
  reportId: string,
): Promise<{ awaitingSizeConfirm: true }> {
  await withReportTenant(workerEnv, envelope, ({ client }) =>
    setReportStep(client, envelope.orgId, reportId, WAIT_FOR_SIZE_STEP),
  );
  return { awaitingSizeConfirm: true };
}

export async function runApplySizeConfirm(
  workerEnv: Env,
  envelope: TenantEnvelope,
  reportId: string,
  event: { confirmed: boolean; answeredBy: string },
): Promise<{ continue: boolean; reason: string | null }> {
  return withReportTenant(workerEnv, envelope, async ({ membership, client }) => {
    const report = await loadReport(client, envelope.orgId, reportId);
    const decision = decideSizeConfirmAction({
      envelope,
      reportOrgId: report?.org_id ?? null,
      starterMembership: membership,
      answeredBy: event.answeredBy,
      confirmed: event.confirmed,
    });
    if (decision.action === "cancel") {
      await cancelReport(client, {
        orgId: envelope.orgId,
        reportId,
        step: WAIT_FOR_SIZE_STEP,
        reason: decision.reason,
      });
      return { continue: false, reason: decision.reason };
    }
    await setReportStep(client, envelope.orgId, reportId, "page-orders");
    return { continue: true, reason: null };
  });
}

export async function runPageOrders(
  workerEnv: Env,
  envelope: TenantEnvelope,
  reportId: string,
  year: number,
  throughYear: number,
): Promise<{ pageCount: number; orderCount: number }> {
  return withReportTenant(workerEnv, envelope, async ({ client }) => {
    await setReportStep(client, envelope.orgId, reportId, "page-orders");
    return pageYearOrders(client, { orgId: envelope.orgId, reportId, year, throughYear });
  });
}

export async function runComputeAndSave(
  workerEnv: Env,
  envelope: TenantEnvelope,
  reportId: string,
  year: number,
  throughYear: number,
): Promise<{ monthCount: number; productCount: number; customerCount: number }> {
  const summary: ReportSummary = await withReportTenant(workerEnv, envelope, async ({ client }) => {
    await setReportStep(client, envelope.orgId, reportId, "compute-summaries");
    return computeAndSaveReport(client, { orgId: envelope.orgId, reportId, year, throughYear });
  });
  return {
    monthCount: summary.byMonth.length,
    productCount: summary.byProduct.length,
    customerCount: summary.byCustomer.length,
  };
}

export async function runSaveReport(
  workerEnv: Env,
  envelope: TenantEnvelope,
  reportId: string,
): Promise<{ awaitingApproval: true }> {
  await withReportTenant(workerEnv, envelope, ({ client }) =>
    markAwaitingApproval(client, { orgId: envelope.orgId, reportId }),
  );
  return { awaitingApproval: true };
}

export async function runMarkTimeout(
  workerEnv: Env,
  envelope: TenantEnvelope,
  reportId: string,
  step: string,
  error: string,
): Promise<{ timedOut: true }> {
  await withReportTenant(workerEnv, envelope, ({ client }) =>
    failReport(client, {
      orgId: envelope.orgId,
      reportId,
      step,
      error,
    }),
  );
  return { timedOut: true };
}

export async function runCancelReport(
  workerEnv: Env,
  envelope: TenantEnvelope,
  reportId: string,
  reason: string,
  step = WAIT_FOR_SIZE_STEP,
): Promise<{ cancelled: true }> {
  await withReportTenant(workerEnv, envelope, ({ client }) =>
    cancelReport(client, { orgId: envelope.orgId, reportId, step, reason }),
  );
  return { cancelled: true };
}

export async function runPublish(
  workerEnv: Env,
  envelope: TenantEnvelope,
  reportId: string,
  approval: ApprovalEvent,
): Promise<{ published: boolean; reason: string | null }> {
  return withReportTenant(workerEnv, envelope, async ({ membership, client }) => {
    const report = await loadReport(client, envelope.orgId, reportId);
    const approverOrError = await resolveTenant(workerEnv.AUTH, {
      sub: approval.approverUserId,
      org_id: envelope.orgId,
    });
    const approverMembership = "error" in approverOrError ? null : approverOrError;
    const decision = decidePublishAction({
      envelope,
      reportOrgId: report?.org_id ?? null,
      starterMembership: membership,
      approverMembership,
    });
    if (decision.action === "refuse") {
      await refuseReport(client, { orgId: envelope.orgId, reportId, reason: decision.reason });
      return { published: false, reason: decision.reason };
    }
    await publishReport(client, {
      orgId: envelope.orgId,
      reportId,
      approvedBy: approval.approverUserId,
    });
    return { published: true, reason: null };
  });
}
