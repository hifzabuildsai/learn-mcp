import { z } from "zod";

import {
  CONFIRM_SIZE_INPUT_KEY,
  WAIT_FOR_SIZE_STEP,
  progressPercent,
  reportMonthSpan,
  summarizeReportText,
  type ReportRow,
} from "./reports.js";
import { TASK_STATUS_URI } from "./ui.js";

export const TASKS_EXTENSION = "io.modelcontextprotocol/tasks";
export const TASK_TTL_MS = 8 * 24 * 60 * 60 * 1000;
export const TASK_POLL_MS = 5000;
export const TASK_POLL_INPUT_MS = 2500;

export const JSONRPC_INVALID_PARAMS = -32602;
export const JSONRPC_INTERNAL = -32603;
export const JSONRPC_MISSING_CAPABILITY = -32021;

export const TASK_NOT_FOUND_MESSAGE = "Failed to retrieve task: Task not found";

export const generateSalesReportInputSchema = z.object({
  year: z
    .number()
    .int()
    .min(2000)
    .max(2100)
    .describe("First calendar year of orders to include, for example 2026"),
  through_year: z
    .number()
    .int()
    .min(2000)
    .max(2100)
    .optional()
    .describe(
      "Last calendar year to include, inclusive. Omit for a single year. More than one year pauses the task for a size confirmation.",
    ),
});

export type TaskStatusName = "working" | "input_required" | "completed" | "failed" | "cancelled";

export type JsonRpcId = string | number | null;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function clientSupportsTasks(params: unknown): boolean {
  if (!isRecord(params)) return false;
  const meta = isRecord(params._meta) ? params._meta : null;
  if (!meta) return false;
  const caps = isRecord(meta["io.modelcontextprotocol/clientCapabilities"])
    ? meta["io.modelcontextprotocol/clientCapabilities"]
    : null;
  if (!caps) return false;
  const extensions = isRecord(caps.extensions) ? caps.extensions : null;
  return Boolean(extensions && TASKS_EXTENSION in extensions);
}

export function isTasksMethod(method: string | undefined): boolean {
  return method === "tasks/get" || method === "tasks/update" || method === "tasks/cancel";
}

export function parseConfirmResponse(inputResponses: unknown): {
  answered: boolean;
  confirmed: boolean;
} {
  if (!isRecord(inputResponses)) return { answered: false, confirmed: false };
  const entry = inputResponses[CONFIRM_SIZE_INPUT_KEY];
  if (!isRecord(entry)) return { answered: false, confirmed: false };
  const action = typeof entry.action === "string" ? entry.action : "";
  if (action === "decline" || action === "cancel" || action === "reject") {
    return { answered: true, confirmed: false };
  }
  if (action !== "accept") return { answered: false, confirmed: false };
  const content = isRecord(entry.content) ? entry.content : {};
  return { answered: true, confirmed: content.confirmed === true };
}

export function sizeConfirmInputRequests(row: ReportRow): Record<string, unknown> {
  const months = reportMonthSpan(row.year, row.through_year);
  return {
    [CONFIRM_SIZE_INPUT_KEY]: {
      method: "elicitation/create",
      params: {
        mode: "form",
        message: `This sales report covers ${months} months (${row.year}–${row.through_year}). Confirm before Stockroom pages that many orders.`,
        requestedSchema: {
          type: "object",
          properties: {
            confirmed: {
              type: "boolean",
              title: "Run this multi-year report",
              description: "Yes pages every order in that range. No cancels the task.",
            },
          },
          required: ["confirmed"],
        },
      },
    },
  };
}

export function mapReportToTaskStatus(row: ReportRow, workflowStatus: string | null): TaskStatusName {
  if (row.status === "cancelled" || workflowStatus === "terminated") return "cancelled";
  if (workflowStatus === "errored") return "failed";
  if (row.status === "published" || row.status === "refused" || row.status === "failed") {
    return "completed";
  }
  if (row.status === "running" && row.current_step === WAIT_FOR_SIZE_STEP) {
    return "input_required";
  }
  return "working";
}

function isoNow(): string {
  return new Date().toISOString();
}

function widgetMeta(): { ui: { resourceUri: string } } {
  return { ui: { resourceUri: TASK_STATUS_URI } };
}

export function reportToolResult(row: ReportRow, workflowStatus: string | null) {
  const finished =
    row.status === "published" ||
    row.status === "refused" ||
    row.status === "failed" ||
    row.status === "cancelled";
  return {
    content: [{ type: "text" as const, text: summarizeReportText(row) }],
    structuredContent: {
      taskId: row.report_id,
      runId: row.report_id,
      year: row.year,
      throughYear: row.through_year,
      status: row.status,
      workflowStatus,
      currentStep: row.current_step,
      progressPercent: progressPercent(row.status, row.current_step),
      finished,
      published: row.status === "published",
      pageCount: row.page_count,
      orderCount: row.order_count,
      refusedReason: row.refused_reason,
      error: row.error_text,
      summary: row.summary,
    },
    _meta: widgetMeta(),
    isError: row.status === "refused" || row.status === "failed",
  };
}

function taskBase(row: ReportRow, status: TaskStatusName, statusMessage: string) {
  return {
    resultType: "complete" as const,
    taskId: row.report_id,
    status,
    statusMessage,
    createdAt: isoNow(),
    lastUpdatedAt: isoNow(),
    ttlMs: TASK_TTL_MS,
    pollIntervalMs: status === "input_required" ? TASK_POLL_INPUT_MS : TASK_POLL_MS,
    _meta: widgetMeta(),
  };
}

export function detailedTaskFromReport(
  row: ReportRow,
  workflow: { status: string | null; error: string | null },
): Record<string, unknown> {
  const status = mapReportToTaskStatus(row, workflow.status);
  const progress = progressPercent(row.status, row.current_step);
  if (status === "input_required") {
    return {
      ...taskBase(row, status, summarizeReportText(row)),
      inputRequests: sizeConfirmInputRequests(row),
    };
  }
  if (status === "failed") {
    return {
      ...taskBase(row, status, workflow.error ?? row.error_text ?? "The Workflow run errored."),
      error: {
        code: JSONRPC_INTERNAL,
        message: workflow.error ?? row.error_text ?? "The Workflow run errored after retries.",
      },
    };
  }
  if (status === "cancelled") {
    return taskBase(
      row,
      status,
      row.error_text ?? "The task was cancelled and the Workflow run was terminated.",
    );
  }
  if (status === "completed") {
    return {
      ...taskBase(row, status, summarizeReportText(row)),
      result: reportToolResult(row, workflow.status),
    };
  }
  return taskBase(row, "working", `${summarizeReportText(row)} Progress ${progress}%.`);
}
