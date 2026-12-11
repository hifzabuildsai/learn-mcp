import {
  WorkflowEntrypoint,
  type WorkflowEvent,
  type WorkflowStep,
} from "cloudflare:workers";

import {
  runComputeAndSave,
  runMarkTimeout,
  runPageOrders,
  runPublish,
  runRecordReport,
  runSaveReport,
} from "./report-runtime.js";
import { APPROVAL_EVENT_TYPE, type ApprovalEvent, type SalesReportParams } from "./reports.js";

/**
 * One year-end sales report: named steps whose results are saved, so a crash
 * or redeploy resumes instead of restarting. Code outside step.do / sleep /
 * waitForEvent can run again on replay — keep I/O inside steps.
 */
export class GenerateSalesReport extends WorkflowEntrypoint<Env, SalesReportParams> {
  async run(event: WorkflowEvent<SalesReportParams>, step: WorkflowStep) {
    const { envelope, year } = event.payload;
    const reportId = event.instanceId;
    const workerEnv = this.env;

    // Idempotent: INSERT ... ON CONFLICT DO NOTHING keyed by org + run id.
    await step.do("record-run", async () => runRecordReport(workerEnv, envelope, reportId, year));

    // Idempotent: pages keyed by org + run id + page number; a retry continues
    // from the last saved cursor and returns counts, not raw rows.
    await step.do("page-orders", async () => runPageOrders(workerEnv, envelope, reportId, year));

    // Idempotent: upserts the same summary JSON for this run id.
    await step.do("compute-summaries", async () =>
      runComputeAndSave(workerEnv, envelope, reportId, year),
    );

    // Idempotent: status becomes awaiting_approval only from running.
    await step.do("save-report", async () => runSaveReport(workerEnv, envelope, reportId));

    // Short durable pause so a status poll can see awaiting_approval before
    // the run hibernates on waitForEvent. Uses no CPU while sleeping.
    await step.sleep("brief-pause", "1 second");

    let approval: ApprovalEvent;
    try {
      const approvalEvent = await step.waitForEvent<ApprovalEvent>("wait-for-approval", {
        type: APPROVAL_EVENT_TYPE,
        timeout: "7 days",
      });
      approval = approvalEvent.payload;
    } catch {
      await step.do("mark-timeout", async () => runMarkTimeout(workerEnv, envelope, reportId));
      return { published: false, timedOut: true };
    }

    // Re-checks starter membership and approver role in D1 right before the
    // write. A refuse updates the row and does not throw (would retry).
    return step.do("publish", async () => runPublish(workerEnv, envelope, reportId, approval));
  }
}
