import { describe, expect, it } from "vitest";

import { auditLogLine, errorTypeFromJsonRpc, toolResultFromJsonRpc } from "./audit.js";

describe("structured tool logs", () => {
  it("includes tool, userId, orgId, durationMs and result, never arguments", () => {
    const line = auditLogLine(
      { orgId: "org-1", userId: "user-1" },
      { tool: "list_orders", result: "ok", durationMs: 18 },
    );
    expect(line).toMatchObject({
      tool: "list_orders",
      userId: "user-1",
      orgId: "org-1",
      durationMs: 18,
      result: "ok",
    });
    expect(JSON.stringify(line)).not.toMatch(/email|password|Bearer|confirmation_token/i);
  });

  it("adds errorType on rpc errors and omits it on ok", () => {
    const errorBody = { jsonrpc: "2.0", error: { code: -32602, message: "Invalid params" } };
    expect(toolResultFromJsonRpc(errorBody)).toBe("error");
    expect(errorTypeFromJsonRpc(errorBody)).toBe("jsonrpc:-32602");
    expect(
      auditLogLine(
        { orgId: "org-1", userId: "user-1" },
        { tool: "list_orders", result: "ok", durationMs: 1 },
      ).errorType,
    ).toBeUndefined();
  });
});
