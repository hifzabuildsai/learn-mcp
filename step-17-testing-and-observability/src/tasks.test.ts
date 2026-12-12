import { describe, expect, it } from "vitest";

import type { ReportRow } from "./reports.js";
import {
  TASK_NOT_FOUND_MESSAGE,
  clientSupportsTasks,
  mapReportToTaskStatus,
  parseConfirmResponse,
  sizeConfirmInputRequests,
} from "./task-protocol.js";

function report(overrides: Partial<ReportRow> = {}): ReportRow {
  return {
    org_id: "org-a",
    report_id: "11111111-1111-4111-8111-111111111111",
    year: 2025,
    through_year: 2026,
    started_by: "starter-1",
    status: "running",
    current_step: "wait-for-size-confirm",
    page_count: 0,
    order_count: 0,
    summary: null,
    approved_by: null,
    published_at: null,
    refused_reason: null,
    error_text: null,
    ...overrides,
  };
}

describe("Tasks client capability", () => {
  it("requires the extension on this request, not a remembered handshake", () => {
    expect(clientSupportsTasks({ arguments: { year: 2026 } })).toBe(false);
    expect(
      clientSupportsTasks({
        _meta: {
          "io.modelcontextprotocol/clientCapabilities": {
            extensions: { "io.modelcontextprotocol/tasks": {} },
          },
        },
      }),
    ).toBe(true);
  });
});

describe("task status mapping", () => {
  it("maps a size-confirm wait to input_required", () => {
    expect(mapReportToTaskStatus(report(), "running")).toBe("input_required");
  });

  it("maps a terminated Workflow to cancelled", () => {
    expect(mapReportToTaskStatus(report({ status: "running", current_step: "page-orders" }), "terminated")).toBe(
      "cancelled",
    );
  });

  it("maps an errored Workflow to failed", () => {
    expect(mapReportToTaskStatus(report({ status: "running", current_step: "page-orders" }), "errored")).toBe(
      "failed",
    );
  });

  it("maps a refused report to completed (tool error, not a JSON-RPC failure)", () => {
    expect(mapReportToTaskStatus(report({ status: "refused", current_step: "publish" }), "complete")).toBe(
      "completed",
    );
  });

  it("maps published to completed", () => {
    expect(mapReportToTaskStatus(report({ status: "published", current_step: "publish" }), "complete")).toBe(
      "completed",
    );
  });
});

describe("size-confirm elicitation", () => {
  it("asks the user to confirm a multi-year span", () => {
    const requests = sizeConfirmInputRequests(report());
    const form = requests["confirm-size"] as { method: string; params: { message: string } };
    expect(form.method).toBe("elicitation/create");
    expect(form.params.message).toMatch(/24 months/);
  });

  it("treats decline as not confirmed", () => {
    expect(parseConfirmResponse({ "confirm-size": { action: "decline" } })).toEqual({
      answered: true,
      confirmed: false,
    });
    expect(
      parseConfirmResponse({ "confirm-size": { action: "accept", content: { confirmed: true } } }),
    ).toEqual({ answered: true, confirmed: true });
  });
});

describe("foreign task IDs", () => {
  it("uses the same not-found message the protocol requires", () => {
    expect(TASK_NOT_FOUND_MESSAGE).toBe("Failed to retrieve task: Task not found");
  });
});
