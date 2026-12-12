import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const indexSrc = readFileSync(join(root, "src", "index.ts"), "utf8");
const workflowSrc = readFileSync(join(root, "src", "sales-report-workflow.ts"), "utf8");
const runtimeSrc = readFileSync(join(root, "src", "report-runtime.ts"), "utf8");
const reportsSrc = readFileSync(join(root, "src", "reports.ts"), "utf8");
const wrangler = readFileSync(join(root, "wrangler.jsonc"), "utf8");

describe("Workflow names are this step's own resources", () => {
  it("binds learn-mcp-step-15-sales-report as SALES_REPORT", () => {
    expect(wrangler).toMatch(/learn-mcp-step-15-sales-report/);
    expect(wrangler).toMatch(/"binding": "SALES_REPORT"/);
    expect(wrangler).toMatch(/"class_name": "GenerateSalesReport"/);
  });
});

describe("runs carry the tenant envelope and stay on this company", () => {
  it("starts the Workflow with tenantEnvelope from the verified token", () => {
    expect(indexSrc).toMatch(/"start_sales_report"/);
    expect(indexSrc).toMatch(/"generate_sales_report"/);
    expect(indexSrc).toMatch(/startSalesReport\(env, tenant/);
    expect(runtimeSrc).toMatch(/tenantEnvelope\(\{ orgId: tenant\.orgId, userId: tenant\.userId \}\)/);
    expect(runtimeSrc).toMatch(/workerEnv\.SALES_REPORT\.create/);
    expect(runtimeSrc).toMatch(/params: \{ envelope, year, throughYear, needsConfirm \}/);
    const startBlock = indexSrc.match(/"start_sales_report"[\s\S]*?"get_report_status"/)?.[0] ?? "";
    expect(startBlock).toMatch(/tenant\.orgId/);
    expect(startBlock).not.toMatch(/claims\./);
  });

  it("loads reports through forTenant so another company's run id is not found", () => {
    expect(indexSrc).toMatch(/loadReport\(client, tenant\.orgId, run_id\)/);
    expect(indexSrc).toMatch(/NOT_FOUND/);
  });

  it("restricts approve_report to admins and sends the event to that one run", () => {
    expect(indexSrc).toMatch(/mayApproveReport\(tenant\.role\)/);
    expect(indexSrc).toMatch(/instance\.sendEvent/);
    expect(indexSrc).toMatch(/type: APPROVAL_EVENT_TYPE/);
    expect(indexSrc).toMatch(/approverUserId: tenant\.userId/);
  });
});

describe("publish re-checks membership at run time", () => {
  it("re-reads the starter and the approver from D1 before writing", () => {
    expect(runtimeSrc).toMatch(/resolveTenant\(workerEnv\.AUTH/);
    expect(runtimeSrc).toMatch(/decidePublishAction/);
    expect(runtimeSrc).toMatch(/approval\.approverUserId/);
    expect(runtimeSrc).toMatch(/refuseReport/);
  });
});

describe("steps are named and idempotent", () => {
  it("uses fixed step names, sleep and waitForEvent", () => {
    expect(workflowSrc).toMatch(/step\.do\("record-run"/);
    expect(workflowSrc).toMatch(/step\.waitForEvent<ConfirmSizeEvent>\("wait-for-size-confirm"/);
    expect(workflowSrc).toMatch(/step\.do\("page-orders"/);
    expect(workflowSrc).toMatch(/step\.do\("compute-summaries"/);
    expect(workflowSrc).toMatch(/step\.do\("save-report"/);
    expect(workflowSrc).toMatch(/step\.sleep\("brief-pause"/);
    expect(workflowSrc).toMatch(/step\.waitForEvent<ApprovalEvent>\("wait-for-approval"/);
    expect(workflowSrc).toMatch(/step\.do\("publish"/);
    expect(workflowSrc).not.toMatch(/step\.do\([^"]*\+/);
    expect(workflowSrc).not.toMatch(/Date\.now\(\)/);
  });

  it("keys the report and pages so a retried step is a no-op", () => {
    expect(reportsSrc).toMatch(/ON CONFLICT \(org_id, report_id\) DO NOTHING/);
    expect(reportsSrc).toMatch(/ON CONFLICT \(org_id, report_id, page_number\) DO NOTHING/);
  });
});
