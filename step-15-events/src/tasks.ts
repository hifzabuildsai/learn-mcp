import { env } from "cloudflare:workers";

import { forTenant } from "./db.js";
import { mayCancelTask } from "./report-authority.js";
import { startSalesReport } from "./report-runtime.js";
import {
  CANCEL_REPORT_SQL,
  CONFIRM_SIZE_EVENT_TYPE,
  WAIT_FOR_SIZE_STEP,
  loadReport,
  needsSizeConfirm,
  type ReportRow,
  type ReportStatus,
} from "./reports.js";
import {
  JSONRPC_INTERNAL,
  JSONRPC_INVALID_PARAMS,
  JSONRPC_MISSING_CAPABILITY,
  TASK_NOT_FOUND_MESSAGE,
  TASK_POLL_MS,
  TASK_TTL_MS,
  TASKS_EXTENSION,
  clientSupportsTasks,
  detailedTaskFromReport,
  generateSalesReportInputSchema,
  isRecord,
  isTasksMethod,
  parseConfirmResponse,
  type JsonRpcId,
} from "./task-protocol.js";
import { isUuid, requireTenant, resolveTenant } from "./tenant.js";
import { TASK_STATUS_URI } from "./ui.js";
import { userStateFor } from "./user-state.js";
import { writeLimitMessage } from "./user-state-logic.js";

export {
  generateSalesReportInputSchema,
  reportToolResult,
} from "./task-protocol.js";

type JsonRpcRequest = {
  jsonrpc?: string;
  id?: JsonRpcId;
  method?: string;
  params?: unknown;
};

function jsonRpcResult(id: JsonRpcId | undefined, result: unknown): Response {
  return new Response(JSON.stringify({ jsonrpc: "2.0", id: id ?? null, result }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function jsonRpcError(
  id: JsonRpcId | undefined,
  code: number,
  message: string,
  data?: unknown,
): Response {
  return new Response(
    JSON.stringify({
      jsonrpc: "2.0",
      id: id ?? null,
      error: data === undefined ? { code, message } : { code, message, data },
    }),
    { status: 200, headers: { "content-type": "application/json" } },
  );
}

function missingTasksCapability(id: JsonRpcId | undefined): Response {
  return jsonRpcError(id, JSONRPC_MISSING_CAPABILITY, "Missing required client capability", {
    requiredCapabilities: { extensions: { [TASKS_EXTENSION]: {} } },
  });
}

function taskNotFound(id: JsonRpcId | undefined): Response {
  return jsonRpcError(id, JSONRPC_INVALID_PARAMS, TASK_NOT_FOUND_MESSAGE);
}

async function workflowInstanceStatus(runId: string): Promise<{
  status: string | null;
  error: string | null;
}> {
  try {
    const instance = await env.SALES_REPORT.get(runId);
    const info = await instance.status();
    return {
      status: info.status,
      error: info.error?.message ?? null,
    };
  } catch {
    return { status: null, error: null };
  }
}

async function terminateWorkflow(runId: string): Promise<void> {
  try {
    const instance = await env.SALES_REPORT.get(runId);
    await instance.terminate();
  } catch {
    // Already finished or unknown to the engine; the reports row is the record.
  }
}

async function loadOwnReport(taskId: string): Promise<ReportRow | null> {
  const tenant = requireTenant();
  if (!isUuid(taskId)) return null;
  return forTenant((client) => loadReport(client, tenant.orgId, taskId));
}

async function cancelOwnReport(row: ReportRow, reason: string): Promise<void> {
  const tenant = requireTenant();
  await forTenant((client) =>
    client.query(CANCEL_REPORT_SQL, [tenant.orgId, row.report_id, row.current_step, reason]),
  );
  await terminateWorkflow(row.report_id);
}

/**
 * If the starter was removed while we wait for size confirm, cancel instead
 * of leaving the task in input_required. Called on get (anyone in the company
 * polling) so a dead wait does not continue after a later update.
 */
async function cancelIfStarterGone(row: ReportRow): Promise<ReportRow> {
  if (row.status !== "running" || row.current_step !== WAIT_FOR_SIZE_STEP) return row;
  const tenant = requireTenant();
  const membership = await resolveTenant(env.AUTH, {
    sub: row.started_by,
    org_id: tenant.orgId,
  });
  if (!("error" in membership)) return row;
  const reason =
    "The user who started this task is no longer a member of the company. The task was cancelled instead of continuing.";
  await cancelOwnReport(row, reason);
  return { ...row, status: "cancelled" as ReportStatus, error_text: reason };
}

async function handleGet(id: JsonRpcId | undefined, params: unknown): Promise<Response> {
  if (!isRecord(params) || typeof params.taskId !== "string") return taskNotFound(id);
  const row = await loadOwnReport(params.taskId);
  if (!row) return taskNotFound(id);
  const current = await cancelIfStarterGone(row);
  const workflow = await workflowInstanceStatus(current.report_id);
  return jsonRpcResult(id, detailedTaskFromReport(current, workflow));
}

async function handleUpdate(id: JsonRpcId | undefined, params: unknown): Promise<Response> {
  if (!isRecord(params) || typeof params.taskId !== "string") return taskNotFound(id);
  const tenant = requireTenant();
  const row = await loadOwnReport(params.taskId);
  if (!row) return taskNotFound(id);

  if (row.status !== "running" || row.current_step !== WAIT_FOR_SIZE_STEP) {
    return jsonRpcResult(id, { resultType: "complete" });
  }

  const starter = await resolveTenant(env.AUTH, {
    sub: row.started_by,
    org_id: tenant.orgId,
  });
  if ("error" in starter) {
    await cancelOwnReport(
      row,
      "The user who started this task is no longer a member of the company. The task was cancelled instead of continuing.",
    );
    return jsonRpcResult(id, { resultType: "complete" });
  }

  if (tenant.userId !== row.started_by) {
    return jsonRpcError(
      id,
      JSONRPC_INVALID_PARAMS,
      "Failed to update task: only the user who started this task can answer.",
    );
  }

  const parsed = parseConfirmResponse(params.inputResponses);
  if (!parsed.answered) {
    return jsonRpcResult(id, { resultType: "complete" });
  }

  try {
    const instance = await env.SALES_REPORT.get(row.report_id);
    await instance.sendEvent({
      type: CONFIRM_SIZE_EVENT_TYPE,
      payload: { confirmed: parsed.confirmed, answeredBy: tenant.userId },
    });
  } catch {
    return jsonRpcError(
      id,
      JSONRPC_INTERNAL,
      "Could not deliver the size confirmation. Poll tasks/get and try again if the task is still waiting.",
    );
  }
  return jsonRpcResult(id, { resultType: "complete" });
}

async function handleCancel(id: JsonRpcId | undefined, params: unknown): Promise<Response> {
  if (!isRecord(params) || typeof params.taskId !== "string") return taskNotFound(id);
  const tenant = requireTenant();
  const row = await loadOwnReport(params.taskId);
  if (!row) return taskNotFound(id);

  if (
    !mayCancelTask({
      callerUserId: tenant.userId,
      callerRole: tenant.role,
      startedBy: row.started_by,
    })
  ) {
    return jsonRpcError(
      id,
      JSONRPC_INVALID_PARAMS,
      "Failed to cancel task: you did not start this task and are not an admin.",
    );
  }

  const finished =
    row.status === "published" ||
    row.status === "refused" ||
    row.status === "failed" ||
    row.status === "cancelled";
  if (!finished) {
    await cancelOwnReport(row, "Cancelled by the user. The Workflow run was terminated.");
  } else {
    await terminateWorkflow(row.report_id);
  }
  return jsonRpcResult(id, { resultType: "complete" });
}

export async function handleGenerateSalesReportAsTask(
  id: JsonRpcId | undefined,
  params: unknown,
): Promise<Response> {
  const tenant = requireTenant();
  if (!isUuid(tenant.orgId)) {
    return jsonRpcResult(id, {
      content: [
        {
          type: "text",
          text: "This company's id is not a UUID. Reconnect and pick the company at consent.",
        },
      ],
      isError: true,
    });
  }
  const args = isRecord(params) && isRecord(params.arguments) ? params.arguments : {};
  const parsed = generateSalesReportInputSchema.safeParse(args);
  if (!parsed.success) {
    return jsonRpcResult(id, {
      content: [{ type: "text", text: "year must be a calendar year between 2000 and 2100." }],
      isError: true,
    });
  }
  const limited = await userStateFor(env, tenant).consumeWriteSlot();
  if (!limited.allowed) {
    return jsonRpcResult(id, {
      content: [
        {
          type: "text",
          text: writeLimitMessage(limited.retryAtIso, limited.retryAfterMs),
        },
      ],
      isError: true,
    });
  }
  const year = parsed.data.year;
  const throughYear = parsed.data.through_year ?? year;
  if (throughYear < year) {
    return jsonRpcResult(id, {
      content: [{ type: "text", text: "through_year must be the same as year or later." }],
      isError: true,
    });
  }
  const started = await startSalesReport(env, tenant, year, throughYear);
  const createdAt = new Date().toISOString();
  return jsonRpcResult(id, {
    resultType: "task",
    taskId: started.runId,
    status: "working",
    statusMessage: needsSizeConfirm(year, throughYear)
      ? `Started sales report ${started.runId}. This range is more than one year; the task will ask you to confirm the size.`
      : `Started sales report ${started.runId} for ${year}. Poll tasks/get until it finishes, then an admin should call approve_report.`,
    createdAt,
    lastUpdatedAt: createdAt,
    ttlMs: TASK_TTL_MS,
    pollIntervalMs: TASK_POLL_MS,
    _meta: { ui: { resourceUri: TASK_STATUS_URI } },
  });
}

function injectTasksCapability(payload: unknown): unknown {
  if (!isRecord(payload) || !isRecord(payload.result)) return payload;
  const result = payload.result;
  const capabilities = isRecord(result.capabilities) ? result.capabilities : {};
  const extensions = isRecord(capabilities.extensions) ? capabilities.extensions : {};
  return {
    ...payload,
    result: {
      ...result,
      capabilities: {
        ...capabilities,
        extensions: {
          ...extensions,
          [TASKS_EXTENSION]: {},
        },
      },
    },
  };
}

async function rewriteDiscoverResponse(response: Response): Promise<Response> {
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    const payload = await response.json().catch(() => null);
    const rewritten = injectTasksCapability(payload);
    return new Response(JSON.stringify(rewritten), {
      status: response.status,
      headers: response.headers,
    });
  }
  if (contentType.includes("text/event-stream")) {
    const text = await response.text();
    const rewritten = text.replace(/^data: (.+)$/gm, (_full, data: string) => {
      try {
        return `data: ${JSON.stringify(injectTasksCapability(JSON.parse(data)))}`;
      } catch {
        return `data: ${data}`;
      }
    });
    return new Response(rewritten, { status: response.status, headers: response.headers });
  }
  return response;
}

/**
 * Tasks methods are not in the SDK v2 typed runtime, and encodeResult stamps
 * resultType: "complete" on tool results. Intercept those JSON-RPC methods
 * here so CreateTaskResult stays resultType: "task".
 */
export async function handleMcpWithTasks(
  request: Request,
  inner: (req: Request) => Promise<Response>,
): Promise<Response> {
  if (request.method !== "POST") return inner(request);
  const cloned = request.clone();
  const payload = (await cloned.json().catch(() => null)) as JsonRpcRequest | JsonRpcRequest[] | null;
  if (!payload || Array.isArray(payload) || typeof payload.method !== "string") {
    return inner(request);
  }

  if (isTasksMethod(payload.method)) {
    if (!clientSupportsTasks(payload.params)) return missingTasksCapability(payload.id);
    if (payload.method === "tasks/get") return handleGet(payload.id, payload.params);
    if (payload.method === "tasks/update") return handleUpdate(payload.id, payload.params);
    return handleCancel(payload.id, payload.params);
  }

  if (
    payload.method === "tools/call" &&
    isRecord(payload.params) &&
    payload.params.name === "generate_sales_report" &&
    clientSupportsTasks(payload.params)
  ) {
    return handleGenerateSalesReportAsTask(payload.id, payload.params);
  }

  const response = await inner(request);
  if (payload.method === "server/discover" || payload.method === "initialize") {
    return rewriteDiscoverResponse(response);
  }
  return response;
}

export { workflowInstanceStatus };
