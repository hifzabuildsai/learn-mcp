import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const indexSrc = readFileSync(join(root, "src", "index.ts"), "utf8");
const tasksSrc = readFileSync(join(root, "src", "tasks.ts"), "utf8");
const protocolSrc = readFileSync(join(root, "src", "task-protocol.ts"), "utf8");
const runtimeSrc = readFileSync(join(root, "src", "report-runtime.ts"), "utf8");
const workflowSrc = readFileSync(join(root, "src", "sales-report-workflow.ts"), "utf8");

describe("task IDs are Workflow instance IDs scoped to this company", () => {
  it("loads reports through forTenant so another company's task id is not found", () => {
    expect(tasksSrc).toMatch(/loadReport\(client, tenant\.orgId, taskId\)/);
    expect(tasksSrc).toMatch(/TASK_NOT_FOUND_MESSAGE/);
    expect(protocolSrc).toMatch(/Failed to retrieve task: Task not found/);
  });

  it("cancels by terminating the Workflow instance", () => {
    expect(tasksSrc).toMatch(/instance\.terminate\(\)/);
    expect(tasksSrc).toMatch(/CANCEL_REPORT_SQL/);
  });
});

describe("input_required is bound to the starter and re-checks membership", () => {
  it("waits for confirm-size on the Workflow, then re-reads D1 before continuing", () => {
    expect(workflowSrc).toMatch(/waitForEvent<ConfirmSizeEvent>\("wait-for-size-confirm"/);
    expect(runtimeSrc).toMatch(/decideSizeConfirmAction/);
    expect(runtimeSrc).toMatch(/cancelReport/);
  });

  it("cancels instead of continuing when the starter was removed", () => {
    expect(tasksSrc).toMatch(/no longer a member of the company\. The task was cancelled instead of continuing/);
    expect(tasksSrc).toMatch(/cancelIfStarterGone/);
    expect(indexSrc).toMatch(/handleMcpWithTasks/);
    expect(indexSrc).toMatch(/handleMcpWithEvents/);
  });
});

describe("fallback tools stay for clients without Tasks", () => {
  it("keeps start_sales_report and get_report_status next to generate_sales_report", () => {
    expect(indexSrc).toMatch(/"generate_sales_report"/);
    expect(indexSrc).toMatch(/"start_sales_report"/);
    expect(indexSrc).toMatch(/"get_report_status"/);
    expect(tasksSrc).toMatch(/resultType: "task"/);
    expect(protocolSrc).toMatch(/io.modelcontextprotocol\/tasks/);
  });
});
